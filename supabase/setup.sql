-- One-time setup for a NEW Supabase project. Paste this whole file's contents into Supabase > SQL Editor and click Run.
-- (Safe to run again.)

-- Category and subcategory changes
create table if not exists public.item_categories (
  item_id      text primary key,
  category     text not null,
  subcategory  text,
  updated_at   timestamptz not null default now()
);
alter table public.item_categories add column if not exists subcategory text;
alter table public.item_categories drop constraint if exists item_categories_category_check;
alter table public.item_categories add constraint item_categories_category_check
  check (category in ('tops','bottoms','dresses','jumpsuits','outerwear','shoes','bags','accessories','swimwear','other'));
alter table public.item_categories enable row level security;

-- Color changes
create table if not exists public.item_colors (
  item_id     text primary key,
  colors      text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
alter table public.item_colors enable row level security;

-- Brand changes
create table if not exists public.item_brands (
  item_id     text primary key,
  brand       text not null default '' check (char_length(brand) <= 60),
  updated_at  timestamptz not null default now()
);
alter table public.item_brands enable row level security;

-- Deleted pieces
create table if not exists public.deleted_items (
  item_id     text primary key,
  deleted_at  timestamptz not null default now()
);
alter table public.deleted_items enable row level security;
-- No policies on purpose: only the server (service role key) can read or write these tables.

-- Tag and size changes
create table if not exists public.item_tags (
  item_id     text primary key,
  tags        text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
create table if not exists public.item_sizes (
  item_id     text primary key,
  size        text not null default '' check (size in ('', 'XXS', 'XS', 'S', 'M', 'L', 'XL', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10')),
  updated_at  timestamptz not null default now()
);
-- No policies: only the server (service role key, in /api/tags and /api/sizes) can read or write them.
alter table public.item_tags enable row level security;
alter table public.item_sizes enable row level security;

-- Fabric changes
create table if not exists public.item_fabrics (
  item_id     text primary key,
  fabrics     text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
-- No policies: only the server (service role key, in /api/fabrics) can read or write it.
alter table public.item_fabrics enable row level security;

-- Occasion and mood changes
create table if not exists public.item_occasions (
  item_id     text primary key,
  occasions   text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
create table if not exists public.item_moods (
  item_id     text primary key,
  moods       text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
-- No policies: only the server (service role key, in /api/occasions and /api/moods) can read or write them.
alter table public.item_occasions enable row level security;
alter table public.item_moods enable row level security;

-- If deleting or editing does not sync (403 / "permission denied"), run this once. Newer Supabase projects do not give the service role access to tables made in the SQL editor.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
