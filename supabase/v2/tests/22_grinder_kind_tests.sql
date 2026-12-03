-- Test CR-016 (014_grinder_kind.sql): loại cối ở quầy. Dùng user 16.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
reset role;
insert into auth.users (id, email) values ('16161616-1616-1616-1616-161616161616', 'u16@test.local') on conflict (id) do nothing;
delete from public.bar_grinders where user_id = '16161616-1616-1616-1616-161616161616';
set role authenticated;
select set_config('request.jwt.claim.sub', '16161616-1616-1616-1616-161616161616', false);
insert into public.bar_grinders (name) values ('K Ultra') returning id as g1 \gset
select t.eq((select kind from public.bar_grinders where id = :'g1'), 'coi', 'CR-016: cối mặc định là cối tay');
insert into public.bar_grinders (name, kind) values ('Eureka Mignon', 'may') returning id as g2 \gset
update public.bar_grinders set kind = 'may' where id = :'g1';
select t.eq((select string_agg(kind, ',' order by name) from public.bar_grinders), 'may,may', 'CR-016: ghi / sửa loại máy xay');
select t.err(format('update public.bar_grinders set kind = %L where id = %L', 'espresso', :'g1'), '23514', 'CR-016: loại chỉ cối tay / máy xay');
delete from public.bar_grinders where user_id = '16161616-1616-1616-1616-161616161616';
reset role;
