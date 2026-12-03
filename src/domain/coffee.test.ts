import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beanAge, shotsLeft } from './coffee.ts';
import { daysBetween } from './units.ts';

const cb = { roast_date: '2026-11-21', opened_at: '2026-12-01', bag_g: 250, dose_g: 18, shots_per_day: 2, rest_days: 7, peak_days: 35 };

test('CR-014: daysBetween không lệch qua tháng / năm', () => {
  assert.equal(daysBetween('2026-11-21', '2026-12-04'), 13);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2026-12-04', '2026-12-04'), 0);
});

test('CR-014: tuổi hạt + giai đoạn nghỉ / ngon / sắp cũ', () => {
  assert.deepEqual(beanAge(cb, '2026-11-25'), { days: 4, stage: 'resting' });
  assert.deepEqual(beanAge(cb, '2026-11-28'), { days: 7, stage: 'peak' });     // đúng mốc rest = bắt đầu ngon
  assert.deepEqual(beanAge(cb, '2026-12-26'), { days: 35, stage: 'peak' });    // đúng mốc peak vẫn ngon
  assert.deepEqual(beanAge(cb, '2026-12-27'), { days: 36, stage: 'stale' });
  assert.equal(beanAge({ ...cb, roast_date: null }, '2026-12-04'), null);
  assert.deepEqual(beanAge(cb, '2026-11-01'), { days: 0, stage: 'resting' }); // ngày rang sau hôm nay ⇒ 0
});

test('CR-014: còn bao nhiêu shot (250g, 18g × 2 shot/ngày)', () => {
  assert.deepEqual(shotsLeft(cb, '2026-12-01'), { shots: 13, days: 6, low: false }); // mở hôm nay: 250 / 18 = 13
  assert.deepEqual(shotsLeft(cb, '2026-12-04'), { shots: 7, days: 3, low: false });  // 250 − 3 × 36 = 142 g ⇒ 7
  assert.deepEqual(shotsLeft(cb, '2026-12-05'), { shots: 5, days: 2, low: true });   // 106 g ⇒ 5 ≤ 6 ⇒ sắp hết
  assert.deepEqual(shotsLeft(cb, '2026-12-20'), { shots: 0, days: 0, low: true });   // không âm
  assert.equal(shotsLeft({ ...cb, bag_g: null }, '2026-12-04'), null);
  assert.equal(shotsLeft({ ...cb, opened_at: null }, '2026-12-04'), null);
});
