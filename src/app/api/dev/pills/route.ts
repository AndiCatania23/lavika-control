import { publicationPatch } from '@/lib/pillSchedule';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { requireControlAdmin } from '@/lib/meta/control-admin';

export const dynamic = 'force-dynamic';
const listHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };

interface PillViewStats {
  views: number;
  unique_sessions: number;
}

async function loadPillViewStats(): Promise<Map<string, PillViewStats>> {
  if (!supabaseServer) return new Map();

  // Aggregato lato DB via RPC: ritorna ~N righe (1 per pill) invece di
  // scaricare tutti i page_view eventi (riduce egress da MB a KB).
  const { data, error } = await supabaseServer.rpc('pill_view_stats');

  if (error || !data) {
    console.error('Error loading pill_view_stats:', error);
    return new Map();
  }

  const map = new Map<string, PillViewStats>();
  for (const row of data as Array<{ pill_id: string; views: number; unique_sessions: number }>) {
    if (!row.pill_id) continue;
    map.set(row.pill_id, {
      views: Number(row.views) || 0,
      unique_sessions: Number(row.unique_sessions) || 0,
    });
  }
  return map;
}

export async function GET(request: Request) {
  const auth = await requireControlAdmin(request);
  if (!auth.ok) return NextResponse.json({ error: auth.code }, { status: auth.status, headers: listHeaders });
  if (!supabaseServer) {
    return NextResponse.json({ error: 'Servizio non disponibile.' }, { status: 503, headers: listHeaders });
  }

  // The dashboard and Composer do not render full articles or views.
  // Keep the exact same server authorization and cache policy, but read only
  // their required projections. Never skip auth for a smaller response.
  const view = new URL(request.url).searchParams.get('view');
  if (view === 'dashboard' || view === 'composer') {
    const result = view === 'dashboard'
      ? await supabaseServer.from('pills')
          .select('status,scheduled_at,audit_flags', { count: 'exact' })
          .in('status', ['draft', 'scheduled'])
      : await supabaseServer.from('pills')
          .select('id,title,type,image_url')
          .in('status', ['published', 'scheduled'])
          .not('image_url', 'is', null).neq('image_url', '')
          .order('created_at', { ascending: false }).limit(30);
    if (result.error || !Array.isArray(result.data) ||
        (view === 'dashboard' && result.count !== result.data.length)) {
      return NextResponse.json({ error: 'Elenco pill non disponibile.' }, { status: 503, headers: listHeaders });
    }
    return NextResponse.json(result.data, { headers: listHeaders });
  }

  const [pillsRes, viewStats] = await Promise.all([
    supabaseServer
      .from('pills')
      .select('*')
      .order('created_at', { ascending: false }),
    loadPillViewStats(),
  ]);

  if (pillsRes.error || !Array.isArray(pillsRes.data)) {
    console.error('Error fetching pills:', pillsRes.error);
    return NextResponse.json({ error: 'Elenco pill non disponibile.' }, { status: 503, headers: listHeaders });
  }

  const pills = (pillsRes.data ?? []).map((pill: Record<string, unknown>) => {
    const stats = viewStats.get(pill.id as string);
    if (stats) {
      return {
        ...pill,
        views: stats.views,
        impressions: stats.views, // best approximation from page_view events
      };
    }
    return pill;
  });

  return NextResponse.json(pills, { headers: listHeaders });
}

export async function POST(request: Request) {
  if (!supabaseServer) {
    return NextResponse.json({ error: 'Supabase non configurato.' }, { status: 500 });
  }

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: 'Body non valido.' }, { status: 400 });
  }

  const { title, content, type, pill_category, scheduled_at, image_url, source_attribution } = body;

  if (!title || !content || !type) {
    return NextResponse.json({ error: 'Campi obbligatori mancanti.' }, { status: 400 });
  }

  const { data, error } = await supabaseServer
    .from('pills')
    .insert({
      title,
      content,
      type,
      pill_category: pill_category || null,
      scheduled_at: scheduled_at || null,
      image_url: image_url || null,
      source_attribution: source_attribution || null,
      generated_by: 'manual',
      source: 'editorial',
      status: 'draft',
      is_published: false,
    })
    .select()
    .single();

  if (error) {
    console.error('Error creating pill:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

export async function PATCH(request: Request) {
  if (!supabaseServer) {
    return NextResponse.json({ error: 'Supabase non configurato.' }, { status: 500 });
  }

  const body = await request.json().catch(() => null);
  if (!body || !body.id) {
    return NextResponse.json({ error: 'ID mancante.' }, { status: 400 });
  }

  const { id, ...updates } = body;

  // Publication fields may only change together, through an explicit action.
  const scheduledAt = updates.scheduled_at;
  delete updates.is_published;
  delete updates.published_at;
  delete updates.scheduled_at;
  if (updates.status !== undefined) {
    try {
      Object.assign(updates, publicationPatch(updates.status, scheduledAt));
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
  }

  updates.updated_at = new Date().toISOString();

  let query = supabaseServer.from('pills').update(updates).eq('id', id);
  if (updates.status === 'scheduled') query = query.in('status', ['draft', 'scheduled', 'rejected']);
  const { data, error } = await query.select().maybeSingle();
  if (!data && !error) {
    return NextResponse.json({ error: 'Pill già pubblicata o non disponibile. Aggiorna la lista.' }, { status: 409 });
  }

  if (error) {
    console.error('Error updating pill:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

export async function DELETE(request: Request) {
  if (!supabaseServer) {
    return NextResponse.json({ error: 'Supabase non configurato.' }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (!id) {
    return NextResponse.json({ error: 'ID mancante.' }, { status: 400 });
  }

  const { error } = await supabaseServer
    .from('pills')
    .delete()
    .eq('id', id);

  if (error) {
    console.error('Error deleting pill:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
