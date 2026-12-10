import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

/**
 * docs/supabase-merchant-announcements.sql, its rollback and its live test,
 * run for real in PGlite with the anon / authenticated roles, auth.uid()
 * from request.jwt.claims (as PostgREST sets it), minimal auth.users,
 * profiles (with the sign-up trigger and the role guard) and kitchens
 * tables, and the real user_has_role() from the Partner schema. No rider
 * announcement object exists here: the merchant file must not need one.
 */

const read = (name: string) => readFileSync(new URL(`../../docs/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const INSTALL = read("supabase-merchant-announcements.sql");
const ROLLBACK = read("supabase-merchant-announcements-rollback.sql");
const LIVE_TEST = read("supabase-merchant-announcements-live-test.sql");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1);
const LIVE = id(2); // cook, kitchen live
const HIDDEN = id(3); // cook, kitchen not live
const NO_KITCHEN = id(4); // cook, no kitchen
const APPLICANT = id(5); // customer (not approved)
const BLOCKED = id(6); // cook, blocked, kitchen live
const RIDER = id(7);

const STUBS = `
create role anon; create role authenticated; create role service_role;
create schema auth;
grant usage on schema auth, public to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table auth.users (id uuid primary key, instance_id uuid, aud text, role text, email text,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz);
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'customer', full_name text, phone text, is_active boolean not null default true,
  created_at timestamptz not null default now());
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name) values (new.id, new.raw_user_meta_data ->> 'full_name');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
create function public.protect_profile_privileges() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    new.role := old.role;
    new.is_active := old.is_active;
  end if;
  return new;
end $$;
create trigger before_profile_update before update on public.profiles for each row execute function public.protect_profile_privileges();
create table public.kitchens (id uuid primary key references public.profiles(id) on delete cascade,
  business_name text not null, category text not null default 'home-cook', cuisine_type text not null default 'chinese',
  is_halal boolean not null default false, is_live boolean not null default false, acknowledged_terms_at timestamptz,
  paynow_type text, paynow_value text);
create or replace function public.user_has_role(check_role text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = check_role);
$$;
grant execute on function public.user_has_role(text) to anon, authenticated;
-- Supabase's default: new tables are granted to anon and authenticated.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;

insert into auth.users (id) values ('${ADMIN}'), ('${LIVE}'), ('${HIDDEN}'), ('${NO_KITCHEN}'), ('${APPLICANT}'), ('${BLOCKED}'), ('${RIDER}');
alter table public.profiles disable trigger before_profile_update;
update public.profiles set role = 'admin', full_name = 'HQ', created_at = '2026-01-01' where id = '${ADMIN}';
update public.profiles set role = 'cook' where id in ('${LIVE}', '${HIDDEN}', '${NO_KITCHEN}', '${BLOCKED}');
update public.profiles set is_active = false where id = '${BLOCKED}';
update public.profiles set role = 'rider' where id = '${RIDER}';
alter table public.profiles enable trigger before_profile_update;
insert into public.kitchens (id, business_name, is_live) values
  ('${LIVE}', 'Live Shop', true), ('${HIDDEN}', 'Hidden Shop', false), ('${BLOCKED}', 'Blocked Shop', true);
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
  assert.equal(r.result, "MERCHANT ANNOUNCEMENTS INSTALLED");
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
    `select (select count(*)::int from pg_class where relname like 'merchant_announcement%')
          + (select count(*)::int from pg_proc where proname like '%merchant_announcement%') as n`,
  );

/** Seeds, as postgres: published All, Live and Not-live, and a draft All. */
async function seed(d: PGlite) {
  const ins = async (title: string, audience: string) =>
    (
      await d.query<{ id: string }>(
        "insert into public.merchant_announcements (title, body, whatsapp_message, audience) values ($1, 'b', '{LINK}', $2) returning id",
        [title, audience],
      )
    ).rows[0].id;
  const all = await ins("All", "all");
  const live = await ins("Live", "live");
  const notLive = await ins("NotLive", "not_live");
  const draft = await ins("Draft", "all");
  await d.query("update public.merchant_announcements set status = 'published' where id = any($1)", [[all, live, notLive]]);
  return { all, live, notLive, draft };
}

describe("merchant announcements: install", () => {
  it("installs, ends with MERCHANT ANNOUNCEMENTS INSTALLED, and is safe to re-run", async () => {
    const d = await installed();
    const again = await runScript(d, INSTALL);
    assert.equal(again.error, null);
    assert.equal(again.result, "MERCHANT ANNOUNCEMENTS INSTALLED");
  });

  it("needs nothing of the rider announcements", () => {
    assert.doesNotMatch(INSTALL.replace(/--.*$/gm, ""), /rider/i);
    assert.doesNotMatch(LIVE_TEST.replace(/--.*$/gm, ""), /rider/i);
  });

  it("revokes Supabase's default grants: anon nothing, authenticated only what is needed", async () => {
    const d = await installed();
    const { rows } = await d.query<{ grantee: string; table_name: string; privs: string }>(
      `select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) privs
       from information_schema.role_table_grants
       where table_name like 'merchant_announcement%' and grantee in ('anon', 'authenticated', 'PUBLIC')
       group by 1, 2 order by 1, 2`,
    );
    assert.deepEqual(rows, [
      { grantee: "authenticated", table_name: "merchant_announcement_dismissals", privs: "SELECT" },
      { grantee: "authenticated", table_name: "merchant_announcement_sends", privs: "DELETE,INSERT,SELECT" },
      { grantee: "authenticated", table_name: "merchant_announcements", privs: "INSERT,SELECT,UPDATE" },
    ]);
    const fn = await d.query<{ anon: boolean; auth: boolean }>(
      `select has_function_privilege('anon', 'public.dismiss_merchant_announcement(uuid)', 'execute') anon,
              has_function_privilege('authenticated', 'public.dismiss_merchant_announcement(uuid)', 'execute') auth`,
    );
    assert.deepEqual(fn.rows[0], { anon: false, auth: true });
  });

  it("stops with 'Nothing was changed' when kitchens is missing", async () => {
    const d = await bare();
    await d.exec("drop table public.kitchens");
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /missing public\.kitchens.*Nothing was changed/);
    assert.equal((await objects(d)).rows[0].n, 0);
  });

  it("stops when kitchens.is_live is not boolean", async () => {
    const d = await bare();
    await d.exec("alter table public.kitchens alter column is_live drop default, alter column is_live type text using is_live::text");
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /kitchens\.is_live \(boolean\).*Nothing was changed/);
  });

  it("stops when a different merchant_announcements table already exists", async () => {
    const d = await bare();
    await d.exec("create table public.merchant_announcements (id uuid primary key, title text)");
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /already exists and is not the table this file makes.*Nothing was changed/);
    assert.equal((await d.query("select 1 from pg_proc where proname = 'dismiss_merchant_announcement'")).rows.length, 0);
  });

  it("stops when a function was changed by hand", async () => {
    const d = await installed();
    await d.exec(`create or replace function public.merchant_announcement_is_for_me(p_audience text)
      returns boolean language sql stable security definer set search_path = '' as $$ select true $$;`);
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /merchant_announcement_is_for_me.*not this file's version.*Nothing was changed/);
  });

  it("stops when someone added a policy of their own", async () => {
    const d = await installed();
    await d.exec(`create policy "Everyone reads" on public.merchant_announcements for select to authenticated using (true)`);
    const r = await runScript(d, INSTALL);
    assert.match(r.error ?? "", /policies this file did not make \(Everyone reads\).*Nothing was changed/);
  });
});

describe("merchant announcements: rollback", () => {
  it("removes every object the install made and nothing else; safe to run twice", async () => {
    const d = await installed();
    await seed(d);
    const r = await runScript(d, ROLLBACK);
    assert.equal(r.error, null);
    assert.equal(r.result, "MERCHANT ANNOUNCEMENTS REMOVED");
    assert.equal((await objects(d)).rows[0].n, 0);
    assert.equal((await d.query("select 1 from public.kitchens")).rows.length, 3);
    assert.equal((await d.query("select 1 from public.profiles")).rows.length, 7);
    const again = await runScript(d, ROLLBACK);
    assert.equal(again.result, "MERCHANT ANNOUNCEMENTS REMOVED");
    // And it can be installed again afterwards.
    assert.equal((await runScript(d, INSTALL)).result, "MERCHANT ANNOUNCEMENTS INSTALLED");
  });
});

describe("merchant announcements: live test", () => {
  it("refuses before the install", async () => {
    const d = await bare();
    assert.match((await runScript(d, LIVE_TEST)).error ?? "", /REFUSED: run docs\/supabase-merchant-announcements\.sql first/);
  });

  it("ends with TEST OK, rolled back, and keeps nothing", async () => {
    const d = await installed();
    const snap = () =>
      d.query(
        `select (select count(*)::int from public.merchant_announcements) a, (select count(*)::int from public.merchant_announcement_dismissals) k,
                (select count(*)::int from public.merchant_announcement_sends) s, (select count(*)::int from auth.users) u,
                (select md5(string_agg(p::text, '|' order by p.id)) from public.profiles p) p,
                (select md5(string_agg(k::text, '|' order by k.id)) from public.kitchens k) kk`,
      );
    const before = (await snap()).rows;
    const r = await runScript(d, LIVE_TEST);
    assert.match(r.error ?? "", /^TEST OK, rolled back: /);
    assert.deepEqual((await snap()).rows, before);
  });

  it("refuses with no admin profile", async () => {
    const d = await installed();
    await d.exec(`alter table public.profiles disable trigger before_profile_update;
      update public.profiles set role = 'customer' where id = '${ADMIN}';`);
    assert.match((await runScript(d, LIVE_TEST)).error ?? "", /FAIL setup: no admin profile/);
  });
});

describe("merchant announcements: who sees what", () => {
  it("audience targeting: each merchant sees exactly the published announcements meant for them", async () => {
    const d = await installed();
    await seed(d);
    const seen = async (uid: string) =>
      as(d, "authenticated", uid, async () =>
        (await d.query<{ title: string }>("select title from public.merchant_announcements order by title")).rows.map((r) => r.title),
      );
    assert.deepEqual(await seen(LIVE), ["All", "Live"]);
    assert.deepEqual(await seen(HIDDEN), ["All", "NotLive"]);
    assert.deepEqual(await seen(NO_KITCHEN), ["All", "NotLive"]); // no kitchen yet = not live
    assert.deepEqual(await seen(APPLICANT), []); // not approved
    assert.deepEqual(await seen(BLOCKED), []); // blocked
    assert.deepEqual(await seen(RIDER), []);
    assert.deepEqual(await seen(ADMIN), ["All", "Draft", "Live", "NotLive"]);
  });

  it("going live moves a merchant from the not-live audience to the live one", async () => {
    const d = await installed();
    await seed(d);
    await d.exec(`update public.kitchens set is_live = true where id = '${HIDDEN}'`);
    const titles = await as(d, "authenticated", HIDDEN, async () =>
      (await d.query<{ title: string }>("select title from public.merchant_announcements order by title")).rows.map((r) => r.title),
    );
    assert.deepEqual(titles, ["All", "Live"]);
  });

  it("dismissing: once, only when meant for the merchant, returns the first time, and stays readable", async () => {
    const d = await installed();
    const a = await seed(d);
    const dismiss = (uid: string, ann: string) =>
      as(d, "authenticated", uid, async () => {
        const t1 = (await d.query<{ t: string }>("select public.dismiss_merchant_announcement($1)::text t", [ann])).rows[0].t;
        const t2 = (await d.query<{ t: string }>("select public.dismiss_merchant_announcement($1)::text t", [ann])).rows[0].t;
        const n = (await d.query<{ n: number }>("select count(*)::int n from public.merchant_announcement_dismissals")).rows[0].n;
        const stillThere = (await d.query("select 1 from public.merchant_announcements where id = $1", [ann])).rows.length;
        return { same: t1 === t2, n, stillThere };
      });
    assert.deepEqual(await dismiss(LIVE, a.all), { same: true, n: 1, stillThere: 1 });
    assert.deepEqual(await dismiss(NO_KITCHEN, a.notLive), { same: true, n: 1, stillThere: 1 });
    const refused = "This announcement isn't available to you.";
    assert.match(await errorOf(dismiss(LIVE, a.notLive)), new RegExp(refused));
    assert.match(await errorOf(dismiss(HIDDEN, a.live)), new RegExp(refused));
    assert.match(await errorOf(dismiss(LIVE, a.draft)), new RegExp(refused));
    assert.match(await errorOf(dismiss(LIVE, id(999))), new RegExp(refused));
    for (const uid of [APPLICANT, BLOCKED, RIDER, ADMIN]) {
      assert.match(await errorOf(dismiss(uid, a.all)), /Only merchants can dismiss/, uid);
    }
    assert.match(await errorOf(as(d, "anon", null, () => d.query("select public.dismiss_merchant_announcement($1)", [a.all]))), /permission denied/);
  });

  it("merchants read only their own dismissals, and can't change or delete them", async () => {
    const d = await installed();
    const a = await seed(d);
    await d.query("insert into public.merchant_announcement_dismissals (announcement_id, merchant_id) values ($1, $2), ($1, $3)", [a.all, LIVE, HIDDEN]);
    const mine = await as(d, "authenticated", LIVE, async () =>
      (await d.query<{ merchant_id: string }>("select merchant_id from public.merchant_announcement_dismissals")).rows.map((r) => r.merchant_id),
    );
    assert.deepEqual(mine, [LIVE]);
    for (const sql of [
      "update public.merchant_announcement_dismissals set dismissed_at = now()",
      "delete from public.merchant_announcement_dismissals",
      `insert into public.merchant_announcement_dismissals (announcement_id, merchant_id) values ('${a.live}', '${LIVE}')`,
    ]) {
      assert.match(await errorOf(as(d, "authenticated", LIVE, () => d.query(sql))), /permission denied/, sql);
    }
    const all = await as(d, "authenticated", ADMIN, async () => (await d.query("select 1 from public.merchant_announcement_dismissals")).rows.length);
    assert.equal(all, 2);
  });

  it("only a draft can be edited; publishing stamps the time; status only moves forward", async () => {
    const d = await installed();
    const a = await seed(d);
    await as(d, "authenticated", ADMIN, async () => {
      await d.query("update public.merchant_announcements set body = 'new body', audience = 'live' where id = $1", [a.draft]);
    });
    assert.match(
      await errorOf(as(d, "authenticated", ADMIN, () => d.query("update public.merchant_announcements set audience = 'live' where id = $1", [a.all]))),
      /Only a draft can be edited/,
    );
    assert.match(
      await errorOf(as(d, "authenticated", ADMIN, () => d.query("update public.merchant_announcements set status = 'draft' where id = $1", [a.all]))),
      /can't go from published to draft/,
    );
    const stamped = await d.query<{ ok: boolean }>("select published_at is not null ok from public.merchant_announcements where id = $1", [a.all]);
    assert.equal(stamped.rows[0].ok, true);
  });

  it("the WhatsApp message must hold exactly one {LINK} and no other web address", async () => {
    const d = await installed();
    for (const msg of ["no link", "{LINK} {LINK}", "{LINK} https://x.com", "{LINK} www.x.com", "{LINK} wa.me/6589512323"]) {
      assert.match(
        await errorOf(
          as(d, "authenticated", ADMIN, () =>
            d.query("insert into public.merchant_announcements (title, body, whatsapp_message) values ('t', 'b', $1)", [msg]),
          ),
        ),
        /merchant_announcements_whatsapp_check/,
        msg,
      );
    }
    // The contact number as plain digits is not a web address.
    await as(d, "authenticated", ADMIN, () =>
      d.query("insert into public.merchant_announcements (title, body, whatsapp_message) values ('t', 'b', 'WhatsApp 8951 2323 {LINK}')"),
    );
  });

  it("the 15% commission figure can't be saved in the title, text or WhatsApp message", async () => {
    const d = await installed();
    const bad = ["15%", "15 %", "15  %", "15percent", "15 percent", "15 per cent", "Fifteen percent", "FIFTEEN PER CENT", "fifteen%"];
    for (const figure of bad) {
      for (const [title, body, msg] of [
        [`t ${figure}`, "b", "{LINK}"],
        ["t", `Commission is ${figure} later`, "{LINK}"],
        ["t", "b", `{LINK} ${figure}`],
      ]) {
        assert.match(
          await errorOf(
            as(d, "authenticated", ADMIN, () =>
              d.query("insert into public.merchant_announcements (title, body, whatsapp_message) values ($1, $2, $3)", [title, body, msg]),
            ),
          ),
          /merchant_announcements_no_commission_figure_check/,
          `${figure}: ${title} / ${body} / ${msg}`,
        );
      }
    }
    // Other numbers and dates are fine.
    await as(d, "authenticated", ADMIN, () =>
      d.query(
        "insert into public.merchant_announcements (title, body, whatsapp_message) values ('15 Dec testing', 'From 22 Dec 2026. 10% off your first order. Call 8951 2323.', '{LINK}')",
      ),
    );
  });

  it("only the three audiences exist", async () => {
    const d = await installed();
    for (const audience of ["regions", "everyone", ""]) {
      assert.match(
        await errorOf(
          as(d, "authenticated", ADMIN, () =>
            d.query("insert into public.merchant_announcements (title, body, whatsapp_message, audience) values ('t', 'b', '{LINK}', $1)", [audience]),
          ),
        ),
        /merchant_announcements_audience_check/,
        audience,
      );
    }
  });

  it("merchants, applicants and riders can't write announcements or sent ticks; anon can't read anything", async () => {
    const d = await installed();
    const a = await seed(d);
    for (const uid of [LIVE, APPLICANT, RIDER]) {
      assert.match(
        await errorOf(
          as(d, "authenticated", uid, () =>
            d.query("insert into public.merchant_announcements (title, body, whatsapp_message) values ('t', 'b', '{LINK}')"),
          ),
        ),
        /row-level security/,
      );
      assert.match(
        await errorOf(
          as(d, "authenticated", uid, () =>
            d.query("insert into public.merchant_announcement_sends (announcement_id, merchant_id) values ($1, $2)", [a.all, uid]),
          ),
        ),
        /row-level security/,
      );
    }
    for (const t of ["merchant_announcements", "merchant_announcement_dismissals", "merchant_announcement_sends"]) {
      assert.match(await errorOf(as(d, "anon", null, () => d.query(`select 1 from public.${t}`))), /permission denied/, t);
    }
  });

  it("HQ ticks sent only on a published announcement", async () => {
    const d = await installed();
    const a = await seed(d);
    await as(d, "authenticated", ADMIN, () =>
      d.query("insert into public.merchant_announcement_sends (announcement_id, merchant_id) values ($1, $2)", [a.all, LIVE]),
    );
    assert.match(
      await errorOf(
        as(d, "authenticated", ADMIN, () =>
          d.query("insert into public.merchant_announcement_sends (announcement_id, merchant_id) values ($1, $2)", [a.draft, LIVE]),
        ),
      ),
      /row-level security/,
    );
  });

  it("deleting a merchant's profile removes their dismissals instead of blocking the delete", async () => {
    const d = await installed();
    const a = await seed(d);
    await d.query("insert into public.merchant_announcement_dismissals (announcement_id, merchant_id) values ($1, $2)", [a.all, NO_KITCHEN]);
    await d.query("delete from auth.users where id = $1", [NO_KITCHEN]);
    assert.equal((await d.query("select 1 from public.merchant_announcement_dismissals")).rows.length, 0);
  });
});
