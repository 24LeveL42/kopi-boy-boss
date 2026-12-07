-- ============================================================================
-- HAWKER ADMIN ACCESS (Boss writes the hawker data; customers only read it).
-- NOT INSTALLED. Review first.
-- Run ONCE in the Supabase SQL editor, as ONE script, AFTER
-- docs/supabase-hawker-schema.sql (the hawker tables, already live) and the
-- Partner schema (profiles, user_has_role, the kitchen-photos bucket).
-- Success ends with:
--   HAWKER ADMIN INSTALLED
-- Then run docs/supabase-hawker-admin-live-test.sql (it always rolls back).
-- Undo: docs/supabase-hawker-admin-rollback.sql.
--
-- WHY: Boss has no service role key. Every Boss write runs as the signed-in
-- admin (server action -> assertAdmin() -> the user's own session), and the
-- database lets it through only where an RLS policy says
-- public.user_has_role('admin'). The hawker schema has no write policies, so
-- today Boss can't save hawker data, can't see the hidden (is_live = false)
-- centres, and nobody can read the waitlist.
--
-- WHAT IT ADDS (new policies and grants only; no table, column, row,
-- constraint, function or existing policy is created, changed or removed):
--   Admins only, all checked with public.user_has_role('admin'):
--     hawker_centres      read every row, add, edit       (no delete: switch off)
--     hawker_foods        read every row, add, edit       (no delete: switch off)
--     hawker_stalls       read every row, add, edit       (no delete: switch off)
--     hawker_stall_items  read every row, add, edit, DELETE
--     hawker_waitlist     read only
--     app_feature_flags   edit (switch on/off). Everyone can already read it.
--     storage             upload food pictures to kitchen-photos/hawker-foods/
--                         <file>.jpg|jpeg|png|webp (insert only; no
--                         overwrite, no delete, no sub-folders).
--   Grants to authenticated (RLS above still limits them to admins):
--     insert, update on hawker_centres, hawker_foods, hawker_stalls,
--     hawker_stall_items; delete on hawker_stall_items; select on
--     hawker_waitlist; update on app_feature_flags.
--
-- CUSTOMER ACCESS IS NOT TOUCHED: the schema's 7 policies (flags_read,
-- centres_read_live, foods_read_active, stalls_read_live, items_read_live,
-- waitlist_insert, and the read grants) are fingerprinted before and checked
-- byte-for-byte after. Every new policy is "to authenticated" and needs
-- user_has_role('admin'), so a customer, cook, rider or signed-out visitor
-- gets nothing new. Policies only ever ADD rows an admin may see or write.
--
-- FOOD PICTURES ARE PUBLIC: they go in the existing kitchen-photos bucket,
-- which is public (the Partner schema created it with public = true and the
-- "Anyone can view kitchen photos" read policy). This script stops if the
-- bucket is missing or not public, so the customer app can always show them.
--
-- Safe to re-run: every policy is dropped by name and created again.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. CHECKS BEFORE. Stops (and changes nothing) if anything is missing.
-- ----------------------------------------------------------------------------
do $$
declare
  v_missing text[] := '{}';
  v_tbl text;
begin
  foreach v_tbl in array array['public.app_feature_flags', 'public.hawker_centres', 'public.hawker_foods',
                               'public.hawker_stalls', 'public.hawker_stall_items', 'public.hawker_waitlist',
                               'public.profiles', 'storage.objects', 'storage.buckets'] loop
    if to_regclass(v_tbl) is null then
      v_missing := pg_catalog.array_append(v_missing, v_tbl);
    end if;
  end loop;
  if to_regprocedure('public.user_has_role(text)') is null then
    v_missing := pg_catalog.array_append(v_missing, 'public.user_has_role(text)');
  end if;
  if to_regprocedure('storage.foldername(text)') is null then
    v_missing := pg_catalog.array_append(v_missing, 'storage.foldername(text)');
  end if;
  if to_regprocedure('storage.extension(text)') is null then
    v_missing := pg_catalog.array_append(v_missing, 'storage.extension(text)');
  end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Stopped: missing %. Run docs/supabase-hawker-schema.sql (and the Partner schema) first.',
      array_to_string(v_missing, ', ');
  end if;

  if not exists (select 1 from storage.buckets b where b.id = 'kitchen-photos' and b.public) then
    raise exception 'Stopped: the kitchen-photos bucket is missing or not public, so customers could not see food pictures.';
  end if;

  -- Fingerprint of the customer policies, compared again at the end.
  perform set_config('kb_hawker.customer_policies', (
    select coalesce(md5(string_agg(
             c.relname || '|' || p.polname || '|' || p.polcmd::text || '|' || p.polpermissive::text || '|'
             || array_to_string(array(select r.rolname from pg_catalog.pg_roles r where r.oid = any (p.polroles) order by r.rolname), ',')
             || '|' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
             E'\n' order by c.relname, p.polname)), '')
    from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
    where c.relnamespace = 'public'::regnamespace
      and c.relname in ('app_feature_flags', 'hawker_centres', 'hawker_foods', 'hawker_stalls', 'hawker_stall_items', 'hawker_waitlist')
      and p.polname not like 'Admins %'), true);
end;
$$;


-- ----------------------------------------------------------------------------
-- 2. HAWKER TABLES: admin read, add, edit. Stall items: admin delete too.
-- ----------------------------------------------------------------------------
drop policy if exists "Admins read every hawker centre" on public.hawker_centres;
create policy "Admins read every hawker centre"
  on public.hawker_centres for select to authenticated
  using (public.user_has_role('admin'));
drop policy if exists "Admins add hawker centres" on public.hawker_centres;
create policy "Admins add hawker centres"
  on public.hawker_centres for insert to authenticated
  with check (public.user_has_role('admin'));
drop policy if exists "Admins edit hawker centres" on public.hawker_centres;
create policy "Admins edit hawker centres"
  on public.hawker_centres for update to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));

drop policy if exists "Admins read every hawker food" on public.hawker_foods;
create policy "Admins read every hawker food"
  on public.hawker_foods for select to authenticated
  using (public.user_has_role('admin'));
drop policy if exists "Admins add hawker foods" on public.hawker_foods;
create policy "Admins add hawker foods"
  on public.hawker_foods for insert to authenticated
  with check (public.user_has_role('admin'));
drop policy if exists "Admins edit hawker foods" on public.hawker_foods;
create policy "Admins edit hawker foods"
  on public.hawker_foods for update to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));

drop policy if exists "Admins read every hawker stall" on public.hawker_stalls;
create policy "Admins read every hawker stall"
  on public.hawker_stalls for select to authenticated
  using (public.user_has_role('admin'));
drop policy if exists "Admins add hawker stalls" on public.hawker_stalls;
create policy "Admins add hawker stalls"
  on public.hawker_stalls for insert to authenticated
  with check (public.user_has_role('admin'));
drop policy if exists "Admins edit hawker stalls" on public.hawker_stalls;
create policy "Admins edit hawker stalls"
  on public.hawker_stalls for update to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));

drop policy if exists "Admins read every hawker stall item" on public.hawker_stall_items;
create policy "Admins read every hawker stall item"
  on public.hawker_stall_items for select to authenticated
  using (public.user_has_role('admin'));
drop policy if exists "Admins add hawker stall items" on public.hawker_stall_items;
create policy "Admins add hawker stall items"
  on public.hawker_stall_items for insert to authenticated
  with check (public.user_has_role('admin'));
drop policy if exists "Admins edit hawker stall items" on public.hawker_stall_items;
create policy "Admins edit hawker stall items"
  on public.hawker_stall_items for update to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));
drop policy if exists "Admins delete hawker stall items" on public.hawker_stall_items;
create policy "Admins delete hawker stall items"
  on public.hawker_stall_items for delete to authenticated
  using (public.user_has_role('admin'));


-- ----------------------------------------------------------------------------
-- 3. WAITLIST: admin read only. FEATURE SWITCH: admin edit.
-- ----------------------------------------------------------------------------
drop policy if exists "Admins read the hawker waitlist" on public.hawker_waitlist;
create policy "Admins read the hawker waitlist"
  on public.hawker_waitlist for select to authenticated
  using (public.user_has_role('admin'));

drop policy if exists "Admins switch feature flags" on public.app_feature_flags;
create policy "Admins switch feature flags"
  on public.app_feature_flags for update to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));


-- ----------------------------------------------------------------------------
-- 4. GRANTS (RLS above limits each one to admins). Nothing is revoked, so
-- no customer read or waitlist insert can be lost.
-- ----------------------------------------------------------------------------
grant insert, update on public.hawker_centres, public.hawker_foods,
  public.hawker_stalls, public.hawker_stall_items to authenticated;
grant delete on public.hawker_stall_items to authenticated;
grant select on public.hawker_waitlist to authenticated;
grant update on public.app_feature_flags to authenticated;


-- ----------------------------------------------------------------------------
-- 5. FOOD PICTURES: kitchen-photos/hawker-foods/<file>.<ext>. Insert only.
-- "hawker-foods" is never a kitchen or user id, so the existing kitchen photo
-- policies are unaffected. The bucket is public: anyone can view.
-- ----------------------------------------------------------------------------
drop policy if exists "Admins can upload hawker food pictures" on storage.objects;
create policy "Admins can upload hawker food pictures"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'kitchen-photos'
    and public.user_has_role('admin')
    and cardinality(storage.foldername(name)) = 1
    and (storage.foldername(name))[1] = 'hawker-foods'
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
  );


-- ----------------------------------------------------------------------------
-- 6. CHECKS AFTER. Otherwise roll back.
-- ----------------------------------------------------------------------------
do $$
declare
  v_now text;
  v_list text;
begin
  -- Customer policies byte-for-byte as before.
  select coalesce(md5(string_agg(
           c.relname || '|' || p.polname || '|' || p.polcmd::text || '|' || p.polpermissive::text || '|'
           || array_to_string(array(select r.rolname from pg_catalog.pg_roles r where r.oid = any (p.polroles) order by r.rolname), ',')
           || '|' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
           E'\n' order by c.relname, p.polname)), '')
    into v_now
  from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('app_feature_flags', 'hawker_centres', 'hawker_foods', 'hawker_stalls', 'hawker_stall_items', 'hawker_waitlist')
    and p.polname not like 'Admins %';
  if v_now is distinct from current_setting('kb_hawker.customer_policies') then
    raise exception 'Stopped: a customer policy on the hawker tables changed';
  end if;

  -- Admin policies: exactly these.
  select string_agg(c.relname || ': ' || p.polname, ' | ' order by c.relname, p.polname) into v_list
  from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('app_feature_flags', 'hawker_centres', 'hawker_foods', 'hawker_stalls', 'hawker_stall_items', 'hawker_waitlist')
    and p.polname like 'Admins %';
  if v_list is distinct from
       'app_feature_flags: Admins switch feature flags | '
       'hawker_centres: Admins add hawker centres | '
       'hawker_centres: Admins edit hawker centres | '
       'hawker_centres: Admins read every hawker centre | '
       'hawker_foods: Admins add hawker foods | '
       'hawker_foods: Admins edit hawker foods | '
       'hawker_foods: Admins read every hawker food | '
       'hawker_stall_items: Admins add hawker stall items | '
       'hawker_stall_items: Admins delete hawker stall items | '
       'hawker_stall_items: Admins edit hawker stall items | '
       'hawker_stall_items: Admins read every hawker stall item | '
       'hawker_stalls: Admins add hawker stalls | '
       'hawker_stalls: Admins edit hawker stalls | '
       'hawker_stalls: Admins read every hawker stall | '
       'hawker_waitlist: Admins read the hawker waitlist' then
    raise exception 'Stopped: the admin policies are not as expected: %', v_list;
  end if;

  -- No admin delete except on stall items; no admin write on the waitlist.
  if exists (select 1 from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
             where c.relnamespace = 'public'::regnamespace and p.polcmd in ('d', '*')
               and c.relname in ('app_feature_flags', 'hawker_centres', 'hawker_foods', 'hawker_stalls', 'hawker_waitlist')) then
    raise exception 'Stopped: a delete policy exists on a table that must only be switched off';
  end if;
  if exists (select 1 from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
             where c.oid = 'public.hawker_waitlist'::regclass and p.polcmd in ('w', 'd', '*')) then
    raise exception 'Stopped: the waitlist must stay read-only for admins';
  end if;

  -- RLS still on everywhere.
  if exists (select 1 from pg_catalog.pg_class c
             where c.relnamespace = 'public'::regnamespace and not c.relrowsecurity
               and c.relname in ('app_feature_flags', 'hawker_centres', 'hawker_foods', 'hawker_stalls', 'hawker_stall_items', 'hawker_waitlist')) then
    raise exception 'Stopped: row level security is off on a hawker table';
  end if;

  -- Pictures stay public.
  if not exists (select 1 from storage.buckets b where b.id = 'kitchen-photos' and b.public) then
    raise exception 'Stopped: the kitchen-photos bucket is not public';
  end if;
  if not exists (select 1 from pg_catalog.pg_policy p
                 where p.polrelid = 'storage.objects'::regclass and p.polname = 'Admins can upload hawker food pictures'
                   and p.polcmd = 'a') then
    raise exception 'Stopped: the food picture upload policy is missing';
  end if;
end;
$$;

commit;

select 'HAWKER ADMIN INSTALLED' as result;
