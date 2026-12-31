import { NextResponse } from 'next/server';
import { resolveEpisodeNames, groupTotalPerEpisode, loadViewStartEvents } from '@/lib/metrics/viewMetrics';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const formatId = searchParams.get('format_id') ?? undefined;

  const rows = await loadViewStartEvents(formatId);
  const episodeNameMap = await resolveEpisodeNames(rows);
  return NextResponse.json(groupTotalPerEpisode(rows, episodeNameMap));
}
