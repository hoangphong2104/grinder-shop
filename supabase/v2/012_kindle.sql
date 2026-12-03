-- =============================================================================
-- Kho Cối — 012_kindle.sql: CR-014 — Kindle dashboard (e-ink ở quầy cà phê) + Quầy cà phê.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction. Không đổi dữ liệu có sẵn.
--   * coffee_bar        bảng mới (1 dòng / user), client ghi trực tiếp, RLS theo user, touch_row, realtime
--   * kindle_config     private, 1 dòng / user: sha256 token Kindle (không lưu token gốc), chế độ, mục tiêu lãi tháng
--   * kindle_new_token / kindle_app_state / kindle_app_set   (authenticated, màn Quầy cà phê)
--   * kindle_snapshot / kindle_set_mode                        (anon + token: GitHub Actions vẽ ảnh, nút điện thoại)
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-014.
-- =============================================================================
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'intermediary_txns' and column_name = 'is_cn_ship') then
    raise exception 'Chưa chạy 011_cn_ship_flag.sql — chạy theo deploy-order.txt trước rồi mới chạy 012.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 6d. CR-014 Kindle dashboard + Quầy cà phê.
--   * public.coffee_bar        1 dòng / user: hạt đang dùng + công thức espresso. Client ghi trực tiếp (như warehouses),
--                              RLS theo user, khoá lạc quan version (touch_row), có realtime.
--   * private.kindle_config    1 dòng / user: sha256 của token Kindle (KHÔNG lưu token gốc), chế độ hiển thị
--                              (thuong / ban_hang), mục tiêu lãi tháng. Schema private ⇒ PostgREST không expose.
--   * kindle_new_token()       (authenticated) tạo / đổi token, trả token gốc ĐÚNG 1 lần (token cũ hết hiệu lực).
--   * kindle_app_state() / kindle_app_set(mode, target)  (authenticated) màn Quầy cà phê đọc / đổi chế độ, mục tiêu.
--   * kindle_snapshot(token)   (anon) số tổng hợp cho Kindle: lãi / doanh thu, kho, hàng đang về, COD, giá Goofish,
--                              tỷ giá, quầy cà phê. KHÔNG trả tên / SĐT khách, mã vận đơn, ghi chú đơn.
--   * kindle_set_mode(token, mode)  (anon) nút trên điện thoại: 'toggle' | 'thuong' | 'ban_hang'.
--   Hàm anon tìm user theo hash token (mọi truy vấn lọc user_id đó); token sai ⇒ INVALID_TOKEN.
create table if not exists public.coffee_bar (
  user_id        uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  bean_name      text check (length(bean_name) <= 120),
  roaster        text check (length(roaster) <= 120),
  roast_date     date,
  bag_g          int check (bag_g between 1 and 5000),
  opened_at      date,
  dose_g         numeric(4,1) not null default 18 check (dose_g > 0 and dose_g < 100),
  yield_g        numeric(5,1) not null default 36 check (yield_g > 0 and yield_g < 1000),
  time_s         int not null default 28 check (time_s between 1 and 600),
  temp_c         numeric(4,1) not null default 93 check (temp_c between 50 and 100),
  grinder        text check (length(grinder) <= 120),
  grind_setting  text check (length(grind_setting) <= 40),
  note           text check (length(note) <= 500),
  shots_per_day  numeric(3,1) not null default 2 check (shots_per_day > 0 and shots_per_day <= 50),
  rest_days      int not null default 7 check (rest_days between 0 and 90),
  peak_days      int not null default 35 check (peak_days between 1 and 365),
  updated_at     timestamptz not null default now(),
  version        int not null default 1,
  constraint coffee_bar_peak_after_rest check (peak_days > rest_days)
);
drop trigger if exists coffee_bar_touch on public.coffee_bar;
create trigger coffee_bar_touch before insert or update on public.coffee_bar
  for each row execute function private.touch_row();

revoke all on public.coffee_bar from anon, authenticated;
grant select, delete on public.coffee_bar to authenticated;
grant insert (bean_name, roaster, roast_date, bag_g, opened_at, dose_g, yield_g, time_s, temp_c, grinder, grind_setting,
              note, shots_per_day, rest_days, peak_days) on public.coffee_bar to authenticated;
grant update (bean_name, roaster, roast_date, bag_g, opened_at, dose_g, yield_g, time_s, temp_c, grinder, grind_setting,
              note, shots_per_day, rest_days, peak_days) on public.coffee_bar to authenticated;
alter table public.coffee_bar enable row level security;
drop policy if exists coffee_bar_owner on public.coffee_bar;
create policy coffee_bar_owner on public.coffee_bar for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'coffee_bar') then
    alter publication supabase_realtime add table public.coffee_bar;
  end if;
end $$;

create table if not exists private.kindle_config (
  user_id                    uuid primary key references auth.users(id) on delete cascade,
  token_hash                 text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  mode                       text not null default 'thuong' check (mode in ('thuong', 'ban_hang')),
  monthly_profit_target_vnd  bigint check (monthly_profit_target_vnd > 0),
  updated_at                 timestamptz not null default now()
);
revoke all on private.kindle_config from public, anon, authenticated;

-- sha256 hex của token (hàm lõi PostgreSQL 11+, không cần pgcrypto).
create or replace function private.kindle_hash(p_token text) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;
revoke execute on function private.kindle_hash(text) from public, anon, authenticated;

-- Token Kindle → user_id; sai / thiếu ⇒ INVALID_TOKEN.
create or replace function private.kindle_uid(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare v uuid;
begin
  if p_token is null or length(p_token) < 32 or length(p_token) > 200 then
    raise exception using errcode = 'P0001', message = 'INVALID_TOKEN';
  end if;
  select k.user_id into v from private.kindle_config k where k.token_hash = private.kindle_hash(p_token);
  if v is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TOKEN';
  end if;
  return v;
end $$;
revoke execute on function private.kindle_uid(text) from public, anon, authenticated;

create or replace function public.kindle_new_token() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_tok text := pg_catalog.replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');  -- 244 bit ngẫu nhiên
begin
  insert into private.kindle_config (user_id, token_hash) values (v_uid, private.kindle_hash(v_tok))
  on conflict (user_id) do update set token_hash = excluded.token_hash, updated_at = pg_catalog.now();
  return v_tok;
end $$;

create or replace function public.kindle_app_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  k     private.kindle_config;
begin
  select * into k from private.kindle_config where user_id = v_uid;
  return jsonb_build_object('configured', k.user_id is not null, 'mode', coalesce(k.mode, 'thuong'),
                            'monthly_profit_target_vnd', k.monthly_profit_target_vnd, 'updated_at', k.updated_at);
end $$;

-- p_mode null = giữ nguyên; p_profit_target_vnd null = giữ nguyên, 0 = bỏ mục tiêu.
create or replace function public.kindle_app_set(p_mode text default null, p_profit_target_vnd bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_uid();
begin
  if p_mode is not null and p_mode not in ('thuong', 'ban_hang') then
    raise exception using errcode = 'P0001', message = 'INVALID_INPUT', detail = 'mode';
  end if;
  if p_profit_target_vnd is not null and p_profit_target_vnd < 0 then
    raise exception using errcode = 'P0001', message = 'INVALID_AMOUNT', detail = 'monthly_profit_target_vnd';
  end if;
  update private.kindle_config
     set mode = coalesce(p_mode, mode),
         monthly_profit_target_vnd = case when p_profit_target_vnd is null then monthly_profit_target_vnd
                                          else nullif(p_profit_target_vnd, 0) end,
         updated_at = pg_catalog.now()
   where user_id = v_uid;
  if not found then
    raise exception using errcode = 'P0001', message = 'KINDLE_NOT_CONFIGURED';
  end if;
  return public.kindle_app_state();
end $$;

create or replace function public.kindle_set_mode(p_token text, p_mode text default 'toggle') returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.kindle_uid(p_token);
  v_new text;
begin
  update private.kindle_config
     set mode = case pg_catalog.lower(coalesce(p_mode, 'toggle'))
                  when 'toggle'   then case mode when 'ban_hang' then 'thuong' else 'ban_hang' end
                  when 'thuong'   then 'thuong'
                  when 'ban_hang' then 'ban_hang' end,
         updated_at = pg_catalog.now()
   where user_id = v_uid and pg_catalog.lower(coalesce(p_mode, 'toggle')) in ('toggle', 'thuong', 'ban_hang')
  returning mode into v_new;
  if v_new is null then
    raise exception using errcode = 'P0001', message = 'INVALID_INPUT', detail = 'mode';
  end if;
  return v_new;
end $$;

create or replace function public.kindle_snapshot(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid     uuid := private.kindle_uid(p_token);
  k         private.kindle_config;
  v_today   date := private.today_vn();
  v_m0      date := pg_catalog.date_trunc('month', private.today_vn())::date;
  v_pm0     date;
  v_pm_same date;
  v_lead    numeric;
  v_late    int;
  v_res     jsonb;
begin
  select * into k from private.kindle_config where user_id = v_uid;
  v_pm0     := (v_m0 - interval '1 month')::date;
  v_pm_same := least(v_pm0 + (v_today - v_m0), v_m0 - 1);           -- cùng ngày của tháng trước

  -- Thời gian hàng về TB (ngày đặt → nhận) của các chiếc đã nhận
  select avg(u.received_at - u.ordered_at) into v_lead
    from public.v_units u
   where u.user_id = v_uid and u.is_received and u.received_at is not null and u.ordered_at is not null
     and u.status <> 'cancelled';
  select s.lot_late_days into v_late from public.settings s where s.user_id = v_uid;

  with s as (   -- doanh thu bỏ đơn hoàn / huỷ; lãi gồm đơn hoàn (theo profit_date = ngày hoàn)
    select o.profit_date as d,
           case when o.status in ('returned', 'cancelled') then 0 else coalesce(o.goods_vnd, 0) end as rev,
           case when o.status = 'cancelled' then 0 else coalesce(o.profit_vnd, 0) end as profit,
           case when o.status in ('returned', 'cancelled') then 0 else coalesce(o.unit_count, 0) end as units
      from public.v_order_summary o
     where o.user_id = v_uid and o.profit_date is not null and o.profit_date >= least(v_today - 55, v_pm0)
  )
  select jsonb_build_object(
      'generated_at', pg_catalog.now(),
      'today', v_today,
      'mode', k.mode,
      'windows', jsonb_build_object(
          'today', jsonb_build_object('rev', coalesce(sum(rev) filter (where d = v_today), 0),
                                      'prev_rev', coalesce(sum(rev) filter (where d = v_today - 1), 0)),
          'd7',  jsonb_build_object('rev', coalesce(sum(rev) filter (where d > v_today - 7), 0),
                                    'prev_rev', coalesce(sum(rev) filter (where d <= v_today - 7 and d > v_today - 14), 0),
                                    'units', coalesce(sum(units) filter (where d > v_today - 7), 0)),
          'd28', jsonb_build_object('rev', coalesce(sum(rev) filter (where d > v_today - 28), 0),
                                    'prev_rev', coalesce(sum(rev) filter (where d <= v_today - 28 and d > v_today - 56), 0),
                                    'profit', coalesce(sum(profit) filter (where d > v_today - 28), 0),
                                    'units', coalesce(sum(units) filter (where d > v_today - 28), 0))),
      'month', jsonb_build_object(
          'rev', coalesce(sum(rev) filter (where d >= v_m0), 0),
          'profit', coalesce(sum(profit) filter (where d >= v_m0), 0),
          'units', coalesce(sum(units) filter (where d >= v_m0), 0),
          'prev_rev', coalesce(sum(rev) filter (where d >= v_pm0 and d < v_m0), 0),
          'prev_profit', coalesce(sum(profit) filter (where d >= v_pm0 and d < v_m0), 0),
          'prev_profit_same_day', coalesce(sum(profit) filter (where d >= v_pm0 and d <= v_pm_same), 0),
          'profit_target', k.monthly_profit_target_vnd,
          'day', v_today - v_m0 + 1,
          'days_in_month', extract(day from (v_m0 + interval '1 month' - interval '1 day'))::int))
    into v_res
    from s;

  v_res := v_res || jsonb_build_object(
    'avg_lead_days', round(v_lead, 1),
    'stock', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'model', m.model_name, 'sellable', m.sellable_count, 'on_hand', m.on_hand_count,
               'incoming', m.incoming_count, 'reserved', m.reserved_count, 'low', m.is_low_stock,
               'exp_profit', (select round(avg(u.expected_profit_vnd))::bigint from public.v_units u
                               where u.user_id = v_uid and u.model_id = m.model_id and u.status in ('in_stock', 'incoming')))
               order by m.sort_order, m.model_name), '[]'::jsonb)
        from public.v_model_stock m
       where m.user_id = v_uid and m.is_active
         and (m.on_hand_count > 0 or m.incoming_count > 0 or m.sellable_count > 0 or m.is_low_stock)),
    'capital_in_stock', (select coalesce(sum(m.total_capital_vnd), 0) from public.v_model_stock m where m.user_id = v_uid),
    'incoming', (
      select coalesce(jsonb_agg(x.j order by x.ordered_at, x.code), '[]'::jsonb)
        from (select u.ordered_at, u.code,
                     jsonb_build_object(
                       'code', u.code, 'model', u.model_name, 'lot_status', u.lot_status,
                       'reserved', u.status = 'reserved', 'ordered_at', u.ordered_at,
                       'days', v_today - u.ordered_at,
                       'eta', u.ordered_at + round(coalesce(v_lead, 7))::int,
                       'late', coalesce(ls.is_lot_late, false)) as j
                from public.v_units u
                left join public.v_lot_summary ls on ls.lot_id = u.lot_id and ls.user_id = v_uid
               where u.user_id = v_uid and not u.is_received and u.status in ('incoming', 'reserved')
               order by u.ordered_at nulls last, u.code
               limit 20) x),
    'orders', (
      select jsonb_build_object(
               'cod_pending', coalesce(sum(o.cod_pending_vnd) filter (where o.cod_pending_vnd > 0), 0),
               'cod_count', count(*) filter (where o.cod_pending_vnd > 0),
               'receivable', coalesce(sum(o.receivable_vnd) filter (where o.receivable_vnd > 0
                                         and o.status not in ('cancelled', 'returned')), 0),
               'open_count', count(*) filter (where o.status in ('preorder', 'confirmed', 'shipped')),
               'shipped_count', count(*) filter (where o.status = 'shipped'))
        from public.v_order_summary o
       where o.user_id = v_uid),
    'goofish', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'model', g.model_name, 'last_cny', g.last_cny, 'prev_cny', g.prev_cny,
               'min_cny', g.min_cny, 'max_cny', g.max_cny, 'n', g.n, 'last_at', g.last_at)
               order by g.last_at desc nulls last), '[]'::jsonb)
        from (select max(u.model_name) as model_name, count(*) as n,
                     min(u.price_cny) as min_cny, max(u.price_cny) as max_cny, max(u.ordered_at) as last_at,
                     (array_agg(u.price_cny order by u.ordered_at desc nulls last, u.created_at desc))[1] as last_cny,
                     (array_agg(u.price_cny order by u.ordered_at desc nulls last, u.created_at desc))[2] as prev_cny
                from public.v_units u
               where u.user_id = v_uid and u.price_cny is not null and u.status <> 'cancelled'
               group by u.model_id) g),
    'fx', (
      select jsonb_build_object('cny_vnd', l.exchange_rate, 'at', l.ordered_at)
        from public.lots l
       where l.user_id = v_uid and l.exchange_rate is not null and l.status <> 'cancelled'
       order by l.ordered_at desc nulls last, l.created_at desc
       limit 1),
    'coffee_bar', (
      select to_jsonb(c) - 'user_id' - 'version'
        from public.coffee_bar c where c.user_id = v_uid));
  return v_res;
end $$;

revoke execute on function public.kindle_new_token(), public.kindle_app_state(), public.kindle_app_set(text, bigint)
  from public, anon;
grant execute on function public.kindle_new_token(), public.kindle_app_state(), public.kindle_app_set(text, bigint)
  to authenticated;
-- Kindle / nút điện thoại gọi bằng anon key + token (hàm tự kiểm tra token).
revoke execute on function public.kindle_set_mode(text, text), public.kindle_snapshot(text) from public;
grant execute on function public.kindle_set_mode(text, text), public.kindle_snapshot(text) to anon, authenticated;
commit;
notify pgrst, 'reload schema';
