create table public.editorial_preferences (
 id uuid primary key default gen_random_uuid(),
 principle text not null check (char_length(btrim(principle)) between 10 and 400),
 active boolean not null default true,
 draft_id uuid references public.social_drafts(id) on delete set null,
 created_at timestamptz not null default now()
);
alter table public.editorial_preferences enable row level security;
revoke all on public.editorial_preferences from public, anon, authenticated;
grant select,insert,update on public.editorial_preferences to service_role;
insert into public.editorial_preferences(principle) values
('Quando un episodio si ripete, valuta se la ricorrenza documentata spiega più della dimensione del singolo episodio. Conserva la misura esatta dove chiarisce la portata del fatto.');
