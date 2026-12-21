-- Test CR-029 (023_kindle_recipe_toggle.sql): ẩn / hiện công thức pha trên Kindle. Dùng user thử 29 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('29292929-2929-2929-2929-292929292929', 'u29@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '29292929-2929-2929-2929-292929292929', false);
select public.bootstrap_user();
select public.kindle_new_token() as tok \gset
select t.eq((public.kindle_app_state()->>'show_recipe'), 'false', 'CR-029: mặc định ẩn công thức');
reset role;
set role anon;
select t.eq((public.kindle_snapshot(:'tok')->>'show_recipe'), 'false', 'CR-029: snapshot báo ẩn công thức');
reset role;
set role authenticated;
select t.eq((public.kindle_app_set_recipe(true)->>'show_recipe'), 'true', 'CR-029: bật hiện công thức');
reset role;
set role anon;
select t.eq((public.kindle_snapshot(:'tok')->>'show_recipe'), 'true', 'CR-029: snapshot báo hiện công thức');
select t.err('select public.kindle_app_set_recipe(false)', '42501', 'CR-029: anon không đổi được');
reset role;
