/**
 * Grinder Shop - domain types after CR-001 (per-unit tracking, no weighted average, no colour variants).
 * Sources: 1.5-change-control/draft/CR_001_quan-ly-tung-chiec.md (D1–D4, A1–A11, §3) and the rules still
 * in force from 1.0-requirements/approved/data-and-rules-v1.md (BR-02, BR-03, BR-10..BR-14, §6).
 * Pure data shapes only: no I/O, no runtime dependencies.
 *
 * Status / kind codes are the DB codes (English) so DB rows map 1:1; Vietnamese labels are in the *_LABEL maps.
 *
 * Money conventions:
 *  - `Vnd` amounts are whole đồng (integers).
 *  - `Cny` amounts are yuan (may have decimals, e.g. ¥1.010 or ¥99,5).
 *  - Dates are ISO strings `YYYY-MM-DD` (a full ISO timestamp is accepted where noted; only the date part is used).
 */

export type Vnd = number;
export type Cny = number;
export type IsoDate = string;

/* ---------- Statuses & kinds (DB codes) ---------- */

/**
 * Lô nhập (CR-005): cn_warehouse (Kho TQ) → vn_warehouse (Kho VN) → received (Kho Lumi = đã về kho shop, bán được);
 * cancelled before received. Old codes ordered / cn_shipping / at_forwarder were merged into cn_warehouse, vn_shipping
 * into vn_warehouse (DB migration 005).
 */
export type LotStatus = 'cn_warehouse' | 'vn_warehouse' | 'received' | 'cancelled';

/** CR-005: forward flow of an open lot (receive = `received`). */
export const LOT_FLOW: readonly LotStatus[] = ['cn_warehouse', 'vn_warehouse', 'received'];

/**
 * Đơn bán: preorder / confirmed → shipped → completed; cancelled before shipped;
 * returned (CR-004 "Hoàn hàng": khách bom / chuyển hoàn) only from shipped - its units go back to stock.
 */
export type OrderStatus = 'preorder' | 'confirmed' | 'shipped' | 'completed' | 'cancelled' | 'returned';

/** Trạng thái chiếc (A5) - derived, never entered. */
export type UnitStatus = 'incoming' | 'in_stock' | 'reserved' | 'sold' | 'cancelled';

/** Thu tiền khách: cọc / thanh toán / hoàn tiền (refund counts negative). `amount` is always positive. */
export type PaymentKind = 'deposit' | 'payment' | 'refund';

/** CR-004 DON-S1 - hình thức thu: chuyển khoản (mặc định) / tiền mặt / COD (hãng ship chuyển về; chỉ cho `payment`). */
export type PaymentMethod = 'transfer' | 'cash' | 'cod';

/** CR-004 KHO-S3 - tình trạng từng chiếc (mặc định `new`). */
export type UnitCondition = 'new' | 'like_new' | 'used' | 'defect';

/** CR-004 KHO-S1 - mức tuổi tồn của chiếc đã về kho chưa bán: ≤ warn ngày `ok`, > warn `warn` (cam), > alert `alert` (đỏ). */
export type AgingLevel = 'ok' | 'warn' | 'alert';

/** Ngưỡng tuổi tồn (Cài đặt, DB settings.aging_warn_days / aging_alert_days). */
export interface AgingThresholds {
  warnDays: number;
  alertDays: number;
}
/** Mặc định của Chủ dự án (2026-10-23): tồn lâu 30 / 60 ngày, lô về trễ 21 ngày. */
export const DEFAULT_AGING: Readonly<AgingThresholds> = { warnDays: 30, alertDays: 60 };
export const DEFAULT_LOT_LATE_DAYS = 21;

/** Hand-entered intermediary transactions. The per-lot "payable" is derived from the lot (BR-12 / A4). */
export type TransferKind = 'transfer' | 'adjustment';

/** Who bears the domestic (VN) shipping fee of an order (Q-002). */
export type ShipPayer = 'customer' | 'shop';

export const LOT_STATUS_LABEL: Readonly<Record<LotStatus, string>> = {
  cn_warehouse: 'Kho TQ',
  vn_warehouse: 'Kho VN',
  received: 'Kho Lumi',
  cancelled: 'Huỷ',
};

export const ORDER_STATUS_LABEL: Readonly<Record<OrderStatus, string>> = {
  preorder: 'Đặt trước',
  confirmed: 'Đã chốt',
  shipped: 'Vận chuyển tới khách',
  completed: 'Đã giao',
  cancelled: 'Huỷ',
  returned: 'Hoàn hàng',
};

export const UNIT_STATUS_LABEL: Readonly<Record<UnitStatus, string>> = {
  incoming: 'Đang về',
  in_stock: 'Kho Lumi',
  reserved: 'Đã giữ',
  sold: 'Đã bán',
  cancelled: 'Huỷ',
};

export const PAYMENT_KIND_LABEL: Readonly<Record<PaymentKind, string>> = {
  deposit: 'Cọc',
  payment: 'Thanh toán',
  refund: 'Hoàn tiền',
};

export const PAYMENT_METHOD_LABEL: Readonly<Record<PaymentMethod, string>> = {
  transfer: 'Chuyển khoản',
  cash: 'Tiền mặt',
  cod: 'COD',
};

export const UNIT_CONDITION_LABEL: Readonly<Record<UnitCondition, string>> = {
  new: 'Mới',
  like_new: 'Như mới',
  used: 'Đã dùng',
  defect: 'Có lỗi',
};

export const TRANSFER_KIND_LABEL: Readonly<Record<TransferKind, string>> = {
  transfer: 'Đã chuyển',
  adjustment: 'Điều chỉnh',
};

export const SHIP_PAYER_LABEL: Readonly<Record<ShipPayer, string>> = {
  customer: 'Khách trả',
  shop: 'Shop chịu',
};

/* ---------- Data objects (only the fields the domain core needs are required) ---------- */

/** DO_001 Model (A1): colour variants are gone; the model carries the code prefix, default price, threshold. */
export interface Model {
  id: string;
  name: string;
  /** Tiền tố mã chiếc, e.g. `ZP6` (D1). */
  codePrefix: string;
  /** Giá bán mặc định ₫ - prefilled as the list price of new units (A1). */
  defaultListPrice: Vnd | null;
  /** Ngưỡng sắp hết (A9). */
  lowStockThreshold: number;
  /** Next code number to assign (DB `models.next_seq`); used only to preview new codes. Default 1. */
  nextSeq?: number;
}

/** DO_004 Lô nhập. */
export interface Lot {
  id: string;
  code?: string;
  /** Ngày đặt - dates the lot's "Phải trả" in the intermediary ledger. */
  orderedAt?: IsoDate;
  /** Tỷ giá ₫ per ¥ (entered per lot, BR-03). */
  rate: number;
  /** Phí ship Kho TQ → Kho VN of the whole lot, ₫ (in the intermediary payable). Null until settled - CR-009: settled
   *  later for many grinders at once (settle_cn_ship), no longer required to receive; while null the cost is provisional. */
  shipFee: Vnd | null;
  /** CR-009 ship Kho VN → Lumi, ₫ - paid by the shop right away: in the unit cost and the cash book ('local_ship'),
   *  NOT in the intermediary payable. Missing / null = 0. */
  localShip?: Vnd | null;
  /**
   * Phí mua hộ % (CR-003) on the goods value, 0..100 (2 decimals, e.g. 2,5). Missing = 0.
   * Defaults from settings for a new lot; locked after the lot is received (like the rate, Q-014 / A10).
   */
  buyingFeePct?: number;
  status: LotStatus;
  /** Ngày nhận (date or timestamp). Null until received. */
  receivedAt: IsoDate | null;
}

/** Unit - one physical grinder (replaces lot lines + variants, CR §3). */
export interface Unit {
  id: string;
  /** App-assigned code, e.g. `ZP6-001` (D1), unique per user, never reused. */
  code: string;
  modelId: string;
  lotId: string;
  /** Giá nhập ¥ of this unit. */
  priceCny: Cny;
  /** Giá nhập ₫ entered by hand; null = use the automatic cost (D2). */
  costOverride: Vnd | null;
  /** Giá bán dự kiến ₫ (D3). */
  listPrice: Vnd | null;
  serialNo?: string | null;
  note?: string | null;
  /** CR-004 tình trạng; missing = `new`. */
  condition?: UnitCondition;
}

/** DO_009 Dòng đơn - exactly one unit per line (A6). */
export interface OrderLine {
  unitId: string;
  /** Giá chốt ₫ of this unit (D3). */
  price: Vnd;
}

/** DO_010 Thu tiền khách. `amount` is always positive; `refund` is subtracted. */
export interface Payment {
  kind: PaymentKind;
  amount: Vnd;
  date?: IsoDate;
  /** CR-004 hình thức thu; missing = `transfer`. */
  method?: PaymentMethod;
}

/** DO_008 Đơn bán. */
export interface Order {
  id: string;
  /** Display code, e.g. `D-005` (used in messages such as "Đã giữ cho D-005"). */
  code?: string;
  orderDate?: IsoDate;
  status: OrderStatus;
  /** Ngày gửi - profit is reported in the month of this date. */
  shippedAt?: IsoDate | null;
  /** Phí ship VN, ₫. */
  shipFee: Vnd;
  shipPayer: ShipPayer;
  lines: OrderLine[];
  payments: Payment[];
  /** CR-004 DON-S1 - tiền hãng ship thu hộ (COD), set when shipping. Missing = 0. */
  codAmount?: Vnd;
  /** CR-004 DON-S3 - ngày hoàn hàng (status `returned`); profit of a returned order is reported in this month. */
  returnedAt?: IsoDate | null;
  /** CR-004 - phí ship chiều về (₫), borne by the shop. Missing = 0. */
  returnShipFee?: Vnd;
  /** CR-004 - on return: true = shop keeps the deposits (Σ `deposit`), false = everything paid is refunded. */
  keepDeposit?: boolean;
  /** CR-011 - phí COD / phí khác shop chịu (₫): trừ lãi; cash entry 'order_fee' once shipped. Missing = 0. */
  fee?: Vnd;
}

/**
 * DO_006 hand-entered intermediary transaction.
 *  - `transfer`: money sent to the intermediary, `amount` > 0, reduces the debt.
 *  - `adjustment`: signed; positive increases the debt, negative decreases it.
 */
export interface Transfer {
  id?: string;
  date?: IsoDate;
  kind: TransferKind;
  amount: Vnd;
  note?: string;
  /** CR-005: a `transfer` may name the lot it pays (Đã thanh toán lô); null / missing = general transfer. */
  lotId?: string | null;
}

/* ---------- CR-005 Sổ quỹ (cash book) ---------- */

/** Chiều tiền: vào / ra quỹ. */
export type CashDirection = 'in' | 'out';

/**
 * Loại bút toán sổ quỹ (DB `cash_entries.kind`). Tự sinh (từ nguồn, không sửa tay): customer_payment (cọc / thanh toán
 * khách - vào), customer_refund (hoàn tiền khách - ra), intermediary (trả trung gian - ra), ship_shop (ship cho khách, shop
 * chịu - ra), return_ship (ship chiều về khi hoàn hàng - ra). Ghi tay: expense (chi phí khác, có loại), capital_in (nạp vốn),
 * capital_out (rút vốn), adjustment (điều chỉnh, vào hoặc ra).
 */
export type CashKind =
  | 'customer_payment'
  | 'customer_refund'
  | 'intermediary'
  | 'ship_shop'
  | 'return_ship'
  | 'expense'
  | 'capital_in'
  | 'capital_out'
  | 'adjustment'
  | 'local_ship'
  | 'order_fee'
  | 'intermediary_refund';

export const AUTO_CASH_KINDS: readonly CashKind[] = ['customer_payment', 'customer_refund', 'intermediary', 'ship_shop', 'return_ship', 'local_ship', 'order_fee', 'intermediary_refund'];
export const MANUAL_CASH_KINDS: readonly CashKind[] = ['expense', 'capital_in', 'capital_out', 'adjustment'];

export const CASH_KIND_LABEL: Readonly<Record<CashKind, string>> = {
  customer_payment: 'Thu khách',
  customer_refund: 'Hoàn tiền khách',
  intermediary: 'Trả trung gian',
  ship_shop: 'Ship cho khách (shop chịu)',
  return_ship: 'Ship chiều về',
  expense: 'Chi phí khác',
  capital_in: 'Nạp vốn',
  capital_out: 'Rút vốn',
  adjustment: 'Điều chỉnh',
  local_ship: 'Ship kho VN → Lumi',
  order_fee: 'Phí rút tiền COD / phí đơn',
  intermediary_refund: 'Trung gian hoàn tiền',
};

/** One cash-book line. `amount` > 0; the direction gives the sign. */
export interface CashEntry {
  id?: string;
  date?: IsoDate | null;
  direction: CashDirection;
  kind: CashKind;
  amount: Vnd;
  /** Loại chi phí (only for `expense`), e.g. "Đóng gói". */
  expenseCategory?: string | null;
  note?: string | null;
  /** Source links of auto entries. */
  orderId?: string | null;
  lotId?: string | null;
  isAuto?: boolean;
}

/* ---------- Results / rule errors ---------- */

export type RuleErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_TRANSITION'
  | 'SHIP_FEE_REQUIRED'
  | 'UNIT_UNAVAILABLE'
  | 'NOT_RECEIVED'
  | 'LOT_LOCKED'
  | 'OUTSTANDING_DUE'
  | 'LOT_ALREADY_PAID';

export interface RuleError {
  code: RuleErrorCode;
  /** Rule ID from the approved spec or the CR, e.g. 'BR-02', 'A6'. */
  rule: string;
  /** Vietnamese, user-facing. */
  message: string;
  field?: string;
  lotId?: string;
  orderId?: string;
  unitId?: string;
  /** The other order involved in a conflict (unit already held / sold). */
  conflictOrderId?: string;
  /** Amount involved (e.g. the outstanding due for OUTSTANDING_DUE). */
  amount?: Vnd;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: RuleError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T = never>(error: RuleError): Result<T> => ({ ok: false, error });
