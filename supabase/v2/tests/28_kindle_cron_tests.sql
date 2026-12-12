-- Test CR-023 (020_kindle_cron.sql): lịch vẽ lại Kindle. PostgreSQL trơn không có pg_net ⇒ giả lập net.http_post.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
create schema if not exists net;
create table if not exists net.calls (url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.calls values (url, body, headers) returning 1::bigint $$;
truncate net.calls;
select t.eq((select count(*)::int from private.kindle_cron), 1, 'CR-023: đúng 1 dòng secret');
select t.eq((select length(secret) from private.kindle_cron), 64, 'CR-023: secret 64 ký tự');
select secret as sec from private.kindle_cron \gset
select private.kindle_cron_tick();
select t.eq((select count(*)::int from net.calls where headers->>'x-kindle-cron' = :'sec' and url like '%/functions/v1/kindle-refresh'), 1,
            'CR-023: tick gọi kindle-refresh 1 lần kèm secret');
set role anon;
select t.eq(public.kindle_cron_check(:'sec'), true, 'CR-023: secret đúng');
select t.eq(public.kindle_cron_check('sai'), false, 'CR-023: secret sai');
select t.eq(public.kindle_cron_check(null), false, 'CR-023: secret null');
reset role;
select t.eq(has_table_privilege('anon', 'private.kindle_cron', 'select') or has_table_privilege('authenticated', 'private.kindle_cron', 'select'), false,
            'CR-023: API không đọc được secret');
select t.eq(has_function_privilege('anon', 'private.kindle_cron_tick()', 'execute') or has_function_privilege('authenticated', 'private.kindle_cron_tick()', 'execute'), false,
            'CR-023: API không tự gọi tick được');
drop schema net cascade;
