-- Test CR-014 (012_kindle.sql): Quầy cà phê (coffee_bar) + Kindle (token, chế độ, snapshot).
-- Chạy trên DB đã có 012 (cài mới 001, hoặc DB thật mô phỏng + 012). Dùng user 1 (có dữ liệu từ test 03…) + user 15 riêng.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('15151515-1515-1515-1515-151515151515', 'u15@test.local') on conflict (id) do nothing;
delete from private.kindle_config where user_id in ('11111111-1111-1111-1111-111111111111', '15151515-1515-1515-1515-151515151515');
delete from public.coffee_bar where user_id in ('11111111-1111-1111-1111-111111111111', '15151515-1515-1515-1515-151515151515');

-- ---------- coffee_bar: client ghi trực tiếp, RLS, version ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
insert into public.coffee_bar (bean_name, roaster, roast_date, bag_g, opened_at, grinder, grind_setting)
values ('Ethiopia Guji', 'Lumi', private.today_vn() - 12, 250, private.today_vn() - 3, 'K Ultra', '3.2');
select t.eq((select user_id::text || '/' || version || '/' || dose_g || '/' || yield_g from public.coffee_bar),
            '11111111-1111-1111-1111-111111111111/1/18.0/36.0', 'CR-014: thêm quầy cà phê - user_id tự gán, version 1, mặc định 18g → 36g');
update public.coffee_bar set grind_setting = '3.0', note = 'Hôm qua 24s chua → mịn 1 nấc';
select t.eq((select grind_setting || '/' || version from public.coffee_bar), '3.0/2', 'CR-014: sửa quầy cà phê - version tăng');
select t.err('update public.coffee_bar set version = 99', '42501', 'CR-014: client không sửa version');
select t.err('update public.coffee_bar set rest_days = 40, peak_days = 30', '23514', 'CR-014: peak_days phải > rest_days');
select t.err('insert into public.coffee_bar (bean_name) values (''Trùng'')', '23505', 'CR-014: mỗi user chỉ 1 dòng quầy cà phê');
select t.err(format('insert into public.coffee_bar (user_id, bean_name) values (%L, %L)', '15151515-1515-1515-1515-151515151515', 'Giả'),
             '42501', 'CR-014: client không ghi quầy cà phê cho người khác');
select set_config('request.jwt.claim.sub', '15151515-1515-1515-1515-151515151515', false);
select t.eq((select count(*)::int from public.coffee_bar), 0, 'CR-014: RLS - người khác không thấy quầy cà phê');
update public.coffee_bar set bean_name = 'Hack';
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select t.eq((select bean_name from public.coffee_bar), 'Ethiopia Guji', 'CR-014: RLS - người khác không sửa được');

-- ---------- Token + chế độ (màn Quầy cà phê, authenticated) ----------
select t.eq((select public.kindle_app_state() ->> 'configured'), 'false', 'CR-014: chưa tạo token ⇒ configured = false');
select t.err('select public.kindle_app_set(''ban_hang'')', 'KINDLE_NOT_CONFIGURED', 'CR-014: chưa có token thì không đổi chế độ');
select public.kindle_new_token() as tok1 \gset
select t.ok(:'tok1' ~ '^[0-9a-f]{64}$', 'CR-014: token 64 ký tự hex');
select t.eq((select public.kindle_app_state() ->> 'configured' || '/' || (public.kindle_app_state() ->> 'mode')),
            'true/thuong', 'CR-014: tạo token ⇒ configured, chế độ mặc định thuong');
select t.eq((select public.kindle_app_set('ban_hang', 5000000) ->> 'monthly_profit_target_vnd'), '5000000', 'CR-014: đặt mục tiêu lãi tháng');
select public.kindle_app_set(null, 0);
select t.eq((public.kindle_app_state() ->> 'mode') || '/' || coalesce(public.kindle_app_state() ->> 'monthly_profit_target_vnd', 'null'),
            'ban_hang/null', 'CR-014: mục tiêu 0 = bỏ, mode null = giữ nguyên');
select public.kindle_app_set(null, 5000000);
select t.err('select public.kindle_app_set(''xyz'')', 'INVALID_INPUT', 'CR-014: chế độ sai');
select t.err('select public.kindle_app_set(null, -1)', 'INVALID_AMOUNT', 'CR-014: mục tiêu âm');
select t.err('select * from private.kindle_config', '42501', 'CR-014: client không đọc private.kindle_config');
select t.err('select private.kindle_uid(''x'')', '42501', 'CR-014: client không gọi private.kindle_uid');

-- Số kỳ vọng tính độc lập qua view (quyền user 1, RLS) để so với snapshot
select coalesce(sum(case when status = 'cancelled' then 0 else profit_vnd end), 0) as exp_profit,
       coalesce(sum(case when status in ('returned', 'cancelled') then 0 else goods_vnd end), 0) as exp_rev
  from public.v_order_summary
 where profit_date >= date_trunc('month', private.today_vn())::date \gset
select least(count(*), 20) as exp_incoming from public.v_units where not is_received and status in ('incoming', 'reserved') \gset
select count(*) as exp_stock from public.v_model_stock
 where is_active and (on_hand_count > 0 or incoming_count > 0 or sellable_count > 0 or is_low_stock) \gset
select coalesce(sum(cod_pending_vnd) filter (where cod_pending_vnd > 0), 0) as exp_cod from public.v_order_summary \gset
select count(*) as exp_goofish from (select distinct model_id from public.v_units where price_cny is not null and status <> 'cancelled') x \gset

-- ---------- Kindle (anon + token) ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select public.kindle_snapshot(:'tok1')::text as snap \gset
select t.eq((:'snap'::jsonb -> 'month' ->> 'profit')::bigint, :exp_profit::bigint, 'CR-014: snapshot lãi tháng = view');
select t.eq((:'snap'::jsonb -> 'month' ->> 'rev')::bigint, :exp_rev::bigint, 'CR-014: snapshot doanh thu tháng = view (bỏ hoàn / huỷ)');
select t.eq((:'snap'::jsonb -> 'month' ->> 'profit_target')::bigint, 5000000::bigint, 'CR-014: snapshot có mục tiêu tháng');
select t.eq(jsonb_array_length(:'snap'::jsonb -> 'incoming'), :exp_incoming::int, 'CR-014: snapshot cối đang về = view');
select t.eq(jsonb_array_length(:'snap'::jsonb -> 'stock'), :exp_stock::int, 'CR-014: snapshot kho = view');
select t.eq((:'snap'::jsonb -> 'orders' ->> 'cod_pending')::bigint, :exp_cod::bigint, 'CR-014: snapshot COD chờ về = view');
select t.eq(jsonb_array_length(:'snap'::jsonb -> 'goofish'), :exp_goofish::int, 'CR-014: snapshot giá Goofish theo model');
select t.eq(:'snap'::jsonb ->> 'mode', 'ban_hang', 'CR-014: snapshot trả chế độ');
select t.eq(:'snap'::jsonb -> 'coffee_bar' ->> 'grind_setting', '3.0', 'CR-014: snapshot có quầy cà phê');
select t.ok(not (:'snap'::jsonb -> 'coffee_bar') ? 'user_id', 'CR-014: snapshot không trả user_id');
select t.err(format('select public.kindle_snapshot(%L)', repeat('a', 64)), 'INVALID_TOKEN', 'CR-014: token sai');
select t.err('select public.kindle_snapshot(null)', 'INVALID_TOKEN', 'CR-014: không có token');
select t.err('select public.kindle_snapshot(''ngan'')', 'INVALID_TOKEN', 'CR-014: token quá ngắn');
select t.eq((select public.kindle_set_mode(:'tok1')), 'thuong', 'CR-014: nút điện thoại toggle ban_hang → thuong');
select t.eq((select public.kindle_set_mode(:'tok1', 'toggle')), 'ban_hang', 'CR-014: toggle thuong → ban_hang');
select t.eq((select public.kindle_set_mode(:'tok1', 'thuong')), 'thuong', 'CR-014: đặt thẳng thuong');
select t.err(format('select public.kindle_set_mode(%L, %L)', :'tok1', 'abc'), 'INVALID_INPUT', 'CR-014: chế độ sai qua nút');
select t.err(format('select public.kindle_set_mode(%L)', repeat('b', 64)), 'INVALID_TOKEN', 'CR-014: nút với token sai');
select t.err('select public.kindle_new_token()', '42501', 'CR-014: anon không tạo token');
select t.err('select public.kindle_app_state()', '42501', 'CR-014: anon không đọc trạng thái app');
select t.err('select * from public.coffee_bar', '42501', 'CR-014: anon không đọc coffee_bar');

-- ---------- Số liệu có đơn thật: ghim "hôm nay" = ngày tính lãi gần nhất của user 1, so với view, rồi trả lại hàm ----------
reset role;
select pg_get_functiondef('private.today_vn()'::regprocedure) as orig_today \gset
select max(profit_date) as pin_day from public.v_order_summary
 where user_id = '11111111-1111-1111-1111-111111111111' and profit_date is not null \gset
select t.ok(:'pin_day' <> '', 'CR-014: user 1 có đơn đã tính lãi để kiểm số');
select format('create or replace function private.today_vn() returns date language sql stable set search_path = %L as $f$ select %L::date $f$', '', :'pin_day') \gexec
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select coalesce(sum(case when status = 'cancelled' then 0 else profit_vnd end) filter (where profit_date >= date_trunc('month', :'pin_day'::date)), 0) as pin_profit,
       coalesce(sum(case when status in ('returned','cancelled') then 0 else goods_vnd end) filter (where profit_date >= date_trunc('month', :'pin_day'::date)), 0) as pin_rev,
       coalesce(sum(case when status in ('returned','cancelled') then 0 else goods_vnd end) filter (where profit_date > :'pin_day'::date - 28), 0) as pin_rev28,
       coalesce(sum(case when status in ('returned','cancelled') then 0 else goods_vnd end) filter (where profit_date > :'pin_day'::date - 7), 0) as pin_rev7,
       coalesce(sum(case when status in ('returned','cancelled') then 0 else unit_count end) filter (where profit_date > :'pin_day'::date - 28), 0) as pin_units28
  from public.v_order_summary where profit_date is not null and profit_date <= :'pin_day'::date \gset
select t.ok(:pin_rev28::bigint > 0, 'CR-014: có doanh thu 28 ngày để kiểm');
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select public.kindle_snapshot(:'tok1')::text as psnap \gset
select t.eq((:'psnap'::jsonb -> 'month' ->> 'profit')::bigint, :pin_profit::bigint, 'CR-014: lãi tháng (có đơn) = view');
select t.eq((:'psnap'::jsonb -> 'month' ->> 'rev')::bigint, :pin_rev::bigint, 'CR-014: doanh thu tháng (có đơn) = view');
select t.eq((:'psnap'::jsonb -> 'windows' -> 'd28' ->> 'rev')::bigint, :pin_rev28::bigint, 'CR-014: doanh thu 28 ngày = view');
select t.eq((:'psnap'::jsonb -> 'windows' -> 'd7' ->> 'rev')::bigint, :pin_rev7::bigint, 'CR-014: doanh thu 7 ngày = view');
select t.eq((:'psnap'::jsonb -> 'windows' -> 'd28' ->> 'units')::bigint, :pin_units28::bigint, 'CR-014: số cối bán 28 ngày = view');
select t.eq((:'psnap'::jsonb ->> 'today'), :'pin_day', 'CR-014: snapshot dùng ngày giờ VN (private.today_vn)');
reset role;
select :'orig_today' \gexec
select t.ok(pg_get_functiondef('private.today_vn()'::regprocedure) = :'orig_today', 'CR-014: trả lại private.today_vn() nguyên bản');

-- ---------- Riêng tư: snapshot không chứa tên / SĐT / địa chỉ khách, mã vận đơn ----------
reset role;
select t.ok(not exists (select 1 from public.customers c
                         where c.user_id = '11111111-1111-1111-1111-111111111111'
                           and (   (length(c.fb_name) >= 3 and position(c.fb_name in :'snap') > 0)
                                or (length(c.phone) >= 6 and position(c.phone in :'snap') > 0)
                                or (length(c.address) >= 6 and position(c.address in :'snap') > 0))),
            'CR-014: snapshot không có tên / SĐT / địa chỉ khách');
select t.ok(not exists (select 1 from public.orders o
                         where o.user_id = '11111111-1111-1111-1111-111111111111'
                           and length(o.tracking_no) >= 4 and position(o.tracking_no in :'snap') > 0),
            'CR-014: snapshot không có mã vận đơn');
select t.ok((select token_hash from private.kindle_config where user_id = '11111111-1111-1111-1111-111111111111')
              = encode(sha256(convert_to(:'tok1', 'UTF8')), 'hex'), 'CR-014: DB chỉ lưu sha256 của token');

-- ---------- Đổi token ⇒ token cũ hết hiệu lực; user khác tách biệt ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select public.kindle_new_token() as tok2 \gset
select set_config('request.jwt.claim.sub', '15151515-1515-1515-1515-151515151515', false);
select public.kindle_new_token() as tok15 \gset
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select t.err(format('select public.kindle_snapshot(%L)', :'tok1'), 'INVALID_TOKEN', 'CR-014: đổi token ⇒ token cũ hết hiệu lực');
select t.eq((public.kindle_snapshot(:'tok2') -> 'month' ->> 'profit')::bigint, :exp_profit::bigint, 'CR-014: token mới dùng được');
select t.eq(jsonb_array_length(public.kindle_snapshot(:'tok15') -> 'stock') || '/'
            || (public.kindle_snapshot(:'tok15') -> 'month' ->> 'profit') || '/'
            || coalesce(public.kindle_snapshot(:'tok15') ->> 'coffee_bar', 'null'),
            '0/0/null', 'CR-014: user khác chỉ thấy số của mình');
select t.eq((select public.kindle_set_mode(:'tok15', 'ban_hang')), 'ban_hang', 'CR-014: chế độ theo từng user');
select t.eq(public.kindle_snapshot(:'tok2') ->> 'mode', 'thuong', 'CR-014: đổi chế độ user khác không ảnh hưởng');

reset role;
select t.eq((select count(*)::int from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'coffee_bar'), 1,
            'CR-014: coffee_bar có realtime');
