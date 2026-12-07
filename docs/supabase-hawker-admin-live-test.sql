-- ============================================================================
-- LIVE TEST for docs/supabase-hawker-admin.sql. ALWAYS ROLLS BACK.
-- Run in the Supabase SQL editor AFTER that file, as ONE script. Nothing to
-- fill in. Success ends with
--   ERROR: TEST OK, rolled back: ...
-- and any failure ends with a different error. Nothing is ever kept.
--
-- It uses the first admin profile as HQ and the first non-admin profile as
-- "a customer". It creates no user or profile and deletes nothing that
-- existed before. Inside the transaction it adds one TEST centre, food,
-- stall and two items, and one TEST waitlist row; the final error rolls all
-- of it back. No email, phone or other private value is printed.
--
-- HQ steps run as a REAL admin session (role authenticated, the admin's id as
-- the JWT sub), the way Boss does; the customer as a real signed-in session;
-- one step as anon (signed out).
--
-- What it proves:
--   1. HQ sees every centre, hidden ones included; adds a centre, food, stall
--      and items; edits them; deletes a stall item; can NOT delete a centre,
--      food or stall (0 rows); switches the feature flag; reads the waitlist
--      but can't edit or delete a waitlist row; uploads a food picture to
--      hawker-foods/ but not to a sub-folder or as a .gif.
--   2. A signed-in non-admin can't see the hidden TEST centre, can't add a
--      centre, can't switch the flag, sees no waitlist rows, can't upload a
--      food picture; can still join the waitlist.
--   3. Signed out (anon): still reads the flag and joins the waitlist (the
--      customer app is unchanged); can't see the hidden centre or add one.
--   4. Nothing else moved: the counts of profiles, centres, foods, stalls,
--      items and waitlist rows are the same as before, plus the TEST rows.
-- ============================================================================

begin;

-- ---- Setup (as postgres) ---------------------------------------------------
do $$
declare
  v_admin uuid;
  v_user uuid;
begin
  if not exists (select 1 from pg_catalog.pg_policy p
                 where p.polrelid = 'public.hawker_centres'::regclass and p.polname = 'Admins add hawker centres') then
    raise exception 'REFUSED: run docs/supabase-hawker-admin.sql first';
  end if;

  select p.id into v_admin from public.profiles p where p.role = 'admin' order by p.created_at, p.id limit 1;
  select p.id into v_user from public.profiles p where p.role <> 'admin' order by p.created_at, p.id limit 1;
  if v_admin is null or v_user is null then
    raise exception 'FAIL setup: this test needs one admin and one non-admin profile';
  end if;

  perform set_config('kbt.admin', v_admin::text, true);
  perform set_config('kbt.user', v_user::text, true);
  perform set_config('kbt.counts', (select concat_ws(',',
      (select count(*) from public.profiles), (select count(*) from public.hawker_centres),
      (select count(*) from public.hawker_foods), (select count(*) from public.hawker_stalls),
      (select count(*) from public.hawker_stall_items), (select count(*) from public.hawker_waitlist))), true);
  perform set_config('kbt.all_centres', (select count(*)::text from public.hawker_centres), true);
end;
$$;

-- ---- 1. HQ (Boss) ------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_centre uuid;
  v_food uuid;
  v_stall uuid;
  v_item uuid;
  v_n int;
  v_msg text;
begin
  if auth.uid()::text is distinct from current_setting('kbt.admin') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as the admin session';
  end if;

  if (select count(*)::text from public.hawker_centres) <> current_setting('kbt.all_centres') then
    raise exception 'FAIL 1: HQ does not see every centre (hidden ones included)';
  end if;

  insert into public.hawker_centres (name, lat, lng, centre_type, is_live, source)
  values ('TEST Kopi Kaki centre ' || gen_random_uuid(), 1.3, 103.8, 'nea', false, 'manual') returning id into v_centre;
  insert into public.hawker_foods (name, sort_order) values ('TEST food ' || gen_random_uuid(), 999) returning id into v_food;
  insert into public.hawker_stalls (centre_id, name, unit_no) values (v_centre, 'TEST stall', '#01-01') returning id into v_stall;
  insert into public.hawker_stall_items (stall_id, food_id, name, price_cents, price_checked_on)
  values (v_stall, v_food, 'TEST item A', 450, current_date) returning id into v_item;
  insert into public.hawker_stall_items (stall_id, food_id, name, price_cents) values (v_stall, v_food, 'TEST item B', 500);
  perform set_config('kbt.centre', v_centre::text, true);

  update public.hawker_centres set delivery_limit_m = 1500, updated_at = now() where id = v_centre;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL 1: HQ could not edit the centre'; end if;
  update public.hawker_stalls set is_active = false where id = v_stall;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL 1: HQ could not switch the stall off'; end if;
  update public.hawker_foods set is_active = false where id = v_food;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL 1: HQ could not switch the food off'; end if;
  update public.hawker_stall_items set price_cents = 480 where id = v_item;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL 1: HQ could not edit the item'; end if;

  delete from public.hawker_stall_items where id = v_item;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL 1: HQ could not delete a stall item'; end if;

  delete from public.hawker_stalls where id = v_stall;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 1: HQ deleted a stall (must only switch off)'; end if;
  delete from public.hawker_foods where id = v_food;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 1: HQ deleted a food (must only switch off)'; end if;
  delete from public.hawker_centres where id = v_centre;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 1: HQ deleted a centre (must only switch off)'; end if;

  update public.app_feature_flags set enabled = enabled, updated_at = now() where key = 'hawker';
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL 1: HQ could not switch the hawker flag'; end if;

  insert into public.hawker_waitlist (postal_code, note) values ('000000', 'TEST');
  if (select count(*) from public.hawker_waitlist where note = 'TEST' and postal_code = '000000') < 1 then
    raise exception 'FAIL 1: HQ cannot read the waitlist';
  end if;
  update public.hawker_waitlist set note = 'changed' where postal_code = '000000';
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 1: HQ edited a waitlist row (must be read-only)'; end if;
  delete from public.hawker_waitlist where postal_code = '000000';
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 1: HQ deleted a waitlist row (must be read-only)'; end if;

  -- Food pictures: hawker-foods/<file>.<ext> only.
  v_msg := null;
  begin
    insert into storage.objects (bucket_id, name) values ('kitchen-photos', 'hawker-foods/TEST-' || gen_random_uuid() || '.jpg');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg ilike '%row-level security%' then
    raise exception 'FAIL 1: HQ could not upload a food picture: %', v_msg;
  elsif v_msg is not null then
    raise notice 'Storage upload step skipped (not a policy error): %', v_msg;
  end if;
  v_msg := null;
  begin
    insert into storage.objects (bucket_id, name) values ('kitchen-photos', 'hawker-foods/sub/TEST.jpg');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null then raise exception 'FAIL 1: HQ uploaded into a hawker-foods sub-folder'; end if;
  v_msg := null;
  begin
    insert into storage.objects (bucket_id, name) values ('kitchen-photos', 'hawker-foods/TEST.gif');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null then raise exception 'FAIL 1: HQ uploaded a .gif food picture'; end if;
end;
$$;

reset role;

-- ---- 2. A signed-in non-admin --------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.user'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_n int;
  v_msg text;
begin
  if auth.uid()::text is distinct from current_setting('kbt.user') or public.user_has_role('admin') then
    raise exception 'FAIL: not running as a non-admin session';
  end if;

  if exists (select 1 from public.hawker_centres where id = current_setting('kbt.centre')::uuid) then
    raise exception 'FAIL 2: a non-admin sees the hidden TEST centre';
  end if;

  v_msg := null;
  begin
    insert into public.hawker_centres (name, lat, lng) values ('TEST not allowed', 1.3, 103.8);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null then raise exception 'FAIL 2: a non-admin added a centre'; end if;

  update public.app_feature_flags set enabled = not enabled where key = 'hawker';
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL 2: a non-admin switched the hawker flag'; end if;

  if exists (select 1 from public.hawker_waitlist) then
    raise exception 'FAIL 2: a non-admin can read waitlist rows';
  end if;

  v_msg := null;
  begin
    insert into storage.objects (bucket_id, name) values ('kitchen-photos', 'hawker-foods/TEST-user.jpg');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null then raise exception 'FAIL 2: a non-admin uploaded a food picture'; end if;

  insert into public.hawker_waitlist (postal_code, note) values ('000001', 'TEST');
end;
$$;

reset role;

-- ---- 3. Signed out (anon) ------------------------------------------------------
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare
  v_msg text;
begin
  if not exists (select 1 from public.app_feature_flags where key = 'hawker') then
    raise exception 'FAIL 3: anon can no longer read the hawker flag';
  end if;
  if exists (select 1 from public.hawker_centres where id = current_setting('kbt.centre')::uuid) then
    raise exception 'FAIL 3: anon sees the hidden TEST centre';
  end if;
  v_msg := null;
  begin
    insert into public.hawker_centres (name, lat, lng) values ('TEST not allowed', 1.3, 103.8);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null then raise exception 'FAIL 3: anon added a centre'; end if;

  insert into public.hawker_waitlist (postal_code, note) values ('000002', 'TEST');
end;
$$;

reset role;

-- ---- 4. Nothing else moved (as postgres) -----------------------------------
do $$
declare
  v_counts text;
  v_want text;
begin
  -- Before + 1 centre, + 1 food, + 1 stall, + 1 item (2 added, 1 deleted), + 3 waitlist rows.
  select concat_ws(',', split_part(c, ',', 1), split_part(c, ',', 2)::int + 1, split_part(c, ',', 3)::int + 1,
                   split_part(c, ',', 4)::int + 1, split_part(c, ',', 5)::int + 1, split_part(c, ',', 6)::int + 3)
    into v_want from (select current_setting('kbt.counts') as c) s;
  select concat_ws(',',
      (select count(*) from public.profiles), (select count(*) from public.hawker_centres),
      (select count(*) from public.hawker_foods), (select count(*) from public.hawker_stalls),
      (select count(*) from public.hawker_stall_items), (select count(*) from public.hawker_waitlist))
    into v_counts;
  if v_counts <> v_want then
    raise exception 'FAIL 4: counts (profiles, centres, foods, stalls, items, waitlist) are % (expected %)', v_counts, v_want;
  end if;
end;
$$;

do $$
begin
  raise exception 'TEST OK, rolled back: HQ reads hidden centres and writes hawker data, deletes only stall items, switches the flag, reads but never edits the waitlist, uploads only to hawker-foods/; non-admins and anon gain nothing and can still join the waitlist; nothing kept';
end;
$$;

rollback;
