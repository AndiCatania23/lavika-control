import {validIgTags,supportsIgTags} from '@/lib/social/instagram-tags';
import {publishedPill,approvedRevisionRights} from '@/lib/social/schedule-immediate';
import {isPrivateRecipe,reviewCurrent} from '@/lib/social/private-editorial/core';
import {privateRpc,PRIVATE_MODE,PRIVATE_PUBLISH} from '@/lib/social/private-editorial/adapter';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import { editorialGuard } from '@/lib/social/editorialGuard';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { deleteAssetsFromUrls } from '@/lib/social/r2Cleanup';
import { validateApproval, type ApprovalAction } from '@/lib/social/approval';

/**
 * GET /api/social/drafts/[id]
 * Returns draft + all variants joined with their latest asset_job status.
 * Used by the Composer page to render the review UI.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const routeAuth=await requireControlAdmin(_req);if(!routeAuth.ok)return NextResponse.json({error:routeAuth.code},{status:routeAuth.status,headers:{'Cache-Control':'private, no-store'}});
  if (!supabaseServer) {
    return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  }
  const { id } = await params;

  const denied = await editorialGuard(_req, 'draft_id', id);
  if (denied) return denied;

  // Fetch draft
  const { data: draft, error: dErr } = await supabaseServer
    .from('social_drafts')
    .select('*')
    .eq('id', id)
    .single();

  if (dErr || !draft) {
    return NextResponse.json({ error: `Draft non trovato: ${id}` }, { status: 404 });
  }

  // Fetch variants
  const { data: variants, error: vErr } = await supabaseServer
    .from('social_variants')
    .select('*')
    .eq('draft_id', id)
    .order('created_at', { ascending: true });

  if (vErr) {
    return NextResponse.json({ error: vErr.message }, { status: 500 });
  }

  // Fetch latest asset job per variant for status visibility
  const variantIds = (variants ?? []).map(v => v.id);
  let jobs: Array<{ id: string; variant_id: string; status: string; error: string | null; result_url: string | null; attempts: number; updated_at: string }> = [];
  let captionJobs: Array<{ id: string; variant_id: string; status: string; last_error: string | null; attempts: number; updated_at: string; completed_at: string | null }> = [];
  if (variantIds.length > 0) {
    const [{ data: js }, { data: cjs }] = await Promise.all([
      supabaseServer
        .from('social_asset_jobs')
        .select('id, variant_id, status, error, result_url, attempts, updated_at')
        .in('variant_id', variantIds),
      supabaseServer
        .from('caption_jobs')
        .select('id, variant_id, status, last_error, attempts, updated_at, completed_at')
        .in('variant_id', variantIds),
    ]);
    jobs = js ?? [];
    captionJobs = cjs ?? [];
  }
  const tagsByVariant=new Map<string,string[]>();
  if(variantIds.length>0&&process.env.SOCIAL_SCHEDULE_ENABLED==='true'){
    const q=await supabaseServer.from('social_schedule_v1').select('variant_id,ig_user_tags').in('variant_id',variantIds);
    if(q.error)return NextResponse.json({error:'Coda social non disponibile'},{status:503,headers:{'Cache-Control':'private, no-store'}});
    for(const row of q.data??[]){
      if(row.ig_user_tags===null)continue;
      const taggedVariant=(variants??[]).find(v=>v.id===row.variant_id);
      if(!taggedVariant||!supportsIgTags(taggedVariant.platform,taggedVariant.format)||!validIgTags(row.ig_user_tags,taggedVariant.format))return NextResponse.json({error:'Tag programmati da verificare'},{status:503,headers:{'Cache-Control':'private, no-store'}});
      tagsByVariant.set(row.variant_id,row.ig_user_tags);
    }
  }
  // Group: latest job per variant
  const jobByVariant = new Map<string, typeof jobs[0]>();
  for (const j of jobs) {
    const prev = jobByVariant.get(j.variant_id);
    if (!prev || new Date(j.updated_at) > new Date(prev.updated_at)) {
      jobByVariant.set(j.variant_id, j);
    }
  }
  const captionJobByVariant = new Map<string, typeof captionJobs[0]>();
  for (const j of captionJobs) {
    const prev = captionJobByVariant.get(j.variant_id);
    if (!prev || new Date(j.updated_at) > new Date(prev.updated_at)) {
      captionJobByVariant.set(j.variant_id, j);
    }
  }

  // Optionally fetch source (pill or episode) for context
  let source: unknown = null;
  if (draft.source_type === 'pill' && draft.source_id) {
    const { data: pill } = await supabaseServer
      .from('pills')
      .select('id, title, content, type, pill_category, image_url, source_attribution, status, is_published, published_at')
      .eq('id', draft.source_id)
      .maybeSingle();
    source = pill;
  } else if (draft.source_type === 'episode' && draft.source_id) {
    const { data: ep } = await supabaseServer
      .from('content_episodes')
      .select('id, title, format_id, thumbnail_url, match_id')
      .eq('id', draft.source_id)
      .maybeSingle();
    source = ep;
  }

  const atlasReview=(variants??[]).some(v=>v.asset_meta?.atlasReview===true);
  const sourceChanged=atlasReview&&!reviewCurrent(variants??[],source);
  let privateReviewDigest:string|null=null;
  let privateRightsApproved=false;
  if ((variants??[]).some(isPrivateRecipe)) {
    if (!PRIVATE_MODE()) return NextResponse.json({ error:'Staging privato non disponibile' },{status:503,headers:{'Cache-Control':'private, no-store'}});
    try {const v=await privateRpc('private_editorial_digest',{p_draft:id});privateReviewDigest=typeof v==='string'?v:null;
      const deck=await supabaseServer.from('social_private_decks').select('rights_confirmed,approved_digest').eq('draft_id',id).maybeSingle();
      if(deck.error)throw Error('approvazione privata non disponibile');
      privateRightsApproved=!sourceChanged&&approvedRevisionRights(draft,deck.data,privateReviewDigest);}
    catch {return NextResponse.json({error:'Staging privato non disponibile'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
  }
  return NextResponse.json({
    draft,scheduleEnabled:process.env.SOCIAL_SCHEDULE_ENABLED==='true',atlasReview,sourceChanged,sourcePublished:atlasReview&&publishedPill(source),privateReviewDigest:sourceChanged?null:privateReviewDigest,privateRightsApproved,privatePublishEnabled:!atlasReview&&PRIVATE_PUBLISH(),
    variants: (variants ?? []).map(v => ({
      ...v,
      scheduledIgTags:tagsByVariant.get(v.id)??null,
      latestJob: jobByVariant.get(v.id) ?? null,
      captionJob: captionJobByVariant.get(v.id) ?? null,
    })),
    source,
  },{headers:{'Cache-Control':'private, no-store'}});
}

/** Approva o scarta senza pubblicare: la pubblicazione resta sempre un'azione separata. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const routeAuth=await requireControlAdmin(req);if(!routeAuth.ok)return NextResponse.json({error:routeAuth.code},{status:routeAuth.status,headers:{'Cache-Control':'private, no-store'}});
  if (!supabaseServer) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const { id } = await params;
  const denied = await editorialGuard(req, 'draft_id', id);
  if (denied) return denied;
  const body = await req.json().catch(() => null) as { rightsConfirmed?: boolean; action?: ApprovalAction; privateReviewDigest?: string } | null;
  if (body?.action !== 'approve' && body?.action !== 'reject') {
    return NextResponse.json({ error: 'Azione non valida' }, { status: 400 });
  }

  const [{ data: draft, error: draftError }, { data: variants, error: variantsError }] = await Promise.all([
    supabaseServer.from('social_drafts').select('id, source_id, status, requires_approval, approved_at').eq('id', id).single(),
    supabaseServer.from('social_variants').select('status, asset_url, asset_urls, asset_meta').eq('draft_id', id),
  ]);
  if (draftError || !draft) return NextResponse.json({ error: `Draft non trovato: ${id}` }, { status: 404 });
  if (variantsError) return NextResponse.json({ error: variantsError.message }, { status: 500 });

  const now = new Date().toISOString();
  const privateDraft=(variants??[]).some(isPrivateRecipe);
  if(privateDraft){
    const auth=await requireControlAdmin(req);if(!auth.ok)return NextResponse.json({error:auth.code},{status:auth.status});
    if(!PRIVATE_MODE())return NextResponse.json({error:'Staging privato non disponibile'},{status:503});
    if(body.action==='approve'){
      if(variants?.some(v=>v.asset_meta?.atlasReview===true)){
        const current=await supabaseServer.from('pills').select('title,content,image_url,source_attribution,status').eq('id',draft.source_id).maybeSingle();
        if(current.error||!reviewCurrent(variants,current.data))return NextResponse.json({error:'Pill modificata o ritirata. Verifica la nuova versione.'},{status:409});
      }
      if(body.rightsConfirmed!==true||typeof body.privateReviewDigest!=='string')return NextResponse.json({error:'Confermare diritti e revisione esatta'},{status:409});
      try{const approved=await privateRpc('private_editorial_approve',{p_draft:id,p_digest:body.privateReviewDigest,p_admin:auth.id,p_rights:true});return approved===true?NextResponse.json({ok:true}):NextResponse.json({error:'Revisione non più valida; ricarica e verifica'},{status:409});}catch{return NextResponse.json({error:'Approvazione privata non disponibile'},{status:503});}
    }
    try{const rejected=await privateRpc('private_editorial_reject',{p_draft:id,p_admin:auth.id});return rejected===true?NextResponse.json({ok:true}):NextResponse.json({error:'Scarto non consentito dopo avvio pubblicazione'},{status:409});}catch{return NextResponse.json({error:'Scarto privato non disponibile'},{status:503});}
  }
  if (body.action === 'approve') {
    if (variants?.some(v=>v.asset_meta?.editorial?.sources?.some((s:{rights?:string})=>s.rights==='da_verificare')) && body.rightsConfirmed!==true)
      return NextResponse.json({error:'Verifica i diritti fotografici prima di approvare.'},{status:409});
    const validation = validateApproval(draft, variants ?? []);
    if (!validation.ok) return NextResponse.json({ error: validation.reason }, { status: 409 });
    const { data, error } = await supabaseServer.from('social_drafts').update({
      status: 'approved', approved_at: now, updated_at: now,
    }).eq('id', id).select('*').single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, draft: data });
  }

  if (draft.status === 'published') {
    return NextResponse.json({ error: 'Un pacchetto già pubblicato non può essere scartato.' }, { status: 409 });
  }
  const { data, error } = await supabaseServer.from('social_drafts').update({
    status: 'cancelled', approved_at: null, approved_by: null, updated_at: now,
  }).eq('id', id).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, draft: data });
}

/**
 * DELETE /api/social/drafts/[id]
 *
 * - Raccoglie tutti gli asset_url delle variants
 * - Cancella asset R2 in batch
 * - Cancella draft (cascade su variants + asset_jobs)
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const routeAuth=await requireControlAdmin(_req);if(!routeAuth.ok)return NextResponse.json({error:routeAuth.code},{status:routeAuth.status,headers:{'Cache-Control':'private, no-store'}});
  if (!supabaseServer) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const { id } = await params;
  const denied = await editorialGuard(_req, 'draft_id', id);
  if (denied) return denied;

  // Collect asset URLs to cleanup
  const { data: vs } = await supabaseServer
    .from('social_variants')
    .select('asset_url,asset_meta,status')
    .eq('draft_id', id);
  if((vs??[]).some(v=>['scheduled','publishing'].includes(v.status)))return NextResponse.json({error:'Annulla prima la programmazione'},{status:409});
  if((vs??[]).some(isPrivateRecipe))return NextResponse.json({error:'Eliminazione privata richiede cleanup verificato; nessun asset eliminato'},{status:409});

  const urls = (vs ?? []).map(v => v.asset_url).filter(Boolean) as string[];


  // Delete draft (cascade su variants + jobs)
  const { error } = await supabaseServer
    .from('social_drafts')
    .delete()
    .eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const r2Results = urls.length > 0 ? await deleteAssetsFromUrls(urls) : [];
  return NextResponse.json({
    ok: true,
    r2Cleanup: { total: urls.length, ok: r2Results.filter(r => r.ok).length },
  });
}
