-- =============================================================================
-- Kho Cối — 020_kindle_cron.sql: CR-023 — lịch vẽ lại Kindle 15 phút / lần (pg_cron + pg_net).
-- Migration CỘNG THÊM, chạy lại được, 1 transaction. Không đổi dữ liệu có sẵn.
--   * private.kindle_cron (1 dòng: secret ngẫu nhiên + URL function), private.kindle_cron_tick()
--   * public.kindle_cron_check(secret)   Edge Function kindle-refresh hỏi lại secret
--   * cron job 'kindle-refresh'          Tắt lịch: select cron.unschedule('kindle-refresh');
-- Cài mới: KHÔNG cần file này — 001_schema_v2.sql / setup-v2.sql đã gồm CR-023.
-- =============================================================================
begin;

do $$
begin
  if to_regclass('private.kindle_config') is null then
    raise exception 'Chưa chạy 012_kindle.sql — chạy theo deploy-order.txt trước rồi mới chạy 020.';
  end if;
end $$;

-- CR-023: lịch vẽ lại Kindle 15 phút / lần. Lịch */15 của GitHub Actions thực tế chỉ chạy vài lần / ngày ⇒ pg_cron gọi
-- Edge Function kindle-refresh (pg_net) ở phút 12 / 27 / 42 / 57, vài phút trước khi Kindle tải ảnh (phút 1 / 16 / 31 / 46),
-- từ 5:12 tới 22:57 giờ VN (đêm Kindle ngủ). Function nhận ra lịch nhờ secret ngẫu nhiên sinh ngay trong database
-- (private.kindle_cron, không ai đọc được qua API) và hỏi lại kindle_cron_check - không cần chép tay secret nào.
-- Máy không có pg_cron / pg_net (PostgreSQL trơn để test) ⇒ bỏ qua phần đặt lịch.
create table if not exists private.kindle_cron (
  id     boolean primary key default true check (id),
  secret text not null default (replace(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, '-', '')),
  url    text not null default 'https://vhbsjgkeoqtrvwnsfyic.supabase.co/functions/v1/kindle-refresh'
);
alter table private.kindle_cron enable row level security;
revoke all on private.kindle_cron from public, anon, authenticated;
insert into private.kindle_cron (id) values (true) on conflict (id) do nothing;

create or replace function public.kindle_cron_check(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.kindle_cron c where c.secret = p_secret)
$$;
revoke execute on function public.kindle_cron_check(text) from public;
grant execute on function public.kindle_cron_check(text) to anon, authenticated;

create or replace function private.kindle_cron_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare c private.kindle_cron;
begin
  if not exists (select 1 from private.kindle_config) then return; end if;   -- chưa ai dùng Kindle
  select * into c from private.kindle_cron;
  perform net.http_post(
    url := c.url,
    body := '{}'::jsonb,
    headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'x-kindle-cron', c.secret),
    timeout_milliseconds := 15000);
end $$;
revoke execute on function private.kindle_cron_tick() from public, anon, authenticated;

do $$
begin
  if (select count(*) from pg_available_extensions where name in ('pg_cron', 'pg_net')) < 2 then
    raise notice 'CR-023: không có pg_cron / pg_net - bỏ qua lịch vẽ lại Kindle.';
    return;
  end if;
  create extension if not exists pg_cron with schema pg_catalog;
  create extension if not exists pg_net with schema extensions;
  -- giờ UTC: 22-23 + 0-15 = 5h-22h59 giờ VN. Trùng tên ⇒ pg_cron thay lịch cũ.
  perform cron.schedule('kindle-refresh', '12,27,42,57 22-23,0-15 * * *', 'select private.kindle_cron_tick()');
end $$;

commit;
