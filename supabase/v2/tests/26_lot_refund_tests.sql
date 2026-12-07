-- Test CR-021 (018_lot_refund.sql): huỷ cối đã trả trung gian ⇒ ghi trung gian hoàn tiền (refund_lot). Dùng user thử 21 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('21212121-2121-2121-2121-212121212121', 'u21@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '21212121-2121-2121-2121-212121212121', false);
select public.bootstrap_user();
select id as m_ku from public.models where code_prefix = 'KU' \gset
select (private.today_vn() - 5)::text as d5 \gset

-- Cối ¥1.000 × 3.600, phí 0% ⇒ phải trả 3.600.000; trả đủ rồi huỷ
select x->>'lot_id' as la from (select public.save_lot(null, jsonb_build_object('exchange_rate', 3600, 'ordered_at', :'d5', 'buying_fee_pct', 0),
    jsonb_build_array(jsonb_build_object('model_id', :'m_ku', 'qty', 1, 'price_cny', 1000))) x) s \gset
select public.pay_lot(:'la');
select (select balance_vnd from public.v_cash_balance) as cash0 \gset
select t.err(format('select public.refund_lot(%L, 1000)', :'la'), 'LOT_NOT_CANCELLED', 'CR-021: cối chưa huỷ ⇒ LOT_NOT_CANCELLED');
select public.cancel_lot(:'la');
select t.eq((select outstanding_vnd from public.v_lot_summary where lot_id = :'la'), -3600000::bigint, 'CR-021: huỷ cối đã trả ⇒ trả dư 3.600.000 (như cũ)');

select t.err(format('select public.refund_lot(%L, 0)', :'la'), 'INVALID_INPUT', 'CR-021: số tiền 0 ⇒ INVALID_INPUT');
select t.err(format('select public.refund_lot(%L, 3600001)', :'la'), 'REFUND_TOO_LARGE', 'CR-021: hoàn nhiều hơn đã chuyển ⇒ REFUND_TOO_LARGE');

-- Hoàn 1 phần rồi phần còn lại
select public.refund_lot(:'la', 1000000, :'d5'::date);
select t.eq((select paid_vnd || '/' || outstanding_vnd from public.v_lot_summary where lot_id = :'la'), '2600000/-2600000', 'CR-021: hoàn 1 phần ⇒ đã chuyển ròng giảm');
select t.eq((select amount_vnd || '/' || direction || '/' || entry_date from public.cash_entries where lot_id = :'la' and kind = 'intermediary_refund'),
            '1000000/in/' || :'d5', 'CR-021: sổ quỹ tự sinh tiền vào intermediary_refund (ngày hoàn)');
select t.eq((select balance_vnd from public.v_cash_balance), (:'cash0')::bigint + 1000000, 'CR-021: quỹ tăng đúng số hoàn');
select (public.refund_lot(:'la', 2600000))->>'paid_vnd' as left_ \gset
select t.eq(:'left_', '0', 'CR-021: hoàn hết ⇒ đã chuyển ròng 0');
select t.eq((select balance_vnd || '/' || total_refunded_vnd from public.v_intermediary_balance), '0/3600000', 'CR-021: nợ trung gian về 0, tổng hoàn 3.600.000');
select t.err(format('select public.refund_lot(%L, 1)', :'la'), 'REFUND_TOO_LARGE', 'CR-021: đã hoàn hết ⇒ không hoàn thêm');

-- Xoá tay 1 khoản hoàn (ghi nhầm) ⇒ bút toán quỹ mất theo
select id as rf1 from public.intermediary_txns where lot_id = :'la' and kind = 'refund' and amount_vnd = 1000000 \gset
delete from public.intermediary_txns where id = :'rf1';
select t.eq((select count(*)::int from public.cash_entries where txn_id = :'rf1'), 0, 'CR-021: xoá khoản hoàn ⇒ xoá bút toán quỹ');

-- Khôi phục cối ⇒ khoản hoàn bị xoá, phải trả tính lại
select public.revert_lot(:'la');
select t.eq((select count(*)::int from public.intermediary_txns where lot_id = :'la' and kind = 'refund'), 0, 'CR-021: khôi phục cối huỷ ⇒ bỏ khoản hoàn');
select t.eq((select outstanding_vnd from public.v_lot_summary where lot_id = :'la'), 0::bigint, 'CR-021: khôi phục ⇒ hết nợ như trước khi huỷ');

-- Client không tự chèn khoản 'refund' (chỉ qua RPC)
select t.err(format($q$insert into public.intermediary_txns (kind, amount_vnd, lot_id) values ('refund', 1, %L)$q$, :'la'), '42501', 'CR-021: client không chèn refund trực tiếp');
reset role;
