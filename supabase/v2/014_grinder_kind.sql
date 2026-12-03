-- =============================================================================
-- Kho Cối — 014_grinder_kind.sql: CR-016 — loại cối ở quầy (cối tay / máy xay).
-- Migration CỘNG THÊM, chạy lại được, 1 transaction. Cối đã có ⇒ mặc định 'coi' (cối tay).
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-016.
-- =============================================================================
begin;
-- CR-016: loại cối ở quầy - 'coi' = cối tay, 'may' = máy xay điện (Quầy cà phê lấy cối / máy làm dữ liệu gốc, cỡ xay theo loại hạt).
alter table public.bar_grinders add column if not exists kind text not null default 'coi';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bar_grinders_kind_check') then
    alter table public.bar_grinders add constraint bar_grinders_kind_check check (kind in ('coi', 'may'));
  end if;
end $$;
grant insert (kind) on public.bar_grinders to authenticated;
grant update (kind) on public.bar_grinders to authenticated;
commit;
notify pgrst, 'reload schema';
