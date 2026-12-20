// CR-026 Nhắc gửi hàng: khi khách chốt, chọn giờ nhắc ⇒ app mở phím tắt iPhone "Nhắc gửi hàng" (x-callback) với chữ
// "yyyy-MM-dd HH:mm|Tiêu đề" ⇒ phím tắt tạo 1 Lời nhắc đúng giờ (điện thoại báo chuông; Kindle cũng thấy qua Nhắc việc).
// Không lưu gì vào database. Hướng dẫn tạo phím tắt: README của kindle-dashboard / chat.
import { useState } from 'react'
import { todayVn } from '../../ui/format.ts'

export type RemindWhen = 'none' | 'tonight' | 'tomorrow' | 'custom'
export const SHIP_REMIND_SHORTCUT = 'Nhắc gửi hàng'
const KEY = 'gs.shipRemind'   // nhớ lựa chọn lần trước trên máy này

const pad = (n: number) => String(n).padStart(2, '0')
const localStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`

/** Giờ nhắc theo lựa chọn; null = không nhắc / giờ không hợp lệ. Tối nay đã quá 20:00 ⇒ không chọn được (trả null). */
export function remindAt(when: RemindWhen, custom: string, now = new Date()): Date | null {
  if (when === 'none') return null
  if (when === 'tonight') { const d = new Date(now); d.setHours(20, 0, 0, 0); return d > now ? d : null }
  if (when === 'tomorrow') { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d }
  const d = custom ? new Date(custom) : null
  return d && !Number.isNaN(d.getTime()) && d > now ? d : null
}

/** Mở phím tắt "Nhắc gửi hàng"; xong quay lại trang `back` của app. */
export function openShipReminder(at: Date, title: string, back: string) {
  const text = `${localStr(at)}|${title.replace(/[|\n]/g, ' ').slice(0, 200)}`
  const q = new URLSearchParams({ name: SHIP_REMIND_SHORTCUT, input: 'text', text, 'x-success': back, 'x-cancel': back, 'x-error': back })
  window.location.href = `shortcuts://x-callback-url/run-shortcut?${q.toString().replace(/\+/g, '%20')}`
}

export function useShipRemind() {
  const [when, setWhenRaw] = useState<RemindWhen>(() => {
    try { const v = localStorage.getItem(KEY); return v === 'tonight' || v === 'tomorrow' || v === 'none' ? v : 'tomorrow' } catch { return 'tomorrow' }
  })
  const [custom, setCustom] = useState(`${todayVn()}T20:00`)
  const setWhen = (w: RemindWhen) => { setWhenRaw(w); try { localStorage.setItem(KEY, w) } catch { /* bỏ qua */ } }
  return { when, setWhen, custom, setCustom }
}

const LABEL: Record<RemindWhen, string> = { none: 'Không nhắc', tonight: 'Tối nay 20:00', tomorrow: 'Sáng mai 8:00', custom: 'Chọn giờ' }

export function ShipRemindPicker({ r, id = 'o-remind' }: { r: ReturnType<typeof useShipRemind>; id?: string }) {
  const tonightOk = remindAt('tonight', '') != null
  const opts: RemindWhen[] = ['tomorrow', ...(tonightOk ? ['tonight' as const] : []), 'custom', 'none']
  const at = remindAt(r.when, r.custom)
  return (
    <div className="f full">
      <span className="small muted" id={`${id}-l`}>Nhắc gửi hàng</span>
      <div className="chips" role="radiogroup" aria-labelledby={`${id}-l`} style={{ flexWrap: 'wrap' }}>
        {opts.map((w) => <button key={w} type="button" className="chip" role="radio" id={`${id}-${w}`} aria-checked={r.when === w} aria-pressed={r.when === w} onClick={() => r.setWhen(w)}>{LABEL[w]}</button>)}
      </div>
      {r.when === 'custom' && <input className="input" id={`${id}-at`} type="datetime-local" value={r.custom} onChange={(e) => r.setCustom(e.target.value)} />}
      <span className="hint">{r.when === 'none' ? 'Không tạo lời nhắc.'
        : at ? `Lưu xong mở phím tắt "${SHIP_REMIND_SHORTCUT}" ⇒ Lời nhắc iPhone lúc ${pad(at.getHours())}:${pad(at.getMinutes())} ${pad(at.getDate())}/${pad(at.getMonth() + 1)}.`
        : 'Chọn giờ trong tương lai.'}</span>
    </div>
  )
}
