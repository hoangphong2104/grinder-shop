-- Test CR-030 (024_lot_currency.sql): cối nhập bằng tệ / Đài tệ / thẳng giá ₫. Dùng user thử 30 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('30303030-3030-3030-3030-303030303030', 'u30@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '30303030-3030-3030-3030-303030303030', false);
select public.bootstrap_user();
select id as m from public.models where code_prefix = 'KU' \gset
-- Cối tệ (tỷ giá 3.600)
select x->>'lot_id' as l1 from (select public.save_lot(null, jsonb_build_object('exchange_rate', 3600, 'buying_fee_pct', 0),
    jsonb_build_array(jsonb_build_object('model_id', :'m', 'qty', 1, 'price_cny', 1000))) x) s \gset
select t.eq((select currency from public.lots where id = :'l1'), 'CNY', 'CR-030: mặc định nhập bằng tệ');
-- Cối Đài tệ: NT$ 20.000 × 800
select x->>'lot_id' as l2 from (select public.save_lot(null, jsonb_build_object('exchange_rate', 800, 'buying_fee_pct', 0),
    jsonb_build_array(jsonb_build_object('model_id', :'m', 'qty', 1, 'price_cny', 20000))) x) s \gset
update public.lots set currency = 'TWD' where id = :'l2';
select t.eq((select cost_vnd_auto from public.units where lot_id = :'l2'), 16000000::bigint, 'CR-030: Đài tệ × tỷ giá ⇒ giá nhập ₫');
-- Nhập thẳng giá ₫: tỷ giá 1
select x->>'lot_id' as l3 from (select public.save_lot(null, jsonb_build_object('exchange_rate', 1, 'buying_fee_pct', 0),
    jsonb_build_array(jsonb_build_object('model_id', :'m', 'qty', 1, 'price_cny', 4500000))) x) s \gset
update public.lots set currency = 'VND' where id = :'l3';
select t.eq((select cost_vnd_auto from public.units where lot_id = :'l3'), 4500000::bigint, 'CR-030: nhập thẳng giá ₫');
select t.eq((select last_exchange_rate::numeric from public.v_suggestions), 3600::numeric, 'CR-030: gợi ý tỷ giá chỉ theo cối nhập bằng tệ');
select t.err(format($q$update public.lots set currency = 'USD' where id = %L$q$, :'l1'), '23514', 'CR-030: loại tiền lạ bị từ chối');
reset role;
