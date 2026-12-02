-- ============================================================================
-- RIDER ANNOUNCEMENTS (Boss writes, Partner app reads and acknowledges).
-- NOT INSTALLED. Review first.
-- Run ONCE in the Supabase SQL editor, as ONE script, after the Partner
-- schema (profiles, user_has_role) and the Partner regions file
-- (rider_regions). Success ends with:
--   RIDER ANNOUNCEMENTS INSTALLED
-- Then run docs/supabase-rider-announcements-live-test.sql (it always rolls
-- back).
--
-- WHAT IT ADDS (new objects only; no existing table, column, row,
-- constraint, policy, grant or function is changed):
--   1. public.rider_announcements: one announcement. HQ writes it in Boss as
--      a draft, publishes it, archives it. body = the text the Partner page
--      shows; whatsapp_message = the text HQ sends by hand on WhatsApp, with
--      exactly one {LINK} placeholder and no other web address. audience
--      'all' (every active rider) or 'regions' (riders with at least one of
--      regions in rider_regions). send_on is a reminder for HQ only: NOTHING
--      is ever sent automatically.
--   2. public.rider_announcement_acks: one row per rider per announcement,
--      written only by acknowledge_rider_announcement(). Nobody can update
--      or delete one through the API (no grant).
--   3. public.rider_announcement_sends: HQ's own "Sent on WhatsApp" tick in
--      Boss. Admins only; riders can't read it.
--   4. public.rider_announcements_guard() + trigger: new rows start as
--      drafts; only a draft can be edited; status only moves
--      draft -> published -> archived (or draft -> archived); published_at
--      is stamped by the database on publishing; id, created_by and
--      created_at never change.
--   5. public.rider_announcement_is_for_me(audience, regions): true when the
--      signed-in user is an active rider in that audience. Used by the
--      rider read policy and by the acknowledge function. It takes no user
--      id, so nobody can ask about another person.
--   6. public.acknowledge_rider_announcement(p_announcement_id): the ONLY
--      way to acknowledge. Uses auth.uid(); the caller must be an active
--      rider, the announcement published and meant for them. A second call
--      changes nothing and returns the first time.
--
-- WHO CAN DO WHAT (RLS policies AND table grants; both are needed):
--   anon            nothing at all.
--   admins          read, add and edit announcements (no delete: archive
--                   instead); read every acknowledgement; read, add and
--                   remove "sent" ticks (only on a published announcement).
--   riders          read PUBLISHED announcements meant for them; read their
--                   OWN acknowledgements; acknowledge through the function.
--                   No insert, update or delete on any of the three tables.
--   other signed-in users (customers, cooks): nothing (policies match no row).
-- Grants to authenticated: rider_announcements select, insert, update;
-- rider_announcement_acks select; rider_announcement_sends select, insert,
-- delete. Nothing else. Supabase gives new tables ALL to anon and
-- authenticated by default; this file revokes that first.
--
-- A rider = profiles.role 'rider' and profiles.is_active. A blocked rider
-- sees nothing and can't acknowledge. Region codes are rider_regions' own:
-- 'north', 'south', 'east', 'west'.
--
-- Deleting a rider's profile (Boss: Delete test partner) deletes their
-- acknowledgements and sent ticks with it (ON DELETE CASCADE), so this file
-- never blocks a deletion. created_by / sent_by are cleared instead.
--
-- FINGERPRINTS ignore line endings: md5(replace(pg_get_functiondef(oid), E'\r', '')).
--
-- SAFE TO RE-RUN: each table must be absent or exactly as this file makes
-- it; each function absent or exactly this file's version; no policy or
-- trigger on the three tables other than this file's. Anything else stops it
-- with "Nothing was changed".
--
-- ROLLBACK (one script; deletes every announcement, acknowledgement and tick):
--   begin;
--   drop table if exists public.rider_announcement_sends;
--   drop table if exists public.rider_announcement_acks;
--   drop table if exists public.rider_announcements;
--   drop function if exists public.acknowledge_rider_announcement(uuid);
--   drop function if exists public.rider_announcement_is_for_me(text, text[]);
--   drop function if exists public.rider_announcements_guard();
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
  v_cols text;
  r record;
begin
  foreach v_name in array array['anon', 'authenticated'] loop
    if not exists (select 1 from pg_catalog.pg_roles ro where ro.rolname = v_name) then
      v_missing := pg_catalog.array_append(v_missing, 'role ' || v_name);
    end if;
  end loop;
  foreach v_name in array array['public.profiles', 'public.rider_regions'] loop
    if to_regclass(v_name) is null then
      v_missing := pg_catalog.array_append(v_missing, v_name);
    end if;
  end loop;
  if to_regprocedure('public.user_has_role(text)') is null then
    v_missing := pg_catalog.array_append(v_missing, 'public.user_has_role(text)');
  end if;
  if to_regprocedure('auth.uid()') is null then
    v_missing := pg_catalog.array_append(v_missing, 'auth.uid()');
  end if;
  for r in
    select * from (values
      ('profiles', 'id', 'uuid'), ('profiles', 'role', 'text'), ('profiles', 'is_active', 'boolean'),
      ('profiles', 'full_name', 'text'), ('profiles', 'phone', 'text'),
      ('rider_regions', 'user_id', 'uuid'), ('rider_regions', 'region', 'text')
    ) as c(tbl, col, typ)
  loop
    if not exists (select 1 from pg_catalog.pg_attribute a
                   where a.attrelid = to_regclass('public.' || r.tbl) and a.attname = r.col
                     and a.attnum > 0 and not a.attisdropped
                     and pg_catalog.format_type(a.atttypid, a.atttypmod) = r.typ) then
      v_missing := pg_catalog.array_append(v_missing, r.tbl || '.' || r.col || ' (' || r.typ || ')');
    end if;
  end loop;
  if pg_catalog.cardinality(v_missing) > 0 then
    raise exception 'Rider announcements: missing %. Nothing was changed.', pg_catalog.array_to_string(v_missing, ', ');
  end if;

  -- Tables: absent, or exactly this file's columns (a re-run).
  for r in
    select * from (values
      ('public.rider_announcements',
       'id uuid,title text,body text,whatsapp_message text,audience text,regions text[],test_area text,'
       'test_start date,test_end date,send_on date,status text,created_by uuid,'
       'created_at timestamp with time zone,published_at timestamp with time zone'),
      ('public.rider_announcement_acks',
       'announcement_id uuid,rider_id uuid,acknowledged_at timestamp with time zone'),
      ('public.rider_announcement_sends',
       'announcement_id uuid,rider_id uuid,sent_by uuid,sent_at timestamp with time zone')
    ) as t(tbl, want)
  loop
    if to_regclass(r.tbl) is not null then
      select pg_catalog.string_agg(a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod), ',' order by a.attnum)
        into v_cols
      from pg_catalog.pg_attribute a
      where a.attrelid = to_regclass(r.tbl) and a.attnum > 0 and not a.attisdropped;
      if v_cols is distinct from r.want then
        raise exception 'Stopped: % already exists and is not the table this file makes (columns: %). Nothing was changed.', r.tbl, v_cols;
      end if;
      select pg_catalog.string_agg(p.polname, ', ') into v_name
      from pg_catalog.pg_policy p
      where p.polrelid = to_regclass(r.tbl)
        and p.polname not in ('Admins manage rider announcements',
                              'Riders read published announcements meant for them',
                              'Admins read every rider acknowledgement',
                              'Riders read their own acknowledgements',
                              'Admins read sent ticks', 'Admins tick sent on published announcements',
                              'Admins untick sent');
      if v_name is not null then
        raise exception 'Stopped: % has policies this file did not make (%). Nothing was changed.', r.tbl, v_name;
      end if;
      select pg_catalog.string_agg(tg.tgname, ', ') into v_name
      from pg_catalog.pg_trigger tg
      where tg.tgrelid = to_regclass(r.tbl) and not tg.tgisinternal
        and tg.tgname <> 'rider_announcements_guard';
      if v_name is not null then
        raise exception 'Stopped: % has triggers this file did not make (%). Nothing was changed.', r.tbl, v_name;
      end if;
    end if;
  end loop;

  -- Functions: absent, or exactly this file's version (a re-run).
  for r in
    select * from (values
      ('public.rider_announcements_guard()', '65b684378188b8d2a45772a55cb54a44'),
      ('public.rider_announcement_is_for_me(text, text[])', '235733d25fcbd75264ea20b66ca30cc2'),
      ('public.acknowledge_rider_announcement(uuid)', 'b87bdeb01fcb30b20d10aed13a5ec1da')
    ) as f(sig, want)
  loop
    if to_regprocedure(r.sig) is not null then
      v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(r.sig)), E'\r', ''));
      if v_fp <> r.want then
        raise exception 'Stopped: % already exists and is not this file''s version (fingerprint %). Nothing was changed.', r.sig, v_fp;
      end if;
    end if;
  end loop;
end;
$$;


-- ----------------------------------------------------------------------------
-- 1. TABLES
-- ----------------------------------------------------------------------------
create table if not exists public.rider_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  whatsapp_message text not null,
  audience text not null default 'all',
  regions text[] not null default '{}',
  test_area text,
  test_start date,
  test_end date,
  send_on date,
  status text not null default 'draft',
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  constraint rider_announcements_title_check
    check (pg_catalog.btrim(title) <> '' and pg_catalog.char_length(title) <= 200),
  constraint rider_announcements_body_check
    check (pg_catalog.btrim(body) <> '' and pg_catalog.char_length(body) <= 20000),
  -- Exactly one {LINK}, and no other web address: the message HQ sends
  -- carries exactly ONE link, the one Boss puts in place of {LINK}.
  constraint rider_announcements_whatsapp_check
    check (pg_catalog.char_length(whatsapp_message) <= 4000
           and pg_catalog.strpos(whatsapp_message, '{LINK}') > 0
           and pg_catalog.strpos(pg_catalog.substr(whatsapp_message, pg_catalog.strpos(whatsapp_message, '{LINK}') + 6), '{LINK}') = 0
           and whatsapp_message !~* '(https?:|www\.|wa\.me)'),
  constraint rider_announcements_audience_check
    check ((audience = 'all' and pg_catalog.cardinality(regions) = 0)
           or (audience = 'regions' and pg_catalog.cardinality(regions) between 1 and 4
               and regions <@ array['north', 'south', 'east', 'west']::text[])),
  constraint rider_announcements_test_area_check
    check (test_area is null or pg_catalog.char_length(test_area) <= 200),
  constraint rider_announcements_test_dates_check
    check (test_start is null or test_end is null or test_end >= test_start),
  constraint rider_announcements_status_check
    check (status in ('draft', 'published', 'archived')),
  constraint rider_announcements_published_at_check
    check ((status = 'draft' and published_at is null) or (status = 'published' and published_at is not null)
           or status = 'archived')
);

create table if not exists public.rider_announcement_acks (
  announcement_id uuid not null references public.rider_announcements(id) on delete cascade,
  rider_id uuid not null references public.profiles(id) on delete cascade,
  acknowledged_at timestamptz not null default now(),
  constraint rider_announcement_acks_once unique (announcement_id, rider_id)
);
create index if not exists rider_announcement_acks_rider_idx on public.rider_announcement_acks (rider_id);

create table if not exists public.rider_announcement_sends (
  announcement_id uuid not null references public.rider_announcements(id) on delete cascade,
  rider_id uuid not null references public.profiles(id) on delete cascade,
  sent_by uuid default auth.uid() references public.profiles(id) on delete set null,
  sent_at timestamptz not null default now(),
  constraint rider_announcement_sends_once unique (announcement_id, rider_id)
);
create index if not exists rider_announcement_sends_rider_idx on public.rider_announcement_sends (rider_id);


-- ----------------------------------------------------------------------------
-- 2. DRAFT -> PUBLISHED -> ARCHIVED
-- ----------------------------------------------------------------------------
create or replace function public.rider_announcements_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'draft' then
      raise exception 'A new announcement starts as a draft.' using errcode = '23514';
    end if;
    new.published_at := null;
    return new;
  end if;

  if new.id is distinct from old.id or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'The id, author and creation time of an announcement never change.' using errcode = '23514';
  end if;

  if old.status <> 'draft' and (
       new.title is distinct from old.title or new.body is distinct from old.body
       or new.whatsapp_message is distinct from old.whatsapp_message
       or new.audience is distinct from old.audience or new.regions is distinct from old.regions
       or new.test_area is distinct from old.test_area or new.test_start is distinct from old.test_start
       or new.test_end is distinct from old.test_end or new.send_on is distinct from old.send_on) then
    raise exception 'Only a draft can be edited. This announcement is %.', old.status using errcode = '23514';
  end if;

  if new.status is distinct from old.status
     and not ((old.status = 'draft' and new.status in ('published', 'archived'))
              or (old.status = 'published' and new.status = 'archived')) then
    raise exception 'An announcement can''t go from % to %.', old.status, new.status using errcode = '23514';
  end if;

  if old.status = 'draft' and new.status = 'published' then
    new.published_at := pg_catalog.now();
  else
    new.published_at := old.published_at;
  end if;
  return new;
end;
$$;

drop trigger if exists rider_announcements_guard on public.rider_announcements;
create trigger rider_announcements_guard
  before insert or update on public.rider_announcements
  for each row execute function public.rider_announcements_guard();


-- ----------------------------------------------------------------------------
-- 3. "IS THIS ANNOUNCEMENT FOR ME?" (the signed-in user only)
-- ----------------------------------------------------------------------------
create or replace function public.rider_announcement_is_for_me(p_audience text, p_regions text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.profiles p
           where p.id = auth.uid() and p.role = 'rider' and p.is_active
         )
     and (p_audience = 'all'
          or (p_audience = 'regions'
              and exists (select 1 from public.rider_regions rr
                          where rr.user_id = auth.uid() and rr.region = any (p_regions))));
$$;


-- ----------------------------------------------------------------------------
-- 4. ACKNOWLEDGE (the only way an acknowledgement is written)
-- ----------------------------------------------------------------------------
create or replace function public.acknowledge_rider_announcement(p_announcement_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_audience text;
  v_regions text[];
  v_status text;
  v_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.role = 'rider' and p.is_active) then
    raise exception 'Only riders can acknowledge rider announcements.' using errcode = '42501';
  end if;

  select a.audience, a.regions, a.status into v_audience, v_regions, v_status
  from public.rider_announcements a
  where a.id = p_announcement_id;
  -- One message for "no such announcement", "not published" and "not for
  -- you", so a rider can't find out that a draft exists.
  if not found or v_status <> 'published' or not public.rider_announcement_is_for_me(v_audience, v_regions) then
    raise exception 'This announcement isn''t available to you.' using errcode = '42501';
  end if;

  insert into public.rider_announcement_acks (announcement_id, rider_id)
  values (p_announcement_id, v_uid)
  on conflict (announcement_id, rider_id) do nothing;

  select k.acknowledged_at into v_at
  from public.rider_announcement_acks k
  where k.announcement_id = p_announcement_id and k.rider_id = v_uid;
  return v_at;
end;
$$;


-- ----------------------------------------------------------------------------
-- 5. GRANTS (only what is needed) AND ROW LEVEL SECURITY
-- ----------------------------------------------------------------------------
revoke all on public.rider_announcements from public, anon, authenticated;
revoke all on public.rider_announcement_acks from public, anon, authenticated;
revoke all on public.rider_announcement_sends from public, anon, authenticated;

grant select, insert, update on public.rider_announcements to authenticated;
grant select on public.rider_announcement_acks to authenticated;
grant select, insert, delete on public.rider_announcement_sends to authenticated;

revoke all on function public.rider_announcements_guard() from public, anon, authenticated;
revoke all on function public.rider_announcement_is_for_me(text, text[]) from public, anon, authenticated;
revoke all on function public.acknowledge_rider_announcement(uuid) from public, anon, authenticated;
grant execute on function public.rider_announcement_is_for_me(text, text[]) to authenticated;
grant execute on function public.acknowledge_rider_announcement(uuid) to authenticated;

alter table public.rider_announcements enable row level security;
alter table public.rider_announcement_acks enable row level security;
alter table public.rider_announcement_sends enable row level security;

drop policy if exists "Admins manage rider announcements" on public.rider_announcements;
create policy "Admins manage rider announcements"
  on public.rider_announcements for all to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));

drop policy if exists "Riders read published announcements meant for them" on public.rider_announcements;
create policy "Riders read published announcements meant for them"
  on public.rider_announcements for select to authenticated
  using (status = 'published' and public.rider_announcement_is_for_me(audience, regions));

drop policy if exists "Admins read every rider acknowledgement" on public.rider_announcement_acks;
create policy "Admins read every rider acknowledgement"
  on public.rider_announcement_acks for select to authenticated
  using (public.user_has_role('admin'));

drop policy if exists "Riders read their own acknowledgements" on public.rider_announcement_acks;
create policy "Riders read their own acknowledgements"
  on public.rider_announcement_acks for select to authenticated
  using (rider_id = auth.uid());

drop policy if exists "Admins read sent ticks" on public.rider_announcement_sends;
create policy "Admins read sent ticks"
  on public.rider_announcement_sends for select to authenticated
  using (public.user_has_role('admin'));

drop policy if exists "Admins tick sent on published announcements" on public.rider_announcement_sends;
create policy "Admins tick sent on published announcements"
  on public.rider_announcement_sends for insert to authenticated
  with check (public.user_has_role('admin')
              and exists (select 1 from public.rider_announcements a
                          where a.id = announcement_id and a.status = 'published'));

drop policy if exists "Admins untick sent" on public.rider_announcement_sends;
create policy "Admins untick sent"
  on public.rider_announcement_sends for delete to authenticated
  using (public.user_has_role('admin'));


-- ----------------------------------------------------------------------------
-- 6. CHECKS AFTER. Otherwise everything rolls back.
-- ----------------------------------------------------------------------------
do $$
declare
  v_fp text;
  v_name text;
  r record;
begin
  for r in
    select * from (values
      ('public.rider_announcements_guard()', '65b684378188b8d2a45772a55cb54a44'),
      ('public.rider_announcement_is_for_me(text, text[])', '235733d25fcbd75264ea20b66ca30cc2'),
      ('public.acknowledge_rider_announcement(uuid)', 'b87bdeb01fcb30b20d10aed13a5ec1da')
    ) as f(sig, want)
  loop
    v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(r.sig)), E'\r', ''));
    if v_fp <> r.want then
      raise exception 'Stopped: % is not as expected after the change (fingerprint %)', r.sig, v_fp;
    end if;
  end loop;

  if (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.rider_announcements_guard()'::regprocedure)
     or not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.rider_announcement_is_for_me(text, text[])'::regprocedure)
     or not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.acknowledge_rider_announcement(uuid)'::regprocedure) then
    raise exception 'Stopped: SECURITY DEFINER is wrong on a rider announcement function';
  end if;

  -- Function privileges.
  if has_function_privilege('anon', 'public.acknowledge_rider_announcement(uuid)', 'execute')
     or has_function_privilege('anon', 'public.rider_announcement_is_for_me(text, text[])', 'execute')
     or has_function_privilege('anon', 'public.rider_announcements_guard()', 'execute')
     or has_function_privilege('authenticated', 'public.rider_announcements_guard()', 'execute')
     or not has_function_privilege('authenticated', 'public.acknowledge_rider_announcement(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.rider_announcement_is_for_me(text, text[])', 'execute') then
    raise exception 'Stopped: function privileges are wrong';
  end if;

  -- Table privileges: anon nothing; authenticated exactly the list.
  for r in
    select * from (values
      ('public.rider_announcements', 'SELECT,INSERT,UPDATE'),
      ('public.rider_announcement_acks', 'SELECT'),
      ('public.rider_announcement_sends', 'SELECT,INSERT,DELETE')
    ) as t(tbl, want)
  loop
    select pg_catalog.string_agg(pr, ',' order by ord) into v_name
    from (values (1, 'SELECT'), (2, 'INSERT'), (3, 'UPDATE'), (4, 'DELETE'), (5, 'TRUNCATE'), (6, 'REFERENCES'), (7, 'TRIGGER')) as x(ord, pr)
    where has_table_privilege('authenticated', r.tbl, pr);
    if v_name is distinct from r.want then
      raise exception 'Stopped: authenticated has % on % (expected %)', coalesce(v_name, 'nothing'), r.tbl, r.want;
    end if;
    if has_table_privilege('anon', r.tbl, 'SELECT') or has_table_privilege('anon', r.tbl, 'INSERT')
       or has_table_privilege('anon', r.tbl, 'UPDATE') or has_table_privilege('anon', r.tbl, 'DELETE')
       or has_table_privilege('anon', r.tbl, 'TRUNCATE') or has_table_privilege('anon', r.tbl, 'REFERENCES')
       or has_table_privilege('anon', r.tbl, 'TRIGGER') then
      raise exception 'Stopped: anon has a privilege on %', r.tbl;
    end if;
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = to_regclass(r.tbl)) then
      raise exception 'Stopped: row level security is off on %', r.tbl;
    end if;
  end loop;

  -- Policies: exactly these.
  select pg_catalog.string_agg(c.relname || ': ' || p.polname, ' | ' order by c.relname, p.polname) into v_name
  from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid
  where c.oid in (to_regclass('public.rider_announcements'), to_regclass('public.rider_announcement_acks'),
                  to_regclass('public.rider_announcement_sends'));
  if v_name is distinct from
       'rider_announcement_acks: Admins read every rider acknowledgement | '
       'rider_announcement_acks: Riders read their own acknowledgements | '
       'rider_announcement_sends: Admins read sent ticks | '
       'rider_announcement_sends: Admins tick sent on published announcements | '
       'rider_announcement_sends: Admins untick sent | '
       'rider_announcements: Admins manage rider announcements | '
       'rider_announcements: Riders read published announcements meant for them' then
    raise exception 'Stopped: the policies are not as expected: %', v_name;
  end if;

  if not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = 'public.rider_announcements'::regclass and t.tgname = 'rider_announcements_guard'
                   and p.proname = 'rider_announcements_guard' and t.tgenabled = 'O'
                   and (t.tgtype & 2) <> 0 and (t.tgtype & 1) <> 0) then
    raise exception 'Stopped: rider_announcements_guard is not installed as an enabled BEFORE row trigger';
  end if;
end;
$$;

commit;

select 'RIDER ANNOUNCEMENTS INSTALLED' as result;
