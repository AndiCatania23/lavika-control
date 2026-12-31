import { NextResponse } from 'next/server';
import { requireControlAdmin } from '@/lib/meta/control-admin';
import { supabaseServer } from '@/lib/supabaseServer';
import { isPillReviewId } from '@/lib/pill-review-link';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'Referrer-Policy': 'no-referrer' };

export async function GET(request: Request) {
  const auth = await requireControlAdmin(request);
  if (!auth.ok) return NextResponse.json({ error: auth.code }, { status: auth.status, headers });
  const ids = new URL(request.url).searchParams.getAll('id');
  if (ids.length !== 1 || !isPillReviewId(ids[0])) {
    return NextResponse.json({ error: 'Collegamento alla pillola non valido.' }, { status: 400, headers });
  }
  if (!supabaseServer) return NextResponse.json({ error: 'Servizio non disponibile.' }, { status: 503, headers });
  const { data, error } = await supabaseServer.from('pills').select('*').eq('id', ids[0]).maybeSingle();
  if (error) return NextResponse.json({ error: 'Impossibile verificare la pillola. Riprova.' }, { status: 503, headers });
  if (!data || data.id !== ids[0]) return NextResponse.json({ error: 'La pillola indicata non è disponibile.' }, { status: 404, headers });
  if (data.status !== 'draft' || data.is_published === true) {
    return NextResponse.json({ error: 'La pillola indicata non è più in bozza.' }, { status: 409, headers });
  }
  return NextResponse.json(data, { headers });
}
