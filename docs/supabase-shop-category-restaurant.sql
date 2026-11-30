-- ============================================================================
-- SHOP CATEGORY "RESTAURANT" (PHASE 1 OF 2: ADD ONLY).
-- NOT INSTALLED. Review first.
-- Run ONCE in the Supabase SQL editor, as ONE script, after
-- docs/supabase-uen-optional.sql. Success ends with:
--   SHOP CATEGORY RESTAURANT INSTALLED
-- Then run docs/supabase-shop-category-restaurant-live-test.sql (it always
-- rolls back). Safe to re-run: a second run changes nothing and ends with
-- the same line.
--
-- FOUNDER DECISION (2026-11-30): a new shop category, Restaurant (slug
-- 'restaurant'). Bakery goes away later: bakers move under Drinks &
-- Desserts. This file is phase 1 and only ADDS. 'bakery' stays allowed so
-- that no shop that has it today, and no Partner or Customer app that still
-- offers it, breaks. Phase 2 (a separate file, after all three apps stop
-- offering Bakery) moves the Bakery rows and then removes 'bakery'.
--
-- WHAT IT CHANGES:
--   1. The CHECK on kitchens.category (kitchens_category_check) and the
--      CHECK on assisted_shops.category (its name is looked up, never
--      assumed): 'restaurant' added, the five values of today kept. Each
--      CHECK keeps its own name. Section 0 finds exactly one CHECK on that
--      column, reads which values it allows today, and stops if they are
--      not the five expected ones (or the six of a re-run).
--   2. assisted_claim_complete: the live text (docs/supabase-assisted-
--      uen-later.sql section 2, unchanged by supabase-uen-optional.sql,
--      fingerprint 50b8a1a6...) with ONE line added to the category ->
--      business_type mapping:
--        when 'restaurant' then 'Restaurant'
--      Without it, claiming a Restaurant draft would write business_type
--      NULL. CREATE OR REPLACE keeps its owner and grants; section 3 checks.
--      Fingerprint after: 4f3478b1c43d86db9f1e81d88dde7c96 (line-ending
--      insensitive, the same md5 the earlier files use).
--
-- WHAT IT DOES NOT TOUCH: no row of any table, no column, policy, trigger
-- or grant, no other constraint and no other function. cook_applications.
-- business_type has no CHECK (free text), so 'Restaurant' needs nothing
-- there. The go-live rule (PayNow) and the UEN rules are not involved: they
-- only special-case Home Cook.
--
-- STOPS WITH "Nothing was changed" WHEN:
--   - a table, column or the claim function is missing;
--   - a category CHECK is missing, there is more than one, it covers other
--     columns, it has an unexpected shape, or it allows other values;
--   - kitchens' CHECK is not called kitchens_category_check (Boss's error
--     messages and the earlier files name it);
--   - assisted_claim_complete is neither the live version this file was
--     written for nor this file's version (a re-run);
--   - anything else in the database also lists the shop categories (another
--     CHECK, a function, a view or an enum mentioning 'bakery'): that one
--     would need 'restaurant' too, so it is reviewed first. Its name is in
--     the error.
--
-- AFTER INSTALLING: re-running docs/supabase-uen-optional.sql stops with
-- "assisted_claim_complete is not the version this file was written for".
-- That is expected (it pins the previous claim); it is already installed
-- and has no reason to run again.
--
-- ROLLBACK (one script). It fails by itself, with nothing changed, if any
-- kitchen or draft already uses 'restaurant': move those first.
--   begin;
--   alter table public.kitchens drop constraint kitchens_category_check,
--     add constraint kitchens_category_check
--     check (category in ('home-cook', 'hawker', 'bakery', 'vegetarian', 'drinks-desserts'));
--   -- assisted_shops: same two lines with the name section 0 found
--   -- (normally assisted_shops_category_check).
--   -- assisted_claim_complete: re-create it from section 2 below with the
--   -- line  when 'restaurant' then 'Restaurant'  removed. Its fingerprint
--   -- is then 50b8a1a61596dfd1c85880c1a0fdd763 again.
--   commit;
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. CHECKS BEFORE ANYTHING CHANGES
-- ----------------------------------------------------------------------------
do $$
declare
  v_old constant text[] := array['bakery', 'drinks-desserts', 'hawker', 'home-cook', 'vegetarian'];
  v_new constant text[] := array['bakery', 'drinks-desserts', 'hawker', 'home-cook', 'restaurant', 'vegetarian'];
  v_shape constant text := '^CHECK \(\(category = ANY \(ARRAY\[''[a-z-]+''::text(, ''[a-z-]+''::text)*\]\)\)\)$';
  v_missing text[] := array[]::text[];
  v_name text;
  v_table text;
  v_count int;
  v_con record;
  v_values text[];
  v_fp text;
begin
  foreach v_name in array array['public.kitchens', 'public.assisted_shops', 'public.cook_applications'] loop
    if to_regclass(v_name) is null then
      v_missing := pg_catalog.array_append(v_missing, v_name);
    end if;
  end loop;
  if pg_catalog.cardinality(v_missing) = 0 then
    foreach v_name in array array['kitchens', 'assisted_shops'] loop
      if not exists (select 1 from information_schema.columns ic
                     where ic.table_schema = 'public' and ic.table_name = v_name and ic.column_name = 'category') then
        v_missing := pg_catalog.array_append(v_missing, v_name || '.category');
      end if;
    end loop;
  end if;
  if to_regprocedure('public.assisted_claim_complete(text, text, uuid, text, text)') is null then
    v_missing := pg_catalog.array_append(v_missing, 'public.assisted_claim_complete(text, text, uuid, text, text)');
  end if;
  if pg_catalog.cardinality(v_missing) > 0 then
    raise exception 'Shop category: missing %. Nothing was changed.', pg_catalog.array_to_string(v_missing, ', ');
  end if;

  -- The one CHECK on each table's category column, and what it allows today.
  foreach v_table in array array['kitchens', 'assisted_shops'] loop
    select count(*) into v_count
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_attribute a
      on a.attrelid = c.conrelid and a.attname = 'category' and a.attnum = any (c.conkey)
    where c.conrelid = pg_catalog.to_regclass('public.' || v_table) and c.contype = 'c';
    if v_count <> 1 then
      raise exception 'Stopped: expected exactly one CHECK on %.category, found %. Nothing was changed.', v_table, v_count;
    end if;

    select c.conname, pg_catalog.cardinality(c.conkey) as columns, c.convalidated,
           pg_catalog.pg_get_constraintdef(c.oid) as def
      into v_con
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_attribute a
      on a.attrelid = c.conrelid and a.attname = 'category' and a.attnum = any (c.conkey)
    where c.conrelid = pg_catalog.to_regclass('public.' || v_table) and c.contype = 'c';

    if v_con.columns <> 1 or not v_con.convalidated or v_con.def !~ v_shape then
      raise exception 'Stopped: the CHECK % on %.category is not the simple list this file was written for (%). Nothing was changed.',
        v_con.conname, v_table, v_con.def;
    end if;
    if v_table = 'kitchens' and v_con.conname <> 'kitchens_category_check' then
      raise exception 'Stopped: the CHECK on kitchens.category is called %, not kitchens_category_check. Nothing was changed.', v_con.conname;
    end if;

    select array(select m[1] from pg_catalog.regexp_matches(v_con.def, '''([a-z-]+)''::text', 'g') as m order by 1)
      into v_values;
    if v_values <> v_old and v_values <> v_new then
      raise exception 'Stopped: %.category allows % today, not the five categories this file was written for. Nothing was changed.',
        v_table, pg_catalog.array_to_string(v_values, ', ');
    end if;

    perform pg_catalog.set_config('kb_cat.con_' || v_table, v_con.conname, true);
  end loop;

  -- The claim: the live version, or this file's (a re-run).
  v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(
            'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure), E'\r', ''));
  if v_fp not in ('50b8a1a61596dfd1c85880c1a0fdd763', '4f3478b1c43d86db9f1e81d88dde7c96') then
    raise exception 'Stopped: public.assisted_claim_complete(text, text, uuid, text, text) is not the version this file was written for (fingerprint %). Nothing was changed. Send its live definition for review.', v_fp;
  end if;
  perform pg_catalog.set_config('kb_cat.claim_acl',
    coalesce((select p.proacl::text from pg_catalog.pg_proc p
              where p.oid = 'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure), ''), true);

  -- Nothing else may list the shop categories: it would need 'restaurant' too.
  select pg_catalog.string_agg(x.what, ', ' order by x.what) into v_name
  from (
    select 'constraint ' || c.conrelid::regclass::text || '.' || c.conname as what
    from pg_catalog.pg_constraint c
    where pg_catalog.pg_get_constraintdef(c.oid) ~* '''bakery'''
      and not (c.conrelid = 'public.kitchens'::regclass and c.conname = current_setting('kb_cat.con_kitchens'))
      and not (c.conrelid = 'public.assisted_shops'::regclass and c.conname = current_setting('kb_cat.con_assisted_shops'))
    union all
    select 'function ' || p.oid::regprocedure::text
    from pg_catalog.pg_proc p
    where p.prosrc ~* '''bakery'''
      and p.oid <> 'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure
    union all
    select 'view ' || v.schemaname || '.' || v.viewname
    from pg_catalog.pg_views v
    where v.definition ~* '''bakery'''
    union all
    select 'enum ' || e.enumtypid::regtype::text
    from pg_catalog.pg_enum e
    where e.enumlabel ~* '^bakery$'
  ) x;
  if v_name is not null then
    raise exception 'Stopped: these also list the shop categories and would need ''restaurant'' too: %. Nothing was changed. Send their definitions for review.', v_name;
  end if;
end;
$$;


-- ----------------------------------------------------------------------------
-- 1. THE TWO CHECKS: 'restaurant' added, the five of today kept, same names.
-- A re-run finds them already done and changes nothing.
-- ----------------------------------------------------------------------------
do $$
declare
  v_table text;
  v_name text;
  v_def text;
begin
  foreach v_table in array array['kitchens', 'assisted_shops'] loop
    v_name := current_setting('kb_cat.con_' || v_table);
    select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
    where c.conrelid = pg_catalog.to_regclass('public.' || v_table) and c.conname = v_name;
    if v_def ~ '''restaurant''::text' then
      continue;  -- a re-run: already there
    end if;
    execute pg_catalog.format(
      'alter table public.%I drop constraint %I, add constraint %I check (category in '
      || '(''home-cook'', ''hawker'', ''restaurant'', ''bakery'', ''vegetarian'', ''drinks-desserts''))',
      v_table, v_name, v_name);
  end loop;
end;
$$;


-- ----------------------------------------------------------------------------
-- 2. THE CLAIM: the live text with one line added to the business_type
-- mapping ('restaurant' -> 'Restaurant'). Nothing else in it changes.
-- ----------------------------------------------------------------------------
create or replace function public.assisted_claim_complete(
  p_token_hash text,
  p_client_key text,
  p_user_id uuid,
  p_user_agent text,
  p_privacy_policy_version text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_token public.assisted_claim_tokens;
  v_shop public.assisted_shops;
  v_state text;
  v_ua text := nullif(pg_catalog.left(pg_catalog.regexp_replace(coalesce(p_user_agent, ''), '[[:cntrl:]]', '', 'g'), 400), '');
  v_version text := nullif(pg_catalog.btrim(coalesce(p_privacy_policy_version, '')), '');
  v_role text;
  v_app_id uuid;
  v_app_created timestamptz;
  v_ack timestamptz;
  v_items int;
begin
  if p_client_key is null or p_client_key !~ '^[0-9a-f]{64}$' then
    raise exception 'assisted_claim: bad client key' using errcode = '22023';
  end if;
  if v_version is null or v_version !~ '^[0-9A-Za-z._-]{1,32}$' then
    raise exception 'assisted_claim: privacy policy version missing' using errcode = '22023';
  end if;
  if public.assisted_claim_rate_limited(p_client_key) then
    insert into public.assisted_claim_attempts (client_key, kind, result) values (p_client_key, 'claim', 'rate_limited');
    return pg_catalog.jsonb_build_object('status', 'rate_limited');
  end if;

  -- Lock the token, then the shop: a double tap waits here and then sees 'used'.
  if p_token_hash ~ '^[0-9a-f]{64}$' then
    select * into v_token from public.assisted_claim_tokens t where t.token_hash = p_token_hash for update;
    if v_token.id is not null then
      select * into v_shop from public.assisted_shops s where s.id = v_token.shop_id for update;
    end if;
  end if;
  v_state := public.assisted_claim_token_state(v_token, v_shop.status);
  if v_state <> 'ok' then
    insert into public.assisted_claim_attempts (client_key, kind, result) values (p_client_key, 'claim', v_state);
    return pg_catalog.jsonb_build_object('status', v_state);
  end if;

  -- The new account: made for this shop, still a plain customer, nothing else.
  if p_user_id is null or not exists (
    select 1 from auth.users u
    where u.id = p_user_id and (u.raw_app_meta_data ->> 'kb_assisted_shop_id') = v_shop.id::text
  ) then
    raise exception 'assisted_claim: the account was not made for this shop' using errcode = '42501';
  end if;
  select p.role into v_role from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'assisted_claim: the account has no profile row' using errcode = 'P0002';
  end if;
  if v_role <> 'customer'
     or exists (select 1 from public.kitchens k where k.id = p_user_id)
     or exists (select 1 from public.cook_applications a where a.user_id = p_user_id) then
    raise exception 'assisted_claim: the account is already in use' using errcode = '42501';
  end if;

  -- 1. Profile: the owner's name and mobile (an existing phone is kept).
  update public.profiles p
  set full_name = v_shop.owner_name, phone = coalesce(p.phone, v_shop.owner_mobile)
  where p.id = p_user_id;

  -- 2. An approved cook application. Its existing triggers promote the role
  --    to 'cook'. The billing trigger makes no subscription row and no
  --    founding number while billing is off (the pilot); if billing is ever
  --    on it fails closed (an error there undoes the whole claim).
  --    created_at = when HQ set the shop up.
  --    A shop that isn't Home Cook may be claimed before its UEN is in: the
  --    flag lets this one insert through check_cook_application_uen.
  if v_shop.category <> 'home-cook' and v_shop.business_uen is null then
    perform pg_catalog.set_config('kb_assist.uen_pending', 'on', true);
  end if;
  insert into public.cook_applications (
    user_id, business_name, business_type, description, business_uen,
    business_address, postal_code, status, reviewed_by, reviewed_at,
    privacy_policy_version, created_at
  ) values (
    p_user_id, v_shop.business_name,
    case v_shop.category
      when 'home-cook' then 'Home Cook'
      when 'hawker' then 'Hawker'
      when 'restaurant' then 'Restaurant'
      when 'bakery' then 'Bakery'
      when 'vegetarian' then 'Vegetarian'
      when 'drinks-desserts' then 'Drinks & Desserts'
    end,
    v_shop.description, v_shop.business_uen,
    v_shop.business_address, v_shop.postal_code, 'approved', v_shop.created_by, pg_catalog.now(),
    v_version, v_shop.created_at
  )
  returning id, created_at into v_app_id, v_app_created;
  perform pg_catalog.set_config('kb_assist.uen_pending', '', true);
  if v_app_created is distinct from v_shop.created_at then
    raise exception 'assisted_claim: the application date was changed by a trigger' using errcode = 'P0001';
  end if;
  if (select p.role from public.profiles p where p.id = p_user_id) is distinct from 'cook' then
    raise exception 'assisted_claim: the account was not promoted to cook' using errcode = 'P0001';
  end if;

  -- 3. The kitchen. acknowledged_terms_at: any value means "ticked"; the
  --    live terms trigger replaces it with now(). Not live until PayNow.
  insert into public.kitchens (id, business_name, category, cuisine_type, is_halal, description, hero_image, is_live, acknowledged_terms_at)
  values (p_user_id, v_shop.business_name, v_shop.category, v_shop.cuisine_type, v_shop.is_halal,
          v_shop.description, v_shop.hero_image, false, pg_catalog.now());
  select k.acknowledged_terms_at into v_ack from public.kitchens k where k.id = p_user_id;
  if v_ack is null then
    raise exception 'assisted_claim: the terms were not recorded' using errcode = 'P0001';
  end if;

  -- 4. Pickup address (private). Exact coordinates are added by Kitchen
  --    Setup's postal lookup on the owner's first save.
  insert into public.kitchen_addresses (kitchen_id, business_address, postal_code)
  values (p_user_id, v_shop.business_address, v_shop.postal_code);

  -- 5. Visible draft items become the menu.
  insert into public.menu_items (kitchen_id, name, price, photo_url, is_hidden)
  select p_user_id, i.name, i.price, i.photo_url, false
  from public.assisted_shop_items i
  where i.shop_id = v_shop.id and not i.is_hidden
  order by i.created_at, i.id;
  get diagnostics v_items = row_count;

  -- 6. Close the token and the draft.
  update public.assisted_claim_tokens t
  set used_at = pg_catalog.now(), used_user_agent = v_ua
  where t.id = v_token.id;

  update public.assisted_shops s
  set status = 'claimed', claimed_user_id = p_user_id, claimed_at = pg_catalog.now(),
      acknowledged_at = v_ack, acknowledged_token_id = v_token.id, acknowledged_user_agent = v_ua
  where s.id = v_shop.id;

  insert into public.assisted_onboarding_audit (actor_id, actor_kind, shop_id, shop_name, token_id, kitchen_id, action, details)
  values (p_user_id, 'owner', v_shop.id, v_shop.business_name, v_token.id, p_user_id, 'claimed',
          pg_catalog.jsonb_build_object(
            'acknowledged_terms_at', v_ack,
            'user_agent', v_ua,
            'privacy_policy_version', v_version,
            'cook_application_id', v_app_id,
            'menu_items', v_items));

  insert into public.assisted_claim_attempts (client_key, kind, result) values (p_client_key, 'claim', 'ok');

  return pg_catalog.jsonb_build_object('status', 'ok', 'kitchen_id', p_user_id, 'acknowledged_terms_at', v_ack);
end;
$$;


-- ----------------------------------------------------------------------------
-- 3. CHECKS AFTER. Otherwise everything rolls back.
-- ----------------------------------------------------------------------------
do $$
declare
  v_new constant text[] := array['bakery', 'drinks-desserts', 'hawker', 'home-cook', 'restaurant', 'vegetarian'];
  v_table text;
  v_con record;
  v_values text[];
  v_fp text;
  v_count int;
begin
  foreach v_table in array array['kitchens', 'assisted_shops'] loop
    select count(*) into v_count
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_attribute a
      on a.attrelid = c.conrelid and a.attname = 'category' and a.attnum = any (c.conkey)
    where c.conrelid = pg_catalog.to_regclass('public.' || v_table) and c.contype = 'c';
    if v_count <> 1 then
      raise exception 'Stopped: % CHECKs on %.category after the change', v_count, v_table;
    end if;
    select c.conname, c.convalidated, pg_catalog.pg_get_constraintdef(c.oid) as def into v_con
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_attribute a
      on a.attrelid = c.conrelid and a.attname = 'category' and a.attnum = any (c.conkey)
    where c.conrelid = pg_catalog.to_regclass('public.' || v_table) and c.contype = 'c';
    if v_con.conname <> current_setting('kb_cat.con_' || v_table) or not v_con.convalidated then
      raise exception 'Stopped: the CHECK on %.category is % (validated %) after the change', v_table, v_con.conname, v_con.convalidated;
    end if;
    select array(select m[1] from pg_catalog.regexp_matches(v_con.def, '''([a-z-]+)''::text', 'g') as m order by 1)
      into v_values;
    if v_values <> v_new then
      raise exception 'Stopped: %.category allows % after the change', v_table, pg_catalog.array_to_string(v_values, ', ');
    end if;
  end loop;

  v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(
            'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure), E'\r', ''));
  if v_fp <> '4f3478b1c43d86db9f1e81d88dde7c96' then
    raise exception 'Stopped: public.assisted_claim_complete(text, text, uuid, text, text) is not as expected after the change (fingerprint %)', v_fp;
  end if;
  if coalesce((select p.proacl::text from pg_catalog.pg_proc p
               where p.oid = 'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure), '')
     <> current_setting('kb_cat.claim_acl') then
    raise exception 'Stopped: the grants on assisted_claim_complete changed';
  end if;
  if not (select p.prosecdef from pg_catalog.pg_proc p
          where p.oid = 'public.assisted_claim_complete(text, text, uuid, text, text)'::regprocedure)
     or not has_function_privilege('service_role', 'public.assisted_claim_complete(text, text, uuid, text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.assisted_claim_complete(text, text, uuid, text, text)', 'execute')
     or has_function_privilege('anon', 'public.assisted_claim_complete(text, text, uuid, text, text)', 'execute') then
    raise exception 'Stopped: assisted_claim_complete must stay SECURITY DEFINER and callable by service_role only';
  end if;
end;
$$;

commit;

select 'SHOP CATEGORY RESTAURANT INSTALLED' as result;
