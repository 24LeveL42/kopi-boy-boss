-- ============================================================================
-- LIVE TEST for docs/supabase-rider-announcements.sql. ALWAYS ROLLS BACK.
-- Run in the Supabase SQL editor AFTER that file, as ONE script. Nothing to
-- fill in. Success ends with
--   ERROR: TEST OK, rolled back: ...
-- and any failure ends with a different error. Nothing is ever kept.
--
-- It uses the first admin profile, as HQ, and the first two active riders
-- (profiles.role 'rider', oldest first), as riders A and B. It creates no
-- user, profile or auth user, and deletes nothing that existed before.
-- Inside the transaction it sets rider A's regions to East only and rider
-- B's to West only (rider_regions), adds three TEST announcements, their
-- acknowledgements and a sent tick; the final error rolls every one of those
-- back, so the riders' real regions are untouched. No phone number, email or
-- other private value is printed.
--
-- Rider steps run as a REAL rider session (role authenticated, the rider's id
-- as the JWT sub), the way PostgREST runs the Partner app; HQ steps as a real
-- admin session, the way Boss does; one step as anon (signed out).
--
-- What it proves:
--   1. HQ adds drafts, publishes (the database stamps published_at), can't
--      edit a published announcement, can't add one that isn't a draft,
--      can't add a message with a second web address, and can't write an
--      acknowledgement directly.
--   2. Rider A (East) sees the published East and All announcements, never
--      the draft; acknowledges both; a second acknowledgement is a no-op
--      that returns the first time and adds no row; the draft can't be
--      acknowledged; no direct insert, update or delete on acknowledgements;
--      no access to the sent ticks; can't add an announcement.
--   3. Rider B (West) can't see or acknowledge the East announcement, sees
--      only its own acknowledgement, never rider A's.
--   4. Signed out (anon): no access to any of it.
--   5. HQ sees every announcement and every acknowledgement, ticks and
--      unticks "sent", archives the East announcement; rider A then can't
--      see it and can't acknowledge it again, and nobody can un-archive it.
--   6. A non-rider (the admin) can't acknowledge.
--   7. Nothing else moved: profiles and auth users the same in number, every
--      other rider's regions byte-for-byte the same.
-- ============================================================================

begin;

-- ---- Setup (as postgres) ---------------------------------------------------
do $$
declare
  v_admin uuid;
  v_a uuid;
  v_b uuid;
begin
  if to_regprocedure('public.acknowledge_rider_announcement(uuid)') is null
     or to_regclass('public.rider_announcements') is null
     or to_regclass('public.rider_announcement_acks') is null
     or to_regclass('public.rider_announcement_sends') is null then
    raise exception 'REFUSED: run docs/supabase-rider-announcements.sql first';
  end if;

  select p.id into v_admin from public.profiles p where p.role = 'admin' order by p.created_at, p.id limit 1;
  if v_admin is null then
    raise exception 'FAIL setup: no admin profile';
  end if;
  select p.id into v_a from public.profiles p
  where p.role = 'rider' and p.is_active order by p.created_at, p.id limit 1;
  select p.id into v_b from public.profiles p
  where p.role = 'rider' and p.is_active and p.id <> v_a order by p.created_at, p.id limit 1;
  if v_a is null or v_b is null then
    raise exception 'FAIL setup: this test needs two active riders (profiles.role rider)';
  end if;

  perform set_config('kbt.admin', v_admin::text, true);
  perform set_config('kbt.a', v_a::text, true);
  perform set_config('kbt.b', v_b::text, true);

  -- What must not move.
  perform set_config('kbt.others', (select coalesce(md5(string_agg(rr::text, '|' order by rr::text)), '')
                                    from public.rider_regions rr where rr.user_id not in (v_a, v_b)), true);
  perform set_config('kbt.counts', (select concat_ws(',',
      (select count(*) from auth.users), (select count(*) from public.profiles),
      (select count(*) from public.rider_announcements), (select count(*) from public.rider_announcement_acks),
      (select count(*) from public.rider_announcement_sends))), true);

  -- Rider A rides East only, rider B West only (rolled back at the end).
  delete from public.rider_regions where user_id in (v_a, v_b);
  insert into public.rider_regions (user_id, region) values (v_a, 'east'), (v_b, 'west');
end;
$$;

-- ---- 1. HQ (Boss) ------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_east uuid;
  v_all uuid;
  v_draft uuid;
  v_msg text;
  v_at timestamptz;
begin
  if auth.uid()::text is distinct from current_setting('kbt.admin') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as the admin session';
  end if;

  insert into public.rider_announcements (title, body, whatsapp_message, audience, regions, test_area, test_start, test_end, send_on)
  values ('TEST East announcement', 'TEST body', E'TEST message\n{LINK}', 'regions', array['east'], 'East Area, Singapore',
          '2026-12-05', '2026-12-06', '2026-12-03')
  returning id into v_east;
  insert into public.rider_announcements (title, body, whatsapp_message, audience)
  values ('TEST All announcement', 'TEST body', '{LINK}', 'all') returning id into v_all;
  insert into public.rider_announcements (title, body, whatsapp_message, audience)
  values ('TEST Draft announcement', 'TEST body', '{LINK}', 'all') returning id into v_draft;

  if (select created_by from public.rider_announcements where id = v_east) is distinct from auth.uid() then
    raise exception 'FAIL 1: created_by is not the admin';
  end if;

  update public.rider_announcements set status = 'published' where id in (v_east, v_all);
  select published_at into v_at from public.rider_announcements where id = v_east;
  if v_at is null then
    raise exception 'FAIL 1: publishing did not stamp published_at';
  end if;

  -- A published announcement can't be edited.
  v_msg := null;
  begin
    update public.rider_announcements set body = 'changed' where id = v_east;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'Only a draft can be edited%' then
    raise exception 'FAIL 1: editing a published announcement gave: %', coalesce(v_msg, 'no error');
  end if;

  -- A new announcement must be a draft.
  v_msg := null;
  begin
    insert into public.rider_announcements (title, body, whatsapp_message, status)
    values ('TEST', 'TEST', '{LINK}', 'published');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'A new announcement starts as a draft%' then
    raise exception 'FAIL 1: adding a published announcement gave: %', coalesce(v_msg, 'no error');
  end if;

  -- The message carries exactly one link: {LINK}, nothing else.
  v_msg := null;
  begin
    insert into public.rider_announcements (title, body, whatsapp_message)
    values ('TEST', 'TEST', E'{LINK}\nhttps://example.com');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%rider_announcements_whatsapp_check%' then
    raise exception 'FAIL 1: a second web address gave: %', coalesce(v_msg, 'no error');
  end if;

  -- HQ can't write an acknowledgement directly.
  v_msg := null;
  begin
    insert into public.rider_announcement_acks (announcement_id, rider_id) values (v_all, current_setting('kbt.a')::uuid);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 1: HQ inserting an acknowledgement gave: %', coalesce(v_msg, 'no error');
  end if;

  perform set_config('kbt.east', v_east::text, true);
  perform set_config('kbt.all', v_all::text, true);
  perform set_config('kbt.draft', v_draft::text, true);
end;
$$;

-- ---- 2. Rider A (East) ---------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.a'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_east uuid := current_setting('kbt.east')::uuid;
  v_all uuid := current_setting('kbt.all')::uuid;
  v_draft uuid := current_setting('kbt.draft')::uuid;
  v_first timestamptz;
  v_again timestamptz;
  v_msg text;
  v_n int;
begin
  if auth.uid()::text is distinct from current_setting('kbt.a') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as rider A';
  end if;

  select count(*) into v_n from public.rider_announcements where id in (v_east, v_all);
  if v_n <> 2 then
    raise exception 'FAIL 2: rider A sees % of the 2 published announcements meant for them', v_n;
  end if;
  if exists (select 1 from public.rider_announcements where id = v_draft) then
    raise exception 'FAIL 2: rider A can see a draft';
  end if;
  if exists (select 1 from public.rider_announcements where status <> 'published') then
    raise exception 'FAIL 2: rider A can see an announcement that is not published';
  end if;

  v_first := public.acknowledge_rider_announcement(v_east);
  if v_first is null then
    raise exception 'FAIL 2: acknowledging returned no time';
  end if;
  v_again := public.acknowledge_rider_announcement(v_east);
  if v_again is distinct from v_first then
    raise exception 'FAIL 2: a second acknowledgement changed the time';
  end if;
  select count(*) into v_n from public.rider_announcement_acks where announcement_id = v_east and rider_id = auth.uid();
  if v_n <> 1 then
    raise exception 'FAIL 2: a second acknowledgement made % rows', v_n;
  end if;
  perform public.acknowledge_rider_announcement(v_all);

  -- The draft can't be acknowledged.
  v_msg := null;
  begin
    perform public.acknowledge_rider_announcement(v_draft);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is distinct from 'This announcement isn''t available to you.' then
    raise exception 'FAIL 2: acknowledging a draft gave: %', coalesce(v_msg, 'no error');
  end if;

  -- No direct insert, update or delete on acknowledgements.
  v_msg := null;
  begin
    insert into public.rider_announcement_acks (announcement_id, rider_id) values (v_draft, auth.uid());
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 2: a direct insert gave: %', coalesce(v_msg, 'no error');
  end if;
  v_msg := null;
  begin
    update public.rider_announcement_acks set acknowledged_at = now() - interval '1 day' where rider_id = auth.uid();
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 2: an update gave: %', coalesce(v_msg, 'no error');
  end if;
  v_msg := null;
  begin
    delete from public.rider_announcement_acks where rider_id = auth.uid();
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 2: a delete gave: %', coalesce(v_msg, 'no error');
  end if;
  select count(*) into v_n from public.rider_announcement_acks where rider_id = auth.uid() and announcement_id in (v_east, v_all);
  if v_n <> 2 then
    raise exception 'FAIL 2: rider A has % of their 2 acknowledgements', v_n;
  end if;

  -- No access to HQ's sent ticks; can't add an announcement.
  v_msg := null;
  begin
    perform 1 from public.rider_announcement_sends;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is not null then
    raise exception 'FAIL 2: reading sent ticks gave an error instead of no rows: %', v_msg;
  end if;
  if exists (select 1 from public.rider_announcement_sends) then
    raise exception 'FAIL 2: rider A can read sent ticks';
  end if;
  v_msg := null;
  begin
    insert into public.rider_announcements (title, body, whatsapp_message) values ('TEST rider', 'TEST', '{LINK}');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%row-level security%' then
    raise exception 'FAIL 2: a rider adding an announcement gave: %', coalesce(v_msg, 'no error');
  end if;
  update public.rider_announcements set title = 'hacked' where id = v_all;
  get diagnostics v_n = row_count;
  if v_n <> 0 then
    raise exception 'FAIL 2: a rider changed an announcement';
  end if;
end;
$$;

-- ---- 3. Rider B (West) ---------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.b'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_east uuid := current_setting('kbt.east')::uuid;
  v_all uuid := current_setting('kbt.all')::uuid;
  v_msg text;
  v_n int;
begin
  if auth.uid()::text is distinct from current_setting('kbt.b') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as rider B';
  end if;

  if exists (select 1 from public.rider_announcements where id = v_east) then
    raise exception 'FAIL 3: rider B (West) can see the East announcement';
  end if;
  if not exists (select 1 from public.rider_announcements where id = v_all) then
    raise exception 'FAIL 3: rider B can''t see the All announcement';
  end if;

  v_msg := null;
  begin
    perform public.acknowledge_rider_announcement(v_east);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is distinct from 'This announcement isn''t available to you.' then
    raise exception 'FAIL 3: rider B acknowledging the East announcement gave: %', coalesce(v_msg, 'no error');
  end if;

  perform public.acknowledge_rider_announcement(v_all);

  if exists (select 1 from public.rider_announcement_acks where rider_id <> auth.uid()) then
    raise exception 'FAIL 3: rider B can see another rider''s acknowledgement';
  end if;
  select count(*) into v_n from public.rider_announcement_acks where announcement_id in (v_east, v_all);
  if v_n <> 1 then
    raise exception 'FAIL 3: rider B sees % acknowledgements on the test announcements (expected 1)', v_n;
  end if;
end;
$$;

-- ---- 4. Signed out (anon) ----------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare
  v_msg text;
  v_tbl text;
begin
  foreach v_tbl in array array['public.rider_announcements', 'public.rider_announcement_acks', 'public.rider_announcement_sends'] loop
    v_msg := null;
    begin
      execute 'select 1 from ' || v_tbl || ' limit 1';
    exception when others then v_msg := sqlerrm;
    end;
    if v_msg is null or v_msg not like 'permission denied%' then
      raise exception 'FAIL 4: anon reading % gave: %', v_tbl, coalesce(v_msg, 'no error');
    end if;
  end loop;
  v_msg := null;
  begin
    perform public.acknowledge_rider_announcement(current_setting('kbt.all')::uuid);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 4: anon acknowledging gave: %', coalesce(v_msg, 'no error');
  end if;
end;
$$;

-- ---- 5-6. HQ again ----------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_east uuid := current_setting('kbt.east')::uuid;
  v_all uuid := current_setting('kbt.all')::uuid;
  v_draft uuid := current_setting('kbt.draft')::uuid;
  v_msg text;
  v_n int;
begin
  select count(*) into v_n from public.rider_announcements where id in (v_east, v_all, v_draft);
  if v_n <> 3 then
    raise exception 'FAIL 5: HQ sees % of the 3 test announcements', v_n;
  end if;
  select count(*) into v_n from public.rider_announcement_acks where announcement_id in (v_east, v_all);
  if v_n <> 3 then
    raise exception 'FAIL 5: HQ sees % of the 3 acknowledgements', v_n;
  end if;

  -- Sent tick: on a published announcement only; untick.
  insert into public.rider_announcement_sends (announcement_id, rider_id) values (v_all, current_setting('kbt.a')::uuid);
  if (select sent_by from public.rider_announcement_sends where announcement_id = v_all and rider_id = current_setting('kbt.a')::uuid)
     is distinct from auth.uid() then
    raise exception 'FAIL 5: sent_by is not the admin';
  end if;
  v_msg := null;
  begin
    insert into public.rider_announcement_sends (announcement_id, rider_id) values (v_draft, current_setting('kbt.a')::uuid);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%row-level security%' then
    raise exception 'FAIL 5: a sent tick on a draft gave: %', coalesce(v_msg, 'no error');
  end if;
  delete from public.rider_announcement_sends where announcement_id = v_all;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'FAIL 5: unticking removed % rows', v_n;
  end if;

  -- Archive; it can't come back.
  update public.rider_announcements set status = 'archived' where id = v_east;
  v_msg := null;
  begin
    update public.rider_announcements set status = 'published' where id = v_east;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'An announcement can''t go from archived to published%' then
    raise exception 'FAIL 5: un-archiving gave: %', coalesce(v_msg, 'no error');
  end if;

  -- HQ is not a rider.
  v_msg := null;
  begin
    perform public.acknowledge_rider_announcement(v_all);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is distinct from 'Only riders can acknowledge rider announcements.' then
    raise exception 'FAIL 6: HQ acknowledging gave: %', coalesce(v_msg, 'no error');
  end if;
end;
$$;

-- ---- 5. Rider A after archiving ---------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.a'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_msg text;
begin
  if exists (select 1 from public.rider_announcements where id = current_setting('kbt.east')::uuid) then
    raise exception 'FAIL 5: rider A can still see the archived announcement';
  end if;
  v_msg := null;
  begin
    perform public.acknowledge_rider_announcement(current_setting('kbt.east')::uuid);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is distinct from 'This announcement isn''t available to you.' then
    raise exception 'FAIL 5: acknowledging an archived announcement gave: %', coalesce(v_msg, 'no error');
  end if;
end;
$$;

-- ---- 7. Nothing else moved (as postgres) -------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  v_others text;
  v_counts text;
  v_want text;
begin
  select coalesce(md5(string_agg(rr::text, '|' order by rr::text)), '') into v_others
  from public.rider_regions rr where rr.user_id not in (current_setting('kbt.a')::uuid, current_setting('kbt.b')::uuid);
  if v_others <> current_setting('kbt.others') then
    raise exception 'FAIL 7: another rider''s regions changed';
  end if;

  -- Before + 3 announcements, + 3 acknowledgements, + 0 ticks.
  select concat_ws(',', split_part(c, ',', 1), split_part(c, ',', 2),
                   split_part(c, ',', 3)::int + 3, split_part(c, ',', 4)::int + 3, split_part(c, ',', 5))
    into v_want from (select current_setting('kbt.counts') as c) s;
  select concat_ws(',',
      (select count(*) from auth.users), (select count(*) from public.profiles),
      (select count(*) from public.rider_announcements), (select count(*) from public.rider_announcement_acks),
      (select count(*) from public.rider_announcement_sends))
    into v_counts;
  if v_counts <> v_want then
    raise exception 'FAIL 7: counts (users, profiles, announcements, acknowledgements, ticks) are % (expected %)', v_counts, v_want;
  end if;
end;
$$;

do $$
begin
  raise exception 'TEST OK, rolled back: drafts hidden, region targeting, one acknowledgement per rider, no rider update or delete, riders see only their own acknowledgements, anon shut out, HQ sees everything; nothing kept';
end;
$$;

rollback;
