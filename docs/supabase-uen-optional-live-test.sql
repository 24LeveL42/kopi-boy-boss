-- ============================================================================
-- LIVE TEST for docs/supabase-uen-optional.sql. ALWAYS ROLLS BACK.
-- Run in the Supabase SQL editor AFTER that file, as ONE script. Nothing to
-- fill in. Success ends with
--   ERROR: TEST OK, rolled back: ...
-- and any failure ends with a different error. Nothing is ever kept.
--
-- It uses the real shop "One Punggol Rojak and Prata" (looked up below: the one
-- claimed assisted shop with that name, its kitchen, and its approved
-- 'Hawker' application) and the first admin profile, as HQ. It creates no
-- shop, user, profile or auth user, and deletes nothing. Inside the
-- transaction it changes that one kitchen (Live, PayNow, UEN) and its
-- application's UEN, and adds one pending application for its owner; the
-- final error rolls every one of those back. No PayNow value or UEN of the
-- real shop is printed.
--
-- Owner steps run as a REAL owner session (role authenticated, the owner's id
-- as the JWT sub), the way PostgREST runs the Partner app; HQ steps as a real
-- admin session, the way Boss does.
--
-- What it proves:
--   1. A Hawker with no UEN and no PayNow can't go live, also with the
--      full Kitchen Setup save (the Partner app updates the row; it never
--      upserts). The refusal is about PayNow, never the UEN.
--   2. The same Hawker with PayNow and no UEN goes live (owner).
--   3. Once live, the owner still can't change the UEN (unchanged), and HQ
--      can set it on the live shop (admin_set_kitchen_business_uen).
--   4. A save that leaves PayNow out (the app couldn't load it) goes live
--      on the PayNow already saved.
--   5. set_my_business_uen still works before going live, and the shop then
--      goes live with that UEN.
--   6. HQ (Boss's Live tick): refused without PayNow, with the PayNow
--      message; after admin_set_kitchen_paynow it goes live with no UEN.
--   7. A kitchen that is already live with no PayNow (older shops) still
--      saves and stays live: it is never judged again.
--   8. New applications: a Hawker application with no UEN goes in; a bad
--      UEN is still refused; a Home Cook's UEN is still cleared.
--   9. Nothing else moved: every other kitchen row is byte-for-byte the
--      same, and the users, profiles, assisted shops, other applications and
--      this shop's menu are the same in number. Privileges and triggers.
-- ============================================================================

begin;

-- ---- Setup (as postgres) ---------------------------------------------------
do $$
declare
  v_n int;
  v_shop record;
  v_type text;
  v_app uuid;
begin
  if to_regprocedure('public.kitchen_live_needs_paynow()') is null
     or to_regprocedure('public.kitchen_live_needs_uen()') is not null then
    raise exception 'REFUSED: run docs/supabase-uen-optional.sql first';
  end if;

  select count(*) into v_n from public.assisted_shops s
  where lower(btrim(s.business_name)) = lower('One Punggol Rojak and Prata') and s.status = 'claimed';
  if v_n <> 1 then
    raise exception 'FAIL setup: expected exactly one claimed assisted shop named "One Punggol Rojak and Prata", found %', v_n;
  end if;
  select s.id, s.claimed_user_id into v_shop from public.assisted_shops s
  where lower(btrim(s.business_name)) = lower('One Punggol Rojak and Prata') and s.status = 'claimed';
  if v_shop.claimed_user_id is null or not exists (select 1 from public.kitchens k where k.id = v_shop.claimed_user_id) then
    raise exception 'FAIL setup: One Punggol has no kitchen';
  end if;

  select a.id, a.business_type into v_app, v_type
  from public.cook_applications a
  where a.user_id = v_shop.claimed_user_id and a.status = 'approved'
  order by a.reviewed_at desc nulls last, a.created_at desc
  limit 1;
  if v_type is distinct from 'Hawker' then
    raise exception 'FAIL setup: One Punggol''s approved application is %, not Hawker', coalesce(v_type, 'missing');
  end if;

  perform set_config('kbt.op', v_shop.claimed_user_id::text, true);
  perform set_config('kbt.op_app', v_app::text, true);
  perform set_config('kbt.op_name', (select k.business_name from public.kitchens k where k.id = v_shop.claimed_user_id), true);

  select p.id::text into v_type from public.profiles p where p.role = 'admin' order by p.created_at, p.id limit 1;
  if v_type is null then
    raise exception 'FAIL setup: no admin profile';
  end if;
  perform set_config('kbt.admin', v_type, true);

  -- What must not move.
  perform set_config('kbt.others', (select coalesce(md5(string_agg(k::text, '|' order by k.id)), '')
                                    from public.kitchens k where k.id <> v_shop.claimed_user_id), true);
  perform set_config('kbt.counts', (select concat_ws(',',
      (select count(*) from auth.users), (select count(*) from public.profiles),
      (select count(*) from public.assisted_shops), (select count(*) from public.kitchens),
      (select count(*) from public.cook_applications a where a.user_id <> v_shop.claimed_user_id),
      (select count(*) from public.menu_items m where m.kitchen_id = v_shop.claimed_user_id))), true);

  -- Start: a Hawker with no UEN, no PayNow, not live.
  update public.cook_applications a set business_uen = null where a.id = v_app;
  update public.kitchens k set business_uen = null, is_live = false, paynow_type = null, paynow_value = null
  where k.id = v_shop.claimed_user_id;
  if (select k.business_uen from public.kitchens k where k.id = v_shop.claimed_user_id) is not null then
    raise exception 'FAIL setup: the kitchen UEN did not clear';
  end if;
end;
$$;

-- ---- 1-5. The owner (Partner app) ---------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.op'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_msg text;
  v_uen text;
begin
  if auth.uid()::text is distinct from current_setting('kbt.op') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as the owner session';
  end if;

  -- 1a. No PayNow, no UEN: Live refused, about PayNow.
  v_msg := null;
  begin
    update public.kitchens set is_live = true where id = auth.uid();
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%PayNow%' or v_msg ilike '%UEN%' then
    raise exception 'FAIL 1a: going live with no PayNow gave: %', coalesce(v_msg, 'no error');
  end if;

  -- 1b. The same with the columns a Kitchen Setup save sends (empty PayNow).
  v_msg := null;
  begin
    update public.kitchens
    set business_name = business_name, category = category, cuisine_type = cuisine_type, is_halal = is_halal,
        description = description, hero_image = hero_image, paynow_type = 'mobile', paynow_value = '',
        acknowledged_terms_at = now(), is_live = true
    where id = auth.uid();
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%PayNow%' or v_msg ilike '%UEN%' then
    raise exception 'FAIL 1b: the Kitchen Setup save with no PayNow gave: %', coalesce(v_msg, 'no error');
  end if;
  if (select k.is_live from public.kitchens k where k.id = auth.uid()) then
    raise exception 'FAIL 1: the kitchen went live with no PayNow';
  end if;

  -- 2. PayNow saved, still no UEN: live.
  update public.kitchens set paynow_type = 'mobile', paynow_value = '89999993', is_live = true where id = auth.uid();
  if not (select k.is_live from public.kitchens k where k.id = auth.uid())
     or (select k.business_uen from public.kitchens k where k.id = auth.uid()) is not null then
    raise exception 'FAIL 2: a Hawker with PayNow and no UEN did not go live';
  end if;

  -- 3. Live: the owner still can't change the UEN (unchanged behaviour).
  v_msg := null;
  begin
    perform public.set_my_business_uen('53123456A');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'Your shop is live%' then
    raise exception 'FAIL 3: set_my_business_uen on a live shop gave: %', coalesce(v_msg, 'no error');
  end if;
end;
$$;

-- 4 and 5 start from "not live" again (postgres).
reset role;
select set_config('request.jwt.claims', '', true);
update public.kitchens set is_live = false where id = current_setting('kbt.op')::uuid;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.op'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_uen text;
begin
  -- 4. A Kitchen Setup save with PayNow left out: goes live on the saved PayNow.
  update public.kitchens
  set business_name = business_name, description = description, acknowledged_terms_at = now(), is_live = true
  where id = auth.uid();
  if not (select k.is_live from public.kitchens k where k.id = auth.uid()) then
    raise exception 'FAIL 4: a save without PayNow fields did not go live on the saved PayNow';
  end if;
end;
$$;

reset role;
select set_config('request.jwt.claims', '', true);
update public.kitchens set is_live = false where id = current_setting('kbt.op')::uuid;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.op'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_uen text;
begin
  -- 5. The optional UEN still saves before going live; then live with it.
  v_uen := public.set_my_business_uen(' 53123456a ');
  if v_uen is distinct from '53123456A'
     or (select k.business_uen from public.kitchens k where k.id = auth.uid()) is distinct from '53123456A' then
    raise exception 'FAIL 5: set_my_business_uen did not save the UEN (%)', v_uen;
  end if;
  update public.kitchens set is_live = true where id = auth.uid();
  if not (select k.is_live from public.kitchens k where k.id = auth.uid()) then
    raise exception 'FAIL 5: did not go live with PayNow and a UEN';
  end if;
end;
$$;

-- ---- 3b. HQ sets the UEN on the live shop --------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_uen text;
begin
  v_uen := public.admin_set_kitchen_business_uen(current_setting('kbt.op')::uuid, '201912345K',
    current_setting('kbt.op_name'), 'UEN optional live test');
  if v_uen is distinct from '201912345K' then
    raise exception 'FAIL 3b: admin_set_kitchen_business_uen gave %', v_uen;
  end if;
end;
$$;

-- ---- 6. HQ: Boss's Live tick ----------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
update public.cook_applications set business_uen = null where id = current_setting('kbt.op_app')::uuid;
update public.kitchens set business_uen = null, is_live = false, paynow_type = null, paynow_value = null
where id = current_setting('kbt.op')::uuid;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_msg text;
begin
  if not public.user_has_role('admin') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as an admin session';
  end if;

  v_msg := null;
  begin
    update public.kitchens set is_live = true where id = current_setting('kbt.op')::uuid;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%PayNow%' or v_msg ilike '%UEN%' then
    raise exception 'FAIL 6: HQ going live with no PayNow gave: %', coalesce(v_msg, 'no error');
  end if;

  perform public.admin_set_kitchen_paynow(current_setting('kbt.op')::uuid, 'mobile', '89999993',
    current_setting('kbt.op_name'), 'UEN optional live test');
  update public.kitchens set is_live = true where id = current_setting('kbt.op')::uuid;
  if not found then
    raise exception 'FAIL 6: HQ''s update did not reach the kitchen';
  end if;
end;
$$;

reset role;
select set_config('request.jwt.claims', '', true);
do $$
begin
  if not (select k.is_live from public.kitchens k where k.id = current_setting('kbt.op')::uuid)
     or (select k.business_uen from public.kitchens k where k.id = current_setting('kbt.op')::uuid) is not null then
    raise exception 'FAIL 6: HQ could not put a Hawker with PayNow and no UEN live';
  end if;
end;
$$;

-- ---- 7. Already live with no PayNow: still saves, stays live ---------------------
update public.kitchens set paynow_type = null, paynow_value = null where id = current_setting('kbt.op')::uuid;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.op'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
begin
  update public.kitchens set description = description, is_live = true where id = auth.uid();
  if not found or not (select k.is_live from public.kitchens k where k.id = auth.uid()) then
    raise exception 'FAIL 7: a live kitchen with no PayNow did not save or did not stay live';
  end if;
end;
$$;

-- ---- 8. New applications: the UEN is optional ------------------------------------
do $$
declare
  v_msg text;
  v_uen text;
  v_status text;
begin
  insert into public.cook_applications (user_id, business_name, business_type, privacy_policy_version)
  values (auth.uid(), 'TEST UEN optional application', 'Hawker', '2026-10-v1')
  returning business_uen, status into v_uen, v_status;
  if v_uen is not null or v_status <> 'pending' then
    raise exception 'FAIL 8a: Hawker application with no UEN: uen %, status %', v_uen, v_status;
  end if;

  v_msg := null;
  begin
    insert into public.cook_applications (user_id, business_name, business_type, business_uen, privacy_policy_version)
    values (auth.uid(), 'TEST UEN optional application', 'Bakery', 'NOT-A-UEN', '2026-10-v1');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'That doesn''t look like a valid UEN%' then
    raise exception 'FAIL 8b: a bad UEN gave: %', coalesce(v_msg, 'no error');
  end if;

  insert into public.cook_applications (user_id, business_name, business_type, business_uen, privacy_policy_version)
  values (auth.uid(), 'TEST UEN optional application', 'Home Cook', '53123456A', '2026-10-v1')
  returning business_uen into v_uen;
  if v_uen is not null then
    raise exception 'FAIL 8c: a Home Cook application kept a UEN';
  end if;
end;
$$;

-- ---- 9. Nothing else moved; privileges and triggers (as postgres) -----------------
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  v_others text;
  v_counts text;
begin
  select coalesce(md5(string_agg(k::text, '|' order by k.id)), '') into v_others
  from public.kitchens k where k.id <> current_setting('kbt.op')::uuid;
  if v_others <> current_setting('kbt.others') then
    raise exception 'FAIL 9: another kitchen row changed';
  end if;
  select concat_ws(',',
      (select count(*) from auth.users), (select count(*) from public.profiles),
      (select count(*) from public.assisted_shops), (select count(*) from public.kitchens),
      (select count(*) from public.cook_applications a where a.user_id <> current_setting('kbt.op')::uuid),
      (select count(*) from public.menu_items m where m.kitchen_id = current_setting('kbt.op')::uuid))
    into v_counts;
  if v_counts <> current_setting('kbt.counts') then
    raise exception 'FAIL 9: counts changed (users, profiles, shops, kitchens, other applications, menu): % -> %',
      current_setting('kbt.counts'), v_counts;
  end if;

  if has_function_privilege('anon', 'public.kitchen_live_needs_paynow()', 'execute')
     or has_function_privilege('authenticated', 'public.kitchen_live_needs_paynow()', 'execute') then
    raise exception 'FAIL 9: the trigger function is callable from the API';
  end if;
  if exists (select 1 from pg_catalog.pg_trigger t
             where t.tgrelid = 'public.kitchens'::regclass and t.tgname = 'y_kitchen_live_needs_uen') then
    raise exception 'FAIL 9: y_kitchen_live_needs_uen is still on kitchens';
  end if;
end;
$$;

do $$
begin
  raise exception 'TEST OK, rolled back: One Punggol (Hawker, no UEN) goes live with PayNow, not without; HQ path, save without PayNow fields, optional UEN functions, older live shops and new applications checked; nothing kept';
end;
$$;

rollback;
