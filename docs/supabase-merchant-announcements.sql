-- ============================================================================
-- MERCHANT ANNOUNCEMENTS (Boss writes, Partner app reads and dismisses).
-- NOT INSTALLED. Review first.
-- Run ONCE in the Supabase SQL editor, as ONE script, after the Partner
-- schema (profiles, kitchens, user_has_role). Success ends with:
--   MERCHANT ANNOUNCEMENTS INSTALLED
-- Then run docs/supabase-merchant-announcements-live-test.sql (it always
-- rolls back). To remove everything: docs/supabase-merchant-announcements-rollback.sql.
--
-- It does NOT need, read or change anything of the rider announcements
-- (rider_announcements*, rider_announcement_is_for_me, ...): it works the
-- same whether those are installed or not.
--
-- WHAT IT ADDS (new objects only; no existing table, column, row,
-- constraint, policy, grant or function is changed):
--   1. public.merchant_announcements: one announcement. HQ writes it in Boss
--      as a draft, publishes it, archives it. body = the text the Partner
--      page shows; whatsapp_message = the text HQ sends by hand on WhatsApp,
--      with exactly one {LINK} placeholder and no other web address.
--      audience:
--        'all'       every approved, active merchant
--        'live'      approved, active merchants whose kitchen is live
--        'not_live'  approved, active merchants with no kitchen yet or a
--                    kitchen that is not live
--      "Approved merchant" = profiles.role 'cook'. Applicants who are not
--      approved yet (still 'customer') are never in any audience.
--      Live is read at the moment the merchant looks, not stored: a merchant
--      who goes live moves from 'not_live' to 'live' announcements.
--      The title, text and WhatsApp message can't contain a commission
--      figure of 15 (15%, 15 %, 15 percent, 15 per cent, fifteen percent ...).
--      send_on is a reminder for HQ only: NOTHING is ever sent automatically.
--   2. public.merchant_announcement_dismissals: one row per merchant per
--      announcement, written only by dismiss_merchant_announcement(). Nobody
--      can update or delete one through the API (no grant). A dismissed
--      announcement stays readable (the Partner app's "Past announcements").
--   3. public.merchant_announcement_sends: HQ's own "Sent on WhatsApp" tick
--      in Boss. Admins only; merchants can't read it.
--   4. public.merchant_announcements_guard() + trigger: new rows start as
--      drafts; only a draft can be edited; status only moves
--      draft -> published -> archived (or draft -> archived); published_at
--      is stamped by the database on publishing; id, created_by and
--      created_at never change.
--   5. public.merchant_announcement_is_for_me(audience): true when the
--      signed-in user is an active approved merchant in that audience. Used
--      by the merchant read policy and by the dismiss function. It takes no
--      user id, so nobody can ask about another person.
--   6. public.dismiss_merchant_announcement(p_announcement_id): the ONLY way
--      to dismiss. Uses auth.uid(); the caller must be an active approved
--      merchant, the announcement published and meant for them. A second
--      call changes nothing and returns the first time.
--
-- WHO CAN DO WHAT (RLS policies AND table grants; both are needed):
--   anon            nothing at all.
--   admins          read, add and edit announcements (no delete: archive
--                   instead); read every dismissal; read, add and remove
--                   "sent" ticks (only on a published announcement).
--   merchants       read PUBLISHED announcements meant for them; read their
--                   OWN dismissals; dismiss through the function. No insert,
--                   update or delete on any of the three tables.
--   other signed-in users (customers, applicants, riders): nothing.
-- Grants to authenticated: merchant_announcements select, insert, update;
-- merchant_announcement_dismissals select; merchant_announcement_sends
-- select, insert, delete. Nothing else. Supabase gives new tables ALL to
-- anon and authenticated by default; this file revokes that first.
--
-- A blocked merchant (profiles.is_active false) sees nothing and can't
-- dismiss.
--
-- Deleting a merchant's profile (Boss: Delete test partner) deletes their
-- dismissals and sent ticks with it (ON DELETE CASCADE), so this file never
-- blocks a deletion. created_by / sent_by are cleared instead.
--
-- FINGERPRINTS ignore line endings: md5(replace(pg_get_functiondef(oid), E'\r', '')).
--
-- SAFE TO RE-RUN: each table must be absent or exactly as this file makes
-- it; each function absent or exactly this file's version; no policy or
-- trigger on the three tables other than this file's. Anything else stops it
-- with "Nothing was changed".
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
  foreach v_name in array array['public.profiles', 'public.kitchens'] loop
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
      ('kitchens', 'id', 'uuid'), ('kitchens', 'is_live', 'boolean'), ('kitchens', 'business_name', 'text')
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
    raise exception 'Merchant announcements: missing %. Nothing was changed.', pg_catalog.array_to_string(v_missing, ', ');
  end if;

  -- Tables: absent, or exactly this file's columns (a re-run).
  for r in
    select * from (values
      ('public.merchant_announcements',
       'id uuid,title text,body text,whatsapp_message text,audience text,send_on date,status text,'
       'created_by uuid,created_at timestamp with time zone,published_at timestamp with time zone'),
      ('public.merchant_announcement_dismissals',
       'announcement_id uuid,merchant_id uuid,dismissed_at timestamp with time zone'),
      ('public.merchant_announcement_sends',
       'announcement_id uuid,merchant_id uuid,sent_by uuid,sent_at timestamp with time zone')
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
        and p.polname not in ('Admins manage merchant announcements',
                              'Merchants read published announcements meant for them',
                              'Admins read every merchant dismissal',
                              'Merchants read their own dismissals',
                              'Admins read merchant sent ticks',
                              'Admins tick sent on published merchant announcements',
                              'Admins untick merchant sent');
      if v_name is not null then
        raise exception 'Stopped: % has policies this file did not make (%). Nothing was changed.', r.tbl, v_name;
      end if;
      select pg_catalog.string_agg(tg.tgname, ', ') into v_name
      from pg_catalog.pg_trigger tg
      where tg.tgrelid = to_regclass(r.tbl) and not tg.tgisinternal
        and tg.tgname <> 'merchant_announcements_guard';
      if v_name is not null then
        raise exception 'Stopped: % has triggers this file did not make (%). Nothing was changed.', r.tbl, v_name;
      end if;
    end if;
  end loop;

  -- Functions: absent, or exactly this file's version (a re-run).
  for r in
    select * from (values
      ('public.merchant_announcements_guard()', '102490fe29cdfb724abb66033e5d5783'),
      ('public.merchant_announcement_is_for_me(text)', '0883794ce64537b179c6afbbf86c2f5a'),
      ('public.dismiss_merchant_announcement(uuid)', '238a175a6c67865654c30ff7e6364032')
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
create table if not exists public.merchant_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  whatsapp_message text not null,
  audience text not null default 'all',
  send_on date,
  status text not null default 'draft',
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  constraint merchant_announcements_title_check
    check (pg_catalog.btrim(title) <> '' and pg_catalog.char_length(title) <= 200),
  constraint merchant_announcements_body_check
    check (pg_catalog.btrim(body) <> '' and pg_catalog.char_length(body) <= 20000),
  -- Exactly one {LINK}, and no other web address: the message HQ sends
  -- carries exactly ONE link, the one Boss puts in place of {LINK}.
  constraint merchant_announcements_whatsapp_check
    check (pg_catalog.char_length(whatsapp_message) <= 4000
           and pg_catalog.strpos(whatsapp_message, '{LINK}') > 0
           and pg_catalog.strpos(pg_catalog.substr(whatsapp_message, pg_catalog.strpos(whatsapp_message, '{LINK}') + 6), '{LINK}') = 0
           and whatsapp_message !~* '(https?:|www\.|wa\.me)'),
  -- Merchant messages never state the 15% commission figure.
  constraint merchant_announcements_no_commission_figure_check
    check ((title || ' ' || body || ' ' || whatsapp_message)
           !~* '(15|fifteen)[[:space:]]*(%|per[[:space:]]*cent)'),
  constraint merchant_announcements_audience_check
    check (audience in ('all', 'live', 'not_live')),
  constraint merchant_announcements_status_check
    check (status in ('draft', 'published', 'archived')),
  constraint merchant_announcements_published_at_check
    check ((status = 'draft' and published_at is null) or (status = 'published' and published_at is not null)
           or status = 'archived')
);

create table if not exists public.merchant_announcement_dismissals (
  announcement_id uuid not null references public.merchant_announcements(id) on delete cascade,
  merchant_id uuid not null references public.profiles(id) on delete cascade,
  dismissed_at timestamptz not null default now(),
  constraint merchant_announcement_dismissals_once unique (announcement_id, merchant_id)
);
create index if not exists merchant_announcement_dismissals_merchant_idx on public.merchant_announcement_dismissals (merchant_id);

create table if not exists public.merchant_announcement_sends (
  announcement_id uuid not null references public.merchant_announcements(id) on delete cascade,
  merchant_id uuid not null references public.profiles(id) on delete cascade,
  sent_by uuid default auth.uid() references public.profiles(id) on delete set null,
  sent_at timestamptz not null default now(),
  constraint merchant_announcement_sends_once unique (announcement_id, merchant_id)
);
create index if not exists merchant_announcement_sends_merchant_idx on public.merchant_announcement_sends (merchant_id);


-- ----------------------------------------------------------------------------
-- 2. DRAFT -> PUBLISHED -> ARCHIVED
-- ----------------------------------------------------------------------------
create or replace function public.merchant_announcements_guard()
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
       or new.audience is distinct from old.audience or new.send_on is distinct from old.send_on) then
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

drop trigger if exists merchant_announcements_guard on public.merchant_announcements;
create trigger merchant_announcements_guard
  before insert or update on public.merchant_announcements
  for each row execute function public.merchant_announcements_guard();


-- ----------------------------------------------------------------------------
-- 3. "IS THIS ANNOUNCEMENT FOR ME?" (the signed-in user only)
-- ----------------------------------------------------------------------------
create or replace function public.merchant_announcement_is_for_me(p_audience text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.profiles p
           where p.id = auth.uid() and p.role = 'cook' and p.is_active
         )
     and (p_audience = 'all'
          or (p_audience = 'live'
              and exists (select 1 from public.kitchens k where k.id = auth.uid() and k.is_live))
          or (p_audience = 'not_live'
              and not exists (select 1 from public.kitchens k where k.id = auth.uid() and k.is_live)));
$$;


-- ----------------------------------------------------------------------------
-- 4. DISMISS (the only way a dismissal is written)
-- ----------------------------------------------------------------------------
create or replace function public.dismiss_merchant_announcement(p_announcement_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_audience text;
  v_status text;
  v_at timestamptz;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.role = 'cook' and p.is_active) then
    raise exception 'Only merchants can dismiss merchant announcements.' using errcode = '42501';
  end if;

  select a.audience, a.status into v_audience, v_status
  from public.merchant_announcements a
  where a.id = p_announcement_id;
  -- One message for "no such announcement", "not published" and "not for
  -- you", so a merchant can't find out that a draft exists.
  if not found or v_status <> 'published' or not public.merchant_announcement_is_for_me(v_audience) then
    raise exception 'This announcement isn''t available to you.' using errcode = '42501';
  end if;

  insert into public.merchant_announcement_dismissals (announcement_id, merchant_id)
  values (p_announcement_id, v_uid)
  on conflict (announcement_id, merchant_id) do nothing;

  select d.dismissed_at into v_at
  from public.merchant_announcement_dismissals d
  where d.announcement_id = p_announcement_id and d.merchant_id = v_uid;
  return v_at;
end;
$$;


-- ----------------------------------------------------------------------------
-- 5. GRANTS (only what is needed) AND ROW LEVEL SECURITY
-- ----------------------------------------------------------------------------
revoke all on public.merchant_announcements from public, anon, authenticated;
revoke all on public.merchant_announcement_dismissals from public, anon, authenticated;
revoke all on public.merchant_announcement_sends from public, anon, authenticated;

grant select, insert, update on public.merchant_announcements to authenticated;
grant select on public.merchant_announcement_dismissals to authenticated;
grant select, insert, delete on public.merchant_announcement_sends to authenticated;

revoke all on function public.merchant_announcements_guard() from public, anon, authenticated;
revoke all on function public.merchant_announcement_is_for_me(text) from public, anon, authenticated;
revoke all on function public.dismiss_merchant_announcement(uuid) from public, anon, authenticated;
grant execute on function public.merchant_announcement_is_for_me(text) to authenticated;
grant execute on function public.dismiss_merchant_announcement(uuid) to authenticated;

alter table public.merchant_announcements enable row level security;
alter table public.merchant_announcement_dismissals enable row level security;
alter table public.merchant_announcement_sends enable row level security;

drop policy if exists "Admins manage merchant announcements" on public.merchant_announcements;
create policy "Admins manage merchant announcements"
  on public.merchant_announcements for all to authenticated
  using (public.user_has_role('admin'))
  with check (public.user_has_role('admin'));

drop policy if exists "Merchants read published announcements meant for them" on public.merchant_announcements;
create policy "Merchants read published announcements meant for them"
  on public.merchant_announcements for select to authenticated
  using (status = 'published' and public.merchant_announcement_is_for_me(audience));

drop policy if exists "Admins read every merchant dismissal" on public.merchant_announcement_dismissals;
create policy "Admins read every merchant dismissal"
  on public.merchant_announcement_dismissals for select to authenticated
  using (public.user_has_role('admin'));

drop policy if exists "Merchants read their own dismissals" on public.merchant_announcement_dismissals;
create policy "Merchants read their own dismissals"
  on public.merchant_announcement_dismissals for select to authenticated
  using (merchant_id = auth.uid());

drop policy if exists "Admins read merchant sent ticks" on public.merchant_announcement_sends;
create policy "Admins read merchant sent ticks"
  on public.merchant_announcement_sends for select to authenticated
  using (public.user_has_role('admin'));

drop policy if exists "Admins tick sent on published merchant announcements" on public.merchant_announcement_sends;
create policy "Admins tick sent on published merchant announcements"
  on public.merchant_announcement_sends for insert to authenticated
  with check (public.user_has_role('admin')
              and exists (select 1 from public.merchant_announcements a
                          where a.id = announcement_id and a.status = 'published'));

drop policy if exists "Admins untick merchant sent" on public.merchant_announcement_sends;
create policy "Admins untick merchant sent"
  on public.merchant_announcement_sends for delete to authenticated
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
      ('public.merchant_announcements_guard()', '102490fe29cdfb724abb66033e5d5783'),
      ('public.merchant_announcement_is_for_me(text)', '0883794ce64537b179c6afbbf86c2f5a'),
      ('public.dismiss_merchant_announcement(uuid)', '238a175a6c67865654c30ff7e6364032')
    ) as f(sig, want)
  loop
    v_fp := pg_catalog.md5(pg_catalog.replace(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(r.sig)), E'\r', ''));
    if v_fp <> r.want then
      raise exception 'Stopped: % is not as expected after the change (fingerprint %)', r.sig, v_fp;
    end if;
  end loop;

  if (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.merchant_announcements_guard()'::regprocedure)
     or not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.merchant_announcement_is_for_me(text)'::regprocedure)
     or not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = 'public.dismiss_merchant_announcement(uuid)'::regprocedure) then
    raise exception 'Stopped: SECURITY DEFINER is wrong on a merchant announcement function';
  end if;

  -- Function privileges.
  if has_function_privilege('anon', 'public.dismiss_merchant_announcement(uuid)', 'execute')
     or has_function_privilege('anon', 'public.merchant_announcement_is_for_me(text)', 'execute')
     or has_function_privilege('anon', 'public.merchant_announcements_guard()', 'execute')
     or has_function_privilege('authenticated', 'public.merchant_announcements_guard()', 'execute')
     or not has_function_privilege('authenticated', 'public.dismiss_merchant_announcement(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.merchant_announcement_is_for_me(text)', 'execute') then
    raise exception 'Stopped: function privileges are wrong';
  end if;

  -- Table privileges: anon nothing; authenticated exactly the list.
  for r in
    select * from (values
      ('public.merchant_announcements', 'SELECT,INSERT,UPDATE'),
      ('public.merchant_announcement_dismissals', 'SELECT'),
      ('public.merchant_announcement_sends', 'SELECT,INSERT,DELETE')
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
  where c.oid in (to_regclass('public.merchant_announcements'), to_regclass('public.merchant_announcement_dismissals'),
                  to_regclass('public.merchant_announcement_sends'));
  if v_name is distinct from
       'merchant_announcement_dismissals: Admins read every merchant dismissal | '
       'merchant_announcement_dismissals: Merchants read their own dismissals | '
       'merchant_announcement_sends: Admins read merchant sent ticks | '
       'merchant_announcement_sends: Admins tick sent on published merchant announcements | '
       'merchant_announcement_sends: Admins untick merchant sent | '
       'merchant_announcements: Admins manage merchant announcements | '
       'merchant_announcements: Merchants read published announcements meant for them' then
    raise exception 'Stopped: the policies are not as expected: %', v_name;
  end if;

  if not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = 'public.merchant_announcements'::regclass and t.tgname = 'merchant_announcements_guard'
                   and p.proname = 'merchant_announcements_guard' and t.tgenabled = 'O'
                   and (t.tgtype & 2) <> 0 and (t.tgtype & 1) <> 0) then
    raise exception 'Stopped: merchant_announcements_guard is not installed as an enabled BEFORE row trigger';
  end if;
end;
$$;

commit;

select 'MERCHANT ANNOUNCEMENTS INSTALLED' as result;
