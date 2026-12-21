-- Test CR-027 (021_kindle_bags_claude.sql): Kindle hiện mọi gói đang mở; ẩn / hiện Claude usage. Dùng user thử 27 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('27272727-2727-2727-2727-272727272727', 'u27@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '27272727-2727-2727-2727-272727272727', false);
select public.bootstrap_user();
select (private.today_vn() - 9)::text as d9, (private.today_vn() - 4)::text as d4, (private.today_vn() - 1)::text as d1 \gset
insert into public.coffee_bags (bean_name, roaster, roast_date, opened_at) values ('Peru G1', 'Blue in Green', :'d9', :'d4') returning id as b1 \gset
insert into public.coffee_bags (bean_name, roaster, roast_date, opened_at) values ('Kenya AA', 'Lumi', :'d9', :'d1') returning id as b2 \gset
insert into public.coffee_bags (bean_name, opened_at, finished_at) values ('Hết rồi', :'d9', :'d4');
insert into public.coffee_bags (bean_name) values ('Chưa mở');
insert into public.bar_grinders (name, kind) values ('DF64 Gen 2.4', 'may') returning id as g1 \gset
insert into public.grind_settings (grinder_id, bean_name, setting, brew) values (:'g1', 'Peru G1', '16', 'Espresso'), (:'g1', 'Kenya AA', '14', 'Espresso');
insert into public.coffee_bar (bag_id, bean_name) values (:'b1', 'Peru G1');
select public.kindle_new_token() as tok \gset
select t.eq((public.kindle_app_state()->>'show_claude'), 'false', 'CR-027: mặc định ẩn Claude usage');
reset role;
set role anon;
select public.kindle_set_claude_usage(:'tok', 40, null, 60, null);
select t.eq((select string_agg(e->>'bean_name' || ':' || (e->>'current'), ',') from jsonb_array_elements(public.kindle_snapshot(:'tok')->'open_bags') e),
            'Peru G1:true,Kenya AA:false', 'CR-027: mọi gói đang mở, gói đang pha trước; bỏ gói hết / chưa mở');
select t.eq((public.kindle_snapshot(:'tok')->'open_bags'->1->'grind'->0->>'setting'), '14', 'CR-027: cỡ xay theo từng loại hạt');
select t.eq(jsonb_typeof(public.kindle_snapshot(:'tok')->'claude_usage'), 'null', 'CR-027: ẩn ⇒ snapshot không có Claude usage');
reset role;
set role authenticated;
select public.kindle_app_set_claude(true);
reset role;
set role anon;
select t.eq((public.kindle_snapshot(:'tok')->'claude_usage'->'seven_day'->>'used_percentage')::numeric, 60::numeric, 'CR-027: bật ⇒ có Claude usage');
select t.err(format('select public.kindle_app_set_claude(true)'), '42501', 'CR-027: anon không đổi được');
reset role;
