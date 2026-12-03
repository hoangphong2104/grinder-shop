// CR-014 Quầy cà phê: hạt đang dùng + công thức espresso (CR-016: cối / máy xay là dữ liệu gốc - Đang pha chọn cối, cỡ xay theo loại hạt) (Kindle ở quầy hiện lại), và cài đặt Kindle (token, chế độ, mục tiêu).
// Bảng coffee_bar ghi trực tiếp (grant theo cột, RLS); sửa kèm điều kiện version để bắt sửa đồng thời 2 máy.
// Token Kindle: DB chỉ lưu sha256 ⇒ token gốc chỉ hiện 1 lần ngay sau khi tạo / đổi.
import { useCallback, useEffect, useState } from 'react'
import { useData, useStore } from '../data/store.tsx'
import { errorMessage } from '../data/errors.ts'
import type { CoffeeBarRow, KindleState } from '../data/types.ts'
import { BEAN_STAGE_LABEL, beanAge, shotsLeft } from '../domain/index.ts'
import { supabase } from '../lib/supabase.ts'
import { useToast } from '../ui/feedback.tsx'
import { dmy, parseNum, todayVn, vnd } from '../ui/format.ts'
import { MoneyInput } from '../ui/MoneyInput.tsx'
import { Shell } from '../ui/Shell.tsx'
import { CONFLICT_MSG, useDesk, writeError } from './overview/common.tsx'
import { BagsSection, GrindersSection, KIND_LABEL, activeGrinders, findSettings } from './coffee/CoffeeLog.tsx'
import '../styles/orders.css'

type Form = Record<'bean_name' | 'roaster' | 'roast_date' | 'bag_g' | 'opened_at' | 'dose_g' | 'yield_g' | 'time_s' | 'temp_c'
  | 'grinder' | 'grind_setting' | 'note' | 'shots_per_day' | 'rest_days' | 'peak_days', string>

const num = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))
const toForm = (c: CoffeeBarRow | null | undefined): Form => ({
  bean_name: c?.bean_name ?? '', roaster: c?.roaster ?? '', roast_date: c?.roast_date ?? '', bag_g: num(c?.bag_g),
  opened_at: c?.opened_at ?? '', dose_g: num(c?.dose_g ?? 18), yield_g: num(c?.yield_g ?? 36), time_s: num(c?.time_s ?? 28),
  temp_c: num(c?.temp_c ?? 93), grinder: c?.grinder ?? '', grind_setting: c?.grind_setting ?? '', note: c?.note ?? '',
  shots_per_day: num(c?.shots_per_day ?? 2), rest_days: num(c?.rest_days ?? 7), peak_days: num(c?.peak_days ?? 35),
})

export default function CoffeeBar() {
  const d = useData()
  const desk = useDesk()
  const { reload } = useStore()
  const toast = useToast()
  const cb = d.coffeeBar ?? null
  const [f, setF] = useState<Form>(() => toForm(cb))
  const [version, setVersion] = useState(cb?.version ?? 0)
  const [errs, setErrs] = useState<Partial<Record<keyof Form, string>>>({})
  const [busy, setBusy] = useState(false)
  // Nạp lại form khi máy khác sửa (realtime) - chỉ khi version đổi.
  useEffect(() => { setF(toForm(cb)); setVersion(cb?.version ?? 0) }, [cb?.version]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }))
  const today = todayVn()
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(cb))

  // Xem trước (cùng công thức với Kindle)
  const preview = {
    roast_date: f.roast_date || null, opened_at: f.opened_at || null, bag_g: parseNum(f.bag_g),
    dose_g: parseNum(f.dose_g) ?? 18, shots_per_day: parseNum(f.shots_per_day) ?? 2,
    rest_days: parseNum(f.rest_days) ?? 7, peak_days: parseNum(f.peak_days) ?? 35,
  }
  const age = beanAge(preview, today)
  const left = shotsLeft(preview, today)

  async function save(patch?: Partial<Form>) {
    const v = { ...f, ...patch }
    const e: Partial<Record<keyof Form, string>> = {}
    const n = (k: keyof Form, lo: number, hi: number, required = true) => {
      const x = parseNum(v[k])
      if (x == null) { if (required) e[k] = 'Nhập số.'; return null }
      if (x < lo || x > hi) { e[k] = `Từ ${lo} đến ${hi}.`; return null }
      return x
    }
    const row = {
      bean_name: v.bean_name.trim() || null, roaster: v.roaster.trim() || null,
      roast_date: v.roast_date || null, opened_at: v.opened_at || null, bag_g: n('bag_g', 1, 5000, false),
      dose_g: n('dose_g', 1, 99), yield_g: n('yield_g', 1, 999), time_s: n('time_s', 1, 600), temp_c: n('temp_c', 50, 100),
      grinder: v.grinder.trim() || null, grind_setting: v.grind_setting.trim() || null, note: v.note.trim() || null,
      shots_per_day: n('shots_per_day', 0.5, 50), rest_days: n('rest_days', 0, 90), peak_days: n('peak_days', 1, 365),
    }
    if (row.rest_days != null && row.peak_days != null && row.peak_days <= row.rest_days) e.peak_days = 'Phải lớn hơn số ngày nghỉ hạt.'
    if (row.roast_date && row.roast_date > today) e.roast_date = 'Ngày rang ở tương lai.'
    setErrs(e)
    if (Object.keys(e).length) return
    setBusy(true)
    try {
      const res = cb
        ? await supabase.from('coffee_bar').update(row).eq('user_id', cb.user_id).eq('version', version).select('version')
        : await supabase.from('coffee_bar').insert(row).select('version')
      if (res.error) throw new Error(writeError(res.error, 'Quầy cà phê'))
      await reload()
      if (!res.data?.length) throw new Error(CONFLICT_MSG)
      toast(patch?.opened_at ? 'Đã ghi mở túi mới hôm nay' : 'Đã lưu quầy cà phê')
    } catch (err) {
      toast(err instanceof Error ? err.message : errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  // CR-016: chọn cối / máy từ dữ liệu gốc; cỡ xay tự điền theo cối + loại hạt đang pha
  const grinders = activeGrinders(d)
  const known = f.grinder && f.bean_name.trim() ? findSettings(d, f.grinder, f.bean_name) : []
  const curGrinder = grinders.find((g) => g.name === f.grinder)
  const canKeep = !!curGrinder && !!f.bean_name.trim() && !!f.grind_setting.trim() && !known.some((k) => k.setting.trim() === f.grind_setting.trim())
  const pickGrinder = (name: string) => {
    const hit = name && f.bean_name.trim() ? findSettings(d, name, f.bean_name)[0] : undefined
    setF((p) => ({ ...p, grinder: name, grind_setting: hit ? hit.setting : p.grind_setting }))
  }
  async function keepSetting() {
    if (!curGrinder) return
    setBusy(true)
    const { error } = await supabase.from('grind_settings').insert({ grinder_id: curGrinder.id, bean_name: f.bean_name.trim(), setting: f.grind_setting.trim(), brew: 'Espresso' })
    setBusy(false)
    if (error) { toast(writeError(error, 'Cỡ xay')); return }
    await reload()
    toast(`Đã lưu cỡ ${f.grind_setting.trim()} cho ${f.bean_name.trim()} trên ${curGrinder.name}`)
  }

  return (
    <Shell section="quaycafe" title="Quầy cà phê" back={desk ? undefined : '/them'}
      savebar={dirty ? <button className="btn btn-primary btn-block" id="cb-save" disabled={busy} onClick={() => save()}>{busy ? 'Đang lưu…' : 'Lưu'}</button> : undefined}>
      <div className="stack" style={{ maxWidth: 640 }}>
        <div className="note-box" id="cb-status">
          <span>
            {f.bean_name.trim() ? <b>{f.bean_name.trim()}</b> : 'Chưa nhập hạt'}
            {age && <> · ngày {age.days} · {BEAN_STAGE_LABEL[age.stage].toLowerCase()}</>}
            {left && <> · {left.shots === 0 ? 'có lẽ đã hết hạt' : `còn ~${left.shots} shot (~${left.days} ngày)`}{left.low && left.shots > 0 ? ' - sắp hết' : ''}</>}
          </span>
        </div>

        <GrindersSection />

        <p className="section-title">Đang pha</p>
        <div className="two ov-two">
          <label className="f">Tên hạt<input className="input" id="cb-bean" value={f.bean_name} onChange={set('bean_name')} maxLength={120} placeholder="VD: Ethiopia Guji" /></label>
          <label className="f">Nơi rang<input className="input" id="cb-roaster" value={f.roaster} onChange={set('roaster')} maxLength={120} placeholder="VD: Lumi" /></label>
        </div>
        <div className="two ov-two">
          <label className="f">Ngày rang
            <input className={`input ${errs.roast_date ? 'invalid' : ''}`} id="cb-roast" type="date" max={today} value={f.roast_date} onChange={set('roast_date')} />
            {errs.roast_date && <span className="field-err">{errs.roast_date}</span>}
          </label>
          <label className="f">Khối lượng túi (g)
            <input className={`input money ${errs.bag_g ? 'invalid' : ''}`} id="cb-bag" inputMode="numeric" value={f.bag_g} onChange={set('bag_g')} placeholder="250" />
            {errs.bag_g && <span className="field-err">{errs.bag_g}</span>}
          </label>
        </div>
        <div className="two ov-two" style={{ alignItems: 'end' }}>
          <label className="f">Ngày mở túi<input className="input" id="cb-opened" type="date" max={today} value={f.opened_at} onChange={set('opened_at')} /></label>
          <button className="btn btn-ghost" id="cb-open-today" disabled={busy || f.opened_at === today}
            onClick={() => { setF((p) => ({ ...p, opened_at: today })); void save({ opened_at: today }) }}>Mở túi mới hôm nay</button>
        </div>

        <p className="section-title">Công thức espresso</p>
        <div className="two ov-two">
          {([['dose_g', 'Liều (g)', 'decimal'], ['yield_g', 'Ra (g)', 'decimal']] as const).map(([k, t, im]) => (
            <label key={k} className="f">{t}
              <input className={`input money ${errs[k] ? 'invalid' : ''}`} id={`cb-${k}`} inputMode={im} value={f[k]} onChange={set(k)} />
              {errs[k] && <span className="field-err">{errs[k]}</span>}
            </label>
          ))}
        </div>
        <div className="two ov-two">
          {([['time_s', 'Thời gian (giây)', 'numeric'], ['temp_c', 'Nhiệt độ nước (°C)', 'decimal']] as const).map(([k, t, im]) => (
            <label key={k} className="f">{t}
              <input className={`input money ${errs[k] ? 'invalid' : ''}`} id={`cb-${k}`} inputMode={im} value={f[k]} onChange={set(k)} />
              {errs[k] && <span className="field-err">{errs[k]}</span>}
            </label>
          ))}
        </div>
        <div className="two ov-two">
          <label className="f">Cối / máy đang dùng
            <select className="input" id="cb-grinder" value={f.grinder} onChange={(e) => pickGrinder(e.target.value)}>
              <option value="">Chọn…</option>
              {grinders.map((g) => <option key={g.id} value={g.name}>{g.name} ({KIND_LABEL[g.kind].toLowerCase()})</option>)}
              {f.grinder && !grinders.some((g) => g.name === f.grinder) && <option value={f.grinder}>{f.grinder} (chưa có trong danh sách)</option>}
            </select>
          </label>
          <label className="f">Cỡ xay<input className="input" id="cb-grind" value={f.grind_setting} onChange={set('grind_setting')} maxLength={40} placeholder="VD: 3.2 vòng / 45 click" /></label>
        </div>
        {(known.length > 0 || canKeep) && (
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {known.map((k) => (
              <button key={k.id} type="button" className="chip" aria-pressed={k.setting === f.grind_setting} onClick={() => setF((p) => ({ ...p, grind_setting: k.setting }))}>
                {k.setting}{k.brew ? `, ${k.brew}` : ''}
              </button>
            ))}
            {canKeep && <button type="button" className="chip" id="cb-keep" disabled={busy} onClick={keepSetting}>+ Lưu cỡ này cho {f.bean_name.trim()}</button>}
          </div>
        )}
        {grinders.length === 0 && <p className="hint" style={{ margin: 0 }}>Thêm cối / máy xay ở mục "Cối & máy xay" phía trên để chọn ở đây.</p>}
        <label className="f">Ghi chú chỉnh xay
          <input className="input" id="cb-note" value={f.note} onChange={set('note')} maxLength={500} placeholder="VD: Hôm qua 24s hơi chua → xay mịn 1 nấc" />
        </label>

        <details>
          <summary className="hint" style={{ cursor: 'pointer' }}>Ước tính hết hạt, cửa sổ ngon</summary>
          <div className="two ov-two" style={{ marginTop: 8 }}>
            <label className="f">Shot / ngày
              <input className={`input money ${errs.shots_per_day ? 'invalid' : ''}`} id="cb-spd" inputMode="decimal" value={f.shots_per_day} onChange={set('shots_per_day')} />
              {errs.shots_per_day && <span className="field-err">{errs.shots_per_day}</span>}
            </label>
            <span />
          </div>
          <div className="two ov-two">
            <label className="f">Nghỉ hạt tối thiểu (ngày)
              <input className={`input money ${errs.rest_days ? 'invalid' : ''}`} id="cb-rest" inputMode="numeric" value={f.rest_days} onChange={set('rest_days')} />
              {errs.rest_days && <span className="field-err">{errs.rest_days}</span>}
            </label>
            <label className="f">Ngon tới (ngày sau rang)
              <input className={`input money ${errs.peak_days ? 'invalid' : ''}`} id="cb-peak" inputMode="numeric" value={f.peak_days} onChange={set('peak_days')} />
              {errs.peak_days && <span className="field-err">{errs.peak_days}</span>}
            </label>
          </div>
          <p className="hint">“Còn ~x shot” là ước tính: túi − số ngày đã mở × shot/ngày × liều. Mở túi mới thì bấm “Mở túi mới hôm nay”.</p>
        </details>

        <BagsSection />

        <KindleSection />
      </div>
    </Shell>
  )
}

function KindleSection() {
  const toast = useToast()
  const [st, setSt] = useState<KindleState | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [confirmNew, setConfirmNew] = useState(false)
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('kindle_app_state')
    if (error) { setLoadErr(errorMessage(error)); return }
    const s = data as KindleState
    setLoadErr(null)
    setSt(s)
    setTarget(s.monthly_profit_target_vnd ? String(s.monthly_profit_target_vnd) : '')
  }, [])
  useEffect(() => { void load() }, [load])

  async function call(fn: string, args: Record<string, unknown> | undefined, ok: string) {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc(fn, args)
      if (error) throw new Error(errorMessage(error))
      if (fn === 'kindle_new_token') { setToken(data as string); setConfirmNew(false) }
      await load()
      toast(ok)
    } catch (e) {
      toast(e instanceof Error ? e.message : errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    if (!token) return
    try { await navigator.clipboard.writeText(token); toast('Đã chép token') } catch { toast('Không chép được - chọn và chép tay') }
  }

  const tgt = parseNum(target)
  const tgtDirty = (tgt ?? 0) !== (st?.monthly_profit_target_vnd ?? 0)

  return (
    <>
      <p className="section-title">Kindle ở quầy</p>
      {!st ? (loadErr
        ? <div className="two"><p className="err-text" style={{ margin: 0 }}>{loadErr}</p><button className="btn btn-ghost" onClick={() => void load()}>Thử lại</button></div>
        : <p className="hint">Đang tải…</p>) : (
        <>
          <div className="list">
            <div className="li" style={{ cursor: 'default' }}>
              <div className="main"><b>Chế độ bán hàng</b>
                <div className="s">{st.configured ? 'Hiện lãi tháng, dòng tiền, kho, cối đang về. Tắt khi chụp ảnh cối cho khách.' : 'Tạo token trước để bật.'}</div></div>
              <input type="checkbox" className="switch" id="kindle-mode" aria-label="Chế độ bán hàng trên Kindle"
                checked={st.mode === 'ban_hang'} disabled={busy || !st.configured}
                onChange={(e) => call('kindle_app_set', { p_mode: e.target.checked ? 'ban_hang' : 'thuong' },
                  e.target.checked ? 'Kindle: bật chế độ bán hàng' : 'Kindle: về chế độ thường')} />
            </div>
          </div>
          <p className="hint">Kindle cập nhật trong khoảng 15 phút. Muốn đổi ngay: dùng nút trên màn hình chính điện thoại (xem README của kindle-dashboard).</p>

          <div className="two ov-two" style={{ alignItems: 'end' }}>
            <label className="f">Mục tiêu lãi tháng (₫)
              <MoneyInput className="input money" id="kindle-target" value={target} placeholder="0 = không đặt" onValue={setTarget} />
            </label>
            <button className="btn btn-ghost" id="kindle-target-save" disabled={busy || !st.configured || !tgtDirty || (tgt != null && tgt < 0)}
              onClick={() => call('kindle_app_set', { p_profit_target_vnd: tgt ?? 0 }, tgt ? `Mục tiêu tháng ${vnd(tgt)}` : 'Đã bỏ mục tiêu tháng')}>Lưu mục tiêu</button>
          </div>

          {token && (
            <div className="note-box" id="kindle-token-box" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <span><b>Token Kindle - chỉ hiện 1 lần.</b> Dán vào GitHub secret <code>KINDLE_TOKEN</code> của repo kindle-dashboard và vào phím tắt điện thoại.</span>
              <code style={{ wordBreak: 'break-all', userSelect: 'all' }} id="kindle-token">{token}</code>
              <button className="btn btn-ghost" onClick={copy}>Chép token</button>
            </div>
          )}
          {confirmNew
            ? <div className="two">
                <button className="btn btn-ghost" onClick={() => setConfirmNew(false)}>Không</button>
                <button className="btn btn-danger" id="kindle-token-confirm" disabled={busy} onClick={() => call('kindle_new_token', undefined, 'Đã đổi token - token cũ hết hiệu lực')}>Đổi token</button>
              </div>
            : <button className="btn btn-ghost" id="kindle-token-new" style={{ alignSelf: 'flex-start' }} disabled={busy}
                onClick={() => (st.configured ? setConfirmNew(true) : call('kindle_new_token', undefined, 'Đã tạo token Kindle'))}>
                {st.configured ? 'Đổi token Kindle' : 'Tạo token Kindle'}
              </button>}
          {st.configured && st.updated_at && <p className="hint">Token đã có (cập nhật {dmy(st.updated_at.slice(0, 10))}). Đổi token thì Kindle và nút điện thoại dùng token cũ sẽ ngừng chạy cho tới khi dán token mới.</p>}
        </>
      )}
    </>
  )
}
