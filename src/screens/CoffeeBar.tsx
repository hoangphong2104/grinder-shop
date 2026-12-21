// CR-014 Quầy cà phê + Kindle ở quầy. CR-017: GÓI là gốc thông tin hạt (chỉ nhập 1 lần lúc mua) - Đang pha trỏ tới gói (coffee_bar.bag_id);
// đầu màn là thẻ "Đang pha" chỉ để xem (giống Kindle): hạt, tuổi hạt (CR-018: không đếm shot - hết thì bấm Hết túi), công thức + cỡ xay theo cách pha
// (Espresso / Pour over / Phin × từng cối). Thao tác qua pop-up: Đổi hạt, Hết túi, Công thức, Cỡ xay. Kindle đọc qua kindle_snapshot
// (hạt lấy từ gói, cỡ xay theo cách pha) - cập nhật ~15 phút.
// Bảng coffee_bar ghi trực tiếp (grant theo cột, RLS); sửa kèm điều kiện version để bắt sửa đồng thời 2 máy.
// Token Kindle: DB chỉ lưu sha256 ⇒ token gốc chỉ hiện 1 lần ngay sau khi tạo / đổi.
import { useCallback, useEffect, useState } from 'react'
import { useData, useStore } from '../data/store.tsx'
import { errorMessage } from '../data/errors.ts'
import type { CoffeeBagRow, CoffeeBarRow, DbData, KindleState } from '../data/types.ts'
import { BEAN_STAGE_LABEL, beanAge } from '../domain/index.ts'
import { supabase } from '../lib/supabase.ts'
import { Sheet, useToast } from '../ui/feedback.tsx'
import { dmy, parseNum, todayVn, vnd } from '../ui/format.ts'
import { MoneyInput } from '../ui/MoneyInput.tsx'
import { Shell } from '../ui/Shell.tsx'
import { updateVersioned, useDesk, writeError } from './overview/common.tsx'
import { BagsSection, GrindersSection, KIND_LABEL, activeGrinders, grinderLabel, grindsFor, pickBag, settingBean, writeBar } from './coffee/CoffeeLog.tsx'
import '../styles/orders.css'

/** Cách pha của quầy: nhãn (khớp grind_settings.brew) + tiền tố cột công thức (espresso = cột cũ dose_g / yield_g / time_s / temp_c). */
export const BREW_TABS = [['Espresso', 'espresso'], ['Pour over', 'pour'], ['Phin', 'phin']] as const
type BrewKey = (typeof BREW_TABS)[number][1]
const norm = (x: string | null | undefined) => (x ?? '').trim().toLowerCase()
const n1 = (v: number | null | undefined) => (v == null ? '' : String(Number(v)).replace('.', ','))
const mmss = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`)

/** Thông tin hạt đang pha: từ gói (bag_id), chưa chọn gói ⇒ cột cũ của coffee_bar. */
function currentBean(d: DbData) {
  const cb = d.coffeeBar ?? null
  const bag = cb?.bag_id ? d.coffeeBags?.find((b) => b.id === cb.bag_id) ?? null : null
  const src = bag ?? cb
  return {
    cb, bag, name: (src?.bean_name ?? '').trim(), roaster: src?.roaster ?? null, roast_date: src?.roast_date ?? null,
    bag_g: src?.bag_g ?? null, opened_at: src?.opened_at ?? null, finished: !!bag?.finished_at,
  }
}

const RECIPE_KEYS = ['dose_g', 'yield_g', 'time_s', 'temp_c', 'pour_dose_g', 'pour_water_g', 'pour_time_s', 'pour_temp_c',
  'phin_dose_g', 'phin_water_g', 'phin_time_s', 'phin_temp_c'] as const
/** CR-028: công thức hiệu lực của gói = trường của gói, trống thì lấy công thức chung của quầy. */
function recipeOf(cb: CoffeeBarRow | null, bag: CoffeeBagRow | null): CoffeeBarRow | null {
  if (!cb || !bag) return cb
  const out: Record<string, unknown> = { ...cb }
  for (const k of RECIPE_KEYS) if (bag[k] != null) out[k] = bag[k]
  return out as unknown as CoffeeBarRow
}
const openBags = (d: DbData) => (d.coffeeBags ?? []).filter((b) => b.opened_at && !b.finished_at)

/** Công thức 1 cách pha, dạng chữ ngắn; null = chưa đặt. */
function recipeText(cb: CoffeeBarRow | null, k: BrewKey): string | null {
  if (!cb) return null
  if (k === 'espresso') return `${n1(cb.dose_g)}g → ${n1(cb.yield_g)}g · ${cb.time_s}s · ${n1(cb.temp_c)}°C`
  const dose = cb[`${k}_dose_g`], water = cb[`${k}_water_g`], t = cb[`${k}_time_s`], temp = cb[`${k}_temp_c`]
  if (dose == null && water == null && t == null && temp == null) return null
  return [dose != null || water != null ? `${n1(dose) || '?'}g / ${water ?? '?'}g nước` : null, t != null ? mmss(t) : null, temp != null ? `${n1(temp)}°C` : null]
    .filter(Boolean).join(' · ')
}




function useRun() {
  const { reload } = useStore()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void>, ok: string, done?: () => void) => {
    setBusy(true)
    try { await fn(); await reload(); toast(ok); done?.() } catch (e) { await reload(); toast(e instanceof Error ? e.message : errorMessage(e)) } finally { setBusy(false) }
  }
  return { busy, run }
}

type Pop = { kind: 'pick'; title: string } | { kind: 'recipe'; tab: BrewKey } | { kind: 'grind'; tab: BrewKey } | null

export default function CoffeeBar() {
  const d = useData()
  const desk = useDesk()
  const today = todayVn()
  const { busy, run } = useRun()
  const [pop, setPop] = useState<Pop>(null)
  const cur = currentBean(d)
  const cb = cur.cb
  // CR-018: không ước tính còn bao nhiêu shot - hết thì bấm "Hết túi"
  const calc = { roast_date: cur.roast_date, rest_days: cb?.rest_days ?? 7, peak_days: cb?.peak_days ?? 35 }
  const age = beanAge(calc, today)
  const restLeft = age && age.stage === 'resting' ? calc.rest_days - age.days : 0

  const finish = () => {
    if (!cur.bag) return
    const bag = cur.bag
    void run(() => updateVersioned('coffee_bags', bag.id, bag.version, { finished_at: today, opened_at: bag.opened_at ?? today }, 'Gói cà phê'),
      `Đã ghi hết gói ${bag.bean_name}`, () => setPop({ kind: 'pick', title: 'Pha tiếp gói nào?' }))
  }

  return (
    <Shell section="quaycafe" title="Quầy cà phê" back={desk ? undefined : '/them'}>
      <div className="stack" style={{ maxWidth: 640 }}>
        <section className="cb-card" id="cb-now" aria-label="Đang pha">
          <div className="cb-h">
            <div className="cb-bean">
              <b>{cur.name || 'Chưa chọn hạt'}</b>{cur.roaster && <span className="muted">, {cur.roaster}</span>}
            </div>
            {age && <span className={`cb-stage ${age.stage}`}>Ngày {age.days} · {BEAN_STAGE_LABEL[age.stage].toLowerCase()}</span>}
          </div>
          <div className="muted small">
            {cur.finished ? <span className="neg">Gói này đã hết - chọn gói tiếp.</span> : <>
              {[cur.roast_date && `rang ${dmy(cur.roast_date)}`, cur.opened_at ? `mở ${dmy(cur.opened_at)}` : cur.bag ? 'chưa mở' : null, cur.bag_g && `${cur.bag_g}g`].filter(Boolean).join(' · ')}
              {restLeft > 0 && <> · nghỉ thêm {restLeft} ngày</>}
            </>}
            {!cur.bag && cur.name && <> · <span className="neg">chưa gắn gói</span></>}
          </div>
          <div className="cb-brews">
            {BREW_TABS.map(([label, k]) => {
              const rt = recipeText(recipeOf(cb, cur.bag), k)
              const gs = grindsFor(d, cur.name, label)
              if (k !== 'espresso' && !rt && !gs.length) return null
              return (
                <div key={k} className="cb-brew">
                  <button type="button" className="cb-bw" onClick={() => setPop({ kind: 'recipe', tab: k })}>{label}</button>
                  <button type="button" className="cb-rc" onClick={() => setPop({ kind: 'recipe', tab: k })}>{rt ?? <span className="muted">chưa đặt công thức</span>}</button>
                  <button type="button" className="cb-gr" onClick={() => setPop({ kind: 'grind', tab: k })}>
                    {gs.length ? gs.map(({ g, s }) => <span key={g.id} className="cb-g1">{grinderLabel(d, g)} <span className="muted">cỡ</span> {s.setting}</span>) : <span className="muted">{cur.name ? 'chưa lưu cỡ xay' : ''}</span>}
                  </button>
                </div>
              )
            })}
          </div>
          {cb?.note && <div className="small">✎ {cb.note}</div>}
          <div className="cb-acts">
            <button className="btn btn-primary" id="cb-pick" disabled={busy} onClick={() => setPop({ kind: 'pick', title: cur.finished || !cur.bag ? 'Chọn gói để pha' : 'Đổi hạt' })}>{cur.finished || !cur.bag ? 'Chọn gói' : 'Đổi hạt'}</button>
            {cur.bag && !cur.finished && <button className="btn btn-ghost" id="cb-finish" disabled={busy} onClick={finish}>Hết túi</button>}
            <button className="btn btn-ghost" id="cb-recipe" onClick={() => setPop({ kind: 'recipe', tab: 'espresso' })}>Công thức</button>
            <button className="btn btn-ghost" id="cb-grind" disabled={!cur.name} onClick={() => setPop({ kind: 'grind', tab: 'espresso' })}>Cỡ xay</button>
          </div>
          <p className="hint" style={{ margin: 0 }}>Kindle ở quầy cập nhật trong khoảng 15 phút.</p>
        </section>

        <BagsSection />
        <GrindersSection />
        <KindleSection />
      </div>
      {pop?.kind === 'pick' && <PickBagSheet title={pop.title} onClose={() => setPop(null)} />}
      {pop?.kind === 'recipe' && <RecipeSheet tab={pop.tab} onClose={() => setPop(null)} />}
      {pop?.kind === 'grind' && <GrindSheet tab={pop.tab} onClose={() => setPop(null)} />}
    </Shell>
  )
}

/** Đổi hạt / Pha tiếp gói nào: gói chưa hết, xếp gói đang ngon trước, rồi gói đang nghỉ (sắp ngon); "+ Gói mới" thêm và dùng luôn. */
function PickBagSheet({ title, onClose }: { title: string; onClose: () => void }) {
  const d = useData()
  const today = todayVn()
  const { busy, run } = useRun()
  const cb = d.coffeeBar ?? null
  const rest = cb?.rest_days ?? 7, peak = cb?.peak_days ?? 35
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState({ bean_name: '', roaster: '', roast_date: '', bag_g: '', price_vnd: '' })
  const [err, setErr] = useState<string | null>(null)
  const bags = (d.coffeeBags ?? []).filter((b) => !b.finished_at && b.id !== cb?.bag_id)
    .map((b) => ({ b, age: beanAge({ roast_date: b.roast_date, rest_days: rest, peak_days: peak }, today) }))
    .sort((x, y) => (x.age?.stage === 'peak' ? 0 : x.age?.stage === 'resting' ? 1 : 2) - (y.age?.stage === 'peak' ? 0 : y.age?.stage === 'resting' ? 1 : 2)
      || Number(!!y.b.opened_at) - Number(!!x.b.opened_at) || (x.b.roast_date ?? '').localeCompare(y.b.roast_date ?? ''))
  const names = [...new Set((d.coffeeBags ?? []).map((b) => b.bean_name.trim()))]
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }))

  const pick = (b: CoffeeBagRow) => run(() => pickBag(d, b), `Đang pha ${b.bean_name}`, onClose)
  const addAndUse = () => {
    const g = f.bag_g.trim() ? parseNum(f.bag_g) : null, price = f.price_vnd.trim() ? parseNum(f.price_vnd) : null
    if (!f.bean_name.trim()) return setErr('Nhập tên hạt.')
    if (f.bag_g.trim() && (g == null || !Number.isInteger(g) || g < 1 || g > 5000)) return setErr('Khối lượng túi 1 - 5.000 g.')
    if (f.roast_date && f.roast_date > today) return setErr('Ngày rang ở tương lai.')
    setErr(null)
    void run(async () => {
      const { data, error } = await supabase.from('coffee_bags').insert({
        bean_name: f.bean_name.trim(), roaster: f.roaster.trim() || null, roast_date: f.roast_date || null, bag_g: g, price_vnd: price, opened_at: today,
      }).select('*').single()
      if (error) throw new Error(writeError(error, 'Gói cà phê'))
      await pickBag(d, data as CoffeeBagRow)
    }, `Đã thêm và pha ${f.bean_name.trim()}`, onClose)
  }

  return (
    <Sheet title={title} onClose={onClose} closeLabel="Huỷ"
      footer={adding ? <button className="btn btn-primary btn-block" id="cb-new-ok" disabled={busy} onClick={addAndUse}>{busy ? 'Đang lưu…' : 'Thêm và pha gói này'}</button> : undefined}>
      {!adding && (bags.length === 0
        ? <p className="hint" style={{ margin: 0 }}>Không còn gói nào chưa hết - thêm gói mới bên dưới.</p>
        : (
          <div className="list">
            {bags.map(({ b, age }) => (
              <button key={b.id} type="button" className="li" disabled={busy} onClick={() => pick(b)}>
                <span className="main"><b>{b.bean_name}{b.roaster ? `, ${b.roaster}` : ''}</b>
                  <span className="s">{[
                    age ? `rang ${age.days} ngày · ${age.stage === 'resting' ? `nghỉ thêm ${rest - age.days} ngày` : BEAN_STAGE_LABEL[age.stage].toLowerCase()}` : 'chưa ghi ngày rang',
                    b.opened_at ? `mở ${dmy(b.opened_at)}` : 'chưa mở', b.bag_g ? `${b.bag_g}g` : null,
                  ].filter(Boolean).join(' · ')}</span></span>
              </button>
            ))}
          </div>
        ))}
      {!adding
        ? <button type="button" className="btn btn-ghost" id="cb-new" onClick={() => setAdding(true)}>+ Gói mới</button>
        : <>
            <div className="two ov-two">
              <label className="f">Tên hạt<input className="input" id="cb-new-bean" list="cb-bean-names" value={f.bean_name} onChange={set('bean_name')} maxLength={120} placeholder="VD: Ethiopia Guji" autoFocus />
                <datalist id="cb-bean-names">{names.map((x) => <option key={x} value={x} />)}</datalist></label>
              <label className="f">Nơi rang<input className="input" value={f.roaster} onChange={set('roaster')} maxLength={120} placeholder="VD: Lumi" /></label>
            </div>
            <div className="two ov-two">
              <label className="f">Ngày rang<input className="input" type="date" max={today} value={f.roast_date} onChange={set('roast_date')} /></label>
              <label className="f">Khối lượng (g)<input className="input money" inputMode="numeric" value={f.bag_g} onChange={set('bag_g')} placeholder="250" /></label>
            </div>
            <label className="f">Giá mua (₫)<MoneyInput className="input money" value={f.price_vnd} onValue={(v) => setF((p) => ({ ...p, price_vnd: v }))} placeholder="để trống" /></label>
            <p className="hint" style={{ margin: 0 }}>Gói mới ghi mở hôm nay và pha luôn. Sửa thêm (ngày mua, ghi chú) ở mục Gói cà phê.</p>
          </>}
      {err && <p className="err-text" role="alert">{err}</p>}
    </Sheet>
  )
}

/** Công thức theo cách pha (Espresso / Pour over / Phin) + ghi chú chỉnh xay + ước tính hết hạt. Xác nhận / Huỷ. */
function RecipeSheet({ tab: tab0, onClose }: { tab: BrewKey; onClose: () => void }) {
  const d = useData()
  const { busy, run } = useRun()
  const cb0 = d.coffeeBar ?? null
  // CR-028: công thức riêng từng gói - chọn gói (mặc định gói đang pha), lưu vào gói đó
  const bags = openBags(d)
  const curId = currentBean(d).bag?.id ?? null
  const [bagId, setBagId] = useState<string | null>(curId ?? bags[0]?.id ?? null)
  const bag = bagId ? (d.coffeeBags ?? []).find((b) => b.id === bagId) ?? null : null
  const initOf = (b: CoffeeBagRow | null) => {
    const cb = recipeOf(cb0, b)
    return {
      dose_g: n1(cb?.dose_g ?? 18), yield_g: n1(cb?.yield_g ?? 36), time_s: n1(cb?.time_s ?? 28), temp_c: n1(cb?.temp_c ?? 93), note: cb0?.note ?? '',
      pour_dose_g: n1(cb?.pour_dose_g), pour_water_g: n1(cb?.pour_water_g), pour_time_s: n1(cb?.pour_time_s), pour_temp_c: n1(cb?.pour_temp_c),
      phin_dose_g: n1(cb?.phin_dose_g), phin_water_g: n1(cb?.phin_water_g), phin_time_s: n1(cb?.phin_time_s), phin_temp_c: n1(cb?.phin_temp_c),
      rest_days: n1(cb0?.rest_days ?? 7), peak_days: n1(cb0?.peak_days ?? 35),
    } as Record<string, string>
  }
  const [tab, setTab] = useState<BrewKey>(tab0)
  const [f, setF] = useState<Record<string, string>>(() => initOf(bag))
  const chooseBag = (id: string) => { setBagId(id); setF(initOf((d.coffeeBags ?? []).find((b) => b.id === id) ?? null)) }
  const [errs, setErrs] = useState<Record<string, string>>({})
  const set = (k: string) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }))
  const field = (k: string, label: string, ph?: string) => (
    <label key={k} className="f">{label}
      <input className={`input money ${errs[k] ? 'invalid' : ''}`} id={`rc-${k}`} inputMode="decimal" value={f[k]} onChange={set(k)} placeholder={ph} />
      {errs[k] && <span className="field-err">{errs[k]}</span>}
    </label>
  )

  const save = () => {
    const e: Record<string, string> = {}
    const num = (k: string, lo: number, hi: number, req: boolean, int = false) => {
      if (!f[k].trim()) { if (req) e[k] = 'Nhập số.'; return null }
      const x = parseNum(f[k])
      if (x == null || x < lo || x > hi || (int && !Number.isInteger(x))) { e[k] = `Từ ${lo} đến ${hi}${int ? ', số nguyên' : ''}.`; return null }
      return x
    }
    const row: Record<string, unknown> = {
      dose_g: num('dose_g', 1, 99, true), yield_g: num('yield_g', 1, 999, true), time_s: num('time_s', 1, 600, true, true), temp_c: num('temp_c', 50, 100, true),
      note: f.note.trim() || null,
      rest_days: num('rest_days', 0, 90, true, true), peak_days: num('peak_days', 1, 365, true, true),
    }
    for (const k of ['pour', 'phin'] as const) {
      row[`${k}_dose_g`] = num(`${k}_dose_g`, 1, 99, false); row[`${k}_water_g`] = num(`${k}_water_g`, 1, 2000, false, true)
      row[`${k}_time_s`] = num(`${k}_time_s`, 1, 1800, false, true); row[`${k}_temp_c`] = num(`${k}_temp_c`, 50, 100, false)
    }
    if (row.rest_days != null && row.peak_days != null && (row.peak_days as number) <= (row.rest_days as number)) e.peak_days = 'Phải lớn hơn số ngày nghỉ hạt.'
    setErrs(e)
    const bad = Object.keys(e)[0]
    if (bad) { setTab(bad.startsWith('pour') ? 'pour' : bad.startsWith('phin') ? 'phin' : 'espresso'); return }
    // Gói: lưu công thức vào gói; quầy: ghi chú + cửa sổ ngon (+ công thức chung làm mặc định cho gói mới)
    const recipe = Object.fromEntries(RECIPE_KEYS.map((k) => [k, row[k] ?? null]))
    void run(async () => {
      if (bag) await updateVersioned('coffee_bags', bag.id, bag.version, recipe, 'Gói cà phê')
      await writeBar(cb0, row)
    }, bag ? `Đã lưu công thức ${bag.bean_name}` : 'Đã lưu công thức', onClose)
  }

  return (
    <Sheet title="Công thức" onClose={onClose} closeLabel="Huỷ"
      footer={<button className="btn btn-primary btn-block" id="rc-ok" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Xác nhận'}</button>}>
      {bags.length > 1 && (
        <div className="chips" role="radiogroup" aria-label="Gói hạt" style={{ flexWrap: 'wrap' }}>
          {bags.map((b) => <button key={b.id} type="button" className="chip" role="radio" id={`rc-bag-${b.id}`} aria-checked={bagId === b.id} aria-pressed={bagId === b.id} onClick={() => chooseBag(b.id)}>{b.bean_name}{b.id === curId ? ' (đang pha)' : ''}</button>)}
        </div>
      )}
      <div className="seg" role="group" aria-label="Cách pha">
        {BREW_TABS.map(([label, k]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'espresso' ? <>
        <div className="two ov-two">{field('dose_g', 'Liều (g)')}{field('yield_g', 'Ra (g)')}</div>
        <div className="two ov-two">{field('time_s', 'Thời gian (giây)')}{field('temp_c', 'Nhiệt độ nước (°C)')}</div>
        <label className="f">Ghi chú chỉnh xay<input className="input" id="rc-note" value={f.note} onChange={set('note')} maxLength={500} placeholder="VD: 24s hơi chua → xay mịn 1 nấc" /></label>
      </> : <>
        <div className="two ov-two">{field(`${tab}_dose_g`, 'Liều cà (g)', tab === 'pour' ? '15' : '20')}{field(`${tab}_water_g`, 'Nước (g)', tab === 'pour' ? '250' : '80')}</div>
        <div className="two ov-two">{field(`${tab}_time_s`, 'Thời gian (giây)', tab === 'pour' ? '180' : '300')}{field(`${tab}_temp_c`, 'Nhiệt độ nước (°C)', tab === 'pour' ? '93' : '95')}</div>
        <p className="hint" style={{ margin: 0 }}>Để trống = không hiện công thức {tab === 'pour' ? 'Pour over' : 'Phin'} (vẫn hiện nếu có cỡ xay).</p>
      </>}
      <details>
        <summary className="hint" style={{ cursor: 'pointer' }}>Cửa sổ ngon của hạt</summary>
        <div className="two ov-two" style={{ marginTop: 8 }}>{field('rest_days', 'Nghỉ hạt tối thiểu (ngày)')}{field('peak_days', 'Ngon tới (ngày sau rang)')}</div>
        <p className="hint">Hạt dưới số ngày nghỉ là “đang nghỉ”, tới ngày “ngon tới” là “đang ngon”, sau đó “sắp cũ”. Hết túi thì bấm “Hết túi”.</p>
      </details>
    </Sheet>
  )
}

/** Cỡ xay cho hạt đang pha theo cách pha: mỗi cối / máy ở quầy 1 ô. Trống = bỏ. Xác nhận / Huỷ. */
function GrindSheet({ tab: tab0, onClose }: { tab: BrewKey; onClose: () => void }) {
  const d = useData()
  const { busy, run } = useRun()
  const cur = currentBean(d)
  const grinders = activeGrinders(d)
  const [tab, setTab] = useState<BrewKey>(tab0)
  const label = (k: BrewKey) => BREW_TABS.find((x) => x[1] === k)![0]
  const existing = (gid: string, k: BrewKey) => (d.grindSettings ?? [])
    .find((s) => s.grinder_id === gid && norm(settingBean(d, s)) === norm(cur.name) && norm(s.brew || 'Espresso') === norm(label(k)))
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(
    BREW_TABS.flatMap(([, k]) => grinders.map((g) => [`${k}|${g.id}`, existing(g.id, k)?.setting ?? '']))))

  const save = () => run(async () => {
    for (const [, k] of BREW_TABS) for (const g of grinders) {
      const val = (v[`${k}|${g.id}`] ?? '').trim(), ex = existing(g.id, k)
      if (val.length > 40) throw new Error('Cỡ xay tối đa 40 ký tự.')
      if (ex && !val) {
        const { error } = await supabase.from('grind_settings').delete().eq('id', ex.id)
        if (error) throw new Error(writeError(error, 'Cỡ xay'))
      } else if (ex && val !== ex.setting) await updateVersioned('grind_settings', ex.id, ex.version, { setting: val }, 'Cỡ xay')
      else if (!ex && val) {
        const { error } = await supabase.from('grind_settings').insert({ grinder_id: g.id, bean_name: cur.name, setting: val, brew: label(k) })
        if (error) throw new Error(writeError(error, 'Cỡ xay'))
      }
    }
    // Kindle bản cũ đọc grinder / grind_setting: giữ = cỡ espresso đầu tiên
    const esp = grinders.map((g) => ({ g, val: (v[`espresso|${g.id}`] ?? '').trim() })).find((x) => x.val)
    if (esp && (d.coffeeBar?.grinder !== esp.g.name || d.coffeeBar?.grind_setting !== esp.val)) await writeBar(d.coffeeBar ?? null, { grinder: esp.g.name, grind_setting: esp.val })
  }, `Đã lưu cỡ xay cho ${cur.name}`, onClose)

  return (
    <Sheet title={`Cỡ xay, ${cur.name}`} onClose={onClose} closeLabel="Huỷ"
      footer={grinders.length ? <button className="btn btn-primary btn-block" id="gs-ok" disabled={busy} onClick={() => void save()}>{busy ? 'Đang lưu…' : 'Xác nhận'}</button> : undefined}>
      <div className="seg" role="group" aria-label="Cách pha">
        {BREW_TABS.map(([l, k]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {grinders.length === 0
        ? <p className="hint" style={{ margin: 0 }}>Chưa có cối / máy ở quầy - thêm ở mục “Cối & máy xay”.</p>
        : grinders.map((g) => (
          <label key={g.id} className="f">{g.name} <span className="muted small">({KIND_LABEL[g.kind].toLowerCase()})</span>
            <input className="input" id={`gs-${tab}-${g.id}`} value={v[`${tab}|${g.id}`] ?? ''} maxLength={40}
              onChange={(e) => setV((p) => ({ ...p, [`${tab}|${g.id}`]: e.target.value }))} placeholder={g.kind === 'may' ? 'VD: 16' : 'VD: 2.3 click / 3.2 vòng'} />
          </label>
        ))}
      <p className="hint" style={{ margin: 0 }}>Để trống = không dùng cối đó cho {label(tab)}. Kindle hiện theo từng cách pha.</p>
    </Sheet>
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
  // Đổi chế độ ⇒ nhờ GitHub vẽ lại Kindle ngay (Edge Function kindle-refresh). Chưa cấu hình / lỗi ⇒ đổi ở lượt 15 phút.
  async function kick() {
    try {
      const { data } = await supabase.functions.invoke('kindle-refresh', { body: {} })
      if ((data as { ok?: boolean } | null)?.ok) toast('Đang vẽ lại Kindle - khoảng 1–2 phút')
    } catch { /* lượt 15 phút vẫn cập nhật */ }
  }
  // CR-029: ẩn / hiện công thức pha (18g → 36g …) trên Kindle
  async function setRecipe(on: boolean) {
    await call('kindle_app_set_recipe', { p_show: on }, on ? 'Kindle: hiện công thức pha' : 'Kindle: ẩn công thức pha')
    await kick()
  }
  // CR-027: ẩn / hiện khối Claude usage trên Kindle
  async function setClaude(on: boolean) {
    await call('kindle_app_set_claude', { p_show: on }, on ? 'Kindle: hiện Claude usage' : 'Kindle: ẩn Claude usage')
    await kick()
  }
  async function setMode(on: boolean) {
    await call('kindle_app_set', { p_mode: on ? 'ban_hang' : 'thuong' }, on ? 'Kindle: bật chế độ bán hàng' : 'Kindle: về chế độ thường')
    try {
      const { data } = await supabase.functions.invoke('kindle-refresh', { body: {} })
      if ((data as { ok?: boolean } | null)?.ok) toast('Đang vẽ lại Kindle - khoảng 1–2 phút')
    } catch { /* lượt 15 phút vẫn cập nhật */ }
  }
  // Nút "Cập nhật Kindle ngay": nhờ GitHub vẽ lại ảnh ngay; Kindle đang sạc tự kiểm tra ảnh mới mỗi phút nên hiện sau ~1–2 phút.
  async function refreshNow() {
    setBusy(true)
    try {
      const { data, error } = await supabase.functions.invoke('kindle-refresh', { body: {} })
      if (error) throw error
      const r = data as { ok?: boolean; reason?: string } | null
      toast(r?.ok ? 'Đang vẽ lại Kindle - khoảng 1–2 phút'
        : r?.reason === 'not_configured' ? 'Chưa cài token GitHub cho Kindle (README kindle-dashboard)'
        : 'Không nhờ GitHub vẽ lại được - Kindle vẫn cập nhật trong khoảng 15 phút')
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
                onChange={(e) => void setMode(e.target.checked)} />
            </div>
            <div className="li" style={{ cursor: 'default' }}>
              <div className="main"><b>Hiện công thức pha</b>
                <div className="s">Dòng "18g → 36g · 28s · 93°C" dưới mỗi gói. Tắt thì Kindle chỉ hiện cỡ xay từng cối.</div></div>
              <input type="checkbox" className="switch" id="kindle-recipe" aria-label="Hiện công thức pha trên Kindle"
                checked={!!st.show_recipe} disabled={busy || !st.configured}
                onChange={(e) => void setRecipe(e.target.checked)} />
            </div>
            <div className="li" style={{ cursor: 'default' }}>
              <div className="main"><b>Hiện Claude usage</b>
                <div className="s">Mức dùng gói Claude (phiên 5 giờ / tuần) - số chỉ cập nhật khi dùng Claude Code trên máy tính.</div></div>
              <input type="checkbox" className="switch" id="kindle-claude" aria-label="Hiện Claude usage trên Kindle"
                checked={!!st.show_claude} disabled={busy || !st.configured}
                onChange={(e) => void setClaude(e.target.checked)} />
            </div>
          </div>
          <p className="hint">Đổi chế độ ⇒ Kindle vẽ lại ngay (khoảng 1–2 phút, cần cài token GitHub - README của kindle-dashboard); các thay đổi khác cập nhật trong khoảng 15 phút.</p>
          <button className="btn btn-ghost" id="kindle-refresh-now" style={{ alignSelf: 'flex-start' }} disabled={busy || !st.configured}
            onClick={() => void refreshNow()}>Cập nhật Kindle ngay</button>
          <p className="hint">Kindle đang cắm sạc sẽ hiện sau khoảng 1–2 phút; chạy pin thì hiện ở lượt 15 phút kế tiếp.</p>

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
