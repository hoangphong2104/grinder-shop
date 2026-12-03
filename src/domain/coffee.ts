import { daysBetween } from './units.ts'

/** CR-014 Quầy cà phê: tuổi hạt + ước tính còn bao nhiêu shot. Pure (ngày dạng YYYY-MM-DD theo giờ VN). Kindle dùng cùng công thức. */

export type BeanStage = 'resting' | 'peak' | 'stale'
export const BEAN_STAGE_LABEL: Record<BeanStage, string> = { resting: 'Đang nghỉ', peak: 'Đang ngon', stale: 'Sắp cũ' }

export interface CoffeeBarInput {
  roast_date: string | null
  opened_at: string | null
  bag_g: number | null
  dose_g: number
  shots_per_day: number
  rest_days: number
  peak_days: number
}

/** Tuổi hạt (ngày từ ngày rang) + giai đoạn: < rest = nghỉ, ≤ peak = ngon, > peak = sắp cũ. null nếu chưa có ngày rang. */
export function beanAge(cb: Pick<CoffeeBarInput, 'roast_date' | 'rest_days' | 'peak_days'>, today: string): { days: number; stage: BeanStage } | null {
  if (!cb.roast_date) return null
  const days = daysBetween(cb.roast_date, today) ?? 0
  return { days, stage: days < cb.rest_days ? 'resting' : days <= cb.peak_days ? 'peak' : 'stale' }
}

/** Ước tính còn bao nhiêu shot / ngày: túi (g) − số ngày đã mở × shot/ngày × liều. null nếu thiếu khối lượng túi / ngày mở. */
export function shotsLeft(cb: Pick<CoffeeBarInput, 'opened_at' | 'bag_g' | 'dose_g' | 'shots_per_day'>, today: string): { shots: number; days: number; low: boolean } | null {
  if (!cb.bag_g || !cb.opened_at || !(cb.dose_g > 0) || !(cb.shots_per_day > 0)) return null
  const used = (daysBetween(cb.opened_at, today) ?? 0) * cb.shots_per_day * cb.dose_g
  const shots = Math.max(0, Math.floor((cb.bag_g - used) / cb.dose_g))
  return { shots, days: Math.floor(shots / cb.shots_per_day), low: shots <= cb.shots_per_day * 3 }
}
