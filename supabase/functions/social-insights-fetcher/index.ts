/**
 * social-insights-fetcher
 *
 * Edge Function chiamata da pg_cron per popolare le tabelle insights.
 * Tasks supportati:
 *   - account_snapshot  → 1 row/canale/giorno in social_account_snapshots
 *   - post_insights     → 1 row/post/giorno in social_post_insights (ultimi 14gg)
 *   - all               → entrambi (default)
 *
 * Auth: verify_jwt=false. Il caller (pg_cron) deve passare
 * X-Insights-Secret: $INSIGHTS_CRON_SECRET. Senza secret risponde 401.
 *
 * Env vars (settare via `supabase secrets set` o dashboard):
 *   META_PAGE_ID, META_PAGE_ACCESS_TOKEN, META_IG_BUSINESS_ID,
 *   INSIGHTS_CRON_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto)
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { engagementRate, firstAvailableMetric, firstMetricValue, pipelineStatus, sumKnownMetrics, sumMetricValues } from "./metrics.ts";

const META_GRAPH_VERSION = "v25.0";
const META_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const POSTS_LOOKBACK_DAYS = 14;
const POSTS_LIMIT = 25;

const env = (k: string, required = true): string => {
  const v = Deno.env.get(k);
  if (!v && required) throw new Error(`Missing env: ${k}`);
  return v ?? "";
};

let _config: ReturnType<typeof loadConfig> | null = null;
function loadConfig() {
  return {
    PAGE_ID: env("META_PAGE_ID"),
    PAGE_TOKEN: env("META_PAGE_ACCESS_TOKEN"),
    IG_BUSINESS_ID: env("META_IG_BUSINESS_ID"),
    SHARED_SECRET: env("INSIGHTS_CRON_SECRET"),
    SUPABASE_URL: env("SUPABASE_URL"),
    SERVICE_KEY: env("SUPABASE_SERVICE_ROLE_KEY"),
  };
}
const config = () => (_config ??= loadConfig());

function supabase() {
  const c = config();
  return createClient(c.SUPABASE_URL, c.SERVICE_KEY, {
    auth: { persistSession: false },
  });
}

async function fetchMeta(path: string, params: Record<string, string> = {}) {
  const u = new URL(`${META_BASE}${path}`);

  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { Authorization: "Bearer " + config().PAGE_TOKEN } });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(`Meta ${path} ${r.status}: ${String(json.error?.message ?? r.statusText).replace(/[\w-]{40,}/g, "[redacted]")}`);
  }
  return json;
}

const todayUtc = () => new Date().toISOString().split("T")[0];

// ============================================================================
// ACCOUNT SNAPSHOT
// ============================================================================
async function snapshotAccounts(): Promise<{ instagram: unknown; facebook: unknown }> {
  const c = config();
  const sb = supabase();
  const today = todayUtc();
  const out: { instagram: unknown; facebook: unknown } = {
    instagram: null,
    facebook: null,
  };

  // ---------------- INSTAGRAM ----------------
  try {
    const igInfo = await fetchMeta(`/${c.IG_BUSINESS_ID}`, {
      fields: "followers_count,follows_count,media_count",
    });

    // Per le metriche uniche usa il totale Meta dei 28 giorni.
    const since = Math.floor((Date.now() - 28 * 86_400_000) / 1000);
    const until = Math.floor(Date.now() / 1000);

    // Meta v18+: 'impressions' rimossa per IG, sostituita da 'views'.
    // Lista valida oggi: reach, views, profile_views, accounts_engaged, total_interactions, ...
    let igInsights: { data?: Array<{ name: string; values?: Array<{ value: number }> }> } = {};
    try {
      igInsights = await fetchMeta(`/${c.IG_BUSINESS_ID}/insights`, {
        metric: "reach,views,profile_views,accounts_engaged,total_interactions",
        period: "day",
        since: String(since),
        until: String(until),
        metric_type: "total_value",
      });
    } catch {
      igInsights = await fetchMeta(`/${c.IG_BUSINESS_ID}/insights`, {
        metric: "reach,views",
        since: String(since),
        until: String(until),
        metric_type: "total_value",
        period: "day",
      });
    }

    const row = {
      platform: "instagram" as const,
      account_id: c.IG_BUSINESS_ID,
      snapshot_date: today,
      followers_count: igInfo.followers_count ?? null,
      reach_28d: sumMetricValues(igInsights, "reach"),
      // Meta IG v18+: 'impressions' rinominato in 'views' (content views)
      impressions_28d: firstAvailableMetric(sumMetricValues(igInsights, "views"), sumMetricValues(igInsights, "impressions")),
      profile_views_28d: sumMetricValues(igInsights, "profile_views"),
      raw: { igInfo, igInsights },
    };

    const { error } = await sb
      .from("social_account_snapshots")
      .upsert(row, { onConflict: "platform,account_id,snapshot_date" });
    if (error) throw error;
    out.instagram = { followers: row.followers_count, reach_28d: row.reach_28d };
  } catch (e) {
    out.instagram = { error: String(e) };
  }

  // ---------------- FACEBOOK PAGE ----------------
  try {
    const fbInfo = await fetchMeta(`/${c.PAGE_ID}`, {
      fields: "fan_count,followers_count",
    });

    const until = Math.floor(Date.now() / 86_400_000) * 86400;
    const fbInsights = await fetchMeta(`/${c.PAGE_ID}/insights`, {
      metric: "page_media_view,page_views_total",
      period: "day",
      since: String(until - 28 * 86400),
      until: String(until),
    });

    const row = {
      platform: "facebook" as const,
      account_id: c.PAGE_ID,
      snapshot_date: today,
      followers_count: fbInfo.followers_count ?? fbInfo.fan_count ?? null,
      reach_28d: null,
      impressions_28d: sumMetricValues(fbInsights, "page_media_view"),
      profile_views_28d: sumMetricValues(fbInsights, "page_views_total"),
      raw: { fbInfo, fbInsights },
    };

    const { error } = await sb
      .from("social_account_snapshots")
      .upsert(row, { onConflict: "platform,account_id,snapshot_date" });
    if (error) throw error;
    out.facebook = { followers: row.followers_count, impressions_28d: row.impressions_28d };
  } catch (e) {
    out.facebook = { error: String(e) };
  }

  return out;
}

// ============================================================================
// POST INSIGHTS
// ============================================================================
async function snapshotPosts(): Promise<{ instagram: number; facebook: number; errors: string[] }> {
  const c = config();
  const sb = supabase();
  const cutoff = Date.now() - POSTS_LOOKBACK_DAYS * 86_400_000;
  const errors: string[] = [];
  let igCount = 0;
  let fbCount = 0;

  // ---------------- INSTAGRAM MEDIA ----------------
  try {
    const igMedia = await fetchMeta(`/${c.IG_BUSINESS_ID}/media`, {
      fields: "id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp",
      limit: String(POSTS_LIMIT),
    });

    for (const m of igMedia.data ?? []) {
      const publishedMs = new Date(m.timestamp).getTime();
      if (publishedMs < cutoff) continue;

      const isReel = m.media_product_type === "REELS";
      const isVideo = m.media_type === "VIDEO" || isReel;
      const isStory = m.media_product_type === "STORY";
      if (isStory) continue;

      const metricList = isVideo
        ? "reach,likes,comments,shares,saved,views,total_interactions"
        : "reach,likes,comments,shares,saved,total_interactions";

      let insights: { data?: Array<{ name: string; values?: Array<{ value: number }> }> } = {};
      try {
        insights = await fetchMeta(`/${m.id}/insights`, { metric: metricList });
      } catch (e) {
        errors.push(`IG ${m.id}: ${e}`);
        continue;
      }

      const reach = firstMetricValue(insights, "reach");
      const likes = firstMetricValue(insights, "likes");
      const comments = firstMetricValue(insights, "comments");
      const shares = firstMetricValue(insights, "shares");
      const saves = firstMetricValue(insights, "saved");
      const totalInteractions = firstMetricValue(insights, "total_interactions");
      const numerator = firstAvailableMetric(totalInteractions, sumKnownMetrics([likes, comments, shares, saves]));
      const engRate = engagementRate(numerator, reach);

      const { error } = await sb.from("social_post_insights").upsert(
        {
          platform: "instagram",
          snapshot_at: new Date().toISOString(),
          external_post_id: m.id,
          published_at: m.timestamp,
          media_type: isReel ? "reel" : (m.media_type ?? "").toLowerCase() || "post",
          reach,
          impressions: null,
          likes,
          comments,
          shares,
          saves,
          video_views: isVideo ? firstMetricValue(insights, "views") : null,
          engagement_rate: engRate,
          caption: m.caption ?? "",
          permalink: m.permalink ?? null,
          thumbnail_url: m.thumbnail_url ?? m.media_url ?? null,
          raw: { media: m, insights },
        },
        { onConflict: "external_post_id,snapshot_date" },
      );
      if (error) errors.push(`upsert IG ${m.id}: ${error.message}`);
      else igCount++;
    }
  } catch (e) {
    errors.push(`IG list: ${e}`);
  }

  // ---------------- FACEBOOK POSTS ----------------
  try {
    const fbPosts = await fetchMeta(`/${c.PAGE_ID}/posts`, {
      fields: "id,message,permalink_url,created_time,full_picture,attachments{media_type}",
      limit: String(POSTS_LIMIT),
    });

    for (const p of fbPosts.data ?? []) {
      const publishedMs = new Date(p.created_time).getTime();
      if (publishedMs < cutoff) continue;

      let insights: { data?: Array<{ name: string; values?: Array<{ value: unknown }> }> } = {};
      try {
        insights = await fetchMeta(`/${p.id}/insights`, {
          metric:
            "post_media_view,post_total_media_view_unique,post_activity_by_action_type,post_reactions_by_type_total",
        });
      } catch (e) {
        errors.push(`FB ${p.id}: ${e}`);
        continue;
      }

      // Meta può restituire la stessa metrica sia giornaliera sia cumulativa.
      const lifetime = { data: insights.data?.filter((item) => !("period" in item) || item.period === "lifetime") };
      const getNum = (name: string) => firstMetricValue(lifetime, name);
      const getObj = (name: string) =>
        lifetime.data?.find((d) => d.name === name)?.values?.[0]?.value as
          | Record<string, number>
          | undefined;

      const reach = getNum("post_total_media_view_unique");
      const impressions = getNum("post_media_view");
      const activity = getObj("post_activity_by_action_type");
      const engaged = activity ? Object.values(activity).reduce((sum, n) => sum + Number(n), 0) : null;
      const reactions = getObj("post_reactions_by_type_total") ?? {};
      const likes = getObj("post_reactions_by_type_total") != null
        ? Object.values(reactions).reduce((s, v) => s + (Number(v) || 0), 0)
        : null;
      const engRate = engagementRate(engaged, reach);

      const { error } = await sb.from("social_post_insights").upsert(
        {
          platform: "facebook",
          snapshot_at: new Date().toISOString(),
          external_post_id: p.id,
          published_at: p.created_time,
          media_type: p.attachments?.data?.[0]?.media_type ?? "post",
          reach,
          impressions,
          likes,
          comments: activity?.comment ?? null,
          shares: activity?.share ?? null,
          saves: null,
          video_views: null,
          engagement_rate: engRate,
          caption: p.message ?? "",
          permalink: p.permalink_url ?? null,
          thumbnail_url: p.full_picture ?? null,
          raw: { post: p, insights },
        },
        { onConflict: "external_post_id,snapshot_date" },
      );
      if (error) errors.push(`upsert FB ${p.id}: ${error.message}`);
      else fbCount++;
    }
  } catch (e) {
    errors.push(`FB list: ${e}`);
  }

  return { instagram: igCount, facebook: fbCount, errors };
}

async function recordPipelineRun(args: {
  task: string;
  status: 'success' | 'partial' | 'error';
  startedAt: string;
  recordsWritten?: number;
  partialErrors?: string[];
  errorMessage?: string;
  metadata?: Record<string, unknown>;
}) {
  const { error } = await supabase().from('social_pipeline_runs').insert({
    pipeline: 'social-insights-fetcher',
    task: args.task,
    provider: 'meta',
    status: args.status,
    started_at: args.startedAt,
    completed_at: new Date().toISOString(),
    records_written: args.recordsWritten ?? 0,
    partial_errors: args.partialErrors ?? [],
    error_message: args.errorMessage ?? null,
    metadata: args.metadata ?? {},
  });
  if (error) console.error('social_pipeline_runs insert failed:', error.message);
}

// ============================================================================
// HTTP HANDLER
// ============================================================================
Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("POST only", { status: 405 });
  }

  // Auth: shared secret in header
  const incoming = req.headers.get("x-insights-secret");
  if (!incoming || incoming !== config().SHARED_SECRET) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const body = await req.json().catch(() => ({})) as { task?: string };
  const task = body.task ?? "all";

  const start = Date.now();
  const startedAt = new Date(start).toISOString();
  const result: Record<string, unknown> = { task };

  try {
    if (task === "account_snapshot" || task === "all") {
      result.account_snapshot = await snapshotAccounts();
    }
    if (task === "post_insights" || task === "all") {
      result.post_insights = await snapshotPosts();
    }
    if (task === "refresh_view" || task === "all") {
      const { error } = await supabase().rpc("social_insights_refresh");
      result.refresh_view = error ? { error: error.message } : "ok";
    }
    const postResult = result.post_insights as { instagram?: number; facebook?: number; errors?: string[] } | undefined;
    const accountResult = result.account_snapshot as { instagram?: { error?: string }; facebook?: { error?: string } } | undefined;
    const errors = [
      ...(postResult?.errors ?? []),
      ...(accountResult?.instagram?.error ? [`Instagram account: ${accountResult.instagram.error}`] : []),
      ...(accountResult?.facebook?.error ? [`Facebook account: ${accountResult.facebook.error}`] : []),
      ...(typeof result.refresh_view === 'object' && result.refresh_view ? [`Refresh view: ${JSON.stringify(result.refresh_view)}`] : []),
    ];
    await recordPipelineRun({
      task,
      status: pipelineStatus(errors),
      startedAt,
      recordsWritten: (postResult?.instagram ?? 0) + (postResult?.facebook ?? 0),
      partialErrors: errors,
      metadata: { duration_ms: Date.now() - start },
    });
  } catch (e) {
    await recordPipelineRun({ task, status: 'error', startedAt, errorMessage: String(e) });
    return new Response(
      JSON.stringify({ ok: false, error: String(e), partial: result }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  return new Response(
    JSON.stringify({ ok: true, duration_ms: Date.now() - start, ...result }),
    { headers: { "Content-Type": "application/json" } },
  );
});
