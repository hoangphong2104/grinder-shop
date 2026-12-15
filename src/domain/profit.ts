/** CR-024 Chi tiết lãi tháng: tách lãi từng đơn (v_order_summary) thành các khoản cộng / trừ, cộng lại đúng bằng profit_vnd. Pure. */

export interface ProfitOrderInput {
  order_id: string
  status: string
  profit_date: string | null
  profit_vnd: number | null
  goods_vnd: number
  cost_vnd: number
  unit_count: number
  ship_fee_vnd: number
  ship_fee_payer: 'shop' | 'customer'
  fee_vnd: number
  return_ship_fee_vnd: number
  kept_vnd: number | null
}
export interface ExpenseInput { kind: string; entry_date: string; amount_vnd: number; expense_category: string | null }

/** Các khoản của 1 đơn. Đơn Hoàn hàng: không có tiền bán / giá nhập (cối về lại kho), chỉ có tiền shop giữ lại. */
export interface OrderProfitParts { goods: number; cost: number; kept: number; shipShop: number; returnShip: number; fee: number; profit: number }

export function orderProfitParts(o: ProfitOrderInput): OrderProfitParts {
  const returned = o.status === 'returned'
  const p = {
    goods: returned ? 0 : o.goods_vnd,
    cost: returned ? 0 : o.cost_vnd,
    kept: returned ? o.kept_vnd ?? 0 : 0,
    shipShop: o.ship_fee_payer === 'shop' ? o.ship_fee_vnd : 0,
    returnShip: returned ? o.return_ship_fee_vnd : 0,
    fee: o.fee_vnd,
  }
  return { ...p, profit: p.goods - p.cost + p.kept - p.shipShop - p.returnShip - p.fee }
}

export interface MonthProfitDetail<O extends ProfitOrderInput, E extends ExpenseInput> extends OrderProfitParts {
  orders: O[]; units: number; returnedCount: number
  expenses: E[]; expense: number; expenseByCategory: { category: string; amount: number }[]
  /** Lãi ròng = lãi bán cối − chi phí khác ghi ở Sổ quỹ trong tháng. */ net: number
}

/** Lãi tháng `ym` (YYYY-MM): đơn theo profit_date (ngày gửi / ngày hoàn), chi phí khác theo ngày ghi sổ. */
export function monthProfit<O extends ProfitOrderInput, E extends ExpenseInput>(orders: readonly O[], cash: readonly E[], ym: string): MonthProfitDetail<O, E> {
  const os = orders.filter((o) => o.profit_vnd != null && o.profit_date?.slice(0, 7) === ym)
    .sort((a, b) => b.profit_date!.localeCompare(a.profit_date!))
  const sum: OrderProfitParts = { goods: 0, cost: 0, kept: 0, shipShop: 0, returnShip: 0, fee: 0, profit: 0 }
  for (const o of os) {
    const p = orderProfitParts(o)
    for (const k of Object.keys(sum) as (keyof OrderProfitParts)[]) sum[k] += p[k]
  }
  const expenses = cash.filter((e) => e.kind === 'expense' && e.entry_date.slice(0, 7) === ym).sort((a, b) => b.entry_date.localeCompare(a.entry_date))
  const byCat = new Map<string, number>()
  for (const e of expenses) { const c = e.expense_category?.trim() || 'Chi phí khác'; byCat.set(c, (byCat.get(c) ?? 0) + e.amount_vnd) }
  const expense = expenses.reduce((a, e) => a + e.amount_vnd, 0)
  const sold = os.filter((o) => o.status !== 'returned')
  return {
    ...sum, orders: os, units: sold.reduce((a, o) => a + o.unit_count, 0), returnedCount: os.length - sold.length,
    expenses, expense, expenseByCategory: [...byCat].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    net: sum.profit - expense,
  }
}

/** Mọi tháng từ tháng đầu có lãi / chi phí tới tháng `now` (YYYY-MM), mới nhất trước; tháng không bán vẫn có dòng 0. */
export function allMonthProfits<O extends ProfitOrderInput, E extends ExpenseInput>(orders: readonly O[], cash: readonly E[], now: string): (MonthProfitDetail<O, E> & { ym: string })[] {
  const used = [
    ...orders.filter((o) => o.profit_vnd != null && o.profit_date).map((o) => o.profit_date!.slice(0, 7)),
    ...cash.filter((e) => e.kind === 'expense').map((e) => e.entry_date.slice(0, 7)),
  ]
  const first = used.reduce((a, b) => (b < a ? b : a), now)
  const last = used.reduce((a, b) => (b > a ? b : a), now)
  const out: (MonthProfitDetail<O, E> & { ym: string })[] = []
  let [y, m] = last.split('-').map(Number) as [number, number]
  for (let ym = last; ym >= first; ym = `${y}-${String(m).padStart(2, '0')}`) {
    out.push({ ym, ...monthProfit(orders, cash, ym) })
    if (--m === 0) { m = 12; y-- }
  }
  return out
}
