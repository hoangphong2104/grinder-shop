-- Test CR-020 (017_reminders.sql): phím tắt iPhone gửi Lời nhắc (token Kindle) ⇒ kindle_snapshot.reminders.
-- Dùng user thử 20 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('20202020-2020-2020-2020-202020202020', 'u20@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '20202020-2020-2020-2020-202020202020', false);
select public.bootstrap_user();
select public.kindle_new_token() as tok \gset
reset role;
set role anon;
select t.eq(jsonb_typeof(public.kindle_snapshot(:'tok')->'reminders'), 'null', 'CR-020: chưa gửi ⇒ reminders null');
select t.eq(public.kindle_set_reminders(:'tok', E'|Việc nhà|Mua sữa\r\n2026-12-10 00:00|Công việc|Gửi báo giá | bản 2\n\n2026-12-05 09:30||Gọi kho VN\nGhi chú trơn\n2026-13-40 10:00|X|Ngày sai'), 5,
            'CR-020: đếm 5 lời nhắc (bỏ dòng trống)');
select t.eq((select string_agg(e->>'title', ' / ') from jsonb_array_elements(public.kindle_snapshot(:'tok')->'reminders'->'items') e),
            'Gọi kho VN / Gửi báo giá | bản 2 / Mua sữa / Ghi chú trơn / Ngày sai',
            'CR-020: có hạn trước theo hạn, không hạn sau theo thứ tự; tiêu đề giữ dấu |');
select t.eq((public.kindle_snapshot(:'tok')->'reminders'->'items'->0->>'due') || ' ' || (public.kindle_snapshot(:'tok')->'reminders'->'items'->0->>'time'),
            '2026-12-05 09:30', 'CR-020: ngày + giờ');
select t.eq((public.kindle_snapshot(:'tok')->'reminders'->'items'->1 ? 'time'), false, 'CR-020: giờ 00:00 = chỉ có ngày');
select t.eq((public.kindle_snapshot(:'tok')->'reminders'->'items'->2->>'list'), 'Việc nhà', 'CR-020: tên danh sách');
select t.eq((public.kindle_snapshot(:'tok')->'reminders'->'items'->3 ? 'list'), false, 'CR-020: dòng trơn = chỉ tiêu đề');
select t.eq((public.kindle_snapshot(:'tok')->'reminders' ? 'updated_at'), true, 'CR-020: kèm thời điểm gửi');
select t.eq(public.kindle_set_reminders(:'tok', ''), 0, 'CR-020: hết việc ⇒ danh sách rỗng');
select t.eq(jsonb_array_length(public.kindle_snapshot(:'tok')->'reminders'->'items'), 0, 'CR-020: snapshot rỗng sau khi gửi rỗng');
select t.eq(public.kindle_set_reminders(:'tok', (select string_agg('việc ' || i, E'\n') from generate_series(1, 80) i)), 50, 'CR-020: tối đa 50 dòng');
select t.err(format('select public.kindle_set_reminders(%L, null)', :'tok'), 'INVALID_INPUT', 'CR-020: null bị từ chối');
select t.err(format('select public.kindle_set_reminders(%L, %L)', :'tok', repeat('x', 20001)), 'INVALID_INPUT', 'CR-020: quá dài bị từ chối');
select t.err(format('select public.kindle_set_reminders(%L, %L)', repeat('b', 64), 'a'), 'INVALID_TOKEN', 'CR-020: token sai');
reset role;
