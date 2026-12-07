-- Kopi Kaki, Part 1: Hawker browse-only tables (NEW tables only, nothing existing is touched)
-- Safe to run: every statement is "create ... if not exists" / new names. Rollback file provided.
begin;

-- 1. Feature switch (off by default, so the live app does not change)
create table if not exists public.app_feature_flags (
  key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.app_feature_flags (key, enabled) values ('hawker', false)
  on conflict (key) do nothing;

-- 2. Hawker centres
create table if not exists public.hawker_centres (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  postal_code text,
  lat double precision not null,
  lng double precision not null,
  centre_type text not null default 'nea'
    check (centre_type in ('nea','town_council','operator','food_court')),
  opening_hours jsonb,                      -- e.g. {"mon":["06:00","22:00"], ...}
  delivery_limit_m integer not null default 1000
    check (delivery_limit_m between 200 and 2000),
  cooked_food_stalls integer,               -- NEA count of cooked food stalls (for sorting)
  is_live boolean not null default false,   -- only live centres are shown to customers
  source text,                              -- e.g. 'NEA data.gov.sg Nov 2025' or 'manual'
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hawker_centres_name_uq on public.hawker_centres (lower(name));

-- 3. Master list of foods shown as pictures (chicken rice, nasi lemak, ...)
create table if not exists public.hawker_foods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  image_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists hawker_foods_name_uq on public.hawker_foods (lower(name));

-- 4. Stalls inside a centre
create table if not exists public.hawker_stalls (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.hawker_centres(id) on delete cascade,
  name text not null,
  unit_no text,                             -- e.g. "#01-23"
  opening_hours jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hawker_stalls_centre_idx on public.hawker_stalls (centre_id);

-- 5. Items with prices, per stall
create table if not exists public.hawker_stall_items (
  id uuid primary key default gen_random_uuid(),
  stall_id uuid not null references public.hawker_stalls(id) on delete cascade,
  food_id uuid references public.hawker_foods(id) on delete set null,
  name text not null,                       -- e.g. "Roasted chicken rice (small)"
  price_cents integer check (price_cents is null or price_cents >= 0),
  price_type text not null default 'listed' check (price_type in ('listed','estimate')),
  price_checked_on date,                    -- when someone last confirmed the price
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hawker_items_stall_idx on public.hawker_stall_items (stall_id);
create index if not exists hawker_items_food_idx on public.hawker_stall_items (food_id);

-- 6. Waitlist for areas that are not live yet
create table if not exists public.hawker_waitlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  postal_code text not null,
  note text,
  created_at timestamptz not null default now()
);

-- 7. Row level security: customers can only READ live data. No write policies on purpose:
--    Boss writes through its server side service role (the Boss window must confirm how it writes today).
alter table public.app_feature_flags enable row level security;
alter table public.hawker_centres enable row level security;
alter table public.hawker_foods enable row level security;
alter table public.hawker_stalls enable row level security;
alter table public.hawker_stall_items enable row level security;
alter table public.hawker_waitlist enable row level security;

drop policy if exists flags_read on public.app_feature_flags;
create policy flags_read on public.app_feature_flags for select to anon, authenticated using (true);

drop policy if exists centres_read_live on public.hawker_centres;
create policy centres_read_live on public.hawker_centres for select to anon, authenticated
  using (is_live);

drop policy if exists foods_read_active on public.hawker_foods;
create policy foods_read_active on public.hawker_foods for select to anon, authenticated
  using (is_active);

drop policy if exists stalls_read_live on public.hawker_stalls;
create policy stalls_read_live on public.hawker_stalls for select to anon, authenticated
  using (is_active and exists (select 1 from public.hawker_centres c where c.id = centre_id and c.is_live));

drop policy if exists items_read_live on public.hawker_stall_items;
create policy items_read_live on public.hawker_stall_items for select to anon, authenticated
  using (exists (
    select 1 from public.hawker_stalls s
    join public.hawker_centres c on c.id = s.centre_id
    where s.id = stall_id and s.is_active and c.is_live));

drop policy if exists waitlist_insert on public.hawker_waitlist;
create policy waitlist_insert on public.hawker_waitlist for insert to anon, authenticated
  with check (true);

-- 8. Nearby search. Straight-line distance in metres (the app turns it into walking minutes).
create or replace function public.hawker_centres_near(p_lat double precision, p_lng double precision, p_radius_m integer)
returns table (id uuid, name text, address text, postal_code text, lat double precision, lng double precision,
               opening_hours jsonb, delivery_limit_m integer, straight_m double precision)
language sql stable
as $$
  select * from (
    select c.id, c.name, c.address, c.postal_code, c.lat, c.lng, c.opening_hours, c.delivery_limit_m,
      6371000 * 2 * asin(sqrt(
        power(sin(radians(c.lat - p_lat) / 2), 2) +
        cos(radians(p_lat)) * cos(radians(c.lat)) * power(sin(radians(c.lng - p_lng) / 2), 2)
      )) as straight_m
    from public.hawker_centres c
    where c.is_live
  ) t
  where t.straight_m <= p_radius_m
  order by t.straight_m;
$$;

-- Centres near the customer that have a stall selling a given food
create or replace function public.hawker_centres_for_food(p_food uuid, p_lat double precision, p_lng double precision, p_radius_m integer)
returns table (id uuid, name text, address text, postal_code text, lat double precision, lng double precision,
               opening_hours jsonb, delivery_limit_m integer, straight_m double precision, stall_count bigint)
language sql stable
as $$
  select n.id, n.name, n.address, n.postal_code, n.lat, n.lng, n.opening_hours, n.delivery_limit_m, n.straight_m,
         count(distinct s.id) as stall_count
  from public.hawker_centres_near(p_lat, p_lng, p_radius_m) n
  join public.hawker_stalls s on s.centre_id = n.id and s.is_active
  join public.hawker_stall_items i on i.stall_id = s.id and i.food_id = p_food
  group by n.id, n.name, n.address, n.postal_code, n.lat, n.lng, n.opening_hours, n.delivery_limit_m, n.straight_m
  order by n.straight_m;
$$;

-- Foods that are sold at least once in a live centre near the customer
create or replace function public.hawker_foods_near(p_lat double precision, p_lng double precision, p_radius_m integer)
returns table (id uuid, name text, image_url text, sort_order integer)
language sql stable
as $$
  select distinct f.id, f.name, f.image_url, f.sort_order
  from public.hawker_centres_near(p_lat, p_lng, p_radius_m) n
  join public.hawker_stalls s on s.centre_id = n.id and s.is_active
  join public.hawker_stall_items i on i.stall_id = s.id
  join public.hawker_foods f on f.id = i.food_id and f.is_active
  order by f.sort_order, f.name;
$$;

grant execute on function public.hawker_centres_near(double precision, double precision, integer) to anon, authenticated;
grant execute on function public.hawker_centres_for_food(uuid, double precision, double precision, integer) to anon, authenticated;
grant execute on function public.hawker_foods_near(double precision, double precision, integer) to anon, authenticated;

-- 9. Explicit grants (Supabase usually adds these by default; stated here so it is clear who can do what)
grant select on public.app_feature_flags, public.hawker_centres, public.hawker_foods,
  public.hawker_stalls, public.hawker_stall_items to anon, authenticated;
grant insert on public.hawker_waitlist to anon, authenticated;

commit;
