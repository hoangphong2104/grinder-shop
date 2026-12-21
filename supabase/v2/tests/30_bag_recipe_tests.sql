-- Test CR-028 (022_bag_recipe.sql): công thức pha riêng từng gói. Dùng user thử 28 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('28282828-2828-2828-2828-282828282828', 'u28@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '28282828-2828-2828-2828-282828282828', false);
select public.bootstrap_user();
select (private.today_vn() - 9)::text as d9, (private.today_vn() - 2)::text as d2 \gset
insert into public.coffee_bags (bean_name, roast_date, opened_at) values ('Peru G1', :'d9', :'d2') returning id as b1 \gset
insert into public.coffee_bags (bean_name, roast_date, opened_at, dose_g, yield_g, time_s, temp_c, pour_water_g)
  values ('Kenya AA', :'d9', :'d2', 20, 45, 30, 94, 300) returning id as b2 \gset
insert into public.coffee_bar (bag_id, bean_name, dose_g, yield_g, time_s, temp_c, pour_dose_g, pour_water_g) values (:'b1', 'Peru G1', 18, 36, 28, 93, 15, 250);
select public.kindle_new_token() as tok \gset
reset role;
set role anon;
select t.eq((public.kindle_snapshot(:'tok')->'coffee_bar'->>'dose_g')::numeric, 18::numeric, 'CR-028: gói chưa có công thức ⇒ dùng công thức chung');
select t.eq((select (e->'recipe'->>'dose_g')::numeric::int || '/' || (e->'recipe'->>'pour_water_g') || '/' || (e->'recipe'->>'pour_dose_g')::numeric::int
               from jsonb_array_elements(public.kindle_snapshot(:'tok')->'open_bags') e where e->>'bean_name' = 'Kenya AA'),
            '20/300/15', 'CR-028: gói có công thức riêng; trường trống lấy công thức chung');
reset role;
set role authenticated;
update public.coffee_bags set dose_g = 19, yield_g = 40 where id = :'b1';
reset role;
set role anon;
select t.eq((public.kindle_snapshot(:'tok')->'coffee_bar'->>'yield_g')::numeric, 40::numeric, 'CR-028: gói đang pha có công thức riêng ⇒ Kindle dùng của gói');
select t.eq((public.kindle_snapshot(:'tok')->'coffee_bar'->>'time_s')::int, 28, 'CR-028: trường gói trống ⇒ công thức chung');
reset role;
set role authenticated;
select t.err(format('update public.coffee_bags set temp_c = 120 where id = %L', :'b1'), '23514', 'CR-028: nhiệt độ ngoài 50..100 bị từ chối');
reset role;
