-- ============================================================================
-- LIVE TEST for docs/supabase-shop-category-restaurant.sql. ALWAYS ROLLS BACK.
-- Run in the Supabase SQL editor AFTER that file, as ONE script. Nothing to
-- fill in. Success ends with
--   ERROR: TEST OK, rolled back: ...
-- and any failure ends with a different error. Nothing is ever kept: no
-- draft, link, auth user, profile, application, kitchen, category change or
-- audit row.
--
-- It uses the test kitchen TEST Parata (24fd6ea3-abd2-4e0a-a8de-83e725a1351e,
-- the only kitchen live tests may change; it refuses if that kitchen's name
-- doesn't start with TEST) and the first admin profile, as HQ. It makes its
-- own throw-away draft "TEST Category Live Test Shop" (owner mobile
-- 89999992) and one throw-away auth user (@example.invalid), and refuses to
-- run if that mobile already has an open draft. No real merchant is read
-- beyond counting rows, and none is changed.
--
-- HQ steps run as a real admin session (role authenticated, the admin's id
-- as the JWT sub), the way Boss does; the owner step as a real owner
-- session, the way the Partner app does; the claim as service_role, the way
-- the Partner server does.
--
-- What it proves:
--   1. kitchens: HQ can set TEST Parata to 'restaurant', and to 'bakery'
--      (still allowed); a category that never existed is still refused by
--      kitchens_category_check. Then it is put back as it was.
--   2. assisted_shops: HQ can make a draft as 'restaurant', change it to
--      'bakery' (still allowed) and back; a made-up category is refused.
--   3. The claim of that Restaurant draft: approved application with
--      business_type 'Restaurant', role cook, kitchen category 'restaurant'
--      and not live, draft claimed, the UEN flag off afterwards.
--   4. The new owner (Partner app) can save their kitchen as 'bakery' and
--      back as 'restaurant'.
--   5. Nothing else moved: TEST Parata is as it was (except updated_at),
--      every other kitchen row is byte-for-byte the same, and the users,
--      profiles, drafts, applications, menu items, pickup addresses and HQ
--      audit rows outside this test are the same in number. The claim is
--      still callable by service_role only.
-- ============================================================================

begin;

-- ---- Setup (as postgres) ---------------------------------------------------
do $$
declare
  v_name text;
  v_admin text;
begin
  if pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(
       'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure), E'\r', ''))
       <> '4f3478b1c43d86db9f1e81d88dde7c96'
     or not exists (select 1 from pg_catalog.pg_constraint c
                    where c.conrelid = 'public.kitchens'::regclass and c.conname = 'kitchens_category_check'
                      and pg_catalog.pg_get_constraintdef(c.oid) like '%''restaurant''%') then
    raise exception 'REFUSED: run docs/supabase-shop-category-restaurant.sql first';
  end if;

  select k.business_name into v_name from public.kitchens k where k.id = '24fd6ea3-abd2-4e0a-a8de-83e725a1351e';
  if v_name is null then
    raise exception 'FAIL setup: the test kitchen TEST Parata is missing';
  end if;
  if v_name !~* '^TEST' then
    raise exception 'REFUSED: "%" is not a TEST kitchen. Never run this on a real merchant.', v_name;
  end if;
  if exists (select 1 from public.assisted_shops where status = 'draft' and owner_mobile = '89999992') then
    raise exception 'REFUSED: a real open draft uses the test mobile number 89999992';
  end if;

  select p.id::text into v_admin from public.profiles p where p.role = 'admin' order by p.created_at, p.id limit 1;
  if v_admin is null then
    raise exception 'FAIL setup: no admin profile';
  end if;
  if v_admin = '24fd6ea3-abd2-4e0a-a8de-83e725a1351e' then
    raise exception 'FAIL setup: the first admin is the test kitchen''s own account';
  end if;

  perform set_config('kbt.admin', v_admin, true);
  perform set_config('kbt.parata', '24fd6ea3-abd2-4e0a-a8de-83e725a1351e', true);
  perform set_config('kbt.parata_name', v_name, true);
  perform set_config('kbt.owner', gen_random_uuid()::text, true);
  perform set_config('kbt.raw', 'kb-category-live-test-' || gen_random_uuid(), true);
  perform set_config('kbt.hash', encode(sha256(convert_to(current_setting('kbt.raw'), 'UTF8')), 'hex'), true);
  perform set_config('kbt.client', encode(sha256(convert_to('kb-category-live-test-client-' || gen_random_uuid(), 'UTF8')), 'hex'), true);

  -- What must not move.
  perform set_config('kbt.parata_row', (select md5((to_jsonb(k) - 'updated_at')::text)
                                        from public.kitchens k where k.id = current_setting('kbt.parata')::uuid), true);
  perform set_config('kbt.parata_category', (select k.category from public.kitchens k where k.id = current_setting('kbt.parata')::uuid), true);
  perform set_config('kbt.others', (select coalesce(md5(string_agg(k::text, '|' order by k.id)), '')
                                    from public.kitchens k where k.id <> current_setting('kbt.parata')::uuid), true);
  perform set_config('kbt.counts', (select concat_ws(',',
      (select count(*) from auth.users), (select count(*) from public.profiles),
      (select count(*) from public.assisted_shops), (select count(*) from public.kitchens),
      (select count(*) from public.cook_applications), (select count(*) from public.menu_items),
      (select count(*) from public.kitchen_addresses),
      (select count(*) from public.kitchen_admin_audit a where a.kitchen_id <> current_setting('kbt.parata')::uuid))), true);
end;
$$;

-- ---- 1. kitchens: HQ (Boss) sets TEST Parata's category -----------------------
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

  update public.kitchens set category = 'restaurant' where id = current_setting('kbt.parata')::uuid;
  if not found or (select k.category from public.kitchens k where k.id = current_setting('kbt.parata')::uuid) <> 'restaurant' then
    raise exception 'FAIL 1a: HQ could not set TEST Parata to restaurant';
  end if;

  update public.kitchens set category = 'bakery' where id = current_setting('kbt.parata')::uuid;
  if not found or (select k.category from public.kitchens k where k.id = current_setting('kbt.parata')::uuid) <> 'bakery' then
    raise exception 'FAIL 1b: bakery is no longer accepted on kitchens';
  end if;

  v_msg := null;
  begin
    update public.kitchens set category = 'bulk-orders' where id = current_setting('kbt.parata')::uuid;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%kitchens_category_check%' then
    raise exception 'FAIL 1c: a category that never existed gave: %', coalesce(v_msg, 'no error');
  end if;

  update public.kitchens set category = current_setting('kbt.parata_category') where id = current_setting('kbt.parata')::uuid;
  if not found then
    raise exception 'FAIL 1d: TEST Parata''s category could not be put back';
  end if;
end;
$$;

-- ---- 2. assisted_shops: a Restaurant draft, and its claim link (HQ) ---------------
do $$
declare
  v_shop uuid;
  v_msg text;
  v_tok record;
begin
  insert into public.assisted_shops
    (business_name, category, cuisine_type, is_halal, description, owner_name, owner_mobile,
     business_uen, business_address, postal_code)
  values
    ('TEST Category Live Test Shop', 'restaurant', 'chinese', false, 'category live test', 'KB Category Live Test Owner', '89999992',
     null, 'Blk 1 Test Lane', '310127')
  returning id into v_shop;
  perform set_config('kbt.shop', v_shop::text, true);
  if (select s.category from public.assisted_shops s where s.id = v_shop) <> 'restaurant' then
    raise exception 'FAIL 2a: the draft is not restaurant';
  end if;

  update public.assisted_shops set category = 'bakery' where id = v_shop;
  if (select s.category from public.assisted_shops s where s.id = v_shop) <> 'bakery' then
    raise exception 'FAIL 2b: bakery is no longer accepted on assisted_shops';
  end if;

  v_msg := null;
  begin
    update public.assisted_shops set category = 'bulk-orders' where id = v_shop;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%violates check constraint%' then
    raise exception 'FAIL 2c: a made-up category on a draft gave: %', coalesce(v_msg, 'no error');
  end if;

  update public.assisted_shops set category = 'restaurant' where id = v_shop;
  insert into public.assisted_shop_items (shop_id, name, price) values (v_shop, 'Category Live Test Rice', 6.50);

  select * into v_tok from public.admin_issue_assisted_claim_link(v_shop, current_setting('kbt.hash'));
  if v_tok.token_id is null then
    raise exception 'FAIL 2d: no claim link for the Restaurant draft';
  end if;
end;
$$;

-- ---- 3. The auth user the Partner server would create, and the claim ----------
reset role;
select set_config('request.jwt.claims', '', true);
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (current_setting('kbt.owner')::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'kb-category-live-test-owner@example.invalid',
        jsonb_build_object('kb_assisted_shop_id', current_setting('kbt.shop')), '{}'::jsonb, now(), now());

set local role service_role;

do $$
declare
  v jsonb;
begin
  v := public.assisted_claim_complete(current_setting('kbt.hash'), current_setting('kbt.client'),
    current_setting('kbt.owner')::uuid, 'KB category live test UA', '2026-10-v1');
  if v ->> 'status' <> 'ok' then
    raise exception 'FAIL 3: the claim of the Restaurant draft failed: %', v;
  end if;
end;
$$;

reset role;

do $$
begin
  if not exists (select 1 from public.cook_applications a
                 where a.user_id = current_setting('kbt.owner')::uuid and a.status = 'approved'
                   and a.business_type = 'Restaurant') then
    raise exception 'FAIL 3: no approved application with business_type Restaurant (got %)',
      coalesce((select string_agg(coalesce(a.business_type, 'NULL'), ', ') from public.cook_applications a
                where a.user_id = current_setting('kbt.owner')::uuid), 'none');
  end if;
  if (select p.role from public.profiles p where p.id = current_setting('kbt.owner')::uuid) <> 'cook' then
    raise exception 'FAIL 3: the owner was not made a cook';
  end if;
  if not exists (select 1 from public.kitchens k
                 where k.id = current_setting('kbt.owner')::uuid and k.category = 'restaurant' and not k.is_live) then
    raise exception 'FAIL 3: the kitchen is missing, not restaurant, or live';
  end if;
  if (select s.status from public.assisted_shops s where s.id = current_setting('kbt.shop')::uuid) <> 'claimed' then
    raise exception 'FAIL 3: the draft is not claimed';
  end if;
  if coalesce(current_setting('kb_assist.uen_pending', true), '') <> '' then
    raise exception 'FAIL 3: kb_assist.uen_pending was left on after the claim';
  end if;
end;
$$;

-- ---- 4. The new owner (Partner app) changes their own category ------------------
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.owner'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
begin
  if auth.uid()::text is distinct from current_setting('kbt.owner') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as the owner session';
  end if;
  update public.kitchens set category = 'bakery' where id = auth.uid();
  if not found or (select k.category from public.kitchens k where k.id = auth.uid()) <> 'bakery' then
    raise exception 'FAIL 4: the owner could not save bakery';
  end if;
  update public.kitchens set category = 'restaurant' where id = auth.uid();
  if not found or (select k.category from public.kitchens k where k.id = auth.uid()) <> 'restaurant' then
    raise exception 'FAIL 4: the owner could not save restaurant';
  end if;
end;
$$;

-- ---- 5. Nothing else moved (as postgres) ------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  v_counts text;
begin
  if (select md5((to_jsonb(k) - 'updated_at')::text) from public.kitchens k
      where k.id = current_setting('kbt.parata')::uuid) is distinct from current_setting('kbt.parata_row') then
    raise exception 'FAIL 5: TEST Parata is not as it was';
  end if;
  if (select coalesce(md5(string_agg(k::text, '|' order by k.id)), '') from public.kitchens k
      where k.id <> current_setting('kbt.parata')::uuid and k.id <> current_setting('kbt.owner')::uuid)
     <> current_setting('kbt.others') then
    raise exception 'FAIL 5: another kitchen row changed';
  end if;
  select concat_ws(',',
      (select count(*) from auth.users u where u.id <> current_setting('kbt.owner')::uuid),
      (select count(*) from public.profiles p where p.id <> current_setting('kbt.owner')::uuid),
      (select count(*) from public.assisted_shops s where s.id <> current_setting('kbt.shop')::uuid),
      (select count(*) from public.kitchens k where k.id <> current_setting('kbt.owner')::uuid),
      (select count(*) from public.cook_applications a where a.user_id <> current_setting('kbt.owner')::uuid),
      (select count(*) from public.menu_items m where m.kitchen_id <> current_setting('kbt.owner')::uuid),
      (select count(*) from public.kitchen_addresses a where a.kitchen_id <> current_setting('kbt.owner')::uuid),
      (select count(*) from public.kitchen_admin_audit a
       where a.kitchen_id <> current_setting('kbt.parata')::uuid and a.kitchen_id <> current_setting('kbt.owner')::uuid))
    into v_counts;
  if v_counts <> current_setting('kbt.counts') then
    raise exception 'FAIL 5: counts changed (users, profiles, drafts, kitchens, applications, menu items, addresses, HQ audit): % -> %',
      current_setting('kbt.counts'), v_counts;
  end if;

  if not has_function_privilege('service_role', 'public.assisted_claim_complete(text, text, uuid, text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.assisted_claim_complete(text, text, uuid, text, text)', 'execute')
     or has_function_privilege('anon', 'public.assisted_claim_complete(text, text, uuid, text, text)', 'execute') then
    raise exception 'FAIL 5: assisted_claim_complete is callable by the wrong roles';
  end if;
end;
$$;

do $$
begin
  raise exception 'TEST OK, rolled back: restaurant accepted on kitchens and drafts, a Restaurant draft claims as business_type Restaurant, bakery still accepted (HQ and owner), made-up categories still refused; TEST Parata put back, nothing else moved, nothing kept';
end;
$$;

rollback;
