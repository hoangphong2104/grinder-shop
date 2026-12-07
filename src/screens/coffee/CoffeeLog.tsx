// CR-015 Nhật ký quầy cà phê (013_coffee_log.sql) + CR-016 (014: cối / máy xay là dữ liệu gốc, cỡ xay theo loại hạt), màn Quầy cà phê:
// - Gói cà phê đã mua: mua bao lâu, rang bao lâu, mở / hết; "Dùng gói này" chép sang hạt đang dùng (coffee_bar - Kindle đọc).
// - Cối ở quầy: cối trong kho lấy ra dùng tạm (gắn unit_id - Kho hiện "Ở quầy") hoặc cối riêng; "Trả về kho" ghi ngày thôi dùng.
// - Cỡ xay: số click / vòng của từng cối cho từng loại hạt + cách pha (CR-016: theo loại hạt, không theo gói).
// Bảng ghi trực tiếp (grant theo cột, RLS); sửa kèm version (updateVersioned) để bắt sửa đồng thời 2 máy.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useData, useStore } from '../../data/store.tsx'
import { errorMessage } from '../../data/errors.ts'
import type { BarGrinderRow, CoffeeBagRow, CoffeeBarRow, DbData, GrinderKind, GrindSettingRow } from '../../data/types.ts'
import { daysBetween } from '../../domain/index.ts'
import { supabase } from '../../lib/supabase.ts'
import { Sheet, useToast } from '../../ui/feedback.tsx'
import { Icon } from '../../ui/icons.tsx'
import { dmy, parseNum, todayVn, tr } from '../../ui/format.ts'
import { MoneyInput } from '../../ui/MoneyInput.tsx'
import { CONFLICT_MSG, Row2, Tx, updateVersioned, writeError } from '../overview/common.tsx'

const BREWS = ['Espresso', 'Pour over', 'Phin', 'Moka', 'Cold brew']
const ago = (iso: string | null, today: string) => (iso ? daysBetween(iso, today) ?? 0 : null)
const agoText = (n: number | null) => (n == null ? '' : n <= 0 ? 'hôm nay' : `${n} ngày trước`)

/** "mua 10 ngày trước, rang 14 ngày, mở 3 ngày" / "hết 6 ngày trước (dùng 24 ngày)". */
function bagText(b: CoffeeBagRow, today: string): string {
  const parts = [`mua ${agoText(ago(b.bought_at, today))}`]
  if (b.roast_date) parts.push(`rang ${ago(b.roast_date, today)} ngày`)
  if (b.finished_at) parts.push(`hết ${agoText(ago(b.finished_at, today))}${b.opened_at ? ` (dùng ${daysBetween(b.opened_at, b.finished_at) ?? 0} ngày)` : ''}`)
  else if (b.opened_at) parts.push(`mở ${ago(b.opened_at, today)} ngày`)
  else parts.push('chưa mở')
  return parts.join(', ')
}
const bagLabel = (d: DbData, id: string | null) => d.coffeeBags?.find((b) => b.id === id)?.bean_name

export const KIND_LABEL: Record<GrinderKind, string> = { coi: 'Cối tay', may: 'Máy xay' }
const norm = (x: string | null | undefined) => (x ?? '').trim().toLowerCase()
/** Tên loại hạt của 1 mức xay (dòng cũ gắn gói ⇒ tên hạt của gói). */
export const settingBean = (d: DbData, s: GrindSettingRow) => s.bean_name ?? bagLabel(d, s.bag_id) ?? ''
/** Cối / máy đang dùng ở quầy (chưa trả kho), cối tay trước. */
export const activeGrinders = (d: DbData) => (d.barGrinders ?? []).filter((g) => !g.ended_at)
  .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'vi'))
/** Cỡ xay đã lưu của cối (theo tên) cho loại hạt (không phân biệt hoa thường). */
export function findSettings(d: DbData, grinderName: string, bean: string): GrindSettingRow[] {
  const g = activeGrinders(d).find((x) => norm(x.name) === norm(grinderName))
  if (!g || !norm(bean)) return []
  return (d.grindSettings ?? []).filter((s) => s.grinder_id === g.id && norm(settingBean(d, s)) === norm(bean))
}

/** Cỡ xay đã lưu cho loại hạt + cách pha trên các cối còn ở quầy (cối tay trước). brew rỗng = Espresso. */
/** Tên cối hiển thị ở thẻ Đang pha: bỏ mã cối trong kho ("M47P-001 Kinu M47 Phoenix" ⇒ "Kinu M47 Phoenix"). */
export function grinderLabel(d: DbData, g: BarGrinderRow): string {
  const model = g.unit_id ? d.unitView.find((u) => u.unit_id === g.unit_id)?.model_name : undefined
  return model || g.name.replace(/^[A-Z0-9]{1,8}-\d{2,4}\s+/, '').trim() || g.name
}

export function grindsFor(d: DbData, bean: string, brew: string) {
  if (!norm(bean)) return []
  return activeGrinders(d).flatMap((g) => (d.grindSettings ?? [])
    .filter((s) => s.grinder_id === g.id && norm(settingBean(d, s)) === norm(bean) && norm(s.brew || 'Espresso') === norm(brew))
    .slice(0, 1).map((s) => ({ g, s })))
}

/** Ghi coffee_bar (1 dòng / user): có ⇒ update kèm version, chưa có ⇒ insert. */
export async function writeBar(cb: CoffeeBarRow | null, patch: Record<string, unknown>) {
  const res = cb
    ? await supabase.from('coffee_bar').update(patch).eq('user_id', cb.user_id).eq('version', cb.version).select('version')
    : await supabase.from('coffee_bar').insert(patch).select('version')
  if (res.error) throw new Error(writeError(res.error, 'Quầy cà phê'))
  if (!res.data?.length) throw new Error(CONFLICT_MSG)
}

/** Dùng 1 gói: gói chưa mở ⇒ ghi mở hôm nay; Đang pha trỏ tới gói (chép cả thông tin hạt + cỡ espresso cho Kindle bản cũ). */
export async function pickBag(d: DbData, bag: CoffeeBagRow) {
  const today = todayVn()
  const opened = bag.opened_at ?? today
  if (!bag.opened_at) await updateVersioned('coffee_bags', bag.id, bag.version, { opened_at: today }, 'Gói cà phê')
  const esp = grindsFor(d, bag.bean_name, 'Espresso')[0]
  await writeBar(d.coffeeBar ?? null, {
    bag_id: bag.id, bean_name: bag.bean_name, roaster: bag.roaster, roast_date: bag.roast_date, bag_g: bag.bag_g, opened_at: opened,
    ...(esp ? { grinder: esp.g.name, grind_setting: esp.s.setting } : {}),
  })
}

/** CR-016: dữ liệu gốc của quầy = cối tay / máy xay; dưới mỗi cối là cỡ xay theo từng loại hạt. */
export function GrindersSection() {
  const d = useData()
  const today = todayVn()
  const [grSheet, setGrSheet] = useState<BarGrinderRow | 'new' | null>(null)
  const [setSheet, setSetSheet] = useState<{ grinderId: string; row?: GrindSettingRow } | null>(null)
  const settings = d.grindSettings ?? []
  const activeGr = activeGrinders(d), endedGr = (d.barGrinders ?? []).filter((g) => g.ended_at)
  const current = norm(d.coffeeBar?.bean_name)

  const grinderBlock = (g: BarGrinderRow) => {
    const unit = g.unit_id ? d.unitView.find((u) => u.unit_id === g.unit_id) : undefined
    const mine = settings.filter((s) => s.grinder_id === g.id)
      .sort((a, b) => settingBean(d, a).localeCompare(settingBean(d, b), 'vi') || (a.brew ?? '').localeCompare(b.brew ?? ''))
    return (
      <div key={g.id} className="cl-gr">
        <div className="ov-list"><Row2 onClick={() => setGrSheet(g)} label={`Sửa ${g.name}`}
          a={<span className="tx"><b>{g.name}</b></span>}
          b={<span className="muted small">{KIND_LABEL[g.kind]}{g.unit_id ? ', từ kho' : ''}</span>}
          c={<Tx>{g.ended_at ? `dùng ${dmy(g.started_at)} - ${dmy(g.ended_at)}` : `dùng từ ${dmy(g.started_at)} (${ago(g.started_at, today)} ngày)`}
            {unit && unit.status === 'sold' ? ', đã bán' : ''}{g.note ? `, ${g.note}` : ''}</Tx>}
          d={g.unit_id && !g.ended_at ? <span className="pill way">Ở quầy</span> : undefined} /></div>
        {mine.length > 0 && (
          <div className="cl-set">
            {mine.map((s) => (
              <button key={s.id} type="button" className={`cl-setrow ${norm(settingBean(d, s)) === current && current ? 'cur' : ''}`} onClick={() => setSetSheet({ grinderId: g.id, row: s })}>
                <span className="bn">{settingBean(d, s) || 'chưa ghi loại hạt'}</span>
                <b>{s.setting}</b>
                <span>{[s.brew, s.note].filter(Boolean).join(', ')}</span>
              </button>
            ))}
          </div>
        )}
        {!g.ended_at && <button type="button" className="link-btn small cl-add" onClick={() => setSetSheet({ grinderId: g.id })}><Icon name="plus" size={14} /> Thêm cỡ xay cho loại hạt</button>}
      </div>
    )
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <p className="section-title" style={{ margin: 0 }}>Cối & máy xay <span className="muted">{activeGr.length}</span></p>
        <button className="link-btn small" id="cl-gr-new" onClick={() => setGrSheet('new')}><Icon name="plus" size={14} /> Thêm cối / máy</button>
      </div>
      {activeGr.length === 0 && endedGr.length === 0
        ? <p className="hint" style={{ margin: 0 }}>Thêm cối tay / máy xay đang dùng ở quầy (cối riêng, hoặc lấy cối trong kho ra dùng tạm), rồi ghi cỡ xay cho từng loại hạt.</p>
        : <div className="stack" style={{ gap: 12 }}>{activeGr.map(grinderBlock)}</div>}
      {endedGr.length > 0 && (
        <details>
          <summary className="link-btn small" style={{ cursor: 'pointer' }}>Cối đã trả kho / thôi dùng ({endedGr.length})</summary>
          <div className="stack" style={{ gap: 12, marginTop: 8 }}>{endedGr.map(grinderBlock)}</div>
        </details>
      )}
      {grSheet && <GrinderSheet g={grSheet === 'new' ? null : grSheet} onClose={() => setGrSheet(null)} />}
      {setSheet && <SettingSheet grinderId={setSheet.grinderId} row={setSheet.row ?? null} onClose={() => setSetSheet(null)} />}
    </>
  )
}

/** Gói cà phê đã mua: mua bao lâu, rang bao lâu, mở / hết; "Dùng gói này" chép sang Đang pha. */
export function BagsSection() {
  const d = useData()
  const today = todayVn()
  const [bagSheet, setBagSheet] = useState<CoffeeBagRow | 'new' | null>(null)
  const [showDone, setShowDone] = useState(false)
  const bags = d.coffeeBags ?? []
  const openBags = bags.filter((b) => !b.finished_at), doneBags = bags.filter((b) => b.finished_at)

  const bagRow = (b: CoffeeBagRow) => (
    <Row2 key={b.id} onClick={() => setBagSheet(b)} label={`Sửa gói ${b.bean_name}`}
      a={<span className="tx"><b>{b.bean_name}</b>{b.roaster ? `, ${b.roaster}` : ''}</span>}
      b={b.price_vnd != null ? tr(b.price_vnd) : b.bag_g ? `${b.bag_g}g` : ''}
      c={<Tx>{bagText(b, today)}</Tx>}
      d={d.coffeeBar?.bag_id === b.id && !b.finished_at ? <span className="pill ok">đang pha</span> : b.bag_g && b.price_vnd != null ? `${b.bag_g}g` : undefined} />
  )

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <p className="section-title" style={{ margin: 0 }}>Gói cà phê <span className="muted">{openBags.length}</span></p>
        <button className="link-btn small" id="cl-bag-new" onClick={() => setBagSheet('new')}><Icon name="plus" size={14} /> Thêm gói</button>
      </div>
      {bags.length === 0 ? <p className="hint" style={{ margin: 0 }}>Ghi gói cà phê mua về để biết mua bao lâu, rang bao lâu, mở / hết khi nào.</p> : (
        <div className="ov-list">{openBags.map(bagRow)}</div>
      )}
      {doneBags.length > 0 && (
        <>
          <button className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowDone((v) => !v)}>{showDone ? 'Ẩn' : 'Xem'} gói đã hết ({doneBags.length})</button>
          {showDone && <div className="ov-list">{doneBags.map(bagRow)}</div>}
        </>
      )}
      {bagSheet && <BagSheet bag={bagSheet === 'new' ? null : bagSheet} onClose={() => setBagSheet(null)} />}
    </>
  )
}

/** Chạy thao tác ghi + tải lại + báo; lỗi ⇒ toast. */
function useWrite() {
  const { reload } = useStore()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void>, ok: string, done?: () => void) => {
    setBusy(true)
    try { await fn(); await reload(); toast(ok); done?.() } catch (e) { await reload(); toast(e instanceof Error ? e.message : errorMessage(e)) } finally { setBusy(false) }
  }
  return { busy, run }
}
async function insert(table: string, row: Record<string, unknown>, what: string) {
  const { error } = await supabase.from(table).insert(row)
  if (error) throw new Error(writeError(error, what))
}
async function remove(table: string, id: string, version: number, what: string) {
  const { data, error } = await supabase.from(table).delete().eq('id', id).eq('version', version).select('id')
  if (error) throw new Error(writeError(error, what))
  if (!data?.length) throw new Error(CONFLICT_MSG)
}

function BagSheet({ bag, onClose }: { bag: CoffeeBagRow | null; onClose: () => void }) {
  const d = useData()
  const today = todayVn()
  const { busy, run } = useWrite()
  const [f, setF] = useState({
    bean_name: bag?.bean_name ?? '', roaster: bag?.roaster ?? '', roast_date: bag?.roast_date ?? '', bought_at: bag?.bought_at ?? today,
    bag_g: bag?.bag_g != null ? String(bag.bag_g) : '', price_vnd: bag?.price_vnd != null ? String(bag.price_vnd) : '',
    opened_at: bag?.opened_at ?? '', finished_at: bag?.finished_at ?? '', note: bag?.note ?? '',
  })
  const [err, setErr] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }))

  const row = () => {
    const g = f.bag_g.trim() ? parseNum(f.bag_g) : null, price = f.price_vnd.trim() ? parseNum(f.price_vnd) : null
    if (!f.bean_name.trim()) return 'Nhập tên hạt.'
    if (f.bag_g.trim() && (g == null || !Number.isInteger(g) || g < 1 || g > 5000)) return 'Khối lượng túi 1 - 5.000 g.'
    if (f.price_vnd.trim() && (price == null || price < 0)) return 'Giá mua là số đồng ≥ 0.'
    if (!f.bought_at) return 'Chọn ngày mua.'
    if (f.finished_at && f.opened_at && f.finished_at < f.opened_at) return 'Ngày hết không được trước ngày mở.'
    return {
      bean_name: f.bean_name.trim(), roaster: f.roaster.trim() || null, roast_date: f.roast_date || null, bought_at: f.bought_at,
      bag_g: g, price_vnd: price, opened_at: f.opened_at || null, finished_at: f.finished_at || null, note: f.note.trim() || null,
    }
  }
  const save = () => {
    const r = row()
    if (typeof r === 'string') { setErr(r); return }
    setErr(null)
    void run(() => (bag ? updateVersioned('coffee_bags', bag.id, bag.version, r, 'Gói cà phê') : insert('coffee_bags', r, 'Gói cà phê')),
      bag ? 'Đã lưu gói cà phê' : 'Đã thêm gói cà phê', onClose)
  }
  // Dùng gói này: Đang pha trỏ tới gói (CR-017, Kindle đọc); gói chưa mở ⇒ ghi mở hôm nay.
  const use = () => {
    if (!bag) return
    void run(() => pickBag(d, bag), `Đang pha ${bag.bean_name}`, onClose)
  }

  return (
    <Sheet title={bag ? 'Gói cà phê' : 'Thêm gói cà phê'} onClose={onClose}
      footer={del
        ? <div className="btn-row"><button className="btn btn-ghost" onClick={() => setDel(false)}>Không</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => bag && run(() => remove('coffee_bags', bag.id, bag.version, 'Gói cà phê'), 'Đã xoá gói', onClose)}>Xoá gói</button></div>
        : <div className={bag ? 'btn-row' : ''}>
            {bag && <button className="btn btn-ghost" onClick={() => setDel(true)}>Xoá</button>}
            <button className="btn btn-primary btn-block" id="cl-bag-save" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
          </div>}>
      {bag && !bag.finished_at && (
        <div className="btn-row">
          <button className="btn btn-ghost" id="cl-bag-use" disabled={busy} onClick={use}>Dùng gói này</button>
          <button className="btn btn-ghost" id="cl-bag-done" disabled={busy}
            onClick={() => run(() => updateVersioned('coffee_bags', bag.id, bag.version, { finished_at: today, opened_at: bag.opened_at ?? today }, 'Gói cà phê'), 'Đã ghi hết gói hôm nay', onClose)}>Hết gói hôm nay</button>
        </div>
      )}
      <div className="two ov-two">
        <label className="f">Tên hạt<input className="input" id="cl-bean" value={f.bean_name} onChange={set('bean_name')} maxLength={120} placeholder="VD: Ethiopia Guji" /></label>
        <label className="f">Nơi rang<input className="input" value={f.roaster} onChange={set('roaster')} maxLength={120} placeholder="VD: Lumi" /></label>
      </div>
      <div className="two ov-two">
        <label className="f">Ngày mua<input className="input" type="date" max={today} value={f.bought_at} onChange={set('bought_at')} /></label>
        <label className="f">Ngày rang<input className="input" type="date" max={today} value={f.roast_date} onChange={set('roast_date')} /></label>
      </div>
      <div className="two ov-two">
        <label className="f">Khối lượng (g)<input className="input money" inputMode="numeric" value={f.bag_g} onChange={set('bag_g')} placeholder="250" /></label>
        <label className="f">Giá mua (₫)<MoneyInput className="input money" value={f.price_vnd} onValue={(v) => setF((p) => ({ ...p, price_vnd: v }))} placeholder="để trống" /></label>
      </div>
      <div className="two ov-two">
        <label className="f">Ngày mở<input className="input" type="date" max={today} value={f.opened_at} onChange={set('opened_at')} /></label>
        <label className="f">Ngày hết<input className="input" type="date" max={today} value={f.finished_at} onChange={set('finished_at')} /></label>
      </div>
      <label className="f">Ghi chú<input className="input" value={f.note} onChange={set('note')} maxLength={500} placeholder="VD: hơi chua, hợp pour over" /></label>
      {err && <p className="err-text" role="alert">{err}</p>}
    </Sheet>
  )
}

function GrinderSheet({ g, onClose }: { g: BarGrinderRow | null; onClose: () => void }) {
  const d = useData()
  const today = todayVn()
  const { busy, run } = useWrite()
  const usedIds = new Set((d.barGrinders ?? []).filter((x) => !x.ended_at && x.id !== g?.id).map((x) => x.unit_id))
  // Cối trong kho lấy ra dùng tạm: chỉ chiếc đã về Kho Lumi, chưa bán, chưa đang ở quầy
  const stock = d.unitView.filter((u) => u.is_received && (u.status === 'in_stock' || u.status === 'reserved') && !usedIds.has(u.unit_id))
  const [src, setSrc] = useState<'kho' | 'rieng'>(g ? (g.unit_id ? 'kho' : 'rieng') : 'rieng')
  const [unitId, setUnitId] = useState(g?.unit_id ?? '')
  const [name, setName] = useState(g?.name ?? '')
  const [kind, setKind] = useState<GrinderKind>(g?.kind ?? 'coi')
  const [started, setStarted] = useState(g?.started_at ?? today)
  const [note, setNote] = useState(g?.note ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const unit = d.unitView.find((u) => u.unit_id === unitId)

  const save = () => {
    const uid = src === 'kho' ? unitId || null : null
    const nm = (src === 'kho' && unit && !g ? `${unit.code} ${unit.model_name}` : name).trim()
    if (src === 'kho' && !uid) { setErr('Chọn cối trong kho.'); return }
    if (!nm) { setErr('Nhập tên cối.'); return }
    setErr(null)
    const row = { unit_id: uid, name: nm, kind, started_at: started || today, note: note.trim() || null }
    void run(() => (g ? updateVersioned('bar_grinders', g.id, g.version, row, 'Cối ở quầy') : insert('bar_grinders', row, 'Cối ở quầy')),
      g ? 'Đã lưu cối' : uid ? `Đã lấy ${nm} ra quầy` : 'Đã thêm cối', onClose)
  }

  return (
    <Sheet title={g ? g.name : 'Thêm cối / máy xay'} onClose={onClose}
      footer={del
        ? <div className="btn-row"><button className="btn btn-ghost" onClick={() => setDel(false)}>Không</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => g && run(() => remove('bar_grinders', g.id, g.version, 'Cối ở quầy'), 'Đã xoá cối (cùng các cỡ xay)', onClose)}>Xoá cối</button></div>
        : <div className={g ? 'btn-row' : ''}>
            {g && <button className="btn btn-ghost" onClick={() => setDel(true)}>Xoá</button>}
            <button className="btn btn-primary btn-block" id="cl-gr-save" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
          </div>}>
      {g && !g.ended_at && (
        <button className="btn btn-ghost" id="cl-gr-end" disabled={busy}
          onClick={() => run(() => updateVersioned('bar_grinders', g.id, g.version, { ended_at: today }, 'Cối ở quầy'), g.unit_id ? 'Đã trả cối về kho' : 'Đã ghi thôi dùng', onClose)}>
          {g.unit_id ? 'Trả về kho hôm nay' : 'Thôi dùng từ hôm nay'}
        </button>
      )}
      {g?.ended_at && (
        <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => updateVersioned('bar_grinders', g.id, g.version, { ended_at: null }, 'Cối ở quầy'), 'Đã dùng lại cối ở quầy', onClose)}>Dùng lại ở quầy</button>
      )}
      <div className="seg" role="group" aria-label="Loại">
        {(['coi', 'may'] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>)}
      </div>
      {!g && (
        <div className="seg" role="group" aria-label="Nguồn">
          <button type="button" aria-pressed={src === 'rieng'} onClick={() => setSrc('rieng')}>Của quầy</button>
          <button type="button" aria-pressed={src === 'kho'} onClick={() => setSrc('kho')}>Lấy từ kho dùng tạm</button>
        </div>
      )}
      {src === 'kho' ? (
        g ? (
          <p className="hint" style={{ margin: 0 }}>Cối trong kho: {unit ? <Link className="link-btn small" to={`/kho/${unit.unit_id}`}>{unit.code} {unit.model_name}</Link> : 'không còn trong kho'}</p>
        ) : (
          <label className="f">Cối trong kho
            <select className="input" id="cl-gr-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">Chọn cối…</option>
              {stock.map((u) => <option key={u.unit_id} value={u.unit_id}>{u.code} {u.model_name}{u.condition !== 'new' ? '' : ' (mới)'}</option>)}
            </select>
            <span className="hint">{stock.length ? 'Cối vẫn tính trong kho, ở Kho có nhãn "Ở quầy". Dùng xong nhớ sửa tình trạng (Như mới / Đã dùng).' : 'Không còn cối nào ở Kho Lumi.'}</span>
          </label>
        )
      ) : null}
      {(src === 'rieng' || g) && (
        <label className="f">Tên {kind === 'may' ? 'máy xay' : 'cối'}<input className="input" id="cl-gr-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={kind === 'may' ? 'VD: Eureka Mignon Specialita' : 'VD: Comandante C40'} /></label>
      )}
      <label className="f">Dùng từ ngày<input className="input" type="date" max={today} value={started} onChange={(e) => setStarted(e.target.value)} /></label>
      <label className="f">Ghi chú<input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="VD: pha thử cho khách" /></label>
      {err && <p className="err-text" role="alert">{err}</p>}
    </Sheet>
  )
}

function SettingSheet({ grinderId, row, onClose }: { grinderId: string; row: GrindSettingRow | null; onClose: () => void }) {
  const d = useData()
  const { busy, run } = useWrite()
  const g = d.barGrinders?.find((x) => x.id === grinderId)
  // Loại hạt: gợi ý từ gói đã mua, hạt đang pha và các cỡ xay đã ghi
  const beans = [...new Set([d.coffeeBar?.bean_name, ...(d.coffeeBags ?? []).map((b) => b.bean_name), ...(d.grindSettings ?? []).map((x) => settingBean(d, x))]
    .map((x) => (x ?? '').trim()).filter(Boolean))]
  const [bean, setBean] = useState(row ? settingBean(d, row) : d.coffeeBar?.bean_name ?? '')
  const [setting, setSetting] = useState(row?.setting ?? '')
  const [brew, setBrew] = useState(row?.brew ?? 'Espresso')
  const [note, setNote] = useState(row?.note ?? '')
  const [err, setErr] = useState<string | null>(null)

  const save = () => {
    if (!bean.trim()) { setErr('Nhập loại hạt.'); return }
    if (!setting.trim()) { setErr('Nhập cỡ xay (VD: 45 click, 3.2 vòng).'); return }
    setErr(null)
    const r = { grinder_id: grinderId, bag_id: null, bean_name: bean.trim(), setting: setting.trim(), brew: brew.trim() || null, note: note.trim() || null }
    void run(() => (row ? updateVersioned('grind_settings', row.id, row.version, r, 'Mức xay') : insert('grind_settings', r, 'Mức xay')),
      row ? 'Đã lưu cỡ xay' : 'Đã thêm cỡ xay', onClose)
  }

  return (
    <Sheet title={`Cỡ xay${g ? `, ${g.name}` : ''}`} onClose={onClose}
      footer={<div className={row ? 'btn-row' : ''}>
        {row && <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => remove('grind_settings', row.id, row.version, 'Cỡ xay'), 'Đã xoá cỡ xay', onClose)}>Xoá</button>}
        <button className="btn btn-primary btn-block" id="cl-set-save" disabled={busy} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
      </div>}>
      <label className="f">Loại hạt
        <input className="input" id="cl-set-bean" list="cl-beans" value={bean} onChange={(e) => setBean(e.target.value)} maxLength={120} placeholder="VD: Ethiopia Guji" />
        <datalist id="cl-beans">{beans.map((b) => <option key={b} value={b} />)}</datalist>
      </label>
      <label className="f">Cỡ xay<input className="input" id="cl-set" value={setting} onChange={(e) => setSetting(e.target.value)} maxLength={40} placeholder="VD: 45 click / 3.2 vòng" /></label>
      <div className="f" role="radiogroup" aria-label="Cách pha">
        <span className="muted small" style={{ fontWeight: 500 }}>Cách pha</span>
        <div className="chips" style={{ marginTop: 5, flexWrap: 'wrap' }}>
          {BREWS.map((b) => <button key={b} type="button" className="chip" role="radio" aria-checked={brew === b} aria-pressed={brew === b} onClick={() => setBrew(b)}>{b}</button>)}
        </div>
      </div>
      <label className="f">Ghi chú<input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="VD: 18g → 36g, 28s" /></label>
      {err && <p className="err-text" role="alert">{err}</p>}
    </Sheet>
  )
}
