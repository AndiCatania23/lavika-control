import { NextResponse } from 'next/server';
import { requireControlAdmin } from '@/lib/meta/control-admin';
import { supabaseServer } from '@/lib/supabaseServer';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
const reply = (data: object, status = 200) => NextResponse.json(data, { headers, status });
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type DB = NonNullable<typeof supabaseServer>;

// Never turn a truncated or changing result into a plausible count.
async function collect<T extends { id: string }>(read: (offset: number, end: number) =>
  PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  do {
    const { data, error, count } = await read(rows.length, rows.length + 499);
    if (error || !data || count === null || count > 10000 ||
        (total !== null && total !== count) || (!data.length && count !== 0)) throw Error('Incomplete result');
    total = count;
    for (const row of data) {
      if (!row.id || seen.has(row.id)) throw Error('Overlapping pages');
      seen.add(row.id);
      rows.push(row);
    }
  } while (rows.length < total);
  if (rows.length !== total) throw Error('Count mismatch');
  return rows;
}

// Same eligibility as Insights. Only distinct accounts leave this function as a count.
async function openers(db: DB, id: string, from: string, to: string) {
  const events = await collect((start, end) => db.from('v_insights_events')
    .select('id,user_id,occurred_at', { count: 'exact' })
    .eq('event_name', 'core_action').eq('content_type', 'pill').eq('content_id', id)
    .eq('metadata->>action', 'open').not('user_id', 'is', null)
    .gte('occurred_at', from).lte('occurred_at', to).order('id').range(start, end));
  const latest = new Map<string, number>();
  for (const event of events) {
    const time = Date.parse(event.occurred_at);
    if (!uuid.test(event.user_id) || !Number.isFinite(time)) throw Error('Invalid event');
    latest.set(event.user_id, Math.max(time, latest.get(event.user_id) ?? -Infinity));
  }
  const ids = [...latest.keys()];
  let verified = 0;
  for (let i = 0; i < ids.length; i += 80) {
    const profiles = await collect((start, end) => db.from('user_profiles')
      .select('id,created_at', { count: 'exact' }).in('id', ids.slice(i, i + 80))
      .order('id').range(start, end));
    for (const profile of profiles) {
      const created = Date.parse(profile.created_at);
      if (Number.isFinite(created) && created <= latest.get(profile.id)!) verified++;
    }
  }
  return verified;
}

async function pushStats(db: DB, id: string, from: string, to: string) {
  const rows = await collect((start, end) => db.from('notification_deliveries')
    .select('id,user_id,clicked_at', { count: 'exact' }).eq('channel', 'push').eq('episode_id', id)
    .gte('sent_at', from).lte('sent_at', to).order('id').range(start, end));
  const clicked = new Set<string>();
  for (const row of rows) {
    const time = Date.parse(row.clicked_at);
    if (row.user_id && time >= Date.parse(from) && time <= Date.parse(to)) clicked.add(row.user_id);
  }
  return { sent: rows.length, clickers: rows.length ? clicked.size : null };
}

export async function GET(request: Request) {
  const auth = await requireControlAdmin(request);
  if (!auth.ok) return reply({ error: auth.code }, auth.status);
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !uuid.test(id)) return reply({ error: 'Pill non valida' }, 400);
  const unavailable = () => reply({ error: 'Statistiche non disponibili' }, 503);
  if (!supabaseServer) return unavailable();
  try {
    const at = new Date().toISOString();
    const { data, error } = await supabaseServer.from('pills').select('published_at')
      .eq('id', id).eq('status', 'published').eq('is_published', true)
      .lte('published_at', at).maybeSingle();
    if (error) return unavailable();
    if (!data || !Number.isFinite(Date.parse(data.published_at))) return reply({ error: 'Non pubblicata' }, 404);
    const from = data.published_at;
    const [uniqueOpens, push] = await Promise.all([
      openers(supabaseServer, id, from, at).catch(() => null),
      pushStats(supabaseServer, id, from, at).catch(() => null),
    ]);
    if (uniqueOpens === null && !push) return unavailable();
    return reply({ at, from, uniqueOpens, sent: push?.sent ?? null, clickers: push?.clickers ?? null, completedReads: null });
  } catch {
    return unavailable();
  }
}
