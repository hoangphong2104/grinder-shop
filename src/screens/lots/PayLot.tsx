// CR-005 ý 1, 5: nút "Đã thanh toán" một chạm cho lô - RPC pay_lot ghi 1 khoản Đã chuyển = phần còn nợ của lô
// (trigger DB ghi tiền ra sổ quỹ). Sai thì sửa / xoá khoản đó ở Sổ quỹ → Công nợ trung gian.
import { useState } from 'react'
import { useData, useStore } from '../../data/store.tsx'
import { Sheet, useToast } from '../../ui/feedback.tsx'
import { parseNum, todayVn, tr, vnd } from '../../ui/format.ts'
import { MoneyInput } from '../../ui/MoneyInput.tsx'
import { lotName } from '../overview/common.tsx'

export function PayLotButton({ lotId, className, id, label }: { lotId: string; className?: string; id?: string; label?: string }) {
  const d = useData()
  const { rpc } = useStore()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const s = d.lotSummary.find((x) => x.lot_id === lotId)
  const due = s?.outstanding_vnd ?? 0
  if (!s || s.status === 'cancelled' || due <= 0) return null
  // Đã trả tiền hàng, còn nợ = đúng phí ship ⇒ "Đã thanh toán ship"
  const shipOnly = s.paid_vnd > 0 && s.ship_fee_vnd != null && due === s.ship_fee_vnd
  async function pay() {
    setBusy(true)
    try {
      await rpc('pay_lot', { p_lot_id: lotId, p_paid_at: todayVn(), p_note: shipOnly ? 'Trả phí ship' : null })
      toast(`Đã ghi trả ${lotName(d, lotId)}: ${tr(due)}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button type="button" className={className ?? 'btn btn-ghost btn-sm'} id={id} disabled={busy} onClick={(e) => { e.stopPropagation(); e.preventDefault(); void pay() }}>
      {busy ? <><span className="spin" /> Đang ghi…</> : label ?? (shipOnly ? 'Đã thanh toán ship' : 'Đã thanh toán')}
    </button>
  )
}

/** CR-021: cối đã huỷ mà vẫn còn tiền đã chuyển trung gian (chưa ghi hoàn) ⇒ số tiền đó; 0 = không có. */
export function refundableOf(d: ReturnType<typeof useData>, lotId: string): number {
  const s = d.lotSummary.find((x) => x.lot_id === lotId)
  return s && s.status === 'cancelled' && s.paid_vnd > 0 ? s.paid_vnd : 0
}

/** CR-021: nút "Trung gian đã hoàn tiền" cho cối đã huỷ còn tiền đã chuyển ⇒ sheet nhập số tiền + ngày ⇒ RPC refund_lot
 *  (tiền vào Sổ quỹ, bớt "trả dư" trung gian). Ghi nhầm thì xoá ở Sổ quỹ → Công nợ trung gian. */
export function RefundLotButton({ lotId, className, id }: { lotId: string; className?: string; id?: string }) {
  const d = useData()
  const [open, setOpen] = useState(false)
  const paid = refundableOf(d, lotId)
  if (paid <= 0) return null
  return (
    <>
      <button type="button" className={className ?? 'btn btn-ghost btn-sm'} id={id} onClick={(e) => { e.stopPropagation(); e.preventDefault(); setOpen(true) }}>
        Trung gian đã hoàn tiền
      </button>
      {open && <RefundSheet lotId={lotId} onClose={() => setOpen(false)} />}
    </>
  )
}

export function RefundSheet({ lotId, onClose }: { lotId: string; onClose: () => void }) {
  const d = useData()
  const { rpc } = useStore()
  const toast = useToast()
  const paid = refundableOf(d, lotId)
  const [amount, setAmount] = useState(String(paid))
  const [date, setDate] = useState(todayVn())
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const val = parseNum(amount)
  async function save() {
    if (val == null || val <= 0) { setErr('Nhập số tiền trung gian đã hoàn.'); return }
    if (val > paid) { setErr(`Tối đa ${vnd(paid)} (số đã chuyển cho cối này).`); return }
    setErr(null); setBusy(true)
    try {
      await rpc('refund_lot', { p_lot_id: lotId, p_amount_vnd: val, p_paid_at: date, p_note: null })
      toast(`Đã ghi trung gian hoàn ${tr(val)} - ${lotName(d, lotId)}`)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e)); setBusy(false)
    }
  }
  return (
    <Sheet title="Trung gian hoàn tiền" onClose={onClose} closeLabel="Huỷ"
      footer={<button className="btn btn-primary btn-block" id="refund-ok" disabled={busy} onClick={save}>{busy ? <><span className="spin" /> Đang lưu…</> : 'Xác nhận'}</button>}>
      <div className="two">
        <label className="f">Số tiền hoàn (₫)<MoneyInput className="input money" id="refund-amount" value={amount} onValue={setAmount} /></label>
        <label className="f">Ngày nhận<input className="input" id="refund-date" type="date" max={todayVn()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <p className="hint">{lotName(d, lotId)} đã huỷ, đã chuyển trung gian {vnd(paid)}. Ghi hoàn ⇒ tiền vào Sổ quỹ, bớt "trả dư" trung gian. Trung gian giữ tiền để trừ lần mua sau thì không cần ghi.</p>
      {err && <p className="err-text" role="alert">{err}</p>}
    </Sheet>
  )
}
