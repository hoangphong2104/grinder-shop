import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allMonthProfits, monthProfit, orderProfitParts, type ProfitOrderInput } from './profit.ts'

const order = (x: Partial<ProfitOrderInput>): ProfitOrderInput => ({
  order_id: 'o', status: 'completed', profit_date: '2026-12-05', profit_vnd: 0, goods_vnd: 0, cost_vnd: 0, unit_count: 1,
  ship_fee_vnd: 0, ship_fee_payer: 'customer', fee_vnd: 0, return_ship_fee_vnd: 0, kept_vnd: null, ...x,
})
const sold = order({ order_id: 'a', goods_vnd: 5_000_000, cost_vnd: 3_800_000, ship_fee_vnd: 40_000, ship_fee_payer: 'shop', fee_vnd: 20_000, profit_vnd: 1_140_000 })
const custShip = order({ order_id: 'b', profit_date: '2026-12-31', goods_vnd: 4_600_000, cost_vnd: 3_700_000, ship_fee_vnd: 30_000, profit_vnd: 900_000 })
const returned = order({ order_id: 'c', status: 'returned', goods_vnd: 6_800_000, cost_vnd: 4_000_000, kept_vnd: 500_000, ship_fee_vnd: 40_000, ship_fee_payer: 'shop', return_ship_fee_vnd: 35_000, fee_vnd: 5_500, profit_vnd: 419_500 })

test('CR-024: các khoản của đơn cộng lại đúng bằng profit_vnd (shop / khách trả ship, hoàn hàng)', () => {
  for (const o of [sold, custShip, returned]) assert.equal(orderProfitParts(o).profit, o.profit_vnd)
  assert.equal(orderProfitParts(custShip).shipShop, 0)
  assert.equal(orderProfitParts(returned).goods, 0)
})

test('CR-024: lãi tháng - đúng tháng, trừ chi phí khác ra lãi ròng, không trừ phí đơn 2 lần', () => {
  const cash = [
    { kind: 'expense', entry_date: '2026-12-01', amount_vnd: 100_000, expense_category: 'Đóng gói' },
    { kind: 'expense', entry_date: '2026-12-09', amount_vnd: 50_000, expense_category: 'Đóng gói' },
    { kind: 'expense', entry_date: '2026-12-10', amount_vnd: 200_000, expense_category: null },
    { kind: 'expense', entry_date: '2026-11-30', amount_vnd: 999_000, expense_category: null },
    { kind: 'order_fee', entry_date: '2026-12-05', amount_vnd: 20_000, expense_category: null },
    { kind: 'capital_out', entry_date: '2026-12-05', amount_vnd: 5_000_000, expense_category: null },
  ]
  const all = [sold, custShip, returned, order({ profit_date: '2026-11-30', goods_vnd: 1, profit_vnd: 1 }), order({ status: 'confirmed', profit_date: null, profit_vnd: null, goods_vnd: 9 })]
  const m = monthProfit(all, cash, '2026-12')
  assert.equal(m.profit, 1_140_000 + 900_000 + 419_500)
  assert.deepEqual([m.units, m.returnedCount, m.orders[0].order_id], [2, 1, 'b'])
  assert.equal(m.expense, 350_000)
  assert.deepEqual(m.expenseByCategory, [{ category: 'Chi phí khác', amount: 200_000 }, { category: 'Đóng gói', amount: 150_000 }])
  assert.equal(m.net, m.profit - 350_000)
})

test('CR-024: tháng không có gì ⇒ mọi số = 0', () => {
  const m = monthProfit([], [], '2026-12')
  assert.deepEqual([m.profit, m.net, m.orders.length], [0, 0, 0])
})

test('CR-025: tất cả tháng - mới nhất trước, qua năm, có tháng trống, tổng = tổng lãi mọi đơn', () => {
  const os = [sold, order({ profit_date: '2026-10-20', goods_vnd: 3_000_000, cost_vnd: 2_500_000, profit_vnd: 500_000 })]
  const cash = [{ kind: 'expense', entry_date: '2026-11-02', amount_vnd: 70_000, expense_category: null }]
  const ms = allMonthProfits(os, cash, '2027-01')
  assert.deepEqual(ms.map((x) => x.ym), ['2027-01', '2026-12', '2026-11', '2026-10'])
  assert.deepEqual(ms.map((x) => x.net), [0, 1_140_000, -70_000, 500_000])
  assert.deepEqual(allMonthProfits([], [], '2026-12').map((x) => x.ym), ['2026-12'])
})
