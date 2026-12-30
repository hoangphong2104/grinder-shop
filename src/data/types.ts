// Kiểu dòng dữ liệu đọc từ Supabase - khớp supabase/v2/001_schema_v2.sql + 002_buying_fee.sql + 003_cod_return_condition.sql
// (bảng + view). CR-003: cột phí mua hộ chỉ có sau khi chạy 002 ⇒ đọc qua `?? 0` (DB chưa nâng cấp vẫn chạy, coi như 0%).
// CR-004 (003): COD, Hoàn hàng ('returned'), tình trạng chiếc, ngưỡng tuổi tồn - cột mới ở CUỐI bảng / view.
//   Áp 003 TRƯỚC khi chạy bản app dùng các cột này (CI tự áp theo supabase/v2/deploy-order.txt).
// CR-005 (005_cash_status_qr.sql): trạng thái lô mới, khoản Đã chuyển gắn lô (paid / outstanding), sổ quỹ cash_entries
//   (+ v_cash_balance, v_cash_monthly), settings VietQR, v_model_stock vốn đang về. Cột mới ở CUỐI.
/** CR-005: Kho TQ → Kho VN → Kho Lumi (= đã về kho shop, bán được); Huỷ. Mã cũ ordered / cn_shipping / at_forwarder / vn_shipping đã chuyển. */
export type LotStatusDb = 'cn_warehouse' | 'vn_warehouse' | 'received' | 'cancelled'
/** CR-004: 'returned' = Hoàn hàng (chỉ từ 'shipped', RPC return_order) - dòng đơn được nhả, chiếc về kho. */
export type OrderStatusDb = 'preorder' | 'confirmed' | 'shipped' | 'completed' | 'cancelled' | 'returned'
export type PaymentKindDb = 'deposit' | 'payment' | 'refund'
/** CR-004 hình thức thu: chuyển khoản (mặc định) / tiền mặt / COD (chỉ cho kind 'payment' - check DB). */
export type PaymentMethodDb = 'transfer' | 'cash' | 'cod'
/** CR-004 tình trạng chiếc: Mới (mặc định) / Như mới / Đã dùng / Có lỗi. */
export type UnitConditionDb = 'new' | 'like_new' | 'used' | 'defect'
/** CR-004 v_units.aging_level: ok ≤ aging_warn_days < warn ≤ aging_alert_days < alert. */
export type AgingLevelDb = 'ok' | 'warn' | 'alert'
export type TxnKindDb = 'payable' | 'transfer' | 'adjustment' | 'refund'
export type ShipPayerDb = 'customer' | 'shop'
/** CR-005 sổ quỹ: chiều tiền + loại bút toán (5 loại đầu tự sinh - chỉ đọc; 4 loại sau ghi tay). */
export type CashDirectionDb = 'in' | 'out'
export type CashKindDb = 'customer_payment' | 'customer_refund' | 'intermediary' | 'ship_shop' | 'return_ship'
  | 'expense' | 'capital_in' | 'capital_out' | 'adjustment' | 'local_ship' | 'order_fee' | 'intermediary_refund'

interface Row { id: string; user_id: string; created_at: string; updated_at: string; version: number }
export interface ModelRow extends Row { name: string; brand: string; image_path: string | null; aliases: string[]; code_prefix: string; default_list_price_vnd: number | null; low_stock_threshold: number; next_seq: number; is_active: boolean; sort_order: number }
export interface SellerRow extends Row { nickname: string; region: string | null; profile_url: string | null; reputation_note: string | null; is_avoided: boolean; is_hidden: boolean }
export interface LotRow extends Row { goofish_url: string | null; goofish_item_id: string | null; seller_id: string | null; screenshot_path: string | null; listing_title: string | null; ordered_at: string; exchange_rate: number; ship_fee_vnd: number | null; status: LotStatusDb; received_at: string | null; cancelled_at: string | null; note: string | null; /** CR-003 phí mua hộ % (0..100) */ buying_fee_pct: number
  /** CR-009 ship Kho VN → Lumi (shop trả ngay - vào giá nhập + sổ quỹ, không vào nợ trung gian); ship_fee_vnd = ship TQ→VN */ local_ship_vnd: number | null
  /** CR-030 loại tiền nhập: tệ (mặc định), Đài tệ, nhập thẳng giá ₫ (tỷ giá 1); units.price_cny là giá theo loại tiền này */ currency?: 'CNY' | 'TWD' | 'VND' }
export interface UnitRow extends Row { code: string; model_id: string; lot_id: string; price_cny: number; cost_vnd_auto: number; cost_vnd_override: number | null; list_price_vnd: number | null; serial_no: string | null; note: string | null; /** CR-004 (sửa qua update_unit / receive_lot p_units) */ condition: UnitConditionDb }
/** lot_id: payable luôn có; CR-005 transfer có thể gắn lô (client ghi / sửa được); adjustment luôn null. */
export interface TxnRow extends Row { txn_date: string; kind: TxnKindDb; amount_vnd: number; lot_id: string | null; note: string | null
  /** CR-013: khoản Đã chuyển là tất toán ship TQ → VN (settle_cn_ship) - báo cáo tách khỏi tiền cối */ is_cn_ship: boolean }
/**
 * CR-005 public.cash_entries. Client chỉ insert / update (entry_date, direction, amount_vnd, kind, expense_category, note) / delete
 * bút toán ghi tay (kind expense | capital_in | capital_out | adjustment, is_auto false); bút toán tự sinh (is_auto) chỉ đọc -
 * sửa / xoá ở nguồn (payment_id / txn_id / order_id).
 */
export interface CashEntryRow extends Row { entry_date: string; direction: CashDirectionDb; amount_vnd: number; kind: CashKindDb
  /** chỉ cho kind 'expense' */ expense_category: string | null; note: string | null
  payment_id: string | null; txn_id: string | null; order_id: string | null; lot_id: string | null; is_auto: boolean }
export interface CustomerRow extends Row { fb_name: string; fb_url: string | null; phone: string | null; address: string | null; note: string | null; is_hidden: boolean }
export interface OrderRow extends Row { customer_id: string; order_date: string; status: OrderStatusDb; tracking_no: string | null; ship_fee_vnd: number; ship_fee_payer: ShipPayerDb; shipped_at: string | null; completed_at: string | null; completion_forced: boolean; cancelled_at: string | null; note: string | null
  /** CR-004 COD hãng ship thu hộ (ship_order p_cod_amount_vnd / set_order_cod) */ cod_amount_vnd: number
  /** CR-004 Hoàn hàng (return_order) */ returned_at: string | null; return_ship_fee_vnd: number; keep_deposit: boolean; return_note: string | null
  /** CR-011 phí COD / phí khác shop chịu (set_order_fee; CR-022 hỏi khi ghi nhận tiền COD) */ fee_vnd: number
  /** CR-022 cách giao: gửi vận chuyển (có mã vận đơn) / tự giao (không cần) */ delivery_method?: 'carrier' | 'self' }
/** cancelled = dòng đã nhả chiếc (đơn huỷ hoặc Hoàn hàng). */
export interface OrderLineRow extends Row { order_id: string; line_no: number; unit_id: string; unit_price_vnd: number; cancelled: boolean }
export interface PaymentRow extends Row { order_id: string; paid_at: string; kind: PaymentKindDb; amount_vnd: number; note: string | null; /** CR-004, ghi trực tiếp được */ method: PaymentMethodDb }
/** CR-008 (007_warehouses.sql) danh bạ kho - client ghi trực tiếp (name, phone, address, note). */
export interface WarehouseRow extends Row { name: string; phone: string | null; address: string | null; note: string | null }
/** CR-014 (012_kindle.sql) Quầy cà phê - 1 dòng / user, client ghi trực tiếp; Kindle đọc qua kindle_snapshot. */
export interface CoffeeBarRow {
  user_id: string; bean_name: string | null; roaster: string | null; roast_date: string | null; bag_g: number | null; opened_at: string | null
  dose_g: number; yield_g: number; time_s: number; temp_c: number; grinder: string | null; grind_setting: string | null; note: string | null
  shots_per_day: number; rest_days: number; peak_days: number; updated_at: string; version: number
  /** CR-017 (015): gói đang pha - gói là gốc thông tin hạt; cột hạt ở trên chỉ là dự phòng khi chưa chọn gói */ bag_id: string | null
  /** CR-017 công thức Pour over / Phin (null = chưa đặt) */
  pour_dose_g: number | null; pour_water_g: number | null; pour_time_s: number | null; pour_temp_c: number | null
  phin_dose_g: number | null; phin_water_g: number | null; phin_time_s: number | null; phin_temp_c: number | null
}
/** CR-015 (013_coffee_log.sql) gói cà phê đã mua - mua bao lâu, mở / hết. */
export interface CoffeeBagRow extends Row { bean_name: string; roaster: string | null; roast_date: string | null; bought_at: string; bag_g: number | null; price_vnd: number | null; opened_at: string | null; finished_at: string | null; note: string | null
  /** CR-028 công thức riêng của gói (null ⇒ công thức chung coffee_bar) */
  dose_g?: number | null; yield_g?: number | null; time_s?: number | null; temp_c?: number | null
  pour_dose_g?: number | null; pour_water_g?: number | null; pour_time_s?: number | null; pour_temp_c?: number | null
  phin_dose_g?: number | null; phin_water_g?: number | null; phin_time_s?: number | null; phin_temp_c?: number | null }
/** CR-015 cối dùng ở quầy: unit_id = cối trong kho lấy ra dùng tạm (null = cối riêng); ended_at = ngày trả về kho / thôi dùng. */
export interface BarGrinderRow extends Row { unit_id: string | null; name: string; started_at: string; ended_at: string | null; note: string | null; /** CR-016 */ kind: GrinderKind }
export type GrinderKind = 'coi' | 'may'
/** CR-015 mức xay: số click / vòng của 1 cối cho 1 gói (bag_id) hoặc loại cà ghi tay (bean_name), kèm cách pha. */
export interface GrindSettingRow extends Row { grinder_id: string; bag_id: string | null; bean_name: string | null; setting: string; brew: string | null; note: string | null }
/** CR-014 kindle_app_state() */
export interface KindleState { configured: boolean; mode: 'thuong' | 'ban_hang'; monthly_profit_target_vnd: number | null; updated_at: string | null; /** CR-027 */ show_claude?: boolean; /** CR-029 */ show_recipe?: boolean }
export type NoteColor = 'default' | 'yellow' | 'green' | 'blue' | 'pink' | 'purple'
export interface NoteRow { id: string; user_id: string; body: string; is_pinned: boolean; created_at: string; updated_at: string; version: number ; /** 004: màu thẻ */ color: NoteColor }
export interface SettingsRow { user_id: string; ai_scan_enabled: boolean; ai_scan_monthly_cap: number; ai_confidence_threshold: number; default_ship_fee_payer: ShipPayerDb; /** CR-003 phí mua hộ mặc định % cho lô mới */ default_buying_fee_pct: number
  /** CR-004 ngưỡng tuổi tồn (cam > warn, đỏ > alert; warn < alert) + lô về trễ (ngày) - client sửa trực tiếp */
  aging_warn_days: number; aging_alert_days: number; lot_late_days: number
  updated_at: string; version: number ; /** CR-004 DON-S2: STK / ngân hàng cho tin xác nhận đơn */ bank_info: string | null
  /** CR-005 VietQR: mã BIN NAPAS 6 số / số TK (1..19 chữ số) / tên chủ TK (1..50) - null = chưa cài */
  bank_bin: string | null; bank_account_no: string | null; bank_account_name: string | null
  /** CR-011 phí COD mặc định (ship_order có COD tự điền vào đơn) */ default_cod_fee_vnd: number }

export type UnitStatusDb = 'incoming' | 'in_stock' | 'reserved' | 'sold' | 'cancelled'
/** v_units - 1 dòng / chiếc (CR-001 A5). */
export interface UnitViewRow { unit_id: string; code: string; serial_no: string | null; note: string | null; model_id: string; model_name: string; code_prefix: string; lot_id: string; lot_status: LotStatusDb; ordered_at: string; received_at: string | null; exchange_rate: number; lot_ship_fee_vnd: number | null; goofish_item_id: string | null; seller_id: string | null; price_cny: number; cost_vnd_auto: number; cost_vnd_override: number | null; cost_vnd: number; cost_is_overridden: boolean; cost_is_provisional: boolean; list_price_vnd: number | null; is_received: boolean; status: UnitStatusDb; holding_order_line_id: string | null; holding_order_id: string | null; holding_order_status: OrderStatusDb | null; holding_customer_id: string | null; holding_customer_name: string | null; order_unit_price_vnd: number | null; sold_price_vnd: number | null; sold_at: string | null; expected_profit_vnd: number | null; actual_profit_vnd: number | null; days_in_stock: number | null; created_at: string; updated_at: string; version: number
  /** CR-004 */ condition: UnitConditionDb
  /** CR-004: chỉ chiếc đã về kho chưa bán (in_stock / reserved đã về); khác ⇒ null */ aging_level: AgingLevelDb | null }
/** v_model_stock - đếm theo model (A9). */
export interface ModelStockRow { model_id: string; model_name: string; brand: string; code_prefix: string; is_active: boolean; sort_order: number; default_list_price_vnd: number | null; low_stock_threshold: number; in_stock_count: number; incoming_count: number; reserved_count: number; reserved_received_count: number; on_hand_count: number; sold_count: number; sellable_count: number; stock_value_vnd: number; is_low_stock: boolean
  /** CR-005: Σ giá nhập chiếc chưa về (Kho TQ / Kho VN, gồm chiếc đã giữ) */ incoming_value_vnd: number
  /** CR-005: = stock_value_vnd + incoming_value_vnd */ total_capital_vnd: number }
export interface LotSummaryRow { lot_id: string; status: LotStatusDb; ordered_at: string; received_at: string | null; exchange_rate: number; ship_fee_vnd: number | null; seller_id: string | null; seller_nickname: string | null; goofish_url: string | null; goofish_item_id: string | null; listing_title: string | null; screenshot_path: string | null; note: string | null; version: number; total_qty: number; total_cny: number; goods_vnd: number; ship_per_unit_vnd: number | null; payable_vnd: number; cost_is_provisional: boolean; total_cost_vnd: number; incoming_count: number; in_stock_count: number; reserved_count: number; sold_count: number; models: { model_id: string; model_name: string; qty: number }[]; /** CR-003 */ buying_fee_pct: number; /** CR-003 = round(Σ¥ × tỷ giá × %/100); goods_vnd chưa gồm phí */ buying_fee_vnd: number
  /** CR-004: lô chưa nhận / chưa huỷ, đặt quá settings.lot_late_days ngày */ is_lot_late: boolean
  /** CR-005: Σ khoản Đã chuyển gắn lô */ paid_vnd: number
  /** CR-005: payable_vnd − paid_vnd (âm = trả dư); > 0 ⇒ nút "Đã thanh toán" (RPC pay_lot) */ outstanding_vnd: number }
export interface OrderSummaryRow { order_id: string; customer_id: string; customer_name: string; status: OrderStatusDb; order_date: string; shipped_at: string | null; completed_at: string | null; completion_forced: boolean; cancelled_at: string | null; tracking_no: string | null; ship_fee_vnd: number; ship_fee_payer: ShipPayerDb; note: string | null; version: number; unit_count: number; unit_codes: string[]; all_units_received: boolean; goods_vnd: number; cost_vnd: number; ship_charged_vnd: number; paid_vnd: number
  /** đơn huỷ / Hoàn hàng ⇒ 0; âm = khách trả dư */ receivable_vnd: number
  /** huỷ: max(đã thu, 0); Hoàn hàng: max(đã thu − (keep_deposit ? Σ cọc : 0), 0) */ refund_due_vnd: number
  /** Đã gửi / Hoàn tất: Σ(giá chốt − giá nhập) − ship shop; Hoàn hàng: kept_vnd − ship shop − ship về; khác null */ profit_vnd: number | null
  /** CR-004 COD */ cod_amount_vnd: number; cod_received_vnd: number
  /** = max(min(cod_amount − cod_received, receivable), 0) cho Đã gửi / Hoàn tất / Hoàn hàng; khác 0 */ cod_pending_vnd: number
  /** Σ khoản cọc */ deposit_vnd: number
  /** CR-004 Hoàn hàng */ returned_at: string | null; return_ship_fee_vnd: number; keep_deposit: boolean; return_note: string | null
  /** tiền shop giữ của đơn Hoàn hàng (null đơn khác) */ kept_vnd: number | null
  /** ngày tính lãi: shipped_at (Đã gửi / Hoàn tất), returned_at (Hoàn hàng), null khác */ profit_date: string | null
  /** CR-011 phí COD / phí khác (đã trừ trong profit_vnd) */ fee_vnd: number }
export interface BalanceRow { total_payable_vnd: number; total_transferred_vnd: number; total_adjustment_vnd: number; balance_vnd: number }
/** CR-005 v_cash_balance - 1 dòng / người dùng; quỹ bắt đầu từ 0. */
export interface CashBalanceRow { total_in_vnd: number; total_out_vnd: number; balance_vnd: number; entry_count: number }
/** CR-005 v_cash_monthly - month = 'YYYY-MM-01'; ship_out = ship shop chịu + ship chiều về; adjustment_net có dấu. */
export interface CashMonthlyRow { month: string; in_vnd: number; out_vnd: number; net_vnd: number; customer_in_vnd: number; refund_out_vnd: number
  intermediary_out_vnd: number; ship_out_vnd: number; expense_out_vnd: number; capital_in_vnd: number; capital_out_vnd: number; adjustment_net_vnd: number }
export interface SuggestionsRow { last_exchange_rate: number | null; last_ship_fee_per_unit_vnd: number | null; /** CR-003 phí % lô gần nhất (tham khảo) */ last_buying_fee_pct?: number | null }

export interface DbData {
  models: ModelRow[]; units: UnitRow[]; sellers: SellerRow[]; lots: LotRow[]
  txns: TxnRow[]; customers: CustomerRow[]; orders: OrderRow[]; orderLines: OrderLineRow[]; payments: PaymentRow[]
  settings: SettingsRow | null; notes: NoteRow[]; unitView: UnitViewRow[]; modelStock: ModelStockRow[]; lotSummary: LotSummaryRow[]; orderSummary: OrderSummaryRow[]
  balance: BalanceRow; suggestions: SuggestionsRow
  /** CR-005 sổ quỹ (tuỳ chọn tới khi store.tsx tải: cash_entries, v_cash_balance, v_cash_monthly) */
  cashEntries?: CashEntryRow[]; cashBalance?: CashBalanceRow; cashMonthly?: CashMonthlyRow[]
  /** CR-008 danh bạ kho */
  warehouses?: WarehouseRow[]
  /** CR-014 Quầy cà phê (null = chưa nhập) */
  coffeeBar?: CoffeeBarRow | null
  /** CR-015 nhật ký quầy: gói cà phê, cối dùng ở quầy, mức xay */
  coffeeBags?: CoffeeBagRow[]; barGrinders?: BarGrinderRow[]; grindSettings?: GrindSettingRow[]
  /** Mã hiển thị L-001 / D-001 theo thứ tự tạo (DB không có cột mã). */
  lotCode: Record<string, string>; orderCode: Record<string, string>
}
