-- ============================================================================
-- LIVE TEST for docs/supabase-merchant-announcements.sql. ALWAYS ROLLS BACK.
-- Run in the Supabase SQL editor AFTER that file, as ONE script. Nothing to
-- fill in. Success ends with
--   ERROR: TEST OK, rolled back: ...
-- and any failure ends with a different error. Nothing is ever kept.
--
-- It uses the first admin profile, as HQ. Every merchant in it is a
-- THROW-AWAY user made inside this transaction (emails @example.invalid,
-- names starting "TEST"); no real merchant, kitchen or rider is used or
-- changed:
--   L  approved merchant, kitchen LIVE
--   N  approved merchant, kitchen NOT live (later made live)
--   K  approved merchant, NO kitchen yet
--   A  applicant, not approved (profile role still 'customer')
--   B  approved merchant, BLOCKED (is_active false)
-- The final error rolls back every user, profile, kitchen, announcement,
-- dismissal and tick it made. No phone number, email or other private value
-- is printed.
--
-- Merchant steps run as a REAL merchant session (role authenticated, the
-- user's id as the JWT sub), the way PostgREST runs the Partner app; HQ
-- steps as a real admin session, the way Boss does; one step as anon.
--
-- What it proves:
--   1. HQ adds drafts, publishes (the database stamps published_at), can't
--      edit a published announcement, can't add one that isn't a draft,
--      can't add a second web address, can't save "15%" (or "15 %",
--      "fifteen per cent") in the title, text or WhatsApp message, can't use
--      an unknown audience, and can't write a dismissal directly.
--   2. L (live) sees the All and Live announcements, never Not-live or the
--      draft; dismisses All; a second dismiss is a no-op that returns the
--      first time; the dismissed one is still readable (Past announcements);
--      can't dismiss what isn't for them; no direct insert, update or delete
--      on dismissals; no access to sent ticks; can't add or change an
--      announcement.
--   3. N (kitchen not live) and K (no kitchen) see All and Not-live, never
--      Live; N sees only its own dismissal.
--   4. A (not approved) and B (blocked) see nothing and can't dismiss.
--   5. Signed out (anon): no access to any of it.
--   6. N's kitchen goes live: N now sees Live and no longer Not-live.
--   7. HQ sees every announcement and dismissal, ticks and unticks "sent"
--      (not on a draft), archives Live; L then can't see or dismiss it, and
--      nobody can un-archive it. The admin can't dismiss.
--   8. Nothing else moved: real profiles and kitchens byte-for-byte the
--      same; only this test's rows were added.
-- ============================================================================

begin;

-- ---- Setup (as postgres) ---------------------------------------------------
do $$
declare
  v_admin uuid;
  v_l uuid := gen_random_uuid();
  v_n uuid := gen_random_uuid();
  v_k uuid := gen_random_uuid();
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_ids uuid[];
  v_n_rows int;
begin
  if to_regprocedure('public.dismiss_merchant_announcement(uuid)') is null
     or to_regclass('public.merchant_announcements') is null
     or to_regclass('public.merchant_announcement_dismissals') is null
     or to_regclass('public.merchant_announcement_sends') is null then
    raise exception 'REFUSED: run docs/supabase-merchant-announcements.sql first';
  end if;

  select p.id into v_admin from public.profiles p where p.role = 'admin' order by p.created_at, p.id limit 1;
  if v_admin is null then
    raise exception 'FAIL setup: no admin profile';
  end if;
  v_ids := array[v_l, v_n, v_k, v_a, v_b];

  perform set_config('kbt.admin', v_admin::text, true);
  perform set_config('kbt.l', v_l::text, true);
  perform set_config('kbt.n', v_n::text, true);
  perform set_config('kbt.k', v_k::text, true);
  perform set_config('kbt.a', v_a::text, true);
  perform set_config('kbt.b', v_b::text, true);

  -- What must not move (hashes only; nothing is printed).
  perform set_config('kbt.profiles', (select coalesce(md5(string_agg(p::text, '|' order by p.id)), '') from public.profiles p), true);
  perform set_config('kbt.kitchens', (select coalesce(md5(string_agg(k::text, '|' order by k.id)), '') from public.kitchens k), true);
  perform set_config('kbt.counts', (select concat_ws(',',
      (select count(*) from public.merchant_announcements), (select count(*) from public.merchant_announcement_dismissals),
      (select count(*) from public.merchant_announcement_sends))), true);

  -- Five throw-away users; on_auth_user_created makes their profiles.
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_l, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kb-merchant-ann-live@example.invalid', '{}'::jsonb, '{"full_name":"TEST Merchant Ann Live"}'::jsonb, now(), now()),
    (v_n, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kb-merchant-ann-hidden@example.invalid', '{}'::jsonb, '{"full_name":"TEST Merchant Ann Hidden"}'::jsonb, now(), now()),
    (v_k, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kb-merchant-ann-nokitchen@example.invalid', '{}'::jsonb, '{"full_name":"TEST Merchant Ann No Kitchen"}'::jsonb, now(), now()),
    (v_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kb-merchant-ann-applicant@example.invalid', '{}'::jsonb, '{"full_name":"TEST Merchant Ann Applicant"}'::jsonb, now(), now()),
    (v_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kb-merchant-ann-blocked@example.invalid', '{}'::jsonb, '{"full_name":"TEST Merchant Ann Blocked"}'::jsonb, now(), now());
  select count(*) into v_n_rows from public.profiles where id = any (v_ids);
  if v_n_rows <> 5 then
    raise exception 'FAIL setup: % of the 5 throw-away profiles were made (is on_auth_user_created installed?)', v_n_rows;
  end if;

  -- Approve four of them and block one, as HQ does (an admin session, so
  -- the profile role guard lets the change through).
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  update public.profiles set role = 'cook', is_active = true where id in (v_l, v_n, v_k, v_b);
  update public.profiles set role = 'customer', is_active = true where id = v_a;
  update public.profiles set is_active = false where id = v_b;
  perform set_config('request.jwt.claims', '', true);
  if (select count(*) from public.profiles where id in (v_l, v_n, v_k) and role = 'cook' and is_active) <> 3
     or not exists (select 1 from public.profiles where id = v_b and role = 'cook' and not is_active)
     or not exists (select 1 from public.profiles where id = v_a and role = 'customer' and is_active) then
    raise exception 'FAIL setup: could not set the throw-away profiles'' roles';
  end if;

  -- L: a live kitchen (PayNow saved, as going live needs). N: a hidden one. K: none.
  insert into public.kitchens (id, business_name, category, cuisine_type, is_halal, is_live, acknowledged_terms_at)
  values (v_l, 'TEST Merchant Ann Live', 'home-cook', 'chinese', false, false, now()),
         (v_n, 'TEST Merchant Ann Hidden', 'home-cook', 'chinese', false, false, now());
  update public.kitchens set paynow_type = 'mobile', paynow_value = '89999990', is_live = true where id = v_l;
  if not exists (select 1 from public.kitchens where id = v_l and is_live)
     or not exists (select 1 from public.kitchens where id = v_n and not is_live)
     or exists (select 1 from public.kitchens where id = v_k) then
    raise exception 'FAIL setup: could not set up the throw-away kitchens';
  end if;
end;
$$;

-- ---- 1. HQ (Boss) ------------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_all uuid;
  v_live uuid;
  v_not_live uuid;
  v_draft uuid;
  v_msg text;
  v_bad text;
begin
  if auth.uid()::text is distinct from current_setting('kbt.admin') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as the admin session';
  end if;

  insert into public.merchant_announcements (title, body, whatsapp_message, audience, send_on)
  values ('TEST All merchants', 'TEST body', E'TEST message\n{LINK}\nKumar', 'all', '2026-12-12') returning id into v_all;
  insert into public.merchant_announcements (title, body, whatsapp_message, audience)
  values ('TEST Live merchants', 'TEST body', '{LINK}', 'live') returning id into v_live;
  insert into public.merchant_announcements (title, body, whatsapp_message, audience)
  values ('TEST Not-live merchants', 'TEST body', '{LINK}', 'not_live') returning id into v_not_live;
  insert into public.merchant_announcements (title, body, whatsapp_message, audience)
  values ('TEST Draft merchants', 'TEST body', '{LINK}', 'all') returning id into v_draft;

  if (select created_by from public.merchant_announcements where id = v_all) is distinct from auth.uid() then
    raise exception 'FAIL 1: created_by is not the admin';
  end if;

  update public.merchant_announcements set status = 'published' where id in (v_all, v_live, v_not_live);
  if exists (select 1 from public.merchant_announcements where id in (v_all, v_live, v_not_live) and published_at is null) then
    raise exception 'FAIL 1: publishing did not stamp published_at';
  end if;

  -- A published announcement can't be edited.
  v_msg := null;
  begin
    update public.merchant_announcements set body = 'changed' where id = v_all;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'Only a draft can be edited%' then
    raise exception 'FAIL 1: editing a published announcement gave: %', coalesce(v_msg, 'no error');
  end if;

  -- A new announcement must be a draft.
  v_msg := null;
  begin
    insert into public.merchant_announcements (title, body, whatsapp_message, status)
    values ('TEST', 'TEST', '{LINK}', 'published');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'A new announcement starts as a draft%' then
    raise exception 'FAIL 1: adding a published announcement gave: %', coalesce(v_msg, 'no error');
  end if;

  -- The message carries exactly one link: {LINK}, nothing else.
  v_msg := null;
  begin
    insert into public.merchant_announcements (title, body, whatsapp_message)
    values ('TEST', 'TEST', E'{LINK}\nhttps://example.com');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%merchant_announcements_whatsapp_check%' then
    raise exception 'FAIL 1: a second web address gave: %', coalesce(v_msg, 'no error');
  end if;

  -- The commission figure can't be saved anywhere, in any spelling.
  foreach v_bad in array array['15%', '15 %', 'fifteen per cent', '15 percent'] loop
    v_msg := null;
    begin
      insert into public.merchant_announcements (title, body, whatsapp_message)
      values ('TEST', 'Commission ' || v_bad, '{LINK}');
    exception when others then v_msg := sqlerrm;
    end;
    if v_msg is null or v_msg not like '%merchant_announcements_no_commission_figure_check%' then
      raise exception 'FAIL 1: "%" in the text gave: %', v_bad, coalesce(v_msg, 'no error');
    end if;
  end loop;
  v_msg := null;
  begin
    insert into public.merchant_announcements (title, body, whatsapp_message) values ('TEST', 'TEST', '{LINK} 15%');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%merchant_announcements_no_commission_figure_check%' then
    raise exception 'FAIL 1: 15%% in the WhatsApp message gave: %', coalesce(v_msg, 'no error');
  end if;
  v_msg := null;
  begin
    insert into public.merchant_announcements (title, body, whatsapp_message) values ('TEST 15 %', 'TEST', '{LINK}');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%merchant_announcements_no_commission_figure_check%' then
    raise exception 'FAIL 1: 15 %% in the title gave: %', coalesce(v_msg, 'no error');
  end if;
  v_msg := null;
  begin
    update public.merchant_announcements set body = 'now 15%' where id = v_draft;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%merchant_announcements_no_commission_figure_check%' then
    raise exception 'FAIL 1: 15%% in a draft edit gave: %', coalesce(v_msg, 'no error');
  end if;

  -- Only the three audiences.
  v_msg := null;
  begin
    insert into public.merchant_announcements (title, body, whatsapp_message, audience) values ('TEST', 'TEST', '{LINK}', 'regions');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%merchant_announcements_audience_check%' then
    raise exception 'FAIL 1: an unknown audience gave: %', coalesce(v_msg, 'no error');
  end if;

  -- HQ can't write a dismissal directly.
  v_msg := null;
  begin
    insert into public.merchant_announcement_dismissals (announcement_id, merchant_id) values (v_all, current_setting('kbt.l')::uuid);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 1: HQ inserting a dismissal gave: %', coalesce(v_msg, 'no error');
  end if;

  perform set_config('kbt.all', v_all::text, true);
  perform set_config('kbt.live', v_live::text, true);
  perform set_config('kbt.not_live', v_not_live::text, true);
  perform set_config('kbt.draft', v_draft::text, true);
end;
$$;

-- ---- 2. L: approved, kitchen live ----------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.l'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_all uuid := current_setting('kbt.all')::uuid;
  v_live uuid := current_setting('kbt.live')::uuid;
  v_not_live uuid := current_setting('kbt.not_live')::uuid;
  v_draft uuid := current_setting('kbt.draft')::uuid;
  v_first timestamptz;
  v_again timestamptz;
  v_msg text;
  v_n int;
begin
  if auth.uid()::text is distinct from current_setting('kbt.l') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as merchant L';
  end if;

  select count(*) into v_n from public.merchant_announcements where id in (v_all, v_live);
  if v_n <> 2 then
    raise exception 'FAIL 2: L (live) sees % of the 2 announcements meant for them', v_n;
  end if;
  if exists (select 1 from public.merchant_announcements where id in (v_not_live, v_draft)) then
    raise exception 'FAIL 2: L (live) sees the Not-live announcement or the draft';
  end if;
  if exists (select 1 from public.merchant_announcements where status <> 'published') then
    raise exception 'FAIL 2: L can see an announcement that is not published';
  end if;

  v_first := public.dismiss_merchant_announcement(v_all);
  if v_first is null then
    raise exception 'FAIL 2: dismissing returned no time';
  end if;
  v_again := public.dismiss_merchant_announcement(v_all);
  if v_again is distinct from v_first then
    raise exception 'FAIL 2: a second dismiss changed the time';
  end if;
  select count(*) into v_n from public.merchant_announcement_dismissals where announcement_id = v_all and merchant_id = auth.uid();
  if v_n <> 1 then
    raise exception 'FAIL 2: a second dismiss made % rows', v_n;
  end if;
  if not exists (select 1 from public.merchant_announcements where id = v_all) then
    raise exception 'FAIL 2: a dismissed announcement is no longer readable (Past announcements)';
  end if;

  foreach v_msg in array array[v_not_live::text, v_draft::text] loop
    begin
      perform public.dismiss_merchant_announcement(v_msg::uuid);
      raise exception 'FAIL 2: L dismissed an announcement that is not for them';
    exception when insufficient_privilege then
      if sqlerrm is distinct from 'This announcement isn''t available to you.' then
        raise exception 'FAIL 2: dismissing a Not-live / draft announcement gave: %', sqlerrm;
      end if;
    end;
  end loop;

  -- No direct insert, update or delete on dismissals.
  v_msg := null;
  begin
    insert into public.merchant_announcement_dismissals (announcement_id, merchant_id) values (v_live, auth.uid());
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 2: a direct insert gave: %', coalesce(v_msg, 'no error');
  end if;
  v_msg := null;
  begin
    update public.merchant_announcement_dismissals set dismissed_at = now() - interval '1 day' where merchant_id = auth.uid();
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 2: an update gave: %', coalesce(v_msg, 'no error');
  end if;
  v_msg := null;
  begin
    delete from public.merchant_announcement_dismissals where merchant_id = auth.uid();
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 2: a delete gave: %', coalesce(v_msg, 'no error');
  end if;

  -- No access to HQ's sent ticks; can't add or change an announcement.
  if exists (select 1 from public.merchant_announcement_sends) then
    raise exception 'FAIL 2: L can read sent ticks';
  end if;
  v_msg := null;
  begin
    insert into public.merchant_announcements (title, body, whatsapp_message) values ('TEST merchant', 'TEST', '{LINK}');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%row-level security%' then
    raise exception 'FAIL 2: a merchant adding an announcement gave: %', coalesce(v_msg, 'no error');
  end if;
  update public.merchant_announcements set title = 'hacked' where id = v_live;
  get diagnostics v_n = row_count;
  if v_n <> 0 then
    raise exception 'FAIL 2: a merchant changed an announcement';
  end if;
end;
$$;

-- ---- 3a. N: approved, kitchen not live -------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.n'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_all uuid := current_setting('kbt.all')::uuid;
  v_live uuid := current_setting('kbt.live')::uuid;
  v_not_live uuid := current_setting('kbt.not_live')::uuid;
  v_n int;
begin
  if auth.uid()::text is distinct from current_setting('kbt.n') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as merchant N';
  end if;
  select count(*) into v_n from public.merchant_announcements where id in (v_all, v_not_live);
  if v_n <> 2 or exists (select 1 from public.merchant_announcements where id = v_live) then
    raise exception 'FAIL 3: N (not live) sees the wrong announcements';
  end if;
  perform public.dismiss_merchant_announcement(v_not_live);
  if exists (select 1 from public.merchant_announcement_dismissals where merchant_id <> auth.uid()) then
    raise exception 'FAIL 3: N can see another merchant''s dismissal';
  end if;
  select count(*) into v_n from public.merchant_announcement_dismissals where announcement_id in (v_all, v_live, v_not_live);
  if v_n <> 1 then
    raise exception 'FAIL 3: N sees % dismissals on the test announcements (expected 1)', v_n;
  end if;
end;
$$;

-- ---- 3b. K: approved, no kitchen yet ---------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.k'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_n int;
begin
  if auth.uid()::text is distinct from current_setting('kbt.k') or current_user <> 'authenticated' then
    raise exception 'FAIL: not running as merchant K';
  end if;
  select count(*) into v_n from public.merchant_announcements
  where id in (current_setting('kbt.all')::uuid, current_setting('kbt.not_live')::uuid);
  if v_n <> 2 or exists (select 1 from public.merchant_announcements where id = current_setting('kbt.live')::uuid) then
    raise exception 'FAIL 3: K (no kitchen) sees the wrong announcements';
  end if;
  begin
    perform public.dismiss_merchant_announcement(current_setting('kbt.live')::uuid);
    raise exception 'FAIL 3: K dismissed the Live announcement';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'This announcement isn''t available to you.' then
      raise exception 'FAIL 3: K dismissing the Live announcement gave: %', sqlerrm;
    end if;
  end;
end;
$$;

-- ---- 4. A (not approved) and B (blocked) ---------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.a'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
begin
  if auth.uid()::text is distinct from current_setting('kbt.a') then
    raise exception 'FAIL: not running as applicant A';
  end if;
  if exists (select 1 from public.merchant_announcements) or exists (select 1 from public.merchant_announcement_dismissals) then
    raise exception 'FAIL 4: an applicant who is not approved sees merchant announcements';
  end if;
  begin
    perform public.dismiss_merchant_announcement(current_setting('kbt.all')::uuid);
    raise exception 'FAIL 4: an applicant dismissed an announcement';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'Only merchants can dismiss merchant announcements.' then
      raise exception 'FAIL 4: an applicant dismissing gave: %', sqlerrm;
    end if;
  end;
end;
$$;

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.b'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
begin
  if auth.uid()::text is distinct from current_setting('kbt.b') then
    raise exception 'FAIL: not running as blocked merchant B';
  end if;
  if exists (select 1 from public.merchant_announcements) then
    raise exception 'FAIL 4: a blocked merchant sees merchant announcements';
  end if;
  begin
    perform public.dismiss_merchant_announcement(current_setting('kbt.all')::uuid);
    raise exception 'FAIL 4: a blocked merchant dismissed an announcement';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'Only merchants can dismiss merchant announcements.' then
      raise exception 'FAIL 4: a blocked merchant dismissing gave: %', sqlerrm;
    end if;
  end;
end;
$$;

-- ---- 5. Signed out (anon) ----------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare
  v_msg text;
  v_tbl text;
begin
  foreach v_tbl in array array['public.merchant_announcements', 'public.merchant_announcement_dismissals', 'public.merchant_announcement_sends'] loop
    v_msg := null;
    begin
      execute 'select 1 from ' || v_tbl || ' limit 1';
    exception when others then v_msg := sqlerrm;
    end;
    if v_msg is null or v_msg not like 'permission denied%' then
      raise exception 'FAIL 5: anon reading % gave: %', v_tbl, coalesce(v_msg, 'no error');
    end if;
  end loop;
  v_msg := null;
  begin
    perform public.dismiss_merchant_announcement(current_setting('kbt.all')::uuid);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'permission denied%' then
    raise exception 'FAIL 5: anon dismissing gave: %', coalesce(v_msg, 'no error');
  end if;
end;
$$;

-- ---- 6. N's kitchen goes live (as postgres, the way the owner saves PayNow) -------
reset role;
select set_config('request.jwt.claims', '', true);
update public.kitchens set paynow_type = 'mobile', paynow_value = '89999991', is_live = true
where id = current_setting('kbt.n')::uuid;

select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.n'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
begin
  if not exists (select 1 from public.merchant_announcements where id = current_setting('kbt.live')::uuid)
     or exists (select 1 from public.merchant_announcements where id = current_setting('kbt.not_live')::uuid) then
    raise exception 'FAIL 6: after going live, N does not see Live only';
  end if;
  if not exists (select 1 from public.merchant_announcement_dismissals where announcement_id = current_setting('kbt.not_live')::uuid) then
    raise exception 'FAIL 6: N lost its own dismissal record';
  end if;
end;
$$;

-- ---- 7. HQ again ---------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.admin'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_all uuid := current_setting('kbt.all')::uuid;
  v_live uuid := current_setting('kbt.live')::uuid;
  v_not_live uuid := current_setting('kbt.not_live')::uuid;
  v_draft uuid := current_setting('kbt.draft')::uuid;
  v_l uuid := current_setting('kbt.l')::uuid;
  v_msg text;
  v_n int;
begin
  select count(*) into v_n from public.merchant_announcements where id in (v_all, v_live, v_not_live, v_draft);
  if v_n <> 4 then
    raise exception 'FAIL 7: HQ sees % of the 4 test announcements', v_n;
  end if;
  select count(*) into v_n from public.merchant_announcement_dismissals where announcement_id in (v_all, v_live, v_not_live);
  if v_n <> 2 then
    raise exception 'FAIL 7: HQ sees % dismissals on the test announcements (expected 2)', v_n;
  end if;

  insert into public.merchant_announcement_sends (announcement_id, merchant_id) values (v_live, v_l);
  if (select sent_by from public.merchant_announcement_sends where announcement_id = v_live and merchant_id = v_l) is distinct from auth.uid() then
    raise exception 'FAIL 7: sent_by is not the admin';
  end if;
  v_msg := null;
  begin
    insert into public.merchant_announcement_sends (announcement_id, merchant_id) values (v_draft, v_l);
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like '%row-level security%' then
    raise exception 'FAIL 7: ticking sent on a draft gave: %', coalesce(v_msg, 'no error');
  end if;
  delete from public.merchant_announcement_sends where announcement_id = v_live and merchant_id = v_l;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'FAIL 7: unticking removed % rows', v_n;
  end if;

  update public.merchant_announcements set status = 'archived' where id = v_live;
  v_msg := null;
  begin
    update public.merchant_announcements set status = 'published' where id = v_live;
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg not like 'An announcement can''t go from archived to published%' then
    raise exception 'FAIL 7: un-archiving gave: %', coalesce(v_msg, 'no error');
  end if;

  begin
    perform public.dismiss_merchant_announcement(v_all);
    raise exception 'FAIL 7: the admin dismissed a merchant announcement';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'Only merchants can dismiss merchant announcements.' then
      raise exception 'FAIL 7: the admin dismissing gave: %', sqlerrm;
    end if;
  end;
end;
$$;

reset role;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('kbt.l'), 'role', 'authenticated')::text, true);
set local role authenticated;

do $$
begin
  if exists (select 1 from public.merchant_announcements where id = current_setting('kbt.live')::uuid) then
    raise exception 'FAIL 7: L still sees the archived announcement';
  end if;
  begin
    perform public.dismiss_merchant_announcement(current_setting('kbt.live')::uuid);
    raise exception 'FAIL 7: L dismissed an archived announcement';
  exception when insufficient_privilege then
    if sqlerrm is distinct from 'This announcement isn''t available to you.' then
      raise exception 'FAIL 7: L dismissing the archived announcement gave: %', sqlerrm;
    end if;
  end;
end;
$$;

-- ---- 8. Nothing else moved ---------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  v_ids uuid[] := array[current_setting('kbt.l')::uuid, current_setting('kbt.n')::uuid, current_setting('kbt.k')::uuid,
                        current_setting('kbt.a')::uuid, current_setting('kbt.b')::uuid];
  v_before text[] := string_to_array(current_setting('kbt.counts'), ',');
begin
  if (select coalesce(md5(string_agg(p::text, '|' order by p.id)), '') from public.profiles p where p.id <> all (v_ids))
     is distinct from current_setting('kbt.profiles') then
    raise exception 'FAIL 8: a real profile changed';
  end if;
  if (select coalesce(md5(string_agg(k::text, '|' order by k.id)), '') from public.kitchens k where k.id <> all (v_ids))
     is distinct from current_setting('kbt.kitchens') then
    raise exception 'FAIL 8: a real kitchen changed';
  end if;
  if (select count(*) from public.merchant_announcements) <> v_before[1]::int + 4
     or (select count(*) from public.merchant_announcement_dismissals) <> v_before[2]::int + 2
     or (select count(*) from public.merchant_announcement_sends) <> v_before[3]::int then
    raise exception 'FAIL 8: rows other than this test''s were added or removed';
  end if;
end;
$$;

do $$
begin
  raise exception 'TEST OK, rolled back: drafts hidden, 15%% refused, live / not-live / all targeting (and moving on going live), applicants and blocked merchants shut out, one dismissal per merchant, dismissed stays readable, no merchant update or delete, merchants see only their own dismissals, anon shut out, HQ sees everything; nothing kept';
end;
$$;

rollback;
