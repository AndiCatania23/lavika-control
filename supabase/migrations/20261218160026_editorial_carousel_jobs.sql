create table public.editorial_carousel_jobs (
  pill_id uuid primary key references public.pills(id) on delete cascade,
  requested_by uuid not null,
  status text not null default 'queued' check(status in ('queued','working','ready','failed')),
  step text not null default 'In coda sul Mac',
  lease uuid,
  started_at timestamptz,
  queued_at timestamptz not null default now(),
  draft_id uuid references public.social_drafts(id) on delete cascade,
  note text,
  check (status <> 'ready' or draft_id is not null)
);
alter table public.editorial_carousel_jobs enable row level security;
revoke all on public.editorial_carousel_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.editorial_carousel_jobs to service_role;

create function public.claim_editorial_carousel() returns setof public.editorial_carousel_jobs
language sql security invoker set search_path = '' as $$
  update public.editorial_carousel_jobs set status='working',step='Scelta delle fotografie',
    started_at=now(),lease=gen_random_uuid()
  where pill_id=(select pill_id from public.editorial_carousel_jobs
    where status='queued' or (status='working' and started_at < now()-interval '25 minutes')
    order by queued_at limit 1 for update skip locked)
  returning *;
$$;

create function public.finish_editorial_carousel(p_id uuid,p_lease uuid,p_source jsonb,p_plan jsonb,p_urls text[])
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  job public.editorial_carousel_jobs;
  src public.pills;
  draft uuid;
  channel text;
begin
  select * into strict job from public.editorial_carousel_jobs
    where pill_id=p_id and lease=p_lease and status='working' for update;
  select * into strict src from public.pills where id=p_id for share;
  if src.title is distinct from (p_source->>'title') or src.content is distinct from (p_source->>'content')
    or src.image_url is distinct from (p_source->>'image_url') or src.status is distinct from (p_source->>'status')
    or src.source_attribution is distinct from (p_source->>'source_attribution') then
    raise exception 'Pill aggiornata durante la preparazione. Riprova.';
  end if;
  if coalesce(cardinality(p_urls),0) not between 2 and 8 or
     cardinality(p_urls) <> jsonb_array_length(p_plan->'slides') then raise exception 'Slide incomplete'; end if;
  insert into public.social_drafts(source_type,source_id,title,status,requires_approval,created_by)
    values ('pill',p_id::text,src.title,'review',true,job.requested_by) returning id into draft;
  foreach channel in array array['instagram','facebook'] loop
    insert into public.social_variants(draft_id,platform,format,caption,asset_url,asset_urls,asset_type,status,caption_needs_review,asset_meta)
      values(draft,channel,'carousel',p_plan->>channel,p_urls[1],p_urls,'image','asset_ready',false,
        jsonb_build_object('recipe','editorial_v1','mime','image/jpeg','width',1080,'height',1350,
        'slides_count',cardinality(p_urls),'editorial',p_plan - 'instagram' - 'facebook'));
  end loop;
  update public.editorial_carousel_jobs set draft_id=draft,status='ready',step='Carosello da approvare',
    note=nullif(p_plan->>'review',''),lease=null where pill_id=p_id;
  return draft;
end $$;

revoke all on function public.claim_editorial_carousel(),public.finish_editorial_carousel(uuid,uuid,jsonb,jsonb,text[]) from public,anon,authenticated;
grant execute on function public.claim_editorial_carousel(),public.finish_editorial_carousel(uuid,uuid,jsonb,jsonb,text[]) to service_role;

create function public.reset_editorial_approval() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.asset_meta->>'recipe' = 'editorial_v1' and
    (old.caption,old.hashtags,old.asset_url,old.asset_urls,old.platform,old.account_id,old.format)
      is distinct from (new.caption,new.hashtags,new.asset_url,new.asset_urls,new.platform,new.account_id,new.format) then
    if old.status in ('publishing','published') then raise exception 'Variante già in pubblicazione'; end if;
    update public.social_drafts set status='review',approved_at=null,approved_by=null,requires_approval=true
    where id=old.draft_id and (approved_at is not null or status in ('approved','scheduled'));
  end if;
  return new;
end $$;
revoke all on function public.reset_editorial_approval() from public,anon,authenticated;
create trigger reset_editorial_approval before update of caption,hashtags,asset_url,asset_urls,platform,account_id,format
on public.social_variants for each row execute function public.reset_editorial_approval();
