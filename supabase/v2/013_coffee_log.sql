-- =============================================================================
-- Kho Cối — 013_coffee_log.sql: CR-015 — nhật ký quầy cà phê: gói cà phê đã mua (mua bao lâu, mở / hết),
--   cối dùng ở quầy (cối trong kho lấy ra dùng tạm hoặc cối riêng), mức xay (số click) cho từng loại cà / cách pha.
-- Migration CỘNG THÊM, chạy lại được, 1 transaction. Không đổi dữ liệu có sẵn.
--   * coffee_bags / bar_grinders / grind_settings   bảng mới, client ghi trực tiếp (RLS theo user), touch_row, realtime
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-015.
-- =============================================================================
begin;
-- -----------------------------------------------------------------------------
-- 6e. CR-015 Nhật ký quầy cà phê: gói cà phê đã mua, cối dùng ở quầy (cối lấy từ kho dùng tạm hoặc cối riêng),
--   mức xay (số click) theo cối + gói / loại cà + cách pha. Client ghi trực tiếp (như warehouses), RLS theo user,
--   khoá lạc quan version (touch_row), có realtime. Khoá ngoại kèm user_id ⇒ chỉ trỏ được tới dữ liệu của mình.
create table if not exists public.coffee_bags (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bean_name    text not null check (length(btrim(bean_name)) between 1 and 120),
  roaster      text check (length(roaster) <= 120),
  roast_date   date,
  bought_at    date not null default private.today_vn(),
  bag_g        int check (bag_g between 1 and 5000),
  price_vnd    bigint check (price_vnd >= 0),
  opened_at    date,
  finished_at  date,
  note         text check (length(note) <= 500),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  version      int not null default 1,
  unique (id, user_id),
  constraint coffee_bags_finished_after_open check (finished_at is null or opened_at is null or finished_at >= opened_at)
);
create index if not exists coffee_bags_user_bought_idx on public.coffee_bags (user_id, bought_at desc);

create table if not exists public.bar_grinders (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  unit_id     uuid,
  name        text not null check (length(btrim(name)) between 1 and 120),
  started_at  date not null default private.today_vn(),
  ended_at    date,
  note        text check (length(note) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  unique (id, user_id),
  constraint bar_grinders_unit_fk foreign key (unit_id, user_id) references public.units (id, user_id) on delete set null (unit_id),
  constraint bar_grinders_ended_after_start check (ended_at is null or ended_at >= started_at)
);
-- 1 cối trong kho chỉ "đang dùng ở quầy" 1 lần tại 1 thời điểm
create unique index if not exists bar_grinders_unit_active_uq on public.bar_grinders (unit_id) where ended_at is null and unit_id is not null;
create index if not exists bar_grinders_user_idx on public.bar_grinders (user_id, started_at desc);

create table if not exists public.grind_settings (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  grinder_id  uuid not null,
  bag_id      uuid,
  bean_name   text check (length(bean_name) <= 120),
  setting     text not null check (length(btrim(setting)) between 1 and 40),
  brew        text check (length(brew) <= 40),
  note        text check (length(note) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  constraint grind_settings_grinder_fk foreign key (grinder_id, user_id) references public.bar_grinders (id, user_id) on delete cascade,
  constraint grind_settings_bag_fk foreign key (bag_id, user_id) references public.coffee_bags (id, user_id) on delete set null (bag_id)
);
create index if not exists grind_settings_grinder_idx on public.grind_settings (grinder_id);
create index if not exists grind_settings_bag_idx on public.grind_settings (bag_id);

drop trigger if exists coffee_bags_touch on public.coffee_bags;
create trigger coffee_bags_touch before insert or update on public.coffee_bags for each row execute function private.touch_row();
drop trigger if exists bar_grinders_touch on public.bar_grinders;
create trigger bar_grinders_touch before insert or update on public.bar_grinders for each row execute function private.touch_row();
drop trigger if exists grind_settings_touch on public.grind_settings;
create trigger grind_settings_touch before insert or update on public.grind_settings for each row execute function private.touch_row();

revoke all on public.coffee_bags, public.bar_grinders, public.grind_settings from anon, authenticated;
grant select, delete on public.coffee_bags, public.bar_grinders, public.grind_settings to authenticated;
grant insert (bean_name, roaster, roast_date, bought_at, bag_g, price_vnd, opened_at, finished_at, note) on public.coffee_bags to authenticated;
grant update (bean_name, roaster, roast_date, bought_at, bag_g, price_vnd, opened_at, finished_at, note) on public.coffee_bags to authenticated;
grant insert (unit_id, name, started_at, ended_at, note) on public.bar_grinders to authenticated;
grant update (unit_id, name, started_at, ended_at, note) on public.bar_grinders to authenticated;
grant insert (grinder_id, bag_id, bean_name, setting, brew, note) on public.grind_settings to authenticated;
grant update (grinder_id, bag_id, bean_name, setting, brew, note) on public.grind_settings to authenticated;
alter table public.coffee_bags enable row level security;
alter table public.bar_grinders enable row level security;
alter table public.grind_settings enable row level security;
drop policy if exists coffee_bags_owner on public.coffee_bags;
create policy coffee_bags_owner on public.coffee_bags for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists bar_grinders_owner on public.bar_grinders;
create policy bar_grinders_owner on public.bar_grinders for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists grind_settings_owner on public.grind_settings;
create policy grind_settings_owner on public.grind_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['coffee_bags', 'bar_grinders', 'grind_settings'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

commit;
notify pgrst, 'reload schema';
