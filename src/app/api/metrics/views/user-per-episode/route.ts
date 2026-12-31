import { NextResponse } from 'next/server';
import { requireControlAdmin } from '@/lib/meta/control-admin';
import { resolveEpisodeNames, groupUserPerEpisode, loadUserNameMap, loadViewStartEvents } from '@/lib/metrics/viewMetrics';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };

export async function GET(request: Request) {
  const auth = await requireControlAdmin(request);
  if (!auth.ok) return NextResponse.json({ error: auth.code }, { status: auth.status, headers });

  const { searchParams } = new URL(request.url);
  const formatId = searchParams.get('format_id') ?? undefined;

  const rows = await loadViewStartEvents(formatId);
  const [episodeNameMap, userNameMap] = await Promise.all([
    resolveEpisodeNames(rows),
    loadUserNameMap(rows),
  ]);

  return NextResponse.json(groupUserPerEpisode(rows, episodeNameMap, userNameMap), { headers });
}
