-- Test CR-015 (013_coffee_log.sql): gói cà phê, cối dùng ở quầy (cối kho dùng tạm), mức xay theo cối + gói.
-- Chạy trên DB đã có 013 (cài mới 001, hoặc DB thật mô phỏng + 013). Dùng user 1 (có chiếc cối từ test 03) + user 16 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('16161616-1616-1616-1616-161616161616', 'u16@test.local') on conflict (id) do nothing;
delete from public.grind_settings where user_id in ('11111111-1111-1111-1111-111111111111', '16161616-1616-1616-1616-161616161616');
delete from public.bar_grinders   where user_id in ('11111111-1111-1111-1111-111111111111', '16161616-1616-1616-1616-161616161616');
delete from public.coffee_bags    where user_id in ('11111111-1111-1111-1111-111111111111', '16161616-1616-1616-1616-161616161616');
select id as u1 from public.units where user_id = '11111111-1111-1111-1111-111111111111' order by code limit 1 \gset
select id as u16unit from public.units where user_id <> '11111111-1111-1111-1111-111111111111' limit 1 \gset

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

-- ---------- coffee_bags ----------
insert into public.coffee_bags (bean_name, roaster, roast_date, bag_g, price_vnd)
values ('Ethiopia Guji', 'Lumi', private.today_vn() - 10, 250, 320000) returning id as b1 \gset
select t.eq((select user_id::text || '/' || version || '/' || (bought_at = private.today_vn()) from public.coffee_bags where id = :'b1'),
            '11111111-1111-1111-1111-111111111111/1/true', 'CR-015: thêm gói - user_id tự gán, version 1, ngày mua mặc định hôm nay');
update public.coffee_bags set opened_at = private.today_vn() - 2 where id = :'b1';
select t.eq((select version from public.coffee_bags where id = :'b1'), 2, 'CR-015: mở gói - version tăng');
select t.err(format('update public.coffee_bags set finished_at = private.today_vn() - 5 where id = %L', :'b1'), '23514',
             'CR-015: ngày hết không được trước ngày mở');
select t.err('insert into public.coffee_bags (bean_name) values (''  '')', '23514', 'CR-015: tên hạt không được trống');
select t.err(format('update public.coffee_bags set version = 9 where id = %L', :'b1'), '42501', 'CR-015: client không sửa version');

-- ---------- bar_grinders: cối trong kho dùng tạm + cối riêng ----------
insert into public.bar_grinders (unit_id, name) values (:'u1', 'Cối kho dùng tạm') returning id as g1 \gset
insert into public.bar_grinders (name, note) values ('Comandante C40 (của shop)', 'cối riêng') returning id as g2 \gset
select t.eq((select count(*)::int from public.bar_grinders where ended_at is null), 2, 'CR-015: 2 cối đang dùng ở quầy');
select t.err(format('insert into public.bar_grinders (unit_id, name) values (%L, %L)', :'u1', 'Trùng'), '23505',
             'CR-015: 1 cối trong kho chỉ đang dùng ở quầy 1 lần');
select t.err(format('insert into public.bar_grinders (unit_id, name) values (%L, %L)', :'u16unit', 'Cối người khác'), '23503',
             'CR-015: không gắn được cối kho của người khác');
select t.err(format('update public.bar_grinders set ended_at = started_at - 1 where id = %L', :'g1'), '23514',
             'CR-015: ngày trả kho không được trước ngày lấy ra');
update public.bar_grinders set ended_at = private.today_vn() where id = :'g1';
insert into public.bar_grinders (unit_id, name) values (:'u1', 'Lấy ra lần 2') returning id as g3 \gset
select t.eq((select count(*)::int from public.bar_grinders where unit_id = :'u1'), 2, 'CR-015: trả kho rồi lấy ra lại được (giữ lịch sử)');

-- ---------- grind_settings ----------
insert into public.grind_settings (grinder_id, bag_id, setting, brew) values (:'g3', :'b1', '45 click', 'Espresso') returning id as s1 \gset
insert into public.grind_settings (grinder_id, bean_name, setting, brew) values (:'g2', 'Cà Đà Lạt rang mộc', '2.8 vòng', 'Pour over');
select t.eq((select string_agg(setting || '/' || coalesce(brew, ''), ',' order by setting) from public.grind_settings),
            '2.8 vòng/Pour over,45 click/Espresso', 'CR-015: mức xay theo cối + gói / loại cà + cách pha');
select t.err(format('insert into public.grind_settings (grinder_id, setting) values (%L, %L)', :'g3', ' '), '23514', 'CR-015: mức xay không được trống');
delete from public.coffee_bags where id = :'b1';
select t.eq((select (bag_id is null)::text || '/' || setting from public.grind_settings where id = :'s1'), 'true/45 click',
            'CR-015: xoá gói - mức xay giữ lại, bỏ liên kết gói');
delete from public.bar_grinders where id = :'g3';
select t.eq((select count(*)::int from public.grind_settings where id = :'s1'), 0, 'CR-015: xoá cối ở quầy - xoá luôn mức xay của cối đó');

-- ---------- RLS ----------
select set_config('request.jwt.claim.sub', '16161616-1616-1616-1616-161616161616', false);
select t.eq((select count(*)::int from public.coffee_bags) + (select count(*)::int from public.bar_grinders) + (select count(*)::int from public.grind_settings),
            0, 'CR-015: RLS - người khác không thấy gói / cối / mức xay');
select t.err(format('insert into public.grind_settings (grinder_id, setting) values (%L, %L)', :'g2', '1'), '23503',
             'CR-015: không gắn mức xay vào cối của người khác');
delete from public.bar_grinders where id = :'g2';
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select t.eq((select count(*)::int from public.bar_grinders where id = :'g2'), 1, 'CR-015: RLS - người khác không xoá được');
reset role;
select t.eq((select count(*)::int from pg_publication_tables where pubname = 'supabase_realtime'
              and tablename in ('coffee_bags', 'bar_grinders', 'grind_settings')), 3, 'CR-015: 3 bảng có realtime');
-- Dọn dữ liệu test (DB nâng cấp chạy file này sau DB cài mới, cùng user 1)
delete from public.grind_settings where user_id = '11111111-1111-1111-1111-111111111111';
delete from public.bar_grinders   where user_id = '11111111-1111-1111-1111-111111111111';
