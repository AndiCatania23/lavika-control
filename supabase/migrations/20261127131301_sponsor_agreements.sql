alter table public.sponsors
  add column legal_name text,
  add column contact_name text,
  add column email text,
  add column phone text,
  add column tax_id text,
  add column billing_address text;

create table public.sponsor_agreements (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id),
  title text not null check (char_length(trim(title)) between 1 and 150),
  amount_cents bigint not null check (amount_cents between 0 and 100000000000),
  coverage text[] not null check (
    cardinality(coverage) between 1 and 5 and
    coverage <@ array['home_card', 'home_logo', 'pills_card', 'pills_logo', 'video_spot']::text[]
  ),
  coverage_notes text,
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  status text not null default 'draft' check (status in ('draft', 'confirmed', 'cancelled')),
  unique (sponsor_id, id)
);

create table public.sponsor_payments (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.sponsor_agreements(id),
  amount_cents bigint not null check (amount_cents between 1 and 100000000000),
  due_on date,
  paid_on date,
  note text,
  check (due_on is not null or paid_on is not null)
);
create index sponsor_payments_agreement on public.sponsor_payments (agreement_id);

alter table public.sponsor_placements
  add column agreement_id uuid,
  add constraint sponsor_placement_agreement foreign key (sponsor_id, agreement_id)
    references public.sponsor_agreements (sponsor_id, id);
create index sponsor_placements_agreement on public.sponsor_placements (agreement_id) where agreement_id is not null;

alter table public.sponsor_agreements enable row level security;
alter table public.sponsor_payments enable row level security;
revoke all on public.sponsor_agreements, public.sponsor_payments from public, anon, authenticated;
grant select, insert, update, delete on public.sponsor_agreements, public.sponsor_payments to service_role;

create function public.check_sponsor_payment() returns trigger
language plpgsql set search_path = '' as $$
declare
  agreed bigint;
  agreement_status text;
  allocated numeric;
begin
  if tg_op = 'UPDATE' and new.agreement_id <> old.agreement_id then
    raise exception using errcode = '23514', message = 'sponsor_payment_agreement_immutable';
  end if;
  -- Serialize edits against other payments and changes to the same agreement.
  select amount_cents, status into agreed, agreement_status
    from public.sponsor_agreements where id = new.agreement_id for update;
  if not found then
    raise exception using errcode = '23503', message = 'sponsor_agreement_missing';
  end if;
  if (new.paid_on is not null and agreement_status <> 'confirmed') or agreement_status = 'cancelled' then
    raise exception using errcode = '23514', message = 'sponsor_payment_status';
  end if;
  select coalesce(sum(amount_cents), 0) into allocated
    from public.sponsor_payments where agreement_id = new.agreement_id and id <> new.id;
  if allocated + new.amount_cents > agreed then
    raise exception using errcode = '23514', message = 'sponsor_payment_over_agreed';
  end if;
  return new;
end;
$$;
create trigger sponsor_payment_check before insert or update on public.sponsor_payments
  for each row execute function public.check_sponsor_payment();

create function public.check_sponsor_agreement() returns trigger
language plpgsql set search_path = '' as $$
declare
  allocated numeric;
  has_receipts boolean;
begin
  if new.sponsor_id <> old.sponsor_id then
    raise exception using errcode = '23514', message = 'sponsor_agreement_sponsor_immutable';
  end if;
  select coalesce(sum(amount_cents), 0), coalesce(bool_or(paid_on is not null), false)
    into allocated, has_receipts from public.sponsor_payments where agreement_id = old.id;
  if new.amount_cents < allocated then
    raise exception using errcode = '23514', message = 'sponsor_payment_over_agreed';
  end if;
  if has_receipts and new.status <> 'confirmed' then
    raise exception using errcode = '23514', message = 'sponsor_agreement_has_receipts';
  end if;
  return new;
end;
$$;
create trigger sponsor_agreement_check before update on public.sponsor_agreements
  for each row execute function public.check_sponsor_agreement();

create function public.sponsor_revenue_summary() returns jsonb
language sql stable set search_path = '' as $$
  with confirmed as (
    select id, sponsor_id, title, amount_cents
    from public.sponsor_agreements where status = 'confirmed'
  ), receipts as (
    select p.agreement_id, sum(p.amount_cents) as collected
    from public.sponsor_payments p join confirmed a on a.id = p.agreement_id
    where p.paid_on is not null group by p.agreement_id
  ), rollup as (
    select a.sponsor_id, s.name, sum(a.amount_cents) as agreed_cents,
      sum(coalesce(r.collected, 0)) as collected_cents,
      sum(a.amount_cents - coalesce(r.collected, 0)) as outstanding_cents
    from confirmed a join public.sponsors s on s.id = a.sponsor_id
    left join receipts r on r.agreement_id = a.id
    group by a.sponsor_id, s.name
  ), upcoming as (
    select p.id, s.name as sponsor_name, a.title as agreement_title, p.amount_cents, p.due_on
    from public.sponsor_payments p join confirmed a on a.id = p.agreement_id
    join public.sponsors s on s.id = a.sponsor_id
    where p.paid_on is null and p.due_on is not null
    order by p.due_on, p.id limit 30
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object('agreed_cents', coalesce(sum(agreed_cents), 0),
       'collected_cents', coalesce(sum(collected_cents), 0),
       'outstanding_cents', coalesce(sum(outstanding_cents), 0)) from rollup),
    'bySponsor', coalesce((select jsonb_agg(to_jsonb(r) order by r.name, r.sponsor_id) from rollup r), '[]'::jsonb),
    'upcoming', coalesce((select jsonb_agg(to_jsonb(u) order by u.due_on, u.id) from upcoming u), '[]'::jsonb)
  );
$$;

revoke execute on function public.check_sponsor_payment() from public, anon, authenticated;
revoke execute on function public.check_sponsor_agreement() from public, anon, authenticated;
revoke execute on function public.sponsor_revenue_summary() from public, anon, authenticated;
grant execute on function public.sponsor_revenue_summary() to service_role;
