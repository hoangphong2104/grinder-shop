// CR-025 /lai = tổng hợp tất cả tháng (mỗi tháng 1 dòng + tổng), bấm 1 tháng ⇒ chi tiết.
// CR-024 Chi tiết lãi tháng (/lai?thang=YYYY-MM), cũng mở từ ô Lãi tháng ở Tổng quan: phép tính ra số lãi → lãi từng đơn → chi phí cụ thể.
// Số của đơn lấy từ v_order_summary (tách khoản ở domain/profit.ts); chi phí khác = khoản 'expense' ghi ở Sổ quỹ.
import type { ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useData } from '../data/store.tsx'
import type { DbData, OrderSummaryRow, UnitViewRow } from '../data/types.ts'
import { allMonthProfits, monthProfit, orderProfitParts } from '../domain/index.ts'
import { Shell } from '../ui/Shell.tsx'
import { Icon } from '../ui/icons.tsx'
import { dmy, pct, todayVn, tr, vnd } from '../ui/format.ts'
import { lotCur, priceRate } from './lots/common.tsx'
import { Row2, Tx, signed, signedVnd, useDesk } from './overview/common.tsx'

const addMonths = (ym: string, k: number) => {
  const [y, m] = ym.split('-').map(Number)
  const t = y * 12 + (m - 1) + k
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
const minus = (n: number) => (n > 0 ? `−${vnd(n)}` : vnd(0))
const tone = (n: number) => (n < 0 ? 'neg' : n > 0 ? 'pos' : '')

/** Chiếc cối của đơn kèm giá chốt (đơn Hoàn hàng: cối đã về lại kho, không tính). */
const unitsOf = (d: DbData, orderId: string) => d.orderLines.filter((l) => l.order_id === orderId)
  .sort((a, b) => a.line_no - b.line_no)
  .map((l) => ({ price: l.unit_price_vnd, u: d.unitView.find((u) => u.unit_id === l.unit_id) }))

/** Giá nhập 1 cối: ¥ × tỷ giá + phí mua hộ + ship TQ → VN + ship VN → Lumi (lô nhiều chiếc thì chia đều). */
function UnitCost({ d, u }: { d: DbData; u: UnitViewRow }) {
  if (u.cost_is_overridden) return <div className="formula">Giá nhập sửa tay</div>
  const lot = d.lots.find((l) => l.id === u.lot_id)
  const n = d.lotSummary.find((l) => l.lot_id === u.lot_id)?.total_qty || 1
  const fee = Number(lot?.buying_fee_pct ?? 0)
  const parts = [priceRate(lotCur(lot), Number(u.price_cny), Number(u.exchange_rate))]
  if (fee > 0) parts.push(`phí mua hộ ${pct(fee)}`)
  parts.push(lot?.ship_fee_vnd != null ? `ship TQ → VN ${vnd(Math.round(lot.ship_fee_vnd / n))}` : 'ship TQ → VN chưa nhập')
  if (lot?.local_ship_vnd) parts.push(`ship VN → Lumi ${vnd(Math.round(lot.local_ship_vnd / n))}`)
  return <div className="formula">= {parts.join(' + ')}</div>
}

function OrderProfit({ d, o }: { d: DbData; o: OrderSummaryRow }) {
  const p = orderProfitParts(o)
  const returned = o.status === 'returned'
  const units = unitsOf(d, o.order_id)
  const models = units.map((x) => x.u?.model_name).filter(Boolean).join(', ')
  return (
    <details className="pf-order">
      <summary>
        <span className="a"><b>{o.customer_name}</b><span className="muted small">{returned ? 'hoàn hàng' : 'gửi'} {dmy(o.profit_date)}, {models || d.orderCode[o.order_id]}</span></span>
        <b className={tone(p.profit)}>{signed(p.profit)}</b>
        <Icon name="chev" size={14} />
      </summary>
      <div className="calc">
        {returned
          ? <div className="ln"><span>Tiền shop giữ lại</span><span>{vnd(p.kept)}</span></div>
          : units.map((x, i) => (
            <div key={i} className="cb">
              <div className="ln"><span>Giá bán {x.u?.model_name}</span><span>{vnd(x.price)}</span></div>
              {x.u && <><div className="ln"><span>Giá nhập</span><span>{minus(x.u.cost_vnd)}</span></div><UnitCost d={d} u={x.u} /></>}
            </div>
          ))}
        {p.shipShop > 0 && <div className="ln"><span>Ship gửi khách, shop chịu</span><span>{minus(p.shipShop)}</span></div>}
        {p.returnShip > 0 && <div className="ln"><span>Ship chiều về</span><span>{minus(p.returnShip)}</span></div>}
        {p.fee > 0 && <div className="ln"><span>Phí rút tiền COD / phí khác</span><span>{minus(p.fee)}</span></div>}
        <div className="ln total"><span>Lãi đơn này</span><span className={tone(p.profit)}>{signedVnd(p.profit)}</span></div>
        <Link className="link-btn small" to={`/don/${o.order_id}`}>Mở đơn {d.orderCode[o.order_id]} <Icon name="chev" size={14} /></Link>
      </div>
    </details>
  )
}

const monthName = (ym: string) => `Tháng ${Number(ym.slice(5))}/${ym.slice(0, 4)}`

export default function ProfitDetail() {
  const [params] = useSearchParams()
  const now = todayVn().slice(0, 7)
  const raw = params.get('thang') ?? ''
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) && raw <= now ? <MonthDetail ym={raw} now={now} /> : <AllMonths now={now} />
}

/** CR-025 Tổng hợp tất cả tháng: máy tính = bảng, điện thoại = mỗi tháng 1 thẻ; thanh = lãi ròng so với tháng cao nhất. */
function AllMonths({ now }: { now: string }) {
  const d = useData()
  const desk = useDesk()
  const nav = useNavigate()
  const ms = allMonthProfits(d.orderSummary, d.cashEntries ?? [], now)
  const sum = (f: (m: (typeof ms)[number]) => number) => ms.reduce((a, m) => a + f(m), 0)
  const t = { units: sum((m) => m.units), goods: sum((m) => m.goods), profit: sum((m) => m.profit), expense: sum((m) => m.expense), net: sum((m) => m.net) }
  const selling = ms.filter((m) => m.orders.length > 0)
  const best = selling.length > 1 ? selling.reduce((a, m) => (m.net > a.net ? m : a)) : null
  const max = Math.max(1, ...ms.map((m) => Math.abs(m.net)))
  const bar = (n: number) => <span className="pf-track"><span className={n < 0 ? 'neg' : ''} style={{ width: `${n === 0 ? 0 : Math.max(2, (Math.abs(n) / max) * 100)}%` }} /></span>

  return (
    <Shell section="lai" title="Lãi các tháng">
      <div className="pf-total" id="pf-total">
        <span className="k">Tổng lãi ròng {ms.length} tháng</span>
        <span className={`v ${tone(t.net)}`}>{signedVnd(t.net)}</span>
        <span className="s">{selling.length > 0 ? `trung bình ${signed(Math.round(t.net / ms.length))}/tháng` : 'chưa có đơn nào gửi'}{best ? `, cao nhất tháng ${Number(best.ym.slice(5))} (${signed(best.net)})` : ''}</span>
      </div>
      {desk ? (
        <div className="tbl-wrap"><table className="tbl" id="pf-months">
          <thead><tr><th>Tháng</th><th className="r">Cối bán</th><th className="r">Doanh thu</th><th className="r">Lãi bán cối</th><th className="r">Chi phí khác</th><th className="r">Lãi ròng</th><th style={{ width: '22%' }} /></tr></thead>
          <tbody>
            {ms.map((m) => (
              <tr key={m.ym} data-act="go" onClick={() => nav(`/lai?thang=${m.ym}`)}>
                <td><Link className="cell-link" to={`/lai?thang=${m.ym}`} onClick={(e) => e.stopPropagation()}><b>{monthName(m.ym)}</b></Link></td>
                <td className="r">{m.units}</td><td className="r">{vnd(m.goods)}</td><td className="r">{signedVnd(m.profit)}</td><td className="r">{minus(m.expense)}</td>
                <td className="r"><b className={tone(m.net)}>{signedVnd(m.net)}</b></td><td>{bar(m.net)}</td>
              </tr>
            ))}
            <tr className="tot"><td>Tổng</td><td className="r">{t.units}</td><td className="r">{vnd(t.goods)}</td><td className="r">{signedVnd(t.profit)}</td><td className="r">{minus(t.expense)}</td><td className="r"><b className={tone(t.net)}>{signedVnd(t.net)}</b></td><td /></tr>
          </tbody>
        </table></div>
      ) : (
        <div className="pf-list" id="pf-months">
          {ms.map((m) => (
            <Link key={m.ym} className="pf-mrow" to={`/lai?thang=${m.ym}`}>
              <b>{monthName(m.ym)}</b><b className={tone(m.net)}>{signed(m.net)}</b><Icon name="chev" size={14} />
              {bar(m.net)}
              <span className="sub">{m.units} cối, doanh thu {tr(m.goods)}<br />lãi cối {signed(m.profit)}, chi phí khác {m.expense > 0 ? '−' : ''}{tr(m.expense)}</span>
            </Link>
          ))}
          <div className="pf-mrow"><b>Tổng</b><b className={tone(t.net)}>{signed(t.net)}</b><span />
            <span className="sub">{t.units} cối, doanh thu {tr(t.goods)}<br />lãi cối {signed(t.profit)}, chi phí khác {t.expense > 0 ? '−' : ''}{tr(t.expense)}</span></div>
        </div>
      )}
      <p className="hint" style={{ margin: 0 }}>Bấm vào tháng để xem cách tính, lãi từng đơn và từng khoản chi phí. Lãi ròng = lãi bán cối − chi phí khác ghi ở Sổ quỹ.</p>
    </Shell>
  )
}

function MonthDetail({ ym, now }: { ym: string; now: string }) {
  const d = useData()
  const [, setParams] = useSearchParams()
  const go = (x: string) => setParams({ thang: x }, { replace: true })
  const m = monthProfit(d.orderSummary, d.cashEntries ?? [], ym)
  const mNo = Number(ym.slice(5))

  // Chi phí cụ thể: khoản theo đơn (đã trừ trong lãi bán cối) + khoản ghi tay ở Sổ quỹ
  const orderCosts: { key: string; what: string; o: OrderSummaryRow; n: number }[] = m.orders.flatMap((o) => {
    const p = orderProfitParts(o)
    return ([['Ship gửi khách', p.shipShop], ['Ship chiều về', p.returnShip], ['Phí rút tiền COD / phí khác', p.fee]] as [string, number][])
      .filter(([, n]) => n > 0).map(([what, n]) => ({ key: `${o.order_id}-${what}`, what, o, n }))
  })
  const orderCostSum = m.shipShop + m.returnShip + m.fee
  const line = (t: ReactNode, v: string, sub?: string) => <><div className="ln"><span>{t}</span><span>{v}</span></div>{sub && <div className="formula">{sub}</div>}</>

  return (
    <Shell section="lai" title={`Lãi tháng ${mNo}`} back="/lai"
      actions={<Link className="link-btn small" id="pf-all" to="/lai">Các tháng</Link>}>
      <div className="pf-month">
        <button className="icon-btn" id="pf-prev" aria-label="Tháng trước" onClick={() => go(addMonths(ym, -1))}><Icon name="back" /></button>
        <b>{monthName(ym)}</b>
        <button className="icon-btn pf-next" id="pf-next" aria-label="Tháng sau" disabled={ym >= now} onClick={() => go(addMonths(ym, 1))}><Icon name="back" /></button>
      </div>
      <div className="cols">
        <div className="stack">
          <p className="section-title">Cách tính</p>
          <div className="calc" id="pf-calc">
            {line(`Tiền bán cối (${m.units} cối)`, vnd(m.goods))}
            {line('Giá nhập các cối đó', minus(m.cost))}
            {m.returnedCount > 0 && line(`Tiền giữ lại từ ${m.returnedCount} đơn hoàn`, vnd(m.kept))}
            {line('Ship gửi khách, shop chịu', minus(m.shipShop))}
            {m.returnShip > 0 && line('Ship chiều về', minus(m.returnShip))}
            {line('Phí rút tiền COD / phí khác', minus(m.fee))}
            <div className="ln total"><span>Lãi bán cối</span><span className={tone(m.profit)}>{signedVnd(m.profit)}</span></div>
            {line('Chi phí khác ghi ở Sổ quỹ', minus(m.expense), m.expenseByCategory.map((c) => `${c.category} ${vnd(c.amount)}`).join(', ') || undefined)}
            <div className="ln total" id="pf-net"><span>Lãi ròng</span><span className={tone(m.net)}>{signedVnd(m.net)}</span></div>
          </div>
          <p className="hint" style={{ margin: 0 }}>Đơn tính vào tháng gửi hàng (đơn hoàn: tháng hoàn), kể cả khi khách chưa trả đủ. Ship khách trả không tính vào lãi.</p>
        </div>
        <div className="stack">
          <p className="section-title">Lãi từng đơn <span className="muted">{m.orders.length}</span></p>
          {m.orders.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Chưa có đơn nào gửi trong tháng này.</p>
            : <div className="pf-list">{m.orders.map((o) => <OrderProfit key={o.order_id} d={d} o={o} />)}</div>}

          <p className="section-title">Chi phí trong tháng <span className="muted">{vnd(orderCostSum + m.expense)}</span></p>
          {orderCosts.length + m.expenses.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Chưa có chi phí nào.</p> : (
            <div className="ov-list" id="pf-costs">
              {m.expenses.map((e) => (
                <Row2 key={e.id} a={<span className="tx"><b>{e.expense_category || 'Chi phí khác'}</b></span>} b={minus(e.amount_vnd)}
                  c={<Tx>{dmy(e.entry_date)}{e.note ? `, ${e.note}` : ''}</Tx>} d="Sổ quỹ" />
              ))}
              {orderCosts.map((c) => (
                <Row2 key={c.key} to={`/don/${c.o.order_id}`} a={<span className="tx"><b>{c.what}</b></span>} b={minus(c.n)}
                  c={<Tx>{dmy(c.o.profit_date)}, {c.o.customer_name}</Tx>} d={d.orderCode[c.o.order_id]} />
              ))}
            </div>
          )}
          <Link className="link-btn small" to="/congno">Ghi / sửa chi phí khác ở Sổ quỹ <Icon name="chev" size={14} /></Link>
        </div>
      </div>
    </Shell>
  )
}
