-- =============================================================================
-- Kho Cối — 022_bag_recipe.sql: CR-028 — công thức pha riêng từng gói hạt.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction.
--   * coffee_bags.dose_g / yield_g / time_s / temp_c / pour_* / phin_*   (trống ⇒ công thức chung của quầy)
--   * DỮ LIỆU: gói đang mở / đang pha chưa có công thức ⇒ chép công thức chung hiện tại
--   * kindle_snapshot: coffee_bar + open_bags lấy công thức của gói
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-028.
-- =============================================================================
begin;

do $$
begin
  if to_regprocedure('public.kindle_app_set_claude(boolean)') is null then
    raise exception 'Chưa chạy 021_kindle_bags_claude.sql — chạy theo deploy-order.txt trước rồi mới chạy 022.';
  end if;
end $$;

-- CR-028: công thức pha riêng từng gói hạt (espresso / pour over / phin). Trống ⇒ dùng công thức chung của quầy (coffee_bar).
-- Backfill: gói đang mở / đang pha chưa có công thức ⇒ chép công thức chung hiện tại.
alter table public.coffee_bags add column if not exists dose_g numeric(4,1) check (dose_g > 0 and dose_g < 100);
alter table public.coffee_bags add column if not exists yield_g numeric(5,1) check (yield_g > 0 and yield_g < 1000);
alter table public.coffee_bags add column if not exists time_s int check (time_s between 1 and 600);
alter table public.coffee_bags add column if not exists temp_c numeric(4,1) check (temp_c between 50 and 100);
alter table public.coffee_bags add column if not exists pour_dose_g numeric(4,1) check (pour_dose_g > 0 and pour_dose_g < 100);
alter table public.coffee_bags add column if not exists pour_water_g int check (pour_water_g between 1 and 2000);
alter table public.coffee_bags add column if not exists pour_time_s int check (pour_time_s between 1 and 1800);
alter table public.coffee_bags add column if not exists pour_temp_c numeric(4,1) check (pour_temp_c between 50 and 100);
alter table public.coffee_bags add column if not exists phin_dose_g numeric(4,1) check (phin_dose_g > 0 and phin_dose_g < 100);
alter table public.coffee_bags add column if not exists phin_water_g int check (phin_water_g between 1 and 2000);
alter table public.coffee_bags add column if not exists phin_time_s int check (phin_time_s between 1 and 1800);
alter table public.coffee_bags add column if not exists phin_temp_c numeric(4,1) check (phin_temp_c between 50 and 100);
grant insert (dose_g, yield_g, time_s, temp_c, pour_dose_g, pour_water_g, pour_time_s, pour_temp_c,
              phin_dose_g, phin_water_g, phin_time_s, phin_temp_c) on public.coffee_bags to authenticated;
grant update (dose_g, yield_g, time_s, temp_c, pour_dose_g, pour_water_g, pour_time_s, pour_temp_c,
              phin_dose_g, phin_water_g, phin_time_s, phin_temp_c) on public.coffee_bags to authenticated;
update public.coffee_bags b
   set dose_g = c.dose_g, yield_g = c.yield_g, time_s = c.time_s, temp_c = c.temp_c,
       pour_dose_g = c.pour_dose_g, pour_water_g = c.pour_water_g, pour_time_s = c.pour_time_s, pour_temp_c = c.pour_temp_c,
       phin_dose_g = c.phin_dose_g, phin_water_g = c.phin_water_g, phin_time_s = c.phin_time_s, phin_temp_c = c.phin_temp_c
  from public.coffee_bar c
 where c.user_id = b.user_id and b.finished_at is null and b.dose_g is null and (b.opened_at is not null or b.id = c.bag_id);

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
                                             'bag_g', b.bag_g, 'opened_at', b.opened_at, 'finished_at', b.finished_at)
                          -- CR-028: công thức riêng của gói (trống ⇒ công thức chung của quầy)
                          || (select coalesce(jsonb_object_agg(f.key, f.value), '{}'::jsonb)
                                from jsonb_each(to_jsonb(b)) f
                               where f.key in ('dose_g','yield_g','time_s','temp_c','pour_dose_g','pour_water_g','pour_time_s',
                                               'pour_temp_c','phin_dose_g','phin_water_g','phin_time_s','phin_temp_c')
                                 and f.value <> 'null'::jsonb) end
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
    -- CR-027: chỉ khi bật "Hiện Claude usage" trong app (mặc định tắt)
    'claude_usage', case when k.claude_usage is null or not coalesce((to_jsonb(k) ->> 'show_claude')::boolean, false) then null
                         else k.claude_usage || jsonb_build_object('updated_at', k.claude_usage_at) end,
    -- CR-027: mọi gói đang mở (chưa hết), gói đang pha trước, kèm cỡ xay đã lưu cho loại hạt đó trên các cối còn ở quầy
    'open_bags', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'bean_name', b.bean_name, 'roaster', b.roaster, 'roast_date', b.roast_date, 'opened_at', b.opened_at,
               'current', coalesce(b.id = cb.bag_id, false),
               -- CR-028: công thức của gói, thiếu thì lấy công thức chung của quầy
               'recipe', (select coalesce(jsonb_object_agg(f.key, coalesce(nullif(f.value, 'null'::jsonb), to_jsonb(cb) -> f.key)), '{}'::jsonb)
                            from jsonb_each(to_jsonb(b)) f
                           where f.key in ('dose_g','yield_g','time_s','temp_c','pour_dose_g','pour_water_g','pour_time_s',
                                           'pour_temp_c','phin_dose_g','phin_water_g','phin_time_s','phin_temp_c')),
               'grind', coalesce((
                  select jsonb_agg(jsonb_build_object('brew', coalesce(nullif(btrim(s.brew), ''), 'Espresso'), 'grinder', g.name,
                                                      'kind', g.kind, 'setting', s.setting)
                                   order by case lower(coalesce(nullif(btrim(s.brew), ''), 'Espresso'))
                                              when 'espresso' then 0 when 'pour over' then 1 when 'phin' then 2 else 3 end,
                                            g.kind, g.name)
                    from public.grind_settings s
                    join public.bar_grinders g on g.id = s.grinder_id and g.ended_at is null
                    left join public.coffee_bags sb on sb.id = s.bag_id
                   where s.user_id = v_uid
                     and lower(btrim(coalesce(s.bean_name, sb.bean_name, ''))) = lower(btrim(b.bean_name))), '[]'::jsonb))
             order by coalesce(b.id = cb.bag_id, false) desc, b.opened_at desc, b.created_at desc), '[]'::jsonb)
        from public.coffee_bags b
        left join public.coffee_bar cb on cb.user_id = v_uid
       where b.user_id = v_uid and b.opened_at is not null and b.finished_at is null),
    -- CR-020: Lời nhắc (Reminders) iPhone chưa xong, phím tắt iPhone gửi lên (null = chưa gửi)
    'reminders', case when k.reminders is null then null
                      else jsonb_build_object('items', k.reminders, 'updated_at', k.reminders_at) end);
  return v_res;
end $$;

commit;
notify pgrst, 'reload schema';
