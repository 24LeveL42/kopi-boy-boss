import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

/**
 * docs/supabase-hawker-schema.sql (the owner's, already live), then
 * docs/supabase-hawker-admin.sql, its live test and its rollback, run for real
 * in PGlite with the anon / authenticated roles, auth.uid() from
 * request.jwt.claims (as PostgREST sets it), minimal profiles, the real
 * user_has_role() from the Partner schema and a stub kitchen-photos bucket.
 */

const read = (name: string) => readFileSync(new URL(`../../docs/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SCHEMA = read("supabase-hawker-schema.sql");
const INSTALL = read("supabase-hawker-admin.sql");
const LIVE_TEST = read("supabase-hawker-admin-live-test.sql");
const ROLLBACK = read("supabase-hawker-admin-rollback.sql");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1);
const CUSTOMER = id(2);

const stubs = (bucketPublic: boolean) => `
create role anon; create role authenticated; create role service_role;
create schema auth;
grant usage on schema auth, public to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table public.profiles (id uuid primary key, role text not null default 'customer',
  is_active boolean not null default true, created_at timestamptz not null default now());
create or replace function public.user_has_role(check_role text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = check_role);
$$;
grant execute on function public.user_has_role(text) to anon, authenticated;
-- Supabase's default: new tables are granted to anon and authenticated.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
insert into public.profiles (id, role, created_at) values ('${ADMIN}', 'admin', '2026-01-01'), ('${CUSTOMER}', 'customer', '2026-01-02');

create schema storage;
grant usage on schema storage to anon, authenticated;
create table storage.buckets (id text primary key, name text, public boolean not null default false);
insert into storage.buckets (id, name, public) values ('kitchen-photos', 'kitchen-photos', ${bucketPublic});
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
alter table storage.objects enable row level security;
grant select, insert on storage.objects to anon, authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
create function storage.extension(name text) returns text language sql immutable as $$
  select reverse(split_part(reverse(split_part(name, '/', -1)), '.', 1))
$$;
grant execute on function storage.foldername(text), storage.extension(text) to anon, authenticated;
create policy "Anyone can view kitchen photos" on storage.objects for select using (bucket_id = 'kitchen-photos');
create policy "Cooks can upload their own kitchen photos" on storage.objects for insert
  with check (bucket_id = 'kitchen-photos' and (storage.foldername(name))[1] = auth.uid()::text);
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

async function withSchema(bucketPublic = true): Promise<PGlite> {
  const d = new PGlite();
  await d.exec(stubs(bucketPublic));
  const r = await runScript(d, SCHEMA);
  assert.equal(r.error, null);
  // One hidden centre and one live one, with a stall, an item and a food.
  await d.exec(`
    insert into public.hawker_centres (id, name, lat, lng, is_live) values
      ('${id(10)}', 'Hidden Market', 1.30, 103.80, false), ('${id(11)}', 'Live Market', 1.31, 103.81, true);
    insert into public.hawker_foods (id, name) values ('${id(20)}', 'Chicken rice');
    insert into public.hawker_stalls (id, centre_id, name) values ('${id(30)}', '${id(11)}', 'Ah Hock');
    insert into public.hawker_stall_items (id, stall_id, food_id, name, price_cents) values ('${id(40)}', '${id(30)}', '${id(20)}', 'Chicken rice', 450);
    insert into public.hawker_waitlist (postal_code) values ('123456');
  `);
  return d;
}

async function installed(): Promise<PGlite> {
  const d = await withSchema();
  const r = await runScript(d, INSTALL);
  assert.equal(r.error, null);
  assert.equal(r.result, "HAWKER ADMIN INSTALLED");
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

/** Runs one statement inside a savepoint, so an expected error doesn't abort the rest of the transaction. */
async function errorOf(d: PGlite, sql: string, params: unknown[] = []): Promise<string> {
  await d.exec("savepoint step");
  try {
    await d.query(sql, params);
    await d.exec("release savepoint step");
    return "no error";
  } catch (e) {
    await d.exec("rollback to savepoint step");
    return (e as Error).message;
  }
}

const count = async (d: PGlite, sql: string) => (await d.query<{ n: number }>(`select count(*)::int as n from (${sql}) s`)).rows[0].n;
const affected = async (d: PGlite, sql: string) => (await d.query(sql)).affectedRows ?? 0;

/** What a customer (or anon) sees, so we can prove it is unchanged by the install. */
async function customerView(d: PGlite, role: "anon" | "authenticated", uid: string | null) {
  return as(d, role, uid, async () => ({
    centres: await count(d, "select * from public.hawker_centres"),
    foods: await count(d, "select * from public.hawker_foods"),
    stalls: await count(d, "select * from public.hawker_stalls"),
    items: await count(d, "select * from public.hawker_stall_items"),
    flags: await count(d, "select * from public.app_feature_flags"),
    near: await count(d, "select * from public.hawker_foods_near(1.31, 103.81, 1500)"),
    waitlistInsert: await errorOf(d, "insert into public.hawker_waitlist (postal_code) values ('654321')"),
  }));
}

describe("hawker admin: install", () => {
  it("installs on top of the hawker schema, ends with HAWKER ADMIN INSTALLED, and is safe to re-run", async () => {
    const d = await installed();
    const again = await runScript(d, INSTALL);
    assert.equal(again.error, null);
    assert.equal(again.result, "HAWKER ADMIN INSTALLED");
  });

  it("refuses without the hawker tables, changing nothing", async () => {
    const d = new PGlite();
    await d.exec(stubs(true));
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /Stopped: missing public\.app_feature_flags/);
    assert.equal(await count(d, "select * from pg_policy where polname like 'Admins %'"), 0);
  });

  it("refuses when the kitchen-photos bucket is not public (customers must see food pictures)", async () => {
    const d = await withSchema(false);
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /kitchen-photos bucket is missing or not public/);
    assert.equal(await count(d, "select * from pg_policy where polname like 'Admins %'"), 0);
  });

  it("leaves what customers and anon see exactly as before", async () => {
    const d = await withSchema();
    const anonBefore = await customerView(d, "anon", null);
    const customerBefore = await customerView(d, "authenticated", CUSTOMER);
    assert.deepEqual(anonBefore, { centres: 1, foods: 1, stalls: 1, items: 1, flags: 1, near: 1, waitlistInsert: "no error" });
    assert.equal((await runScript(d, INSTALL)).error, null);
    assert.deepEqual(await customerView(d, "anon", null), anonBefore);
    assert.deepEqual(await customerView(d, "authenticated", CUSTOMER), customerBefore);
  });
});

describe("hawker admin: who can do what", () => {
  it("before the install, even an admin can't see hidden centres or write (why this file exists)", async () => {
    const d = await withSchema();
    await as(d, "authenticated", ADMIN, async () => {
      assert.equal(await count(d, "select * from public.hawker_centres"), 1);
      assert.match(await errorOf(d, "insert into public.hawker_foods (name) values ('Laksa')"), /row-level security/);
    });
  });

  it("admin: reads every centre, adds and edits, deletes only stall items, switches the flag, reads the waitlist", async () => {
    const d = await installed();
    await as(d, "authenticated", ADMIN, async () => {
      assert.equal(await count(d, "select * from public.hawker_centres"), 2);
      assert.equal(await count(d, "select * from public.hawker_waitlist"), 1);
      await d.query("insert into public.hawker_centres (name, lat, lng) values ('New Market', 1.35, 103.9)");
      await d.query("insert into public.hawker_foods (name) values ('Laksa')");
      await d.query(`insert into public.hawker_stalls (centre_id, name) values ('${id(10)}', 'New stall')`);
      await d.query(`insert into public.hawker_stall_items (stall_id, name, price_cents) values ('${id(30)}', 'Drumstick', 550)`);
      assert.equal(await affected(d, `update public.hawker_centres set is_live = true where id = '${id(10)}'`), 1);
      assert.equal(await affected(d, `update public.hawker_stalls set is_active = false where id = '${id(30)}'`), 1);
      assert.equal(await affected(d, `update public.hawker_foods set is_active = false where id = '${id(20)}'`), 1);
      assert.equal(await affected(d, "update public.app_feature_flags set enabled = true where key = 'hawker'"), 1);
      assert.equal(await affected(d, `delete from public.hawker_stall_items where id = '${id(40)}'`), 1);
      assert.equal(await affected(d, `delete from public.hawker_stalls where id = '${id(30)}'`), 0);
      assert.equal(await affected(d, `delete from public.hawker_foods where id = '${id(20)}'`), 0);
      assert.equal(await affected(d, `delete from public.hawker_centres where id = '${id(10)}'`), 0);
      assert.equal(await affected(d, "delete from public.app_feature_flags"), 0);
      assert.equal(await affected(d, "update public.hawker_waitlist set note = 'x'"), 0);
      assert.equal(await affected(d, "delete from public.hawker_waitlist"), 0);
    });
  });

  it("the database still enforces the limits (price >= 0, delivery limit 200 to 2000)", async () => {
    const d = await installed();
    await as(d, "authenticated", ADMIN, async () => {
      assert.match(await errorOf(d, `update public.hawker_stall_items set price_cents = -1 where id = '${id(40)}'`), /check/);
      assert.match(await errorOf(d, `update public.hawker_centres set delivery_limit_m = 2500 where id = '${id(10)}'`), /check/);
    });
  });

  it("customer and anon: no hidden centres, no writes, no flag switch, no waitlist rows", async () => {
    const d = await installed();
    for (const [role, uid] of [["authenticated", CUSTOMER], ["anon", null]] as const) {
      await as(d, role, uid, async () => {
        assert.equal(await count(d, "select * from public.hawker_centres"), 1);
        assert.match(await errorOf(d, "insert into public.hawker_centres (name, lat, lng) values ('X', 1.3, 103.8)"), /row-level security|permission denied/);
        assert.match(await errorOf(d, "insert into public.hawker_foods (name) values ('X')"), /row-level security|permission denied/);
        assert.equal(await affected(d, "update public.app_feature_flags set enabled = true"), 0);
        assert.equal(await affected(d, `update public.hawker_stall_items set price_cents = 1 where id = '${id(40)}'`), 0);
        assert.equal(await affected(d, `delete from public.hawker_stall_items where id = '${id(40)}'`), 0);
      });
    }
    await as(d, "authenticated", CUSTOMER, async () => {
      assert.equal(await count(d, "select * from public.hawker_waitlist"), 0);
    });
  });

  it("food pictures: admin uploads to hawker-foods/<file>.jpg|png|webp only; nobody else can", async () => {
    const d = await installed();
    const put = (name: string) => errorOf(d, "insert into storage.objects (bucket_id, name) values ('kitchen-photos', $1)", [name]);
    await as(d, "authenticated", ADMIN, async () => {
      assert.equal(await put("hawker-foods/a.jpg"), "no error");
      assert.equal(await put("hawker-foods/b.WEBP"), "no error");
      assert.match(await put("hawker-foods/sub/c.jpg"), /row-level security/);
      assert.match(await put("hawker-foods/d.gif"), /row-level security/);
      assert.match(await put("hawker-foods-x/e.jpg"), /row-level security/);
    });
    await as(d, "authenticated", CUSTOMER, async () => {
      assert.match(await put("hawker-foods/f.jpg"), /row-level security/);
    });
    await as(d, "anon", null, async () => {
      assert.match(await put("hawker-foods/g.jpg"), /row-level security/);
    });
  });
});

describe("hawker admin: live test and rollback", () => {
  it("the live test passes and keeps nothing", async () => {
    const d = await installed();
    const before = await count(d, "select * from public.hawker_centres");
    const r = await runScript(d, LIVE_TEST);
    assert.match(r.error ?? "", /^TEST OK, rolled back/);
    assert.equal(await count(d, "select * from public.hawker_centres"), before);
    assert.equal(await count(d, "select * from public.hawker_waitlist"), 1);
  });

  it("the live test refuses before the install", async () => {
    const d = await withSchema();
    const r = await runScript(d, LIVE_TEST);
    assert.match(r.error ?? "", /REFUSED: run docs\/supabase-hawker-admin\.sql first/);
  });

  it("rollback removes exactly the admin policies, keeps the data, and customers see the same", async () => {
    const d = await installed();
    const anonBefore = await customerView(d, "anon", null);
    const r = await runScript(d, ROLLBACK);
    assert.equal(r.error, null);
    assert.equal(r.result, "HAWKER ADMIN ROLLED BACK");
    assert.equal(await count(d, "select * from pg_policy where polname like 'Admins %'"), 0);
    assert.equal(await count(d, "select * from pg_policy where polname = 'Anyone can view kitchen photos'"), 1);
    assert.equal(await count(d, "select * from public.hawker_centres"), 2);
    assert.deepEqual(await customerView(d, "anon", null), anonBefore);
    const again = await runScript(d, ROLLBACK);
    assert.equal(again.error, null);
  });
});
