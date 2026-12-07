-- Test CR-022 (019_delivery_cod_fee.sql): cách giao của đơn, gửi COD không tự trừ phí. Dùng user thử 22 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('22222222-2222-2222-2222-222222222222', 'u22@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select public.bootstrap_user();
select id as m_ku from public.models where code_prefix = 'KU' \gset
select (private.today_vn() - 3)::text as d3 \gset
select x->>'lot_id' as la from (select public.save_lot(null, jsonb_build_object('exchange_rate', 3600, 'ordered_at', :'d3', 'buying_fee_pct', 0, 'ship_fee_vnd', 0),
    jsonb_build_array(jsonb_build_object('model_id', :'m_ku', 'qty', 1, 'price_cny', 1000))) x) s \gset
select public.receive_lot(:'la', 0, :'d3'::date);
select id as u1 from public.units where lot_id = :'la' \gset
insert into public.customers (fb_name) values ('Khách CR-022') returning id as cu \gset
select x->>'order_id' as o1 from (select public.save_order(null, jsonb_build_object('customer_id', :'cu', 'order_date', :'d3'),
    jsonb_build_array(jsonb_build_object('unit_id', :'u1', 'unit_price_vnd', 5000000))) x) s \gset
select t.eq((select delivery_method from public.orders where id = :'o1'), 'carrier', 'CR-022: đơn mới mặc định gửi vận chuyển');
update public.orders set delivery_method = 'self' where id = :'o1';
select t.eq((select delivery_method from public.orders where id = :'o1'), 'self', 'CR-022: client đổi cách giao (tự giao)');
select t.err(format($q$update public.orders set delivery_method = 'x' where id = %L$q$, :'o1'), '23514', 'CR-022: cách giao sai bị từ chối');
select public.ship_order(:'o1', null, :'d3'::date, null, 5000000);
select t.eq((select fee_vnd from public.orders where id = :'o1'), 0::bigint, 'CR-022: gửi COD không tự trừ phí 5.500');
select t.eq((select count(*)::int from public.cash_entries where order_id = :'o1' and kind = 'order_fee'), 0, 'CR-022: chưa có bút toán phí');
-- Ghi nhận tiền COD + xác nhận phí ⇒ set_order_fee
insert into public.payments (order_id, paid_at, kind, method, amount_vnd) values (:'o1', :'d3', 'payment', 'cod', 5000000);
select public.set_order_fee(:'o1', 5500);
select t.eq((select profit_vnd from public.v_order_summary where order_id = :'o1'), (5000000 - 3600000 - 5500)::bigint, 'CR-022: phí COD xác nhận khi nhận tiền ⇒ trừ lãi');
reset role;
