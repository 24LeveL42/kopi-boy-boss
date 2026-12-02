import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

/**
 * docs/supabase-rider-announcements.sql and its live test, run for real in
 * PGlite with the anon / authenticated roles, auth.uid() from
 * request.jwt.claims (as PostgREST sets it), minimal profiles and
 * rider_regions tables, and the real user_has_role() from the Partner schema.
 */

const read = (name: string) => readFileSync(new URL(`../../docs/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const INSTALL = read("supabase-rider-announcements.sql");
const LIVE_TEST = read("supabase-rider-announcements-live-test.sql");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1);
const RIDER_EAST = id(2);
const RIDER_WEST = id(3);
const RIDER_NONE = id(4); // no regions set
const RIDER_BLOCKED = id(5);
const COOK = id(6);
const RIDER_NORTH_EAST = id(7);

const STUBS = `
create role anon; create role authenticated; create role service_role;
create schema auth;
grant usage on schema auth, public to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table auth.users (id uuid primary key);
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'customer', full_name text, phone text, is_active boolean not null default true,
  created_at timestamptz not null default now());
create table public.rider_regions (user_id uuid not null references public.profiles(id) on delete cascade,
  region text not null, primary key (user_id, region));
create or replace function public.user_has_role(check_role text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = check_role);
$$;
grant execute on function public.user_has_role(text) to anon, authenticated;
-- Supabase's default: new tables are granted to anon and authenticated.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;

insert into auth.users (id) values ('${ADMIN}'), ('${RIDER_EAST}'), ('${RIDER_WEST}'), ('${RIDER_NONE}'),
  ('${RIDER_BLOCKED}'), ('${COOK}'), ('${RIDER_NORTH_EAST}');
insert into public.profiles (id, role, full_name, phone, is_active, created_at) values
  ('${ADMIN}', 'admin', 'HQ', null, true, '2026-01-01'),
  ('${RIDER_EAST}', 'rider', 'Ali East', '91234567', true, '2026-02-01'),
  ('${RIDER_WEST}', 'rider', 'Ben West', '+65 8123 4567', true, '2026-02-02'),
  ('${RIDER_NONE}', 'rider', 'Cai None', null, true, '2026-02-03'),
  ('${RIDER_BLOCKED}', 'rider', 'Dan Blocked', '92345678', false, '2026-02-04'),
  ('${COOK}', 'cook', 'A Cook', '93456789', true, '2026-02-05'),
  ('${RIDER_NORTH_EAST}', 'rider', 'Eve NE', '94567890', true, '2026-02-06');
insert into public.rider_regions (user_id, region) values
  ('${RIDER_EAST}', 'east'), ('${RIDER_WEST}', 'west'), ('${RIDER_BLOCKED}', 'east'),
  ('${RIDER_NORTH_EAST}', 'north'), ('${RIDER_NORTH_EAST}', 'east');
`;

async function runScript(d: PGlite, sql: string): Promise<{ result: string | null; error: string | null }> {
  try {
    const results = await d.exec(sql);
    const last = results[results.length - 1]?.rows[0] as { result?: string } | undefined;
    return { result: last?.result ?? null, error: null };
  } catch (e) {
    await d.exec("rollback").catch(() => {});
    await d.exec("reset role").catch(() => {});
    return { result: null, error: (e as Error).message };
  }
}

async function bare(): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(STUBS);
  return d;
}

async function installed(): Promise<PGlite> {
  const d = await bare();
  const r = await runScript(d, INSTALL);
  assert.equal(r.error, null);
  assert.equal(r.result, "RIDER ANNOUNCEMENTS INSTALLED");
  return d;
}

/** Runs fn as `role` / signed-in `uid`, inside a transaction that's always rolled back. */
async function as<T>(d: PGlite, role: "anon" | "authenticated", uid: string | null, fn: () => Promise<T>): Promise<T> {
  await d.exec("begin");
  try {
    await d.query("select set_config('request.jwt.claims', $1, true)", [uid ? JSON.stringify({ sub: uid, role }) : ""]);
    await d.exec(`set local role ${role}`);
    return await fn();
  } finally {
    await d.exec("rollback");
  }
}

async function errorOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  return "no error";
}

const objects = (d: PGlite) =>
  d.query<{ n: number }>(
    `select (select count(*)::int from pg_class where relname like 'rider_announcement%')
          + (select count(*)::int from pg_proc where proname like '%rider_announcement%') as n`,
  );

/** Seeds, as postgres: one published East, one published All, one draft All, one published North+West. */
async function seed(d: PGlite) {
  const ins = async (title: string, audience: string, regions: string[]) =>
    (
      await d.query<{ id: string }>(
        "insert into public.rider_announcements (title, body, whatsapp_message, audience, regions) values ($1, 'b', '{LINK}', $2, $3) returning id",
        [title, audience, regions],
      )
    ).rows[0].id;
  const east = await ins("East", "regions", ["east"]);
  const all = await ins("All", "all", []);
  const draft = await ins("Draft", "all", []);
  const northWest = await ins("NW", "regions", ["north", "west"]);
  await d.query("update public.rider_announcements set status = 'published' where id = any($1)", [[east, all, northWest]]);
  return { east, all, draft, northWest };
}

describe("rider announcements: install", () => {
  it("installs, ends with RIDER ANNOUNCEMENTS INSTALLED, and is safe to re-run", async () => {
    const d = await installed();
    const again = await runScript(d, INSTALL);
    assert.equal(again.error, null);
    assert.equal(again.result, "RIDER ANNOUNCEMENTS INSTALLED");
  });

  it("revokes Supabase's default grants: anon nothing, authenticated only what is needed", async () => {
    const d = await installed();
    const { rows } = await d.query<{ grantee: string; table_name: string; privs: string }>(
      `select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) privs
       from information_schema.role_table_grants
       where table_name like 'rider_announcement%' and grantee in ('anon', 'authenticated', 'PUBLIC')
       group by 1, 2 order by 1, 2`,
    );
    assert.deepEqual(rows, [
      { grantee: "authenticated", table_name: "rider_announcement_acks", privs: "SELECT" },
      { grantee: "authenticated", table_name: "rider_announcement_sends", privs: "DELETE,INSERT,SELECT" },
      { grantee: "authenticated", table_name: "rider_announcements", privs: "INSERT,SELECT,UPDATE" },
    ]);
    const fn = await d.query<{ anon: boolean; auth: boolean }>(
      `select has_function_privilege('anon', 'public.acknowledge_rider_announcement(uuid)', 'execute') anon,
              has_function_privilege('authenticated', 'public.acknowledge_rider_announcement(uuid)', 'execute') auth`,
    );
    assert.deepEqual(fn.rows[0], { anon: false, auth: true });
  });

  it("stops with 'Nothing was changed' when rider_regions is missing", async () => {
    const d = await bare();
    await d.exec("drop table public.rider_regions");
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /missing public\.rider_regions.*Nothing was changed/);
    assert.equal((await objects(d)).rows[0].n, 0);
  });

  it("stops when rider_regions.region is not text", async () => {
    const d = await bare();
    await d.exec("alter table public.rider_regions alter column region type varchar(10)");
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /rider_regions\.region \(text\).*Nothing was changed/);
  });

  it("stops when a different rider_announcements table already exists", async () => {
    const d = await bare();
    await d.exec("create table public.rider_announcements (id uuid primary key, title text)");
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /already exists and is not the table this file makes.*Nothing was changed/);
    assert.equal((await d.query("select 1 from pg_proc where proname = 'acknowledge_rider_announcement'")).rows.length, 0);
  });

  it("stops when a function was changed by hand", async () => {
    const d = await installed();
    await d.exec(`create or replace function public.rider_announcement_is_for_me(p_audience text, p_regions text[])
      returns boolean language sql stable security definer set search_path = '' as $$ select true $$;`);
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /rider_announcement_is_for_me.*not this file's version.*Nothing was changed/);
  });

  it("stops when someone added a policy of their own", async () => {
    const d = await installed();
    await d.exec(`create policy "Everyone reads" on public.rider_announcements for select to authenticated using (true)`);
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /policies this file did not make \(Everyone reads\).*Nothing was changed/);
  });
});

describe("rider announcements: live test", () => {
  it("refuses before the install", async () => {
    const d = await bare();
    assert.match((await runScript(d, LIVE_TEST)).error ?? "", /REFUSED: run docs\/supabase-rider-announcements\.sql first/);
  });

  it("ends with TEST OK, rolled back, and keeps nothing", async () => {
    const d = await installed();
    const snap = () =>
      d.query(
        `select (select count(*)::int from public.rider_announcements) a, (select count(*)::int from public.rider_announcement_acks) k,
                (select count(*)::int from public.rider_announcement_sends) s,
                (select string_agg(user_id || region, ',' order by user_id, region) from public.rider_regions) r`,
      );
    const before = (await snap()).rows;
    const r = await runScript(d, LIVE_TEST);
    assert.match(r.error ?? "", /^TEST OK, rolled back: /);
    assert.deepEqual((await snap()).rows, before);
  });

  it("refuses with fewer than two active riders", async () => {
    const d = await installed();
    await d.exec("update public.profiles set is_active = false where role = 'rider' and id <> '" + RIDER_EAST + "'");
    assert.match((await runScript(d, LIVE_TEST)).error ?? "", /FAIL setup: this test needs two active riders/);
  });
});

describe("rider announcements: who sees what", () => {
  it("region targeting: each rider sees exactly the published announcements meant for them", async () => {
    const d = await installed();
    const a = await seed(d);
    const seen = async (uid: string) =>
      as(d, "authenticated", uid, async () =>
        (await d.query<{ title: string }>("select title from public.rider_announcements order by title")).rows.map((r) => r.title),
      );
    void a;
    assert.deepEqual(await seen(RIDER_EAST), ["All", "East"]);
    assert.deepEqual(await seen(RIDER_WEST), ["All", "NW"]);
    assert.deepEqual(await seen(RIDER_NONE), ["All"]); // no regions: only "all riders"
    assert.deepEqual(await seen(RIDER_NORTH_EAST), ["All", "East", "NW"]); // any one region is enough
    assert.deepEqual(await seen(RIDER_BLOCKED), []); // blocked
    assert.deepEqual(await seen(COOK), []); // not a rider
    assert.deepEqual(await seen(ADMIN), ["All", "Draft", "East", "NW"]);
  });

  it("acknowledging: once, only when meant for the rider, and returns the first time", async () => {
    const d = await installed();
    const a = await seed(d);
    const ack = (uid: string, ann: string) =>
      as(d, "authenticated", uid, async () => {
        const t1 = (await d.query<{ t: string }>("select public.acknowledge_rider_announcement($1)::text t", [ann])).rows[0].t;
        const t2 = (await d.query<{ t: string }>("select public.acknowledge_rider_announcement($1)::text t", [ann])).rows[0].t;
        const n = (await d.query<{ n: number }>("select count(*)::int n from public.rider_announcement_acks")).rows[0].n;
        return { same: t1 === t2, n };
      });
    assert.deepEqual(await ack(RIDER_EAST, a.east), { same: true, n: 1 });
    const refused = "This announcement isn't available to you.";
    assert.match(await errorOf(ack(RIDER_WEST, a.east)), new RegExp(refused));
    assert.match(await errorOf(ack(RIDER_EAST, a.draft)), new RegExp(refused));
    assert.match(await errorOf(ack(RIDER_NONE, a.east)), new RegExp(refused));
    assert.match(await errorOf(ack(RIDER_EAST, id(999))), new RegExp(refused));
    assert.match(await errorOf(ack(RIDER_BLOCKED, a.all)), /Only riders can acknowledge/);
    assert.match(await errorOf(ack(COOK, a.all)), /Only riders can acknowledge/);
    assert.match(await errorOf(ack(ADMIN, a.all)), /Only riders can acknowledge/);
    assert.match(await errorOf(as(d, "anon", null, () => d.query("select public.acknowledge_rider_announcement($1)", [a.all]))), /permission denied/);
  });

  it("riders read only their own acknowledgements, and can't change or delete them", async () => {
    const d = await installed();
    const a = await seed(d);
    await d.query("insert into public.rider_announcement_acks (announcement_id, rider_id) values ($1, $2), ($1, $3)", [a.all, RIDER_EAST, RIDER_WEST]);
    const mine = await as(d, "authenticated", RIDER_EAST, async () =>
      (await d.query<{ rider_id: string }>("select rider_id from public.rider_announcement_acks")).rows.map((r) => r.rider_id),
    );
    assert.deepEqual(mine, [RIDER_EAST]);
    for (const sql of [
      "update public.rider_announcement_acks set acknowledged_at = now()",
      "delete from public.rider_announcement_acks",
      `insert into public.rider_announcement_acks (announcement_id, rider_id) values ('${a.east}', '${RIDER_EAST}')`,
    ]) {
      assert.match(await errorOf(as(d, "authenticated", RIDER_EAST, () => d.query(sql))), /permission denied/, sql);
    }
    const all = await as(d, "authenticated", ADMIN, async () => (await d.query("select 1 from public.rider_announcement_acks")).rows.length);
    assert.equal(all, 2);
  });

  it("only a draft can be edited; publishing stamps the time; status only moves forward", async () => {
    const d = await installed();
    const a = await seed(d);
    await as(d, "authenticated", ADMIN, async () => {
      await d.query("update public.rider_announcements set body = 'new body' where id = $1", [a.draft]);
    });
    assert.match(
      await errorOf(as(d, "authenticated", ADMIN, () => d.query("update public.rider_announcements set body = 'x' where id = $1", [a.east]))),
      /Only a draft can be edited/,
    );
    assert.match(
      await errorOf(as(d, "authenticated", ADMIN, () => d.query("update public.rider_announcements set status = 'draft' where id = $1", [a.east]))),
      /can't go from published to draft/,
    );
    const stamped = await d.query<{ ok: boolean }>("select published_at is not null ok from public.rider_announcements where id = $1", [a.east]);
    assert.equal(stamped.rows[0].ok, true);
  });

  it("the WhatsApp message must hold exactly one {LINK} and no other web address", async () => {
    const d = await installed();
    for (const msg of ["no link", "{LINK} {LINK}", "{LINK} https://x.com", "{LINK} www.x.com", "{LINK} wa.me/6591234567"]) {
      assert.match(
        await errorOf(
          as(d, "authenticated", ADMIN, () =>
            d.query("insert into public.rider_announcements (title, body, whatsapp_message) values ('t', 'b', $1)", [msg]),
          ),
        ),
        /rider_announcements_whatsapp_check/,
        msg,
      );
    }
  });

  it("riders and cooks can't write announcements or sent ticks; anon can't read anything", async () => {
    const d = await installed();
    const a = await seed(d);
    for (const uid of [RIDER_EAST, COOK]) {
      assert.match(
        await errorOf(
          as(d, "authenticated", uid, () =>
            d.query("insert into public.rider_announcements (title, body, whatsapp_message) values ('t', 'b', '{LINK}')"),
          ),
        ),
        /row-level security/,
      );
      assert.match(
        await errorOf(
          as(d, "authenticated", uid, () =>
            d.query("insert into public.rider_announcement_sends (announcement_id, rider_id) values ($1, $2)", [a.all, uid]),
          ),
        ),
        /row-level security/,
      );
    }
    for (const t of ["rider_announcements", "rider_announcement_acks", "rider_announcement_sends"]) {
      assert.match(await errorOf(as(d, "anon", null, () => d.query(`select 1 from public.${t}`))), /permission denied/, t);
    }
  });

  it("deleting a rider's profile removes their acknowledgements instead of blocking the delete", async () => {
    const d = await installed();
    const a = await seed(d);
    await d.query("insert into public.rider_announcement_acks (announcement_id, rider_id) values ($1, $2)", [a.all, RIDER_EAST]);
    await d.query("delete from auth.users where id = $1", [RIDER_EAST]);
    assert.equal((await d.query("select 1 from public.rider_announcement_acks")).rows.length, 0);
  });
});
