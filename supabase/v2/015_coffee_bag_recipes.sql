-- =============================================================================
-- Kho Cối — 015_coffee_bag_recipes.sql: CR-017 — Quầy cà phê: gói là gốc thông tin hạt, công thức Pour over / Phin,
--   Kindle hiện cỡ xay theo cách pha.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction.
--   * coffee_bar.bag_id        Đang pha trỏ tới gói (khoá ngoại kèm user_id, xoá gói ⇒ null). Backfill: gói chưa hết trùng tên.
--   * coffee_bar.pour_* / phin_*  công thức Pour over / Phin (liều, nước, thời gian, nhiệt độ) - null = chưa đặt.
--   * kindle_snapshot          coffee_bar lấy tên / nơi rang / ngày rang / khối lượng / ngày mở từ gói (cùng khoá như cũ,
--                              + finished_at) và thêm grind = [{brew, grinder, kind, setting}] cho loại hạt đang pha.
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-017.
-- =============================================================================
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'bar_grinders' and column_name = 'kind') then
    raise exception 'Chưa chạy 014_grinder_kind.sql — chạy theo deploy-order.txt trước rồi mới chạy 015.';
  end if;
end $$;

-- CR-017: Đang pha trỏ tới GÓI (gói là gốc thông tin hạt: tên, nơi rang, ngày rang, khối lượng, ngày mở - chỉ nhập 1 lần lúc mua);
-- cột hạt cũ của coffee_bar giữ làm dự phòng khi chưa chọn gói. Công thức Pour over / Phin (null = chưa đặt; espresso = dose_g / yield_g /
-- time_s / temp_c như cũ). Backfill: gắn gói chưa hết trùng tên hạt đang pha.
alter table public.coffee_bar add column if not exists bag_id uuid;
alter table public.coffee_bar add column if not exists pour_dose_g numeric(4,1) check (pour_dose_g > 0 and pour_dose_g < 100);
alter table public.coffee_bar add column if not exists pour_water_g int check (pour_water_g between 1 and 2000);
alter table public.coffee_bar add column if not exists pour_time_s int check (pour_time_s between 1 and 1800);
alter table public.coffee_bar add column if not exists pour_temp_c numeric(4,1) check (pour_temp_c between 50 and 100);
alter table public.coffee_bar add column if not exists phin_dose_g numeric(4,1) check (phin_dose_g > 0 and phin_dose_g < 100);
alter table public.coffee_bar add column if not exists phin_water_g int check (phin_water_g between 1 and 2000);
alter table public.coffee_bar add column if not exists phin_time_s int check (phin_time_s between 1 and 1800);
alter table public.coffee_bar add column if not exists phin_temp_c numeric(4,1) check (phin_temp_c between 50 and 100);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'coffee_bar_bag_fk') then
    alter table public.coffee_bar add constraint coffee_bar_bag_fk foreign key (bag_id, user_id)
      references public.coffee_bags (id, user_id) on delete set null (bag_id);
  end if;
end $$;
grant insert (bag_id, pour_dose_g, pour_water_g, pour_time_s, pour_temp_c, phin_dose_g, phin_water_g, phin_time_s, phin_temp_c)
  on public.coffee_bar to authenticated;
grant update (bag_id, pour_dose_g, pour_water_g, pour_time_s, pour_temp_c, phin_dose_g, phin_water_g, phin_time_s, phin_temp_c)
  on public.coffee_bar to authenticated;
update public.coffee_bar c
   set bag_id = (select b.id from public.coffee_bags b
                  where b.user_id = c.user_id and b.finished_at is null
                    and lower(btrim(b.bean_name)) = lower(btrim(c.bean_name))
                  order by b.opened_at desc nulls last, b.bought_at desc, b.created_at desc limit 1)
 where c.bag_id is null and c.bean_name is not null;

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
    -- CR-017: thông tin hạt lấy từ gói đang pha (bag_id) - cùng khoá như cũ để Kindle cũ vẫn vẽ đúng; thêm finished_at của gói,
    -- grind = cỡ xay đã lưu cho loại hạt đang pha trên các cối còn ở quầy, theo cách pha (Espresso / Pour over / Phin …).
    'coffee_bar', (
      select to_jsonb(c) - 'user_id' - 'version'
             || case when b.id is null then '{}'::jsonb
                     else jsonb_build_object('bean_name', b.bean_name, 'roaster', b.roaster, 'roast_date', b.roast_date,
                                             'bag_g', b.bag_g, 'opened_at', b.opened_at, 'finished_at', b.finished_at) end
             || jsonb_build_object('grind', coalesce((
                  select jsonb_agg(jsonb_build_object('brew', coalesce(nullif(btrim(s.brew), ''), 'Espresso'), 'grinder', g.name,
                                                      'kind', g.kind, 'setting', s.setting)
                                   order by case lower(coalesce(nullif(btrim(s.brew), ''), 'Espresso'))
                                              when 'espresso' then 0 when 'pour over' then 1 when 'phin' then 2 else 3 end,
                                            g.kind, g.name)
                    from public.grind_settings s
                    join public.bar_grinders g on g.id = s.grinder_id and g.ended_at is null
                    left join public.coffee_bags sb on sb.id = s.bag_id
                   where s.user_id = v_uid
                     and lower(btrim(coalesce(s.bean_name, sb.bean_name, ''))) = lower(btrim(coalesce(b.bean_name, c.bean_name, '')))
                     and btrim(coalesce(b.bean_name, c.bean_name, '')) <> ''), '[]'::jsonb))
        from public.coffee_bar c
        left join public.coffee_bags b on b.id = c.bag_id
       where c.user_id = v_uid));
  return v_res;
end $$;

commit;
notify pgrst, 'reload schema';
