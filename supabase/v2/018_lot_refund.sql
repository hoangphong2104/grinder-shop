-- =============================================================================
-- Kho Cối — 018_lot_refund.sql: CR-021 — huỷ cối đã trả trung gian ⇒ ghi trung gian hoàn tiền.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction. Không đổi dữ liệu có sẵn.
--   * intermediary_txns.kind 'refund' (gắn cối) + cash_entries.kind 'intermediary_refund' (tiền vào, tự sinh)
--   * refund_lot(cối, số tiền, ngày, ghi chú)    chỉ cối đã Huỷ, ≤ số đã chuyển ròng của cối
--   * v_lot_summary.paid_vnd, v_intermediary_balance.balance_vnd trừ khoản hoàn (+ cột total_refunded_vnd)
--   * revert_lot Huỷ → Kho TQ xoá khoản hoàn; xoá tay khoản hoàn (policy itx_delete)
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-021.
-- =============================================================================
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'private' and table_name = 'kindle_config' and column_name = 'reminders') then
    raise exception 'Chưa chạy 017_reminders.sql — chạy theo deploy-order.txt trước rồi mới chạy 018.';
  end if;
end $$;

alter table public.intermediary_txns drop constraint if exists intermediary_txns_kind_check;
alter table public.intermediary_txns add constraint intermediary_txns_kind_check check (kind in ('payable','transfer','adjustment','refund'));
alter table public.intermediary_txns drop constraint if exists itx_lot_by_kind;
alter table public.intermediary_txns add constraint itx_lot_by_kind check (kind = 'transfer' or (kind in ('payable','refund')) = (lot_id is not null));

alter table public.cash_entries drop constraint if exists cash_entries_kind_check;
alter table public.cash_entries add constraint cash_entries_kind_check check (kind in ('customer_payment','customer_refund','intermediary','ship_shop','return_ship',
                                                  'expense','capital_in','capital_out','adjustment','local_ship','order_fee',
                                                  'intermediary_refund'));
alter table public.cash_entries drop constraint if exists cash_kind_direction;
alter table public.cash_entries add constraint cash_kind_direction check (
    (kind in ('customer_payment','capital_in','intermediary_refund') and direction = 'in')
    or (kind in ('customer_refund','intermediary','ship_shop','return_ship','expense','capital_out','local_ship','order_fee') and direction = 'out')
    or kind = 'adjustment');
alter table public.cash_entries drop constraint if exists cash_auto_kind;
alter table public.cash_entries add constraint cash_auto_kind check (is_auto = (kind in ('customer_payment','customer_refund','intermediary','ship_shop','return_ship','local_ship','order_fee',
                                                       'intermediary_refund')));
alter table public.cash_entries drop constraint if exists cash_auto_source;
alter table public.cash_entries add constraint cash_auto_source check (
    (kind not in ('customer_payment','customer_refund') or payment_id is not null)
    and (kind not in ('intermediary','intermediary_refund') or txn_id is not null)
    and (kind not in ('ship_shop','return_ship','order_fee') or order_id is not null)
    and (kind <> 'local_ship' or lot_id is not null));

drop policy if exists itx_delete on public.intermediary_txns;
create policy itx_delete on public.intermediary_txns for delete to authenticated
  using (user_id = (select auth.uid()) and kind in ('transfer','adjustment','refund'));   -- CR-021 xoá khoản hoàn tiền ghi nhầm

create or replace view public.v_lot_summary with (security_invoker = true) as
select l.id as lot_id, l.user_id, l.status, l.ordered_at, l.received_at, l.exchange_rate, l.ship_fee_vnd,
       l.seller_id, s.nickname as seller_nickname, l.goofish_url, l.goofish_item_id, l.listing_title,
       l.screenshot_path, l.note, l.version,
       agg.total_qty,
       agg.total_cny,
       round(agg.total_cny * l.exchange_rate)::bigint                         as goods_vnd,
       case when agg.total_qty > 0 and l.ship_fee_vnd is not null
            then round(l.ship_fee_vnd::numeric / agg.total_qty)::bigint end   as ship_per_unit_vnd,
       coalesce(t.amount_vnd, 0)                                              as payable_vnd,
       (l.ship_fee_vnd is null)                                               as cost_is_provisional,
       agg.total_cost_vnd,
       agg.incoming_count, agg.in_stock_count, agg.reserved_count, agg.sold_count,
       agg.models,
       l.buying_fee_pct,
       round(agg.total_cny * l.exchange_rate * (l.buying_fee_pct / 100))::bigint   as buying_fee_vnd,
       (l.status not in ('received','cancelled')
        and private.today_vn() - l.ordered_at > coalesce(st.lot_late_days, 21))    as is_lot_late,
       coalesce(pd.paid_vnd, 0)::bigint                                       as paid_vnd,
       (coalesce(t.amount_vnd, 0) - coalesce(pd.paid_vnd, 0))::bigint         as outstanding_vnd
from public.lots l
left join public.sellers s on s.id = l.seller_id
left join public.settings st on st.user_id = l.user_id
left join lateral (
  select count(*)::int                                          as total_qty,
         coalesce(sum(vu.price_cny), 0)::numeric(14,2)          as total_cny,
         coalesce(sum(vu.cost_vnd), 0)::bigint                  as total_cost_vnd,
         count(*) filter (where vu.status = 'incoming')::int    as incoming_count,
         count(*) filter (where vu.status = 'in_stock')::int    as in_stock_count,
         count(*) filter (where vu.status = 'reserved')::int    as reserved_count,
         count(*) filter (where vu.status = 'sold')::int        as sold_count,
         coalesce((select jsonb_agg(jsonb_build_object('model_id', g.model_id, 'model_name', g.model_name, 'qty', g.qty)
                                    order by g.model_name)
                     from (select model_id, model_name, count(*)::int as qty from public.v_units
                            where lot_id = l.id group by model_id, model_name) g), '[]'::jsonb) as models
  from public.v_units vu where vu.lot_id = l.id
) agg on true
left join public.intermediary_txns t on t.lot_id = l.id and t.kind = 'payable'
left join lateral (
  select sum(case when x.kind = 'refund' then -x.amount_vnd else x.amount_vnd end) as paid_vnd   -- CR-021 trừ tiền trung gian hoàn
    from public.intermediary_txns x where x.lot_id = l.id and x.kind in ('transfer','refund')
) pd on true;

create or replace view public.v_intermediary_balance with (security_invoker = true) as
select user_id,
       coalesce(sum(amount_vnd) filter (where kind = 'payable'), 0)::bigint    as total_payable_vnd,
       coalesce(sum(amount_vnd) filter (where kind = 'transfer'), 0)::bigint   as total_transferred_vnd,
       coalesce(sum(amount_vnd) filter (where kind = 'adjustment'), 0)::bigint as total_adjustment_vnd,
       (coalesce(sum(amount_vnd) filter (where kind = 'payable'), 0)
        - coalesce(sum(amount_vnd) filter (where kind = 'transfer'), 0)
        + coalesce(sum(amount_vnd) filter (where kind = 'refund'), 0)
        + coalesce(sum(amount_vnd) filter (where kind = 'adjustment'), 0))::bigint as balance_vnd,
       coalesce(sum(amount_vnd) filter (where kind = 'refund'), 0)::bigint     as total_refunded_vnd   -- CR-021
from public.intermediary_txns
group by user_id;

create or replace function private.cash_sync_txn(p_txn_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.intermediary_txns%rowtype;
begin
  select * into t from public.intermediary_txns where id = p_txn_id;
  if not found or t.kind not in ('transfer','refund') or t.amount_vnd <= 0 then
    delete from public.cash_entries where txn_id = p_txn_id;
    return;
  end if;
  insert into public.cash_entries as c (user_id, entry_date, direction, amount_vnd, kind, note, txn_id, lot_id, is_auto)
  values (t.user_id, t.txn_date, case when t.kind = 'refund' then 'in' else 'out' end, t.amount_vnd,   -- CR-021 hoàn tiền ⇒ tiền vào
          case when t.kind = 'refund' then 'intermediary_refund' else 'intermediary' end, t.note, t.id, t.lot_id, true)
  on conflict (txn_id) do update
     set user_id = excluded.user_id, entry_date = excluded.entry_date, amount_vnd = excluded.amount_vnd,
         note = excluded.note, lot_id = excluded.lot_id
   where (c.user_id, c.entry_date, c.amount_vnd, c.note, c.lot_id)
         is distinct from (excluded.user_id, excluded.entry_date, excluded.amount_vnd, excluded.note, excluded.lot_id);
end $$;

create or replace function private.cash_on_txn() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('transfer','refund') then
    perform private.cash_sync_txn(new.id);
  end if;
  return null;
end $$;

create or replace function public.revert_lot(p_lot_id uuid, p_expected_version int default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_uid();
  v_lot   public.lots%rowtype;
  v_to    text;
  v_sold  jsonb;
  v_back  jsonb := '[]'::jsonb;
  r       record;
begin
  select * into v_lot from public.lots where id = p_lot_id and user_id = v_uid for update;
  if not found then raise exception using errcode = 'P0001', message = 'LOT_NOT_FOUND'; end if;
  perform private.check_version(p_expected_version, v_lot.version);
  v_to := case v_lot.status when 'vn_warehouse' then 'cn_warehouse' when 'received' then 'vn_warehouse'
                            when 'cancelled' then 'cn_warehouse' end;
  if v_to is null then raise exception using errcode = 'P0001', message = 'NOTHING_TO_REVERT', detail = v_lot.status; end if;

  if v_lot.status = 'received' then
    select jsonb_agg(u.code order by u.code) into v_sold
      from public.units u join public.order_lines ol on ol.unit_id = u.id and not ol.cancelled
      join public.orders o on o.id = ol.order_id
     where u.lot_id = p_lot_id and o.status in ('shipped','completed');
    if v_sold is not null then
      raise exception using errcode = 'P0001', message = 'LOT_HAS_SOLD_UNITS', detail = v_sold::text;
    end if;
    for r in select o.id from public.orders o
              where o.user_id = v_uid and o.status = 'confirmed'
                and exists (select 1 from public.order_lines ol join public.units u on u.id = ol.unit_id
                             where ol.order_id = o.id and not ol.cancelled and u.lot_id = p_lot_id)
              order by o.id for update loop
      update public.orders set status = 'preorder' where id = r.id;
      v_back := v_back || to_jsonb(r.id);
    end loop;
    update public.lots set status = v_to, received_at = null where id = p_lot_id;
  elsif v_lot.status = 'cancelled' then
    update public.lots set status = v_to, cancelled_at = null where id = p_lot_id;
    perform private.recalc_lot(p_lot_id);                                     -- phải trả tính lại
    delete from public.intermediary_txns where lot_id = p_lot_id and kind = 'refund';   -- CR-021 khôi phục ⇒ bỏ khoản hoàn tiền
  else
    update public.lots set status = v_to where id = p_lot_id;
  end if;

  return jsonb_build_object('lot_id', p_lot_id, 'from', v_lot.status, 'status', v_to, 'reverted_order_ids', v_back,
                            'version', (select version from public.lots where id = p_lot_id));
end $$;

-- CR-021: huỷ cối đã trả trung gian ⇒ ghi trung gian hoàn tiền: refund_lot(cối, số tiền, ngày, ghi chú) → khoản 'refund'
-- (gắn cối, ≤ số đã chuyển ròng của cối) ⇒ nợ trung gian bớt "trả dư", sổ quỹ tự sinh bút toán vào 'intermediary_refund'.
-- Chỉ cối đã Huỷ; khôi phục cối (revert_lot Huỷ → Kho TQ) xoá khoản hoàn. Trung gian giữ tiền ⇒ không ghi (thành trả trước).
create or replace function public.refund_lot(p_lot_id uuid, p_amount_vnd bigint, p_paid_at date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_uid();
  v_lot  public.lots%rowtype;
  v_paid bigint;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v_lot from public.lots where id = p_lot_id and user_id = v_uid for update;
  if not found then raise exception using errcode = 'P0001', message = 'LOT_NOT_FOUND'; end if;
  if v_lot.status <> 'cancelled' then raise exception using errcode = 'P0001', message = 'LOT_NOT_CANCELLED'; end if;
  if p_amount_vnd is null or p_amount_vnd <= 0 then
    raise exception using errcode = 'P0001', message = 'INVALID_INPUT', detail = 'amount_vnd';
  end if;
  if length(v_note) > 1000 then raise exception using errcode = 'P0001', message = 'INVALID_INPUT', detail = 'note'; end if;
  select coalesce(sum(case when kind = 'refund' then -amount_vnd else amount_vnd end), 0) into v_paid
    from public.intermediary_txns where lot_id = p_lot_id and kind in ('transfer','refund');
  if p_amount_vnd > v_paid then
    raise exception using errcode = 'P0001', message = 'REFUND_TOO_LARGE', detail = v_paid::text;
  end if;
  insert into public.intermediary_txns (user_id, txn_date, kind, amount_vnd, lot_id, note)
  values (v_uid, coalesce(p_paid_at, private.today_vn()), 'refund', p_amount_vnd, p_lot_id, coalesce(v_note, 'Trung gian hoàn tiền cối huỷ'));
  return jsonb_build_object('lot_id', p_lot_id, 'refund_vnd', p_amount_vnd, 'paid_vnd', v_paid - p_amount_vnd);
end $$;
revoke execute on function public.refund_lot(uuid, bigint, date, text) from public, anon;
grant execute on function public.refund_lot(uuid, bigint, date, text) to authenticated;

commit;
notify pgrst, 'reload schema';
