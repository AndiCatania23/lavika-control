import { requireControlAdmin } from '@/lib/meta/control-admin';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { datasetFreshness } from '@/lib/social-insights/freshness';

/**
 * GET /api/social/insights/summary
 *
 * Endpoint leggero per il widget hero sull'hub /social.
 * Restituisce solo i campi essenziali pre-aggregati dalla view
 * v_social_insights_summary (~500 byte di payload).
 */
export async function GET(request: Request) {
  const auth = await requireControlAdmin(request);
  if (!auth.ok) return NextResponse.json({ error: auth.code, ok: false }, { status: auth.status, headers: { 'Cache-Control': 'private, no-store' } });
  if (!supabaseServer) {
    return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  }

  const [summaryResult, accountTimestampResult, postTimestampResult] = await Promise.all([
    supabaseServer
      .from('v_social_insights_summary')
      .select('platform, followers_count, followers_delta_7d, followers_delta_30d, reach_28d, avg_eng_rate_14d, posts_count_14d, days_of_data, mode'),
    supabaseServer
      .from('social_account_snapshots')
      .select('created_at')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabaseServer
      .from('social_post_insights')
      .select('snapshot_at')
      .order('snapshot_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const { data, error } = summaryResult;

  if (error) return NextResponse.json({ error: "Insights non disponibili" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });

  const rows = (data ?? []) as Array<{
    platform: 'instagram' | 'facebook';
    followers_count: number | null;
    followers_delta_7d: number | null;
    followers_delta_30d: number | null;
    reach_28d: number | null;
    avg_eng_rate_14d: number | null;
    posts_count_14d: number;
    days_of_data: number;
    mode: 'early' | 'active';
  }>;

  const ig = rows.find(r => r.platform === 'instagram') ?? null;
  const fb = rows.find(r => r.platform === 'facebook') ?? null;

  const daysOfData = Math.max(ig?.days_of_data ?? 0, fb?.days_of_data ?? 0);
  const mode: 'early' | 'active' =
    ig?.mode === 'active' || fb?.mode === 'active' ? 'active' : 'early';

  const avgEngRate14d =
    ig?.avg_eng_rate_14d != null && fb?.avg_eng_rate_14d != null
      ? (ig.avg_eng_rate_14d + fb.avg_eng_rate_14d) / 2
      : ig?.avg_eng_rate_14d ?? fb?.avg_eng_rate_14d ?? null;

  const accountUpdatedAt = (accountTimestampResult.data as { created_at: string } | null)?.created_at ?? null;
  const postsUpdatedAt = (postTimestampResult.data as { snapshot_at: string } | null)?.snapshot_at ?? null;
  const accountStatus = datasetFreshness({
    source: 'Meta account',
    updatedAt: accountUpdatedAt,
    staleAfterMinutes: 36 * 60,
    partial: Boolean(ig && ig.reach_28d == null),
    error: accountTimestampResult.error?.message ?? null,
  });
  const postsStatus = datasetFreshness({
    source: 'Meta post insights',
    updatedAt: postsUpdatedAt,
    staleAfterMinutes: 8 * 60,
    error: postTimestampResult.error?.message ?? null,
  });

  return NextResponse.json({
    ig: ig
      ? {
          followers: ig.followers_count,
          delta7d: ig.followers_delta_7d,
          delta30d: ig.followers_delta_30d,
          reach28d: ig.reach_28d,
        }
      : null,
    fb: fb
      ? {
          followers: fb.followers_count,
          delta7d: fb.followers_delta_7d,
          delta30d: fb.followers_delta_30d,
        }
      : null,
    avgEngRate14d,
    postsCount14d: (ig?.posts_count_14d ?? 0) + (fb?.posts_count_14d ?? 0),
    daysOfData,
    mode,
    refreshedAt: postsUpdatedAt ?? accountUpdatedAt,
    dataStatus: {
      account: accountStatus,
      posts: postsStatus,
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
