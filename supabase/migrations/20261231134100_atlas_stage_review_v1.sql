-- ATLAS ingress: invoker privileges only. No new HTTP route, identities or publication jobs.
create function public.atlas_stage_review_v1(p_id uuid,p_kind text,p_source jsonb,p_plan jsonb,p_manifest jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare src public.pills; d uuid; ids uuid[]; card jsonb; ref jsonb; n int; i int:=0;
  channel text; ext text; f text; h int; total bigint:=0; bytes int; digest text; lease uuid;
begin
 if p_id is null or p_kind is null or p_kind not in ('story','carousel') or
    jsonb_typeof(p_source) is distinct from 'object' or jsonb_typeof(p_plan) is distinct from 'object'
    or octet_length(p_plan::text)>60000 then raise exception 'invalid request'; end if;
 perform pg_advisory_xact_lock(hashtext('atlas_stage_review_v1'));
 select * into strict src from public.pills where id=p_id for update;
 if src.status not in ('draft','scheduled','published') or src.status is null
    or src.is_published is distinct from (src.status='published')
    or (src.status='scheduled' and src.scheduled_at is null)
    or (src.status='published' and (src.published_at is null or src.published_at>now()))
    or nullif(trim(src.title),'') is null or nullif(trim(src.content),'') is null
    or nullif(trim(src.image_url),'') is null
    or src.title is distinct from p_source->>'title' or src.content is distinct from p_source->>'content'
    or src.image_url is distinct from p_source->>'image_url' or src.status is distinct from p_source->>'status'
    or src.source_attribution is distinct from p_source->>'source_attribution'
    or src.updated_at is distinct from (p_source->>'updated_at')::timestamptz then raise exception 'source changed'; end if;
 select array_agg(distinct a.id) into ids from public.social_drafts a
 join public.social_variants v on v.draft_id=a.id
 where a.source_type='pill' and a.source_id=p_id::text and a.status<>'cancelled' and v.format=p_kind;
 if ids is not null then
   if cardinality(ids)<>1 then raise exception 'ambiguous draft'; end if;
   return jsonb_build_object('state','existing','draftId',ids[1]);
 end if;
 if exists(select from public.editorial_carousel_jobs where status='working' or (pill_id=p_id and status='queued'))
    or public.private_editorial_storage_budget() is not true then raise exception 'queue busy or storage unavailable';end if;
 if coalesce(p_plan->>'revision','') !~ '^[a-f0-9]{64}$' or
    nullif(trim(p_plan->>'angle'),'') is null or nullif(trim(p_plan->>'review'),'') is null or
    jsonb_typeof(p_plan->'sources') is distinct from 'array' or jsonb_array_length(p_plan->'sources')=0
    then raise exception 'review incomplete';end if;
 foreach channel in array array['instagram','facebook'] loop
  if jsonb_typeof(p_plan->channel) is distinct from 'string' or length(trim(p_plan->>channel)) not between 1 and 2200 then raise exception 'caption incomplete';end if;
 end loop;
 if p_manifest is null then return jsonb_build_object('state','ready');end if;
 h:=case when p_kind='story' then 1920 else 1350 end;
 if p_manifest->'version' is distinct from '1'::jsonb or p_manifest->>'sourceId' is distinct from p_id::text
    or p_manifest->>'kind' is distinct from p_kind or jsonb_typeof(p_manifest->'cards') is distinct from 'array'
    or p_manifest->>'lease' is null then raise exception 'invalid manifest';end if;
 lease:=(p_manifest->>'lease')::uuid;
 n:=jsonb_array_length(p_manifest->'cards');
 if (p_kind='story' and n<>1) or (p_kind='carousel' and n not between 2 and 8) then raise exception 'invalid card count';end if;
 for card in select value from jsonb_array_elements(p_manifest->'cards') loop
  i:=i+1;
  if card->'index' is distinct from to_jsonb(i) or card->'height' is distinct from to_jsonb(h) or card->'width' is distinct from '1080'::jsonb then raise exception 'invalid dimensions';end if;
  foreach f in array array['jpeg','webp'] loop
   ref:=card->f; ext:=case when f='jpeg' then 'jpg' else 'webp' end;
   digest:=ref->>'sha'; bytes:=(ref->>'length')::int;
   if coalesce(digest,'') !~ '^[a-f0-9]{64}$' or ref->>'mime' is distinct from 'image/'||f
      or ref->>'key' is distinct from p_id::text||'/'||lease::text||'/'||i::text||'-'||digest||'.'||ext
      or jsonb_typeof(ref->'length') is distinct from 'number' or bytes not between 1 and 8000000
      or not exists(select from storage.objects o where bucket_id='social-draft-assets' and o.name=ref->>'key'
          and (o.metadata->>'size')::bigint=bytes and o.metadata->>'mimetype'='image/'||f)
      then raise exception 'invalid private object'; end if;
   total:=total+bytes; if total>32000000 then raise exception 'oversize'; end if;
  end loop;
 end loop;
 insert into public.social_drafts(source_type,source_id,title,status,requires_approval)
 values('pill',p_id::text,case when p_kind='story' then 'Storia · ' else 'Carosello · ' end||src.title,'review',true) returning id into d;
 insert into public.social_private_decks(draft_id,manifest) values(d,p_manifest);
 foreach channel in array array['instagram','facebook'] loop
  insert into public.social_variants(draft_id,platform,format,caption,asset_url,asset_urls,asset_type,status,caption_needs_review,asset_meta)
  values(d,channel,p_kind,p_plan->>channel,null,null,'image','asset_ready',false,
   jsonb_build_object('recipe','editorial_private_v1','atlasReview',true,'sourceRevision',p_plan->>'revision',
    'mime','image/jpeg','width',1080,'height',h,'slides_count',n,'editorial',
    jsonb_build_object('angle',p_plan->>'angle','review',p_plan->>'review','sources',p_plan->'sources')));
 end loop;
 return jsonb_build_object('state','review','draftId',d);
end $fn$;
revoke all on function public.atlas_stage_review_v1(uuid,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.atlas_stage_review_v1(uuid,text,jsonb,jsonb,jsonb) to service_role;
