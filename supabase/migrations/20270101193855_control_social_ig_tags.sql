-- Control only. NULL keeps legacy delivery; [] means explicit confirmation of no IG tags.
-- No data backfill, no new user privileges, retain existing RLS. All writes/claims under
-- the original draft -> variants -> queue locks and existing private review gate.
create function public.social_ig_tags_valid_v2(p_tags jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
 if p_tags is null or jsonb_typeof(p_tags) is distinct from 'array' then return false; end if;
 if jsonb_array_length(p_tags)>3 then return false; end if;
 if exists(select from jsonb_array_elements(p_tags) t(value) where jsonb_typeof(value) is distinct from 'string' or (value#>>'{}') !~ '^[a-z0-9_][a-z0-9._]{0,29}$' or (value#>>'{}') ~ '[.]$|[.][.]') then return false;end if;
 return (select count(distinct value)=count(*) from jsonb_array_elements(p_tags) t(value));
end $$;
set local lock_timeout='3s';
alter table public.social_schedule_v1 add column ig_user_tags jsonb;
alter table public.social_schedule_v1 add constraint social_schedule_ig_tags_valid_v2 check(ig_user_tags is null or public.social_ig_tags_valid_v2(ig_user_tags));

create function public.social_schedule_set_core_v2(p_variant uuid,p_admin uuid,p_due timestamptz,p_expected timestamptz,p_snapshot jsonb,p_source jsonb,p_digest text,p_cancel boolean,p_rights boolean,p_tags jsonb)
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
 -- Legacy clients may cancel, but cannot silently erase previously consented tags.
 if p_tags is null and q.ig_user_tags is not null then return false;end if;
 if p_tags is not null and (not public.social_ig_tags_valid_v2(p_tags) or v.platform<>'instagram' or v.format not in ('story','story_video','carousel')) then return false;end if;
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
 insert into public.social_schedule_v1(variant_id,admin_id,due_at,snapshot,source_snapshot,private_digest,state,ig_user_tags)
 values(p_variant,p_admin,p_due,p_snapshot,p_source,p_digest,'queued',p_tags)
 on conflict (variant_id) do update set admin_id=p_admin,due_at=p_due,snapshot=p_snapshot,source_snapshot=p_source,private_digest=p_digest,ig_user_tags=p_tags,state='queued',claimed_at=null,created_at=now();
 update public.social_variants set status='scheduled',scheduled_at=p_due,error=null,updated_at=clock_timestamp() where id=p_variant;
 return true;
end $$;

create function public.social_schedule_claim_core_v2(p_variant uuid,p_allow_tags boolean) returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.social_variants; d public.social_drafts; q public.social_schedule_v1; deck public.social_private_decks; did uuid; reason text;
begin
 select draft_id into did from public.social_variants where id=p_variant;
 select * into d from public.social_drafts where id=did for update;
 if not found then return null;end if;
 perform 1 from public.social_variants where draft_id=did order by id for update;
 select * into v from public.social_variants where id=p_variant;
 select * into q from public.social_schedule_v1 where variant_id=p_variant for update;
 if not found or q.state<>'queued' or q.due_at>now() then return null;end if;
 -- Rollback/old workers must never claim a tag-consented row (even []); leave it queued.
 if q.ig_user_tags is not null and p_allow_tags is distinct from true then return null;end if;
 if q.ig_user_tags is not null and (not public.social_ig_tags_valid_v2(q.ig_user_tags) or v.platform<>'instagram' or v.format not in ('story','story_video','carousel')) then reason:='Tag incompatibili con il canale: verifica.';
 elsif q.due_at<now()-interval '15 minutes' then reason:='Orario superato: verifica e riprogramma.';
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
   jsonb_build_object('draftId',did,'variantId',p_variant,'digest',q.private_digest,'manifest',deck.manifest,'caption',coalesce(v.caption,''),'platform',v.platform) else null end) || case when p_allow_tags then jsonb_build_object('igUserTags',q.ig_user_tags) else '{}'::jsonb end;
end $$;

create function public.social_schedule_due_core_v2(p_allow_tags boolean) returns table(variant_id uuid) language sql stable security invoker set search_path='' as $$
 select q.variant_id from public.social_schedule_v1 q
 join public.social_variants v on v.id=q.variant_id join public.social_drafts d on d.id=v.draft_id
 where q.state='queued' and q.due_at<=now() and (p_allow_tags is true or q.ig_user_tags is null) and (
 q.due_at<now()-interval '15 minutes' or q.private_digest is null or v.asset_meta->>'atlasReview' is distinct from 'true'
 or not exists(select from public.pills p where p.id::text=d.source_id and p.status in ('scheduled','draft')
 and jsonb_build_array(p.title,p.content,p.image_url,p.source_attribution)=q.source_snapshot))
 order by q.due_at,q.variant_id limit 20
$$;

-- Legacy signatures remain callable. Explicit v2 tag list is the sole additional intent.
create or replace function public.social_schedule_set_v1(p_variant uuid,p_admin uuid,p_due timestamptz,p_expected timestamptz,p_snapshot jsonb,p_source jsonb,p_digest text,p_cancel boolean,p_rights boolean)
returns boolean language sql security invoker set search_path='' as $$
 select public.social_schedule_set_core_v2(p_variant,p_admin,p_due,p_expected,p_snapshot,p_source,p_digest,p_cancel,p_rights,null)
$$;
create function public.social_schedule_set_v2(p_variant uuid,p_admin uuid,p_due timestamptz,p_expected timestamptz,p_snapshot jsonb,p_source jsonb,p_digest text,p_cancel boolean,p_rights boolean,p_tags jsonb)
returns boolean language sql security invoker set search_path='' as $$
 select public.social_schedule_set_core_v2(p_variant,p_admin,p_due,p_expected,p_snapshot,p_source,p_digest,p_cancel,p_rights,p_tags)
$$;
create or replace function public.social_schedule_claim_v1(p_variant uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select public.social_schedule_claim_core_v2(p_variant,false)
$$;
create function public.social_schedule_claim_v2(p_variant uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select public.social_schedule_claim_core_v2(p_variant,true)
$$;
create or replace function public.social_schedule_due_v1()
returns table(variant_id uuid) language sql stable security invoker set search_path='' as $$
 select * from public.social_schedule_due_core_v2(false)
$$;
create function public.social_schedule_due_v2()
returns table(variant_id uuid) language sql stable security invoker set search_path='' as $$
 select * from public.social_schedule_due_core_v2(true)
$$;

revoke all on function public.social_ig_tags_valid_v2(jsonb),public.social_schedule_set_core_v2(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean,jsonb),public.social_schedule_claim_core_v2(uuid,boolean),public.social_schedule_due_core_v2(boolean),public.social_schedule_set_v1(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean),public.social_schedule_set_v2(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean,jsonb),public.social_schedule_claim_v1(uuid),public.social_schedule_claim_v2(uuid),public.social_schedule_due_v1(),public.social_schedule_due_v2() from public,anon,authenticated;
grant execute on function public.social_ig_tags_valid_v2(jsonb),public.social_schedule_set_core_v2(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean,jsonb),public.social_schedule_claim_core_v2(uuid,boolean),public.social_schedule_due_core_v2(boolean),public.social_schedule_set_v1(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean),public.social_schedule_set_v2(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb,text,boolean,boolean,jsonb),public.social_schedule_claim_v1(uuid),public.social_schedule_claim_v2(uuid),public.social_schedule_due_v1(),public.social_schedule_due_v2() to service_role;

-- Even a rolled-back direct /publish client must not bypass a prior tag-consented
-- queue by taking an asset_ready variant after cancellation. Only the atomic
-- scheduled claim (which marks this queue claimed first) can start delivery.
create function public.social_schedule_ig_tags_guard_v2() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if exists(select from public.social_schedule_v1 q where q.variant_id=old.id and q.ig_user_tags is not null
   and (old.status is distinct from 'scheduled' or q.state is distinct from 'claimed' or old.scheduled_at is distinct from q.due_at))
 then raise exception 'Conferma i tag Instagram nel percorso programmato';end if;
 return new;
end $$;
revoke all on function public.social_schedule_ig_tags_guard_v2() from public,anon,authenticated;
grant execute on function public.social_schedule_ig_tags_guard_v2() to service_role;
create trigger social_schedule_ig_tags_guard_v2 before update of status on public.social_variants
for each row when (old.platform='instagram' and old.status is distinct from new.status and new.status='publishing')
execute function public.social_schedule_ig_tags_guard_v2();
