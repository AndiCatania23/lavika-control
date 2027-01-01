-- New explicit schedule; pre-existing scheduled rows are never read by the worker.
create table public.social_schedule_v1 (
 variant_id uuid primary key references public.social_variants(id) on delete cascade,
 admin_id uuid,
 consent_ref text,
 check (admin_id is not null or consent_ref is not null),
 due_at timestamptz not null,
 snapshot jsonb not null,
 source_snapshot jsonb,
 private_digest text,
 state text not null check (state in ('queued','claimed','published','uncertain','blocked','cancelled')),
 claimed_at timestamptz,
 created_at timestamptz not null default now()
);
alter table public.social_schedule_v1 enable row level security;
revoke all on public.social_schedule_v1 from public,anon,authenticated;
grant select,insert,update on public.social_schedule_v1 to service_role;
create index social_schedule_v1_due on public.social_schedule_v1(due_at) where state='queued';
create table public.social_schedule_worker_nonce_v1 (id uuid primary key, at timestamptz not null default now());
alter table public.social_schedule_worker_nonce_v1 enable row level security;
revoke all on public.social_schedule_worker_nonce_v1 from public,anon,authenticated;
grant select,insert,delete on public.social_schedule_worker_nonce_v1 to service_role;

create function public.social_schedule_snapshot_v1(v public.social_variants) returns jsonb language sql immutable set search_path='' as $$
 select to_jsonb(v)-array['scheduled_at','status','error','updated_at','published_at','external_post_id','external_post_url']
$$;
create function public.social_schedule_source_v1(p_source text) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_array(title,content,image_url,source_attribution) from public.pills where id::text=p_source
$$;
create function public.social_schedule_set_v1(p_variant uuid,p_admin uuid,p_due timestamptz,p_expected timestamptz,p_snapshot jsonb,p_source jsonb,p_digest text,p_cancel boolean,p_rights boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v public.social_variants; d public.social_drafts; q public.social_schedule_v1; deck public.social_private_decks; did uuid;
begin
 if not exists(select 1 from public.dev_admins where user_id=p_admin) then return false;end if;
 select draft_id into did from public.social_variants where id=p_variant;
 select * into d from public.social_drafts where id=did for update;
 if not found then return false;end if;
 perform 1 from public.social_variants where draft_id=did order by id for update;
 select * into v from public.social_variants where id=p_variant;
 select * into q from public.social_schedule_v1 where variant_id=p_variant for update;
 if v.updated_at is distinct from p_expected or v.status not in ('asset_ready','scheduled') or v.external_post_id is not null or v.published_at is not null
   or (v.status='scheduled' and q.state is distinct from 'queued') or (q.state in ('claimed','published','uncertain')) then return false;end if;
 if p_cancel then
   if q.state is distinct from 'queued' then return false;end if;
   update public.social_schedule_v1 set state='cancelled' where variant_id=p_variant;
   update public.social_variants set status='asset_ready',scheduled_at=null,error=null,updated_at=clock_timestamp() where id=p_variant;
   return true;
 end if;
 if not (p_due > now()+interval '30 seconds' and p_due < now()+interval '180 days')
    or d.status='cancelled' or (d.requires_approval and (d.approved_at is null or d.status<>'approved'))
    or v.platform not in ('instagram','facebook') or v.format not in ('feed_post','story','story_video','carousel')
    or v.caption_needs_review is true or public.social_schedule_snapshot_v1(v) is distinct from p_snapshot
    or p_rights is distinct from true then return false; end if;
 if v.asset_meta->>'recipe'='editorial_private_v1' then
   select * into deck from public.social_private_decks where draft_id=did;
   if not found or d.requires_approval is distinct from true or d.status<>'approved'
      or deck.rights_confirmed is distinct from true or deck.approved_digest is distinct from p_digest
      or p_digest is null or public.private_editorial_digest(did) is distinct from p_digest
      or v.format not in ('carousel','story')
      or coalesce(deck.manifest->>'kind','carousel') is distinct from v.format
      or exists(select 1 from public.social_private_deliveries where variant_id=p_variant) then return false;end if;
   if v.asset_meta->>'atlasReview'='true' then
     if p_source is null or public.social_schedule_source_v1(d.source_id) is distinct from p_source
       or not exists(select 1 from public.pills where id::text=d.source_id and status in ('scheduled','published','draft'))
       then return false;end if;
   end if;
 elsif v.asset_meta->>'atlasReview'='true' or p_digest is not null or p_source is not null
   or (v.format='carousel' and coalesce(cardinality(v.asset_urls),0)<2)
   or (v.format<>'carousel' and nullif(v.asset_url,'') is null) then return false;
 end if;
 insert into public.social_schedule_v1(variant_id,admin_id,due_at,snapshot,source_snapshot,private_digest,state)
 values(p_variant,p_admin,p_due,p_snapshot,p_source,p_digest,'queued')
 on conflict (variant_id) do update set admin_id=p_admin,due_at=p_due,snapshot=p_snapshot,source_snapshot=p_source,private_digest=p_digest,state='queued',claimed_at=null,created_at=now();
 update public.social_variants set status='scheduled',scheduled_at=p_due,error=null,updated_at=clock_timestamp() where id=p_variant;
 return true;
end $$;

create function public.social_schedule_claim_v1(p_variant uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.social_variants; d public.social_drafts; q public.social_schedule_v1; deck public.social_private_decks; did uuid; reason text;
begin
 select draft_id into did from public.social_variants where id=p_variant;
 select * into d from public.social_drafts where id=did for update;
 if not found then return null;end if;
 perform 1 from public.social_variants where draft_id=did order by id for update;
 select * into v from public.social_variants where id=p_variant;
 select * into q from public.social_schedule_v1 where variant_id=p_variant for update;
 if not found or q.state<>'queued' or q.due_at>now() then return null;end if;
 if q.due_at<now()-interval '15 minutes' then reason:='Orario superato: verifica e riprogramma.';
 elsif v.status<>'scheduled' or v.scheduled_at is distinct from q.due_at or public.social_schedule_snapshot_v1(v) is distinct from q.snapshot
   or (q.admin_id is not null and not exists(select 1 from public.dev_admins where user_id=q.admin_id))
   or d.status='cancelled' or (d.requires_approval and (d.approved_at is null or d.status<>'approved')) then reason:='Contenuto o approvazione modificati: verifica.';
 elsif q.private_digest is not null then
   select * into deck from public.social_private_decks where draft_id=did;
   if not found or deck.rights_confirmed is distinct from true or deck.approved_digest is distinct from q.private_digest
     or public.private_editorial_digest(did) is distinct from q.private_digest then reason:='Revisione privata modificata.';
   elsif v.asset_meta->>'atlasReview'='true' then
     if public.social_schedule_source_v1(d.source_id) is distinct from q.source_snapshot
       or not exists(select 1 from public.pills where id::text=d.source_id and status in ('scheduled','draft','published')) then reason:='Pill modificata o ritirata.';
     elsif not exists(select 1 from public.pills where id::text=d.source_id and status='published' and is_published and published_at<=now()) then return null;end if;
   end if;
   if reason is null then
     insert into public.social_private_deliveries(variant_id,draft_id,review_digest,state) values(p_variant,did,q.private_digest,'claimed') on conflict do nothing;
     if not found then reason:='Consegna già presente: riconciliare.';end if;
   end if;
 end if;
 if reason is not null then
   update public.social_schedule_v1 set state='blocked' where variant_id=p_variant;
   if v.status='scheduled' then update public.social_variants set status='asset_ready',scheduled_at=null,error=reason,updated_at=now() where id=p_variant;end if;
   return null;
 end if;
 update public.social_schedule_v1 set state='claimed',claimed_at=now() where variant_id=p_variant;
 update public.social_variants set status='publishing',error=null,updated_at=now() where id=p_variant;
 return jsonb_build_object('variant',to_jsonb(v),'privateClaim',case when q.private_digest is not null then
   jsonb_build_object('draftId',did,'variantId',p_variant,'digest',q.private_digest,'manifest',deck.manifest,'caption',coalesce(v.caption,''),'platform',v.platform) else null end);
end $$;
revoke all on function public.social_schedule_snapshot_v1(public.social_variants),public.social_schedule_source_v1(text),public.social_schedule_set_v1(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean),public.social_schedule_claim_v1(uuid) from public,anon,authenticated;
grant execute on function public.social_schedule_snapshot_v1(public.social_variants),public.social_schedule_source_v1(text),public.social_schedule_set_v1(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean),public.social_schedule_claim_v1(uuid) to service_role;

create function public.social_schedule_guard_delete_v1() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if exists(select from public.social_schedule_v1 where variant_id=old.id and state in ('queued','claimed','uncertain')) then raise exception 'annulla o riconcilia la programmazione';end if;
 return old;
end $$;
create trigger social_schedule_guard_delete_v1 before delete on public.social_variants for each row execute function public.social_schedule_guard_delete_v1();

-- A private manual claim must not steal an explicitly scheduled variant.
create or replace function public.private_editorial_claim(p_variant uuid, p_admin uuid, p_confirm boolean)
returns jsonb language plpgsql set search_path='' as $$
declare v public.social_variants; d public.social_drafts; deck public.social_private_decks; did uuid; begin
 if not coalesce(p_confirm,false) or not exists(select 1 from public.dev_admins where user_id=p_admin) then return null;end if;
 select draft_id into did from public.social_variants where id=p_variant;if did is null then return null;end if;
 select * into strict d from public.social_drafts where id=did for update;
 perform 1 from public.social_variants where draft_id=did order by id for update;
 select * into strict v from public.social_variants where id=p_variant;select * into strict deck from public.social_private_decks where draft_id=did;
 if not d.requires_approval or d.status is distinct from 'approved' or d.approved_at is null or not deck.rights_confirmed or deck.approved_digest is null or public.private_editorial_digest(did) is distinct from deck.approved_digest or v.asset_meta->>'recipe' is distinct from 'editorial_private_v1' or v.asset_meta->>'atlasReview'='true' or v.status<>'asset_ready' or v.platform not in ('instagram','facebook') or v.format<>'carousel' then return null;end if;
 insert into public.social_private_deliveries(variant_id,draft_id,review_digest,state) values(p_variant,did,deck.approved_digest,'claimed') on conflict do nothing;if not found then return null;end if;
 update public.social_variants set status='publishing',error=null,updated_at=now() where id=p_variant;
 return jsonb_build_object('draftId',did,'variantId',p_variant,'digest',deck.approved_digest,'manifest',deck.manifest,'caption',coalesce(v.caption,''),'platform',v.platform);
end $$;

-- Do not starve other content when a Pill has not yet been published.
create function public.social_schedule_due_v1() returns table(variant_id uuid) language sql stable security invoker set search_path='' as $$
 select q.variant_id from public.social_schedule_v1 q
 join public.social_variants v on v.id=q.variant_id join public.social_drafts d on d.id=v.draft_id
 where q.state='queued' and q.due_at<=now() and (
 q.due_at<now()-interval '15 minutes' or q.private_digest is null or v.asset_meta->>'atlasReview' is distinct from 'true'
 or not exists(select from public.pills p where p.id::text=d.source_id and p.status in ('scheduled','draft')
 and jsonb_build_array(p.title,p.content,p.image_url,p.source_attribution)=q.source_snapshot))
 order by q.due_at,q.variant_id limit 20
$$;
revoke all on function public.social_schedule_due_v1() from public,anon,authenticated;
grant execute on function public.social_schedule_due_v1() to service_role;
