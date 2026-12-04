-- =============================================================================
-- Kho Cối — 017_reminders.sql: CR-020 — Lời nhắc (Reminders) iPhone lên Kindle.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction. Không đổi dữ liệu có sẵn.
--   * private.kindle_config.reminders / reminders_at   bản gần nhất phím tắt iPhone gửi lên
--   * kindle_set_reminders(token, text)   (anon + token Kindle)
--   * kindle_snapshot                     thêm khoá reminders
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-020.
-- =============================================================================
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'private' and table_name = 'kindle_config' and column_name = 'claude_usage') then
    raise exception 'Chưa chạy 016_claude_usage.sql — chạy theo deploy-order.txt trước rồi mới chạy 017.';
  end if;
end $$;

-- CR-020: Lời nhắc (Reminders) iPhone lên Kindle. Apple không có API cho Lời nhắc; phím tắt (Shortcuts) trên iPhone
-- gửi danh sách lời nhắc chưa xong dạng chữ, mỗi dòng "yyyy-MM-dd HH:mm|Danh sách|Tiêu đề" (ngày / danh sách được để trống),
-- bằng token Kindle (kindle_set_reminders, anon). Lưu bản gần nhất trong private.kindle_config: có hạn xếp trước theo hạn,
-- không hạn sau theo thứ tự gửi. Giờ 00:00 coi như chỉ có ngày.
alter table private.kindle_config add column if not exists reminders jsonb;
alter table private.kindle_config add column if not exists reminders_at timestamptz;
create or replace function public.kindle_set_reminders(p_token text, p_text text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.kindle_uid(p_token);
  v_line  text;
  v_n     int := 0;
  v_m     text[];
  v_due   text;
  v_ts    timestamp;
  v_items jsonb := '[]'::jsonb;
begin
  if p_text is null or length(p_text) > 20000 then
    raise exception using errcode = 'P0001', message = 'INVALID_INPUT', detail = 'text';
  end if;
  for v_line in select pg_catalog.btrim(l) from pg_catalog.regexp_split_to_table(p_text, E'\r?\n') l loop
    continue when v_line = '';
    v_n := v_n + 1;
    exit when v_n > 50;
    v_m := pg_catalog.regexp_match(v_line, '^([^|]*)\|([^|]*)\|(.*)$');
    if v_m is null then v_m := array[null, null, v_line]; end if;
    continue when pg_catalog.btrim(v_m[3]) = '';
    v_due := pg_catalog.btrim(coalesce(v_m[1], ''));
    v_ts := null;
    if v_due ~ '^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$' then
      begin
        v_ts := v_due::timestamp;
      exception when others then
        v_ts := null;
      end;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'title', left(pg_catalog.btrim(v_m[3]), 200),
      'list', nullif(left(pg_catalog.btrim(coalesce(v_m[2], '')), 60), ''),
      'due', pg_catalog.to_char(v_ts, 'YYYY-MM-DD'),
      'time', case when v_ts is not null and v_ts::time <> '00:00' then pg_catalog.to_char(v_ts, 'HH24:MI') end,
      'n', v_n)));
  end loop;
  select coalesce(jsonb_agg(e - 'n' order by e->>'due' nulls last, e->>'time' nulls first, (e->>'n')::int), '[]'::jsonb)
    into v_items from jsonb_array_elements(v_items) e;
  update private.kindle_config set reminders = v_items, reminders_at = pg_catalog.now() where user_id = v_uid;
  return jsonb_array_length(v_items);
end $$;
revoke execute on function public.kindle_set_reminders(text, text) from public;
grant execute on function public.kindle_set_reminders(text, text) to anon, authenticated;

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
       where c.user_id = v_uid),
    -- CR-019: mức dùng gói Claude (phiên 5 giờ / 7 ngày) lần gần nhất status line Claude Code gửi lên (null = chưa gửi)
    'claude_usage', case when k.claude_usage is null then null
                         else k.claude_usage || jsonb_build_object('updated_at', k.claude_usage_at) end,
    -- CR-020: Lời nhắc (Reminders) iPhone chưa xong, phím tắt iPhone gửi lên (null = chưa gửi)
    'reminders', case when k.reminders is null then null
                      else jsonb_build_object('items', k.reminders, 'updated_at', k.reminders_at) end);
  return v_res;
end $$;

commit;
notify pgrst, 'reload schema';
