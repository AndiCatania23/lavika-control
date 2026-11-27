alter table public.sponsor_placements add column home_slot text;
update public.sponsor_placements set home_slot = 'before_replay' where surface = 'home';

-- Older Control sessions can still create placements in the original Home slot.
create function public.default_home_sponsor_slot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.surface = 'home' and new.home_slot is null then
    new.home_slot := 'before_replay';
  elsif new.surface <> 'home' then
    new.home_slot := null;
  end if;
  return new;
end;
$$;
create trigger sponsor_home_slot_default before insert or update on public.sponsor_placements
  for each row execute function public.default_home_sponsor_slot();

alter table public.sponsor_placements
  add constraint sponsor_home_slot_check check (
    (surface <> 'home' and home_slot is null) or
    (surface = 'home' and home_slot is not null and
      (home_slot = 'before_replay' or (home_slot = 'before_stories' and mode = 'card')))
  ),
  add constraint sponsor_home_slot_placement_key unique (home_slot, id);

create table public.home_sponsor_slots (
  slot text primary key check (slot in ('before_replay', 'before_stories')),
  strategy text not null default 'fixed' check (strategy in ('fixed', 'rotate')),
  fixed_placement_id uuid,
  check (strategy = 'fixed' or fixed_placement_id is null),
  constraint home_sponsor_slot_pin foreign key (slot, fixed_placement_id)
    references public.sponsor_placements(home_slot, id)
    on delete set null (fixed_placement_id)
);

insert into public.home_sponsor_slots (slot) values ('before_replay'), ('before_stories');

alter table public.home_sponsor_slots enable row level security;
revoke all on public.home_sponsor_slots from public, anon, authenticated;
grant select, insert, update on public.home_sponsor_slots to service_role;
revoke execute on function public.default_home_sponsor_slot() from public, anon, authenticated;
