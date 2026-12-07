-- ============================================================================
-- ROLLBACK for docs/supabase-hawker-admin.sql. NOT RUN. Review first.
-- Run in the Supabase SQL editor as ONE script. Success ends with:
--   HAWKER ADMIN ROLLED BACK
--
-- Removes ONLY the 16 "Admins ..." policies that file added (15 on the hawker
-- tables, 1 on storage.objects). After this Boss can no longer read hidden
-- centres or write hawker data; customers see exactly what they saw before.
--
-- Data is NOT touched: every centre, stall, item, food, waitlist row and the
-- feature switch stay as they are. Pictures already uploaded stay in storage.
--
-- Grants are NOT revoked, on purpose: Supabase already grants these to
-- authenticated by default, the customer read and waitlist insert depend on
-- the same table grants, and without an admin policy RLS lets nobody use
-- them. Revoking could break the customer app; keeping them opens nothing.
--
-- Safe to re-run.
-- ============================================================================

begin;

drop policy if exists "Admins read every hawker centre" on public.hawker_centres;
drop policy if exists "Admins add hawker centres" on public.hawker_centres;
drop policy if exists "Admins edit hawker centres" on public.hawker_centres;

drop policy if exists "Admins read every hawker food" on public.hawker_foods;
drop policy if exists "Admins add hawker foods" on public.hawker_foods;
drop policy if exists "Admins edit hawker foods" on public.hawker_foods;

drop policy if exists "Admins read every hawker stall" on public.hawker_stalls;
drop policy if exists "Admins add hawker stalls" on public.hawker_stalls;
drop policy if exists "Admins edit hawker stalls" on public.hawker_stalls;

drop policy if exists "Admins read every hawker stall item" on public.hawker_stall_items;
drop policy if exists "Admins add hawker stall items" on public.hawker_stall_items;
drop policy if exists "Admins edit hawker stall items" on public.hawker_stall_items;
drop policy if exists "Admins delete hawker stall items" on public.hawker_stall_items;

drop policy if exists "Admins read the hawker waitlist" on public.hawker_waitlist;
drop policy if exists "Admins switch feature flags" on public.app_feature_flags;

drop policy if exists "Admins can upload hawker food pictures" on storage.objects;

do $$
begin
  if exists (select 1 from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
             where c.relnamespace = 'public'::regnamespace and p.polname like 'Admins %'
               and c.relname in ('app_feature_flags', 'hawker_centres', 'hawker_foods', 'hawker_stalls', 'hawker_stall_items', 'hawker_waitlist'))
     or exists (select 1 from pg_catalog.pg_policy p
                where p.polrelid = 'storage.objects'::regclass and p.polname = 'Admins can upload hawker food pictures') then
    raise exception 'Stopped: an admin hawker policy is still there';
  end if;
end;
$$;

commit;

select 'HAWKER ADMIN ROLLED BACK' as result;
