-- Test CR-017 (015_coffee_bag_recipes.sql): Đang pha trỏ tới gói, công thức Pour over / Phin, kindle_snapshot lấy hạt từ gói
-- + cỡ xay theo cách pha. Dùng user thử 17 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('17171717-1717-1717-1717-171717171717', 'u17@test.local'),
                                         ('18181818-1818-1818-1818-181818181818', 'u18@test.local') on conflict (id) do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '17171717-1717-1717-1717-171717171717', false);
select public.bootstrap_user();
select (private.today_vn() - 9)::text as d9, (private.today_vn() - 4)::text as d4 \gset

insert into public.coffee_bags (bean_name, roaster, roast_date, bag_g, opened_at) values ('Peru G1', 'Lumi', :'d9', 500, :'d4') returning id as bag1 \gset
insert into public.coffee_bags (bean_name, roast_date, bag_g) values ('Ethiopia Guji', :'d4', 250) returning id as bag2 \gset
insert into public.bar_grinders (name, kind) values ('DF64 Gen 2.4', 'may') returning id as g1 \gset
insert into public.bar_grinders (name, kind) values ('K Ultra', 'coi') returning id as g2 \gset
insert into public.bar_grinders (name, kind, ended_at) values ('Cối cũ', 'coi', private.today_vn()) returning id as g3 \gset
insert into public.grind_settings (grinder_id, bean_name, setting, brew) values
  (:'g1', 'Peru G1', '16', 'Espresso'), (:'g2', 'peru g1 ', '2.3 click', 'Espresso'), (:'g2', 'Peru G1', '8 click', 'Pour over'),
  (:'g2', 'Peru G1', '12 click', 'Phin'), (:'g3', 'Peru G1', '99', 'Espresso'), (:'g1', 'Ethiopia Guji', '14', 'Espresso');

-- Chưa chọn gói: hạt cũ của coffee_bar
insert into public.coffee_bar (bean_name, roast_date, bag_g) values ('Hạt cũ', :'d9', 250);
select t.eq((select bag_id from public.coffee_bar), null::uuid, 'CR-017: chưa chọn gói ⇒ bag_id null');
-- Chọn gói 1 + công thức pour / phin
update public.coffee_bar set bag_id = :'bag1', pour_dose_g = 15, pour_water_g = 250, pour_time_s = 180, pour_temp_c = 93,
       phin_dose_g = 20, phin_water_g = 80;
select t.eq((select pour_water_g || '/' || phin_dose_g from public.coffee_bar), '250/20.0', 'CR-017: lưu công thức Pour over / Phin');
select t.err('update public.coffee_bar set pour_temp_c = 120', '23514', 'CR-017: nhiệt độ pour over ngoài 50..100 bị từ chối');

-- Kindle: hạt lấy từ gói, cỡ xay theo cách pha (bỏ cối đã thôi dùng), khớp tên không phân biệt hoa thường / khoảng trắng
reset role;
select set_config('request.jwt.claim.sub', '17171717-1717-1717-1717-171717171717', false);
set role authenticated;
select public.kindle_new_token() as tok \gset
reset role;
set role anon;
select public.kindle_snapshot(:'tok')->'coffee_bar' as cbj \gset
reset role;
select t.eq((:'cbj'::jsonb->>'bean_name') || '/' || (:'cbj'::jsonb->>'roaster') || '/' || (:'cbj'::jsonb->>'bag_g') || '/' || (:'cbj'::jsonb->>'opened_at'),
            'Peru G1/Lumi/500/' || :'d4', 'CR-017: Kindle lấy hạt từ gói đang pha (cùng khoá như cũ)');
select t.eq((select string_agg((e->>'brew') || ':' || (e->>'grinder') || '=' || (e->>'setting'), ' | ' order by ord)
               from jsonb_array_elements(:'cbj'::jsonb->'grind') with ordinality x(e, ord)),
            'Espresso:K Ultra=2.3 click | Espresso:DF64 Gen 2.4=16 | Pour over:K Ultra=8 click | Phin:K Ultra=12 click',
            'CR-017: Kindle có cỡ xay theo cách pha (cối tay trước máy, bỏ cối đã thôi dùng, chỉ loại hạt đang pha)');
select t.eq((:'cbj'::jsonb->>'pour_water_g'), '250', 'CR-017: Kindle có công thức Pour over');

-- Xoá gói đang pha ⇒ bag_id null (không chặn)
set role authenticated;
select set_config('request.jwt.claim.sub', '17171717-1717-1717-1717-171717171717', false);
delete from public.coffee_bags where id = :'bag1';
select t.eq((select bag_id from public.coffee_bar), null::uuid, 'CR-017: xoá gói đang pha ⇒ bag_id null');
-- Không trỏ được tới gói của người khác
select set_config('request.jwt.claim.sub', '18181818-1818-1818-1818-181818181818', false);
insert into public.coffee_bags (bean_name) values ('Gói của u18') returning id as bag18 \gset
select set_config('request.jwt.claim.sub', '17171717-1717-1717-1717-171717171717', false);
select t.err(format('update public.coffee_bar set bag_id = %L', :'bag18'), '23503', 'CR-017: không trỏ tới gói của người khác');
reset role;
