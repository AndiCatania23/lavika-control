create table public.sponsors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 100),
  website_url text,
  logo_url text,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.sponsor_assets (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  kind text not null check (kind in ('graphic', 'spot')),
  url text not null,
  created_at timestamptz not null default now(),
  unique (sponsor_id, id, kind)
);

create table public.sponsor_placements (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id) on delete cascade,
  asset_id uuid,
  surface text not null check (surface in ('home', 'pills', 'video')),
  mode text not null check (mode in ('card', 'logo', 'preroll')),
  asset_kind text generated always as (
    case mode when 'card' then 'graphic' when 'preroll' then 'spot' end
  ) stored,
  format_ids text[] not null default '{}',
  starts_at timestamptz,
  ends_at timestamptz,
  enabled boolean not null default false,
  priority integer not null default 0 check (priority between 0 and 1000),
  created_at timestamptz not null default now(),
  constraint sponsor_placement_asset foreign key (sponsor_id, asset_id, asset_kind) references public.sponsor_assets(sponsor_id, id, kind),
  check ((surface = 'video' and mode = 'preroll' and asset_id is not null)
    or (surface in ('home', 'pills') and mode = 'card' and asset_id is not null)
    or (surface in ('home', 'pills') and mode = 'logo' and asset_id is null)),
  check (surface = 'video' or cardinality(format_ids) = 0),
  check (starts_at is null or ends_at is null or starts_at < ends_at)
);

create index sponsor_placements_active_surface on public.sponsor_placements (surface, priority desc, id)
  where enabled;
create index sponsor_placements_sponsor on public.sponsor_placements (sponsor_id);
create index sponsor_placements_asset on public.sponsor_placements (asset_id) where asset_id is not null;

alter table public.sponsors enable row level security;
alter table public.sponsor_assets enable row level security;
alter table public.sponsor_placements enable row level security;

revoke all on public.sponsors, public.sponsor_assets, public.sponsor_placements from public, anon, authenticated;
grant select, insert, update, delete on public.sponsors, public.sponsor_assets, public.sponsor_placements to service_role;
