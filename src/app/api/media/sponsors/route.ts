import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireMediaAdmin } from '@/lib/requireMediaAdmin';
import { revalidateAppContent } from '@/lib/revalidateAppContent';
import { isSponsorMediaUrl } from '@/lib/sponsorMedia';
import { supabaseServer } from '@/lib/supabaseServer';

const uuid = z.uuid();
const name = z.string().trim().min(1).max(100);
const httpsUrl = z.url({ protocol: /^https$/ }).max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && /^https:\/\//i.test(value);
    } catch {
      return false;
    }
  });
const entity = z.enum(['sponsor', 'asset', 'placement']);
const homeSlot = z.enum(['before_replay', 'before_stories']);
const tables = { sponsor: 'sponsors', asset: 'sponsor_assets', placement: 'sponsor_placements' } as const;
const fields = {
  sponsor: 'id,name,website_url,logo_url,enabled,legal_name,contact_name,email,phone,tax_id,billing_address',
  asset: 'id,sponsor_id,name,kind,url',
  placement: 'id,sponsor_id,asset_id,surface,mode,format_ids,starts_at,ends_at,enabled,priority,agreement_id,home_slot',
} as const;
const id = uuid.optional();
const date = z.iso.datetime({ offset: true }).nullable();
const edit = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('sponsor'), data: z.object({
    id, name, website_url: httpsUrl.nullable(),
    logo_url: httpsUrl.refine((value) => isSponsorMediaUrl(value, 'logo')).nullable(),
    enabled: z.boolean(),
    legal_name: z.string().trim().max(180).nullish(),
    contact_name: z.string().trim().max(180).nullish(),
    email: z.email().max(254).nullish(),
    phone: z.string().trim().max(80).nullish(),
    tax_id: z.string().trim().max(80).nullish(),
    billing_address: z.string().trim().max(400).nullish(),
  }) }),
  z.object({ entity: z.literal('asset'), data: z.object({
    id, sponsor_id: uuid, name, kind: z.enum(['graphic', 'spot']), url: httpsUrl,
  }).refine(({ url, kind }) => isSponsorMediaUrl(url, kind), { path: ['url'] }) }),
  z.object({ entity: z.literal('home_slot'), data: z.object({
    slot: homeSlot, strategy: z.enum(['fixed', 'rotate']), fixed_placement_id: uuid.nullable(),
  }).refine(data => data.strategy === 'fixed' || data.fixed_placement_id === null) }),
  z.object({ entity: z.literal('placement'), data: z.object({
    id, sponsor_id: uuid, asset_id: uuid.nullable(), agreement_id: uuid.nullish(),
    surface: z.enum(['home', 'pills', 'video']), home_slot: homeSlot.nullish(), mode: z.enum(['card', 'logo', 'preroll']),
    format_ids: z.array(z.string().min(1).max(150)).max(100).transform((values) => [...new Set(values)]),
    starts_at: date, ends_at: date, enabled: z.boolean(), priority: z.number().int().min(0).max(1000),
  }).refine((value) => {
    if (value.starts_at && value.ends_at && Date.parse(value.starts_at) >= Date.parse(value.ends_at)) return false;
    if (value.home_slot && value.surface !== 'home') return false;
    if (value.home_slot === 'before_stories' && value.mode !== 'card') return false;
    if (value.surface === 'video') return value.mode === 'preroll' && !!value.asset_id;
    return !value.format_ids.length && (value.mode === 'card' ? !!value.asset_id : value.mode === 'logo' && !value.asset_id);
  }) }),
]);

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function databaseError(problem: { code: string; message: string }) {
  if (problem.code === '23503') return error('Il materiale è associato a un posizionamento oppure non appartiene allo sponsor selezionato.', 409);
  if (problem.code === '23514') return error('I dati del posizionamento non sono validi.', 400);
  console.error('[sponsors] database error', problem.code, problem.message);
  return error('Archivio sponsor non disponibile', 503);
}

export async function GET(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!supabaseServer) return error('Archivio sponsor non disponibile', 503);
  const [sponsors, assets, placements, formats, homeSlots] = await Promise.all([
    supabaseServer.from(tables.sponsor).select(fields.sponsor).order('name'),
    supabaseServer.from(tables.asset).select(fields.asset).order('name'),
    supabaseServer.from(tables.placement).select(fields.placement).order('priority', { ascending: false }).order('id'),
    supabaseServer.from('content_formats').select('id,title').order('title'),
    supabaseServer.from('home_sponsor_slots').select('slot,strategy,fixed_placement_id'),
  ]);
  for (const result of [sponsors, assets, placements, formats, homeSlots]) {
    if (result.error) return databaseError(result.error);
  }
  return NextResponse.json({
    sponsors: sponsors.data ?? [],
    assets: assets.data ?? [],
    placements: placements.data ?? [],
    homeSlots: homeSlots.data ?? [],
    formats: (formats.data ?? []).map(({ id, title }) => ({ id, name: title })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!supabaseServer) return error('Archivio sponsor non disponibile', 503);
  const parsed = edit.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error('Controlla i campi, gli allegati e le date.', 400);

  const input = parsed.data;
  if (input.entity === 'home_slot') {
    const { slot, fixed_placement_id } = input.data;
    if (fixed_placement_id) {
      const otherSlot = slot === 'before_replay' ? 'before_stories' : 'before_replay';
      const [selected, other] = await Promise.all([
        supabaseServer.from(tables.placement).select('sponsor_id')
          .eq('home_slot', slot).eq('id', fixed_placement_id).maybeSingle(),
        supabaseServer.from('home_sponsor_slots')
          .select('pinned:sponsor_placements!home_sponsor_slot_pin(sponsor_id)')
          .eq('slot', otherSlot).maybeSingle(),
      ]);
      if (selected.error) return databaseError(selected.error);
      if (other.error) return databaseError(other.error);
      if (!selected.data) return error('Scegli un posizionamento di questo spazio.', 400);
      const pinned = other.data?.pinned;
      const otherSponsorId = (Array.isArray(pinned) ? pinned[0] : pinned)?.sponsor_id;
      if (otherSponsorId === selected.data.sponsor_id) {
        return error('Questo sponsor è già fisso nell’altro spazio Home.', 409);
      }
    }
    const { error: saveError } = await supabaseServer.from('home_sponsor_slots').upsert(input.data);
    if (saveError) return databaseError(saveError);
    return NextResponse.json({ slot, appRefreshed: await revalidateAppContent() });
  }
  if (input.entity === 'placement') {
    const placement = input.data;
    if (placement.agreement_id) {
      const { data, error: lookupError } = await supabaseServer.from('sponsor_agreements')
        .select('coverage,status').eq('id', placement.agreement_id).eq('sponsor_id', placement.sponsor_id).maybeSingle();
      if (lookupError) return databaseError(lookupError);
      const key = placement.surface === 'video' ? 'video_spot' : `${placement.surface}_${placement.mode}`;
      if (!data || data.status !== 'confirmed' || !data.coverage.includes(key)) {
        return error('Scegli un accordo confermato che copra questo spazio.', 400);
      }
    }
    if (placement.format_ids.length) {
      const { data, error: lookupError } = await supabaseServer.from('content_formats')
        .select('id').in('id', placement.format_ids);
      if (lookupError) return databaseError(lookupError);
      if (data.length !== placement.format_ids.length) return error('Uno dei format selezionati non esiste.', 400);
    }
    if (placement.mode === 'logo' && placement.enabled) {
      const { data, error: lookupError } = await supabaseServer.from('sponsors')
        .select('logo_url').eq('id', placement.sponsor_id).maybeSingle();
      if (lookupError) return databaseError(lookupError);
      if (!data?.logo_url) return error('Carica il logo dello sponsor prima di attivare il posizionamento.', 400);
    }
  }
  const { id: recordId, ...attributes } = input.data;
  const table = supabaseServer.from(tables[input.entity]);
  const result = await (recordId ? table.update(attributes).eq('id', recordId) : table.insert(attributes))
    .select('id').maybeSingle();
  if (result.error) return databaseError(result.error);
  if (!result.data) return error('Record non trovato', 404);
  const appRefreshed = await revalidateAppContent();
  return NextResponse.json({ id: result.data.id, appRefreshed });
}

export async function DELETE(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!supabaseServer) return error('Archivio sponsor non disponibile', 503);
  const search = new URL(request.url).searchParams;
  const type = entity.safeParse(search.get('entity'));
  const record = uuid.safeParse(search.get('id'));
  if (!type.success || !record.success) return error('Identificativo non valido', 400);
  if (type.data === 'sponsor') {
    const { data, error: lookupError } = await supabaseServer.from('sponsor_agreements')
      .select('id').eq('sponsor_id', record.data).limit(1);
    if (lookupError) return databaseError(lookupError);
    if (data.length) return error('Lo sponsor ha accordi registrati. Puoi disattivarlo dalla sua scheda.', 409);
  }
  const result = await supabaseServer.from(tables[type.data]).delete().eq('id', record.data).select('id').maybeSingle();
  if (result.error) return databaseError(result.error);
  if (!result.data) return error('Record non trovato', 404);
  return NextResponse.json({ ok: true, appRefreshed: await revalidateAppContent() });
}
