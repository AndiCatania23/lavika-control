import {requireControlAdmin} from '@/lib/meta/control-admin';
import {isPrivateRecipe} from '@/lib/social/private-editorial/core';
import { editorialGuard } from '@/lib/social/editorialGuard';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { deleteAssetFromUrl } from '@/lib/social/r2Cleanup';

const EDITABLE_FIELDS = new Set(['caption', 'hashtags']);

/**
 * PATCH /api/social/variants/[id]
 * Body: subset of editable fields (caption, hashtags, scheduled_at, status)
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const routeAuth=await requireControlAdmin(req);if(!routeAuth.ok)return NextResponse.json({error:routeAuth.code},{status:routeAuth.status,headers:{'Cache-Control':'private, no-store'}});
  if (!supabaseServer) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const { id } = await params;
  const denied = await editorialGuard(req, 'id', id);
  if (denied) return denied;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const {data:current,error:currentError}=await supabaseServer.from('social_variants').select('asset_meta,status').eq('id',id).maybeSingle();
  if(currentError||!current)return NextResponse.json({error:'Variant non trovata'},{status:404});
  if(Object.keys(body).some(k=>!EDITABLE_FIELDS.has(k))||['scheduled','publishing'].includes(current.status))return NextResponse.json({error:'Annulla programmazione prima di modificare'},{status:409});
  if(isPrivateRecipe(current)&&(current.status!=='asset_ready'||Object.keys(body).some(k=>!['caption','hashtags'].includes(k))))return NextResponse.json({error:'Variante privata immutabile o modifica non consentita'},{status:409});
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [k, v] of Object.entries(body)) {
    if (EDITABLE_FIELDS.has(k)) updates[k] = v;
  }

  const { data, error } = await supabaseServer
    .from('social_variants')
    .update(updates)
    .eq('id', id).eq('status',current.status)
    .select('*')
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ variant: data });
}

/**
 * DELETE /api/social/variants/[id]
 *
 * - Cancella asset R2 collegato (se presente)
 * - Cancella variant DB (cascade su social_asset_jobs)
 * - Se era l'ultima variant del draft → cancella anche il draft
 *   (evita draft orfani senza varianti)
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const routeAuth=await requireControlAdmin(_req);if(!routeAuth.ok)return NextResponse.json({error:routeAuth.code},{status:routeAuth.status,headers:{'Cache-Control':'private, no-store'}});
  if (!supabaseServer) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const { id } = await params;
  const denied = await editorialGuard(_req, 'id', id);
  if (denied) return denied;

  // Read variant to get asset_url + draft_id
  const { data: variant } = await supabaseServer
    .from('social_variants')
    .select('id, draft_id, asset_url,asset_meta,status')
    .eq('id', id)
    .maybeSingle<{ id: string; draft_id: string; asset_url: string | null;asset_meta:{recipe?:string}|null;status:string }>();

  if (!variant) {
    return NextResponse.json({ ok: true, note: 'già eliminata' });
  }

  if(isPrivateRecipe(variant))return NextResponse.json({error:'Eliminazione privata richiede cleanup verificato'},{status:409});

  if(['scheduled','publishing'].includes(variant.status))return NextResponse.json({error:'Annulla prima la programmazione'},{status:409});
  const deleted=await supabaseServer.from('social_variants').delete().eq('id',id).eq('status',variant.status).select('id').maybeSingle();
  if(deleted.error||!deleted.data)return NextResponse.json({error:'Variante modificata o bloccata'},{status:409});
  let r2Result=null;
  if(variant.asset_url&&!variant.asset_url.includes('/social/editorial/'))r2Result=await deleteAssetFromUrl(variant.asset_url);

  // 3. Check se era l'ultima variant del draft → auto-delete draft
  const { count } = await supabaseServer
    .from('social_variants')
    .select('id', { count: 'exact', head: true })
    .eq('draft_id', variant.draft_id);

  let draftDeleted = false;
  if ((count ?? 0) === 0) {
    const { error: dErr } = await supabaseServer
      .from('social_drafts')
      .delete()
      .eq('id', variant.draft_id);
    draftDeleted = !dErr;
  }

  return NextResponse.json({
    ok: true,
    r2: r2Result,
    draftDeleted,
    remainingVariants: count ?? 0,
  });
}
