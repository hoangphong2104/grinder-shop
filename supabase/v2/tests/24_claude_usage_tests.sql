-- Test CR-019 (016_claude_usage.sql): status line Claude Code gửi mức dùng gói (token Kindle) ⇒ kindle_snapshot.claude_usage.
-- Dùng user thử 19 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('19191919-1919-1919-1919-191919191919', 'u19@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '19191919-1919-1919-1919-191919191919', false);
select public.bootstrap_user();
select public.kindle_new_token() as tok \gset
reset role;
set role anon;
select t.eq(jsonb_typeof(public.kindle_snapshot(:'tok')->'claude_usage'), 'null', 'CR-019: chưa gửi ⇒ claude_usage null');
select public.kindle_set_claude_usage(:'tok', 23.46, 1764835200, 41.2, 1765267200);
select t.eq((public.kindle_snapshot(:'tok')->'claude_usage'->'five_hour'->>'used_percentage') || '/'
            || (public.kindle_snapshot(:'tok')->'claude_usage'->'seven_day'->>'resets_at'), '23.5/1765267200',
            'CR-019: snapshot có % phiên 5 giờ (làm tròn 1 số lẻ) + giờ reset 7 ngày');
select t.eq((public.kindle_snapshot(:'tok')->'claude_usage' ? 'updated_at'), true, 'CR-019: kèm thời điểm gửi');
-- Chỉ có phiên 5 giờ (cửa sổ 7 ngày vắng) ⇒ bỏ seven_day
select public.kindle_set_claude_usage(:'tok', 5, null, null, null);
select t.eq((public.kindle_snapshot(:'tok')->'claude_usage' ? 'seven_day'), false, 'CR-019: cửa sổ vắng thì bỏ');
select t.err(format('select public.kindle_set_claude_usage(%L, -1)', :'tok'), 'INVALID_INPUT', 'CR-019: % âm bị từ chối');
select t.err(format('select public.kindle_set_claude_usage(%L, 10, 12)', :'tok'), 'INVALID_INPUT', 'CR-019: resets_at sai dạng bị từ chối');
select t.err(format('select public.kindle_set_claude_usage(%L)', :'tok'), 'INVALID_INPUT', 'CR-019: không có số nào bị từ chối');
select t.err(format('select public.kindle_set_claude_usage(%L, 10)', repeat('b', 64)), 'INVALID_TOKEN', 'CR-019: token sai');
reset role;
