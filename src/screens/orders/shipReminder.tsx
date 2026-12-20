// CR-026 Nhắc gửi hàng: khi khách chốt, chọn giờ nhắc ⇒ nút mở trang tạo sự kiện Google Calendar đã điền sẵn
// ("Gửi hàng D-0xx · khách · model", 30 phút, giờ Việt Nam) ⇒ bấm Lưu. Điện thoại báo theo thông báo mặc định của lịch;
// Kindle tự thấy trong Upcoming (đọc lịch Google). Không lưu gì vào database, không cần đăng nhập Google trong app.
import { useState } from 'react'
import { todayVn } from '../../ui/format.ts'

export type RemindWhen = 'none' | 'tonight' | 'tomorrow' | 'custom'
const KEY = 'gs.shipRemind'   // nhớ lựa chọn lần trước trên máy này

const pad = (n: number) => String(n).padStart(2, '0')
const gcal = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`
const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
export const remindText = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`

/** Giờ nhắc theo lựa chọn; null = không nhắc / giờ không hợp lệ. Tối nay đã quá 20:00 ⇒ null. */
export function remindAt(when: RemindWhen, custom: string, now = new Date()): Date | null {
  if (when === 'none') return null
  if (when === 'tonight') { const d = new Date(now); d.setHours(20, 0, 0, 0); return d > now ? d : null }
  if (when === 'tomorrow') { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d }
  const d = custom ? new Date(custom) : null
  return d && !Number.isNaN(d.getTime()) && d > now ? d : null
}

/** Link tạo sự kiện Google Calendar (30 phút, múi giờ Việt Nam), kèm link về trang đơn. */
export function gcalUrl(at: Date, title: string, orderUrl: string): string {
  const end = new Date(at.getTime() + 30 * 60_000)
  const q = new URLSearchParams({ action: 'TEMPLATE', text: title.slice(0, 200), dates: `${gcal(at)}/${gcal(end)}`,
    ctz: 'Asia/Ho_Chi_Minh', details: `Mang đi gửi. Đơn: ${orderUrl}` })
  return `https://calendar.google.com/calendar/render?${q.toString()}`
}

export function useShipRemind(preset?: Date | null) {
  const [when, setWhenRaw] = useState<RemindWhen>(() => {
    if (preset) {   // giờ vừa chọn ở form đơn ⇒ giữ đúng chip nếu trùng
      for (const w of ['tomorrow', 'tonight'] as const) if (remindAt(w, '')?.getTime() === preset.getTime()) return w
      return 'custom'
    }
    try { const v = localStorage.getItem(KEY); return v === 'tonight' || v === 'tomorrow' || v === 'none' ? v : 'tomorrow' } catch { return 'tomorrow' }
  })
  const [custom, setCustom] = useState(preset ? isoLocal(preset) : `${todayVn()}T20:00`)
  const setWhen = (w: RemindWhen) => { setWhenRaw(w); try { localStorage.setItem(KEY, w) } catch { /* bỏ qua */ } }
  return { when, setWhen, custom, setCustom }
}

const LABEL: Record<RemindWhen, string> = { none: 'Không nhắc', tonight: 'Tối nay 20:00', tomorrow: 'Sáng mai 8:00', custom: 'Chọn giờ' }

export function ShipRemindPicker({ r, id = 'o-remind', after }: { r: ReturnType<typeof useShipRemind>; id?: string; after?: boolean }) {
  const tonightOk = remindAt('tonight', '') != null
  const opts: RemindWhen[] = ['tomorrow', ...(tonightOk ? ['tonight' as const] : []), 'custom', ...(after ? [] : ['none' as const])]
  const at = remindAt(r.when, r.custom)
  return (
    <div className="f full">
      <span className="small muted" id={`${id}-l`}>Nhắc gửi hàng</span>
      <div className="chips" role="radiogroup" aria-labelledby={`${id}-l`} style={{ flexWrap: 'wrap' }}>
        {opts.map((w) => <button key={w} type="button" className="chip" role="radio" id={`${id}-${w}`} aria-checked={r.when === w} aria-pressed={r.when === w} onClick={() => r.setWhen(w)}>{LABEL[w]}</button>)}
      </div>
      {r.when === 'custom' && <input className="input" id={`${id}-at`} type="datetime-local" value={r.custom} onChange={(e) => r.setCustom(e.target.value)} />}
      <span className="hint">{r.when === 'none' ? 'Không tạo nhắc.'
        : at ? `${after ? 'Bấm nút dưới' : 'Lưu đơn xong bấm "Thêm vào Google Calendar"'} ⇒ sự kiện lúc ${remindText(at)}, bấm Lưu bên Google. Kindle cũng hiện việc này.`
        : 'Chọn giờ trong tương lai.'}</span>
    </div>
  )
}
