-- =============================================================================
-- Kho Cối — 019_delivery_cod_fee.sql: CR-022 — cách giao của đơn, phí COD chỉ khi nhận tiền COD, ghi hoàn cối huỷ cũ.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction.
--   * orders.delivery_method ('carrier' gửi vận chuyển / 'self' tự giao) - chọn lúc tạo đơn, client sửa được
--   * ship_order KHÔNG tự điền phí COD mặc định nữa (app hỏi phí khi ghi nhận tiền COD ⇒ set_order_fee)
--   * DỮ LIỆU: cối đã huỷ còn tiền đã chuyển trung gian ⇒ ghi 1 khoản trung gian hoàn (refund, ngày huỷ) - xoá được ở Sổ quỹ
-- Cài mới: 001_schema_v2.sql / setup-v2.sql đã gồm phần schema của CR-022 (DB mới không có dữ liệu cũ cần ghi bù).
-- =============================================================================
begin;

do $$
begin
  if to_regprocedure('public.refund_lot(uuid, bigint, date, text)') is null then
    raise exception 'Chưa chạy 018_lot_refund.sql — chạy theo deploy-order.txt trước rồi mới chạy 019.';
  end if;
end $$;

alter table public.orders add column if not exists delivery_method text not null default 'carrier' check (delivery_method in ('carrier','self'));
grant update (delivery_method) on public.orders to authenticated;

create or replace function public.ship_order(p_order_id uuid, p_tracking_no text default null,
                                             p_shipped_at date default null, p_expected_version int default null,
                                             p_cod_amount_vnd bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_uid();
  v_order public.orders%rowtype;
  v_not   jsonb;
begin
  if p_cod_amount_vnd < 0 then
    raise exception using errcode = 'P0001', message = 'INVALID_AMOUNT', detail = 'cod_amount_vnd';
  end if;
  select * into v_order from public.orders where id = p_order_id and user_id = v_uid for update;
  if not found then raise exception using errcode = 'P0001', message = 'ORDER_NOT_FOUND'; end if;
  if v_order.status <> 'confirmed' then
    raise exception using errcode = 'P0001', message = 'ORDER_NOT_CONFIRMED';
  end if;
  perform private.check_version(p_expected_version, v_order.version);
  v_not := private.order_unreceived_codes(p_order_id);
  if jsonb_array_length(v_not) > 0 then
    raise exception using errcode = 'P0001', message = 'UNIT_NOT_RECEIVED', detail = v_not::text;
  end if;

  update public.orders
     set status = 'shipped', shipped_at = coalesce(p_shipped_at, private.today_vn()),
         tracking_no = coalesce(nullif(btrim(p_tracking_no), ''), tracking_no),
         cod_amount_vnd = coalesce(p_cod_amount_vnd, cod_amount_vnd)
   where id = p_order_id;
  -- CR-022: không tự trừ phí COD lúc gửi nữa - app hỏi phí rút tiền COD khi ghi nhận tiền COD (set_order_fee)

  return jsonb_build_object('order_id', p_order_id, 'status', 'shipped',
                            'shipped_at', (select shipped_at from public.orders where id = p_order_id),
                            'cod_amount_vnd', (select cod_amount_vnd from public.orders where id = p_order_id),
                            'fee_vnd', (select fee_vnd from public.orders where id = p_order_id),
                            'version', (select version from public.orders where id = p_order_id));
end $$;

-- CR-022: ghi hoàn tiền cho cối đã huỷ còn tiền đã chuyển trung gian (huỷ trước khi có refund_lot) - 1 lần, chạy lại không đổi gì.
insert into public.intermediary_txns (user_id, txn_date, kind, amount_vnd, lot_id, note)
select l.user_id, coalesce(l.cancelled_at::date, private.today_vn()), 'refund', p.net, l.id, 'Trung gian hoàn tiền cối huỷ (ghi bù)'
  from public.lots l
  join lateral (select sum(case when x.kind = 'refund' then -x.amount_vnd else x.amount_vnd end) as net
                  from public.intermediary_txns x where x.lot_id = l.id and x.kind in ('transfer','refund')) p on true
 where l.status = 'cancelled' and p.net > 0;

commit;
notify pgrst, 'reload schema';
