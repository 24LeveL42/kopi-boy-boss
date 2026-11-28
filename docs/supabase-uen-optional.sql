-- ============================================================================
-- UEN OPTIONAL FOR EVERY CATEGORY; PAYNOW REQUIRED TO GO LIVE.
-- NOT INSTALLED. Review first.
-- Run ONCE in the Supabase SQL editor, as ONE script, after
-- docs/supabase-assisted-uen-later.sql. Success ends with:
--   UEN OPTIONAL INSTALLED
-- Then run docs/supabase-uen-optional-live-test.sql (it always rolls back).
--
-- FOUNDER DECISION (2026-11-28): the business UEN is optional for every
-- category (Home Cook, Hawker, Bakery, Vegetarian, Drinks & Desserts). A shop
-- can go live as soon as PayNow is saved; the UEN can be added any time
-- later. Nothing may block going live because of a missing UEN.
--
-- WHAT IT CHANGES (functions and one trigger only; no table, column, row,
-- constraint, policy or grant on an existing table):
--   1. y_kitchen_live_needs_uen + kitchen_live_needs_uen(): DROPPED. That
--      trigger is what refuses "Add your business UEN ... before your shop
--      goes live" for a kitchen whose latest approved application isn't
--      Home Cook (e.g. One Punggol Rojak & Prata, claimed as 'Hawker').
--   2. y_kitchen_live_needs_paynow + kitchen_live_needs_paynow() (NEW): a
--      kitchen can't BECOME live without PayNow (paynow_type and
--      paynow_value both non-empty). Same rules as the trigger it replaces:
--        * a kitchen that is already live is never judged again, so no shop
--          that is live today changes;
--        * it judges the whole row, so a save that leaves PayNow out (the
--          Partner app does when it couldn't load it) counts the PayNow
--          already saved; an upsert onto an existing kitchen is judged once,
--          on its UPDATE;
--        * it runs for everyone: the owner (Partner), HQ (Boss's Live tick)
--          and SECURITY DEFINER functions.
--      Until now only the apps checked PayNow; this puts the rule in the
--      database too.
--   3. check_cook_application_uen(): a missing UEN is accepted for every
--      category (it was refused unless Home Cook or the claim's flag). A
--      typed UEN must still be a valid ACRA format, and a Home Cook's UEN is
--      still cleared. kb_assist.uen_pending (still set by
--      assisted_claim_complete) no longer matters; the claim is unchanged.
--
-- WHAT IT DOES NOT TOUCH (fingerprinted before and after; any difference
-- stops the script and nothing is saved):
--   set_my_business_uen, admin_set_kitchen_business_uen (both keep working,
--   optional), assisted_claim_complete, admin_issue_assisted_claim_link,
--   guard_admin_kitchen_edit, stamp_kitchen_terms_acknowledgement,
--   guard_cook_application, set_kitchen_business_uen,
--   sync_kitchen_business_uen, approved_business_uen.
-- No shop, menu, user, application or kitchen row is read for change or
-- written. A shop that is blocked today goes live the next time the owner
-- saves Kitchen Setup with PayNow (after the Partner change) or HQ ticks Live.
--
-- FINGERPRINTS ignore line endings: md5(replace(pg_get_functiondef(oid), E'\r', '')).
-- The "before" values are what docs/supabase-assisted-uen-later.sql left
-- (installed live 2026-11-27).
--
-- SAFE TO RE-RUN: each function must be exactly as it was (before) or
-- exactly as this file leaves it (after). Anything else stops it.
--
-- ORDER: this file first, then Partner (Kitchen Setup sends Live without a
-- UEN), then Boss (no "UEN pending" lock). Either app shipping first is safe:
-- the old apps only ask for MORE than the database now does.
--
-- DIAGNOSIS (read only; paste into the SQL editor on its own if you want to
-- see why one shop is blocked and another isn't). Shows no PayNow value or
-- UEN, only whether each is there:
--   select k.business_name, k.category as kitchen_category, k.is_live,
--          (k.business_uen is not null) as has_uen,
--          (coalesce(btrim(k.paynow_value), '') <> '') as has_paynow,
--          (select a.business_type from public.cook_applications a
--            where a.user_id = k.id and a.status = 'approved'
--            order by a.reviewed_at desc nulls last, a.created_at desc limit 1) as approved_application_type
--   from public.kitchens k
--   where k.business_name ilike '%punggol%rojak%' or k.business_name ilike '%mutton burger%';
-- The UEN rule this file removes judged approved_application_type, never
-- kitchen_category: 'Hawker' with no UEN = blocked; 'Home Cook' = never
-- needed one, whatever the kitchen category says now.
--
-- ROLLBACK (one script; puts the UEN rule back, so any shop that went live
-- without a UEN stays live, but a non-Home Cook one can't go live again
-- without a UEN):
--   begin;
--   drop trigger if exists y_kitchen_live_needs_paynow on public.kitchens;
--   drop function if exists public.kitchen_live_needs_paynow();
--   -- then re-run sections 1 and 6 of docs/supabase-assisted-uen-later.sql
--   -- (check_cook_application_uen, kitchen_live_needs_uen and its trigger
--   -- y_kitchen_live_needs_uen), and section 7's line:
--   --   revoke all on function public.kitchen_live_needs_uen() from public, anon, authenticated, service_role;
--   commit;
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. CHECKS BEFORE ANYTHING CHANGES
-- ----------------------------------------------------------------------------
do $$
declare
  v_missing text[] := array[]::text[];
  v_name text;
  v_fp text;
  r record;
begin
  foreach v_name in array array['public.kitchens', 'public.cook_applications'] loop
    if to_regclass(v_name) is null then
      v_missing := pg_catalog.array_append(v_missing, v_name);
    end if;
  end loop;
  foreach v_name in array array[
    'public.check_cook_application_uen()', 'public.set_my_business_uen(text)',
    'public.admin_set_kitchen_business_uen(uuid, text, text, text)',
    'public.assisted_claim_complete(text, text, uuid, text, text)'
  ] loop
    if to_regprocedure(v_name) is null then
      v_missing := pg_catalog.array_append(v_missing, v_name);
    end if;
  end loop;
  foreach v_name in array array['paynow_type', 'paynow_value', 'is_live', 'business_uen'] loop
    if not exists (select 1 from information_schema.columns ic
                   where ic.table_schema = 'public' and ic.table_name = 'kitchens' and ic.column_name = v_name) then
      v_missing := pg_catalog.array_append(v_missing, 'kitchens.' || v_name);
    end if;
  end loop;
  if pg_catalog.cardinality(v_missing) > 0 then
    raise exception 'UEN optional: missing %. Run docs/supabase-assisted-uen-later.sql first. Nothing was changed.',
      pg_catalog.array_to_string(v_missing, ', ');
  end if;

  -- The new trigger must be the last BEFORE row trigger on kitchens (it judges
  -- the row every other BEFORE trigger has finished with). The UEN trigger it
  -- replaces is dropped below, so it doesn't count.
  select pg_catalog.string_agg(t.tgname, ', ') into v_name
  from pg_catalog.pg_trigger t
  where t.tgrelid = 'public.kitchens'::regclass and not t.tgisinternal
    and (t.tgtype & 2) <> 0 and t.tgname > 'y_kitchen_live_needs_paynow'
    and t.tgname <> 'y_kitchen_live_needs_uen';
  if v_name is not null then
    raise exception 'Stopped: BEFORE trigger(s) % on kitchens would fire after y_kitchen_live_needs_paynow. Nothing was changed.', v_name;
  end if;

  -- Untouched: must already be exactly these.
  for r in
    select * from (values
      ('public.set_my_business_uen(text)', '9dfcffeb9e9a8985d4b551ae4076113a'),
      ('public.admin_set_kitchen_business_uen(uuid, text, text, text)', '0d53e625a66f441579e2da9b8197473d'),
      ('public.assisted_claim_complete(text, text, uuid, text, text)', '50b8a1a61596dfd1c85880c1a0fdd763'),
      ('public.admin_issue_assisted_claim_link(uuid, text)', '4b08d6197dbc57214499fc14a14d1d5e'),
      ('public.guard_admin_kitchen_edit()', 'd2f149c60f8ec06674856df78d4c76c4'),
      ('public.stamp_kitchen_terms_acknowledgement()', 'b00a9bff4b11a925899d848aa5ce3284'),
      ('public.guard_cook_application()', 'b834d80c3b0f0bb5020b8bb5fbd3d31b'),
      ('public.set_kitchen_business_uen()', '074e803d7e5963bb22b435ffa04b48c8'),
      ('public.sync_kitchen_business_uen()', '5b36458dff4ea8298fc2efb034ea0297'),
      ('public.approved_business_uen(uuid)', '23210d0de6fb94b99b80cf441f0e8f76')
    ) as f(sig, want)
  loop
    if to_regprocedure(r.sig) is null then
      raise exception 'Stopped: % is missing. Nothing was changed.', r.sig;
    end if;
    v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(r.sig)), E'\r', ''));
    if v_fp <> r.want then
      raise exception 'Stopped: % is not the version this file was written for (fingerprint %). Nothing was changed. Send its live definition for review.', r.sig, v_fp;
    end if;
  end loop;

  -- Changed: before (what uen-later left) or after (a re-run).
  v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef('public.check_cook_application_uen()'::regprocedure), E'\r', ''));
  if v_fp not in ('a445a3c6a87c2d5ca126332f9518e1d4', 'a52e1d6c97751c351f7635b48c814168') then
    raise exception 'Stopped: public.check_cook_application_uen() is not the version this file was written for (fingerprint %). Nothing was changed.', v_fp;
  end if;
  -- Dropped: the uen-later version, or already gone (a re-run).
  if to_regprocedure('public.kitchen_live_needs_uen()') is not null
     and pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.kitchen_live_needs_uen()')), E'\r', ''))
         <> 'aef8fc1e57ad21c7f1e86dddc3865e50' then
    raise exception 'Stopped: public.kitchen_live_needs_uen() is not the version this file was written for. Nothing was changed.';
  end if;
  -- New: absent, or this file's version (a re-run).
  if to_regprocedure('public.kitchen_live_needs_paynow()') is not null
     and pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.kitchen_live_needs_paynow()')), E'\r', ''))
         <> '4cf93c3b89f6e68c84bbddf0f12bf694' then
    raise exception 'Stopped: public.kitchen_live_needs_paynow() already exists and is not this file''s version. Nothing was changed.';
  end if;
end;
$$;


-- ----------------------------------------------------------------------------
-- 1. NO UEN RULE FOR GOING LIVE.
-- ----------------------------------------------------------------------------
drop trigger if exists y_kitchen_live_needs_uen on public.kitchens;
drop function if exists public.kitchen_live_needs_uen();


-- ----------------------------------------------------------------------------
-- 2. NO GOING LIVE WITHOUT PAYNOW (customers pay the shop directly).
-- ----------------------------------------------------------------------------
create or replace function public.kitchen_live_needs_paynow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(new.is_live, false) then
    return new;
  end if;
  if tg_op = 'UPDATE' and coalesce(old.is_live, false) then
    return new;  -- already live: never judged again
  end if;
  if tg_op = 'INSERT' and exists (select 1 from public.kitchens k where k.id = new.id) then
    return new;  -- an upsert onto an existing kitchen: judged on its UPDATE, with the saved PayNow
  end if;
  if pg_catalog.btrim(coalesce(new.paynow_type, '')) <> ''
     and pg_catalog.btrim(coalesce(new.paynow_value, '')) <> '' then
    return new;
  end if;

  raise exception 'Add your PayNow details before your shop goes live: customers pay you directly by PayNow.'
    using errcode = '23514';
end;
$$;

drop trigger if exists y_kitchen_live_needs_paynow on public.kitchens;
create trigger y_kitchen_live_needs_paynow
  before insert or update on public.kitchens
  for each row execute function public.kitchen_live_needs_paynow();

revoke all on function public.kitchen_live_needs_paynow() from public, anon, authenticated, service_role;


-- ----------------------------------------------------------------------------
-- 3. NEW APPLICATIONS: the UEN is optional for every category. The live
-- text (docs/supabase-assisted-uen-later.sql section 1) with the null-UEN
-- refusal removed; the Home Cook branch and the format check are unchanged.
-- ----------------------------------------------------------------------------
create or replace function public.check_cook_application_uen()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.business_uen := nullif(upper(btrim(coalesce(new.business_uen, ''))), '');

  if new.business_type is not distinct from 'Home Cook' then
    new.business_uen := null;
  elsif new.business_uen is not null
        and new.business_uen !~ '^([0-9]{8}[A-Z]|[0-9]{9}[A-Z]|[TSR][0-9]{2}[A-Z]{2}[0-9]{4}[A-Z])$' then
    -- No UEN is fine for every category (docs/supabase-uen-optional.sql);
    -- a UEN that is given must be a valid one.
    raise exception 'That doesn''t look like a valid UEN (e.g. 53123456X or 201912345K).' using errcode = '23514';
  end if;

  return new;
end;
$$;


-- ----------------------------------------------------------------------------
-- 4. CHECKS AFTER. Otherwise everything rolls back.
-- ----------------------------------------------------------------------------
do $$
declare
  v_fp text;
  v_name text;
  r record;
begin
  for r in
    select * from (values
      ('public.set_my_business_uen(text)', '9dfcffeb9e9a8985d4b551ae4076113a'),
      ('public.admin_set_kitchen_business_uen(uuid, text, text, text)', '0d53e625a66f441579e2da9b8197473d'),
      ('public.assisted_claim_complete(text, text, uuid, text, text)', '50b8a1a61596dfd1c85880c1a0fdd763'),
      ('public.admin_issue_assisted_claim_link(uuid, text)', '4b08d6197dbc57214499fc14a14d1d5e'),
      ('public.guard_admin_kitchen_edit()', 'd2f149c60f8ec06674856df78d4c76c4'),
      ('public.stamp_kitchen_terms_acknowledgement()', 'b00a9bff4b11a925899d848aa5ce3284'),
      ('public.guard_cook_application()', 'b834d80c3b0f0bb5020b8bb5fbd3d31b'),
      ('public.set_kitchen_business_uen()', '074e803d7e5963bb22b435ffa04b48c8'),
      ('public.sync_kitchen_business_uen()', '5b36458dff4ea8298fc2efb034ea0297'),
      ('public.approved_business_uen(uuid)', '23210d0de6fb94b99b80cf441f0e8f76'),
      ('public.check_cook_application_uen()', 'a52e1d6c97751c351f7635b48c814168'),
      ('public.kitchen_live_needs_paynow()', '4cf93c3b89f6e68c84bbddf0f12bf694')
    ) as f(sig, want)
  loop
    v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(r.sig)), E'\r', ''));
    if v_fp <> r.want then
      raise exception 'Stopped: % is not as expected after the change (fingerprint %)', r.sig, v_fp;
    end if;
  end loop;

  if to_regprocedure('public.kitchen_live_needs_uen()') is not null
     or exists (select 1 from pg_catalog.pg_trigger t
                where t.tgrelid = 'public.kitchens'::regclass and t.tgname = 'y_kitchen_live_needs_uen') then
    raise exception 'Stopped: the UEN live rule is still installed';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = 'public.kitchens'::regclass and t.tgname = 'y_kitchen_live_needs_paynow'
                   and p.proname = 'kitchen_live_needs_paynow' and t.tgenabled = 'O'
                   and (t.tgtype & 2) <> 0 and (t.tgtype & 1) <> 0) then
    raise exception 'Stopped: y_kitchen_live_needs_paynow is not installed as an enabled BEFORE row trigger';
  end if;
  select pg_catalog.string_agg(t.tgname, ', ') into v_name
  from pg_catalog.pg_trigger t
  where t.tgrelid = 'public.kitchens'::regclass and not t.tgisinternal
    and (t.tgtype & 2) <> 0 and t.tgname > 'y_kitchen_live_needs_paynow';
  if v_name is not null then
    raise exception 'Stopped: BEFORE trigger(s) % on kitchens fire after y_kitchen_live_needs_paynow', v_name;
  end if;

  if not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.kitchen_live_needs_paynow()'::regprocedure) then
    raise exception 'Stopped: kitchen_live_needs_paynow must be SECURITY DEFINER';
  end if;
  if has_function_privilege('anon', 'public.kitchen_live_needs_paynow()', 'execute')
     or has_function_privilege('authenticated', 'public.kitchen_live_needs_paynow()', 'execute')
     or has_function_privilege('service_role', 'public.kitchen_live_needs_paynow()', 'execute')
     or not has_function_privilege('authenticated', 'public.set_my_business_uen(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.admin_set_kitchen_business_uen(uuid, text, text, text)', 'execute') then
    raise exception 'Stopped: function privileges are wrong';
  end if;
end;
$$;

commit;

select 'UEN OPTIONAL INSTALLED' as result;
