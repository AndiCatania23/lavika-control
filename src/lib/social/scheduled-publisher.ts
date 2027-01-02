import {supportsIgTags,validIgTags} from './instagram-tags';
import {
  publishFbPhotoPost, publishIgPhotoPost,
  publishIgStoryPhoto, publishIgStoryVideo,
  publishFbStoryPhoto, publishFbStoryVideo,
  publishIgCarouselPost, publishFbCarouselPost,
} from '@/lib/meta/publisher';
import { rewriteToPublicBase, MEDIA_PUBLIC_BASE_URL } from '@/lib/r2MediaClient';

/**
 * Build a publicly fetchable asset URL that Meta will accept.
 *
 * Strategia:
 *  A) Se MEDIA_PUBLIC_BASE_URL è settato a custom domain (es.
 *     media.lavikasport.app), riscrivo asset_url legacy `pub-*.r2.dev`
 *     → custom domain. Direct pass, niente hop Vercel. PREFERITO.
 *  B) Fallback al proxy Vercel `/api/social/asset-proxy/[variantId]`
 *     se per qualche motivo non riusciamo a riscrivere (custom domain
 *     non configurato).
 *
 * Cloudflare R2 `pub-*.r2.dev` raw è blacklistato da Instagram
 * (error 9004), quindi MAI passare quel dominio direttamente a Meta.
 */
function getPublicAssetUrl(req: Request, variantId: string, assetUrl: string): string {
  const isCustomDomain = !MEDIA_PUBLIC_BASE_URL.includes('pub-') || !MEDIA_PUBLIC_BASE_URL.includes('.r2.dev');
  if (isCustomDomain) {
    const rewritten = rewriteToPublicBase(assetUrl);
    if (rewritten && !rewritten.includes('pub-') && !rewritten.includes('.r2.dev')) {
      return rewritten;
    }
  }
  // Fallback: Vercel proxy
  const baseUrl =
    process.env.NEXT_PUBLIC_SITE_URL
    ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null)
    ?? `https://${new URL(req.url).host}`;
  return `${baseUrl}/api/social/asset-proxy/${variantId}`;
}


export async function publishPreparedVariant(req:Request,variant:{id:string;platform:string;format:string;caption?:string|null;asset_url:string;asset_urls:string[]},igUserTags?:string[]) {
 if(igUserTags!==undefined&&(!supportsIgTags(variant.platform,variant.format)||!validIgTags(igUserTags,variant.format)))throw Error('Invalid scheduled Instagram tags');
 const id=variant.id;const isCarousel=variant.format==='carousel';
    let result: { id: string; permalink?: string; external_post_url?: string };

    // Costruisci URL trusted per Meta: custom domain R2 (preferito) o proxy Vercel (fallback)
    // Per carousel rewriteToPublicBase è idempotente sulle URL già su custom domain.
    const publicAssetUrl = isCarousel ? '' : getPublicAssetUrl(req, id, variant.asset_url);
    const publicAssetUrls: string[] = isCarousel
      ? (variant.asset_urls as string[]).map((u) => rewriteToPublicBase(u) ?? u)
      : [];

    /* Routing platform × format. Format è quello selezionato nel Composer:
         feed_post  → Feed (foto)
         story      → Story 24h (foto)
         story_video → Story 24h (video)
         reel       → Reel feed permanente (video) — TBD
         carousel   → Album foto multi-slide (IG + FB)
       Riferimento: src/app/(console)/social/composer/page.tsx PLATFORMS array.
       Per il fix del bug "ogni cosa va al Feed" (2026-04-30) il routing
       per 'story' va a publishIgStoryPhoto / publishFbStoryPhoto (NON a
       publishXxxPhotoPost che è solo Feed). */
    const fmt = variant.format;
    const caption = variant.caption ?? '';

    if (variant.platform === 'instagram') {
      if (fmt === 'story_video') {
        const r = await publishIgStoryVideo({ videoUrl: publicAssetUrl, caption,igUserTags });
        result = { id: r.id, permalink: r.permalink };
      } else if (fmt === 'story') {
        const r = await publishIgStoryPhoto({ imageUrl: publicAssetUrl, caption,igUserTags });
        result = { id: r.id, permalink: r.permalink };
      } else if (fmt === 'feed_post') {
        const r = await publishIgPhotoPost({ imageUrl: publicAssetUrl, caption });
        result = { id: r.id, permalink: r.permalink };
      } else if (fmt === 'carousel') {
        const r = await publishIgCarouselPost({ imageUrls: publicAssetUrls, caption,igUserTags });
        result = { id: r.id, permalink: r.permalink };
      } else {
        throw new Error(`Format '${fmt}' su Instagram non ancora supportato (TODO: reel)`);
      }
    } else if (variant.platform === 'facebook') {
      if (fmt === 'story_video') {
        const r = await publishFbStoryVideo({ videoUrl: publicAssetUrl, caption });
        result = { id: r.post_id ?? r.id, permalink: r.permalink_url };
      } else if (fmt === 'story') {
        const r = await publishFbStoryPhoto({ imageUrl: publicAssetUrl, caption });
        result = { id: r.post_id ?? r.id, permalink: r.permalink_url };
      } else if (fmt === 'feed_post') {
        const r = await publishFbPhotoPost({ imageUrl: publicAssetUrl, caption });
        result = { id: r.post_id ?? r.id, permalink: r.permalink_url };
      } else if (fmt === 'carousel') {
        const r = await publishFbCarouselPost({ imageUrls: publicAssetUrls, caption });
        result = { id: r.post_id ?? r.id, permalink: r.permalink_url };
      } else {
        throw new Error(`Format '${fmt}' su Facebook non ancora supportato (TODO: reel)`);
      }
    } else {
      throw new Error(`Platform '${variant.platform}' non supportata in questa versione`);
    }

return result;
}
