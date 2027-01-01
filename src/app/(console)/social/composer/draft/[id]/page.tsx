'use client';
import {immediateVariant} from '@/lib/social/schedule-immediate';
import {romeInput,romeInstant} from '@/lib/pillSchedule';

import {PrivateEditorialPreview} from '@/components/PrivateEditorialPreview';
import {EditorialMemory, type Research} from '@/components/EditorialMemory';
import Link from 'next/link';
import { supabase } from '@/lib/supabaseClient';

async function socialRequest(url: string, init: RequestInit) {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session) headers.set('Authorization', 'Bearer ' + data.session.access_token);
  return fetch(url, { ...init, headers });
}
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, RefreshCw, Send, CheckCircle2, AlertTriangle, ImageIcon,
  Instagram, Facebook, ExternalLink, Trash2, Save, Clock, X, ShieldCheck,
} from 'lucide-react';

interface Variant {
  id: string;
  draft_id: string;
  platform: 'instagram' | 'facebook' | 'tiktok';
  format: string;
  caption: string | null;
  hashtags: string[] | null;
  asset_url: string | null;
  /** Array URLs per carousel multi-slide. NULL per asset single. */
  asset_urls: string[] | null;
  asset_type: 'image' | 'video' | 'album' | null;
  asset_meta: { width?: number; height?: number; mime?: string; recipe?: string; atlasReview?:boolean; slides_count?: number; editorial?: { research?:Research; angle:string; review:string; previews?:string[]; audit?:{scores:Record<string,number>}; sources:{credit:string;page:string|null;author?:string;rights?:string;width?:number;height?:number}[] } } | null;
  caption_needs_review?: boolean;
  scheduled_at: string | null;
  updated_at:string;
  published_at: string | null;
  external_post_id: string | null;
  external_post_url: string | null;
  status: 'draft' | 'asset_pending' | 'asset_ready' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'skipped';
  error: string | null;
  latestJob: { status: string; error: string | null; attempts: number } | null;
  /** Stato del caption-engine job (Ollama on-premise). Pending = la caption
   *  attuale è il placeholder defaultCaption, completed = caption è il hook
   *  generato + hashtag tier-based. */
  captionJob: { status: string; last_error: string | null; attempts: number; completed_at: string | null } | null;
}

interface Source {
  id: string;
  title?: string | null;
  image_url?: string | null;
  thumbnail_url?: string | null;
  type?: string;
  pill_category?: string | null;
}

interface DraftResponse {
  draft: {
    id: string;
    title: string;
    source_type: string;
    status: string;
    requires_approval: boolean;
    approved_at: string | null;
    created_at: string;
  };
  variants: Variant[];
  source: Source | null;
  atlasReview?: boolean;
  sourceChanged?: boolean;
  privateReviewDigest?: string|null;
  privatePublishEnabled?: boolean;
  scheduleEnabled?:boolean;
  sourcePublished?:boolean;
}

const PLATFORM_META = {
  instagram: { Icon: Instagram, color: '#E1306C', label: 'Instagram' },
  facebook:  { Icon: Facebook,  color: '#1877F2', label: 'Facebook'  },
  tiktok:    { Icon: ImageIcon, color: '#000',    label: 'TikTok'    },
} as const;

const STATUS_LABEL: Record<Variant['status'], { label: string; color: string }> = {
  draft:         { label: 'Bozza',         color: 'var(--text-muted)' },
  asset_pending: { label: 'Asset in coda', color: 'var(--info)'       },
  asset_ready:   { label: 'Pronto',        color: 'var(--ok)'         },
  scheduled:     { label: 'Programmato',   color: 'var(--accent-raw)' },
  publishing:    { label: 'In pubblicazione', color: 'var(--info)'    },
  published:     { label: 'Pubblicato',    color: 'var(--ok)'         },
  failed:        { label: 'Errore',        color: 'var(--danger)'     },
  skipped:       { label: 'Saltato',       color: 'var(--text-muted)' },
};

export default function DraftPreviewPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const draftId = params.id;

  const [data, setData] = useState<DraftResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [approvalAction, setApprovalAction] = useState<'approve' | 'reject' | null>(null);

  const updateApproval = async (action: 'approve' | 'reject') => {
    if (action === 'reject' && !confirm('Scartare questo pacchetto? Non verrà pubblicato.')) return;
    setApprovalAction(action);
    try {
      const response = await socialRequest(`/api/social/drafts/${draftId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, rightsConfirmed,privateReviewDigest:data?.privateReviewDigest }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      if (action === 'reject') router.push('/social/drafts');
      else await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Errore approvazione');
    } finally {
      setApprovalAction(null);
    }
  };

  const deleteDraft = async () => {
    if (!confirm(`Eliminare l'intero pacchetto "${data?.draft.title}" e tutti gli asset R2?`)) return;
    setDeletingDraft(true);
    try {
      const r = await socialRequest(`/api/social/drafts/${draftId}`, { method: 'DELETE' });
      if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`);
      router.push('/social/drafts');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Errore eliminazione');
      setDeletingDraft(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await socialRequest(`/api/social/drafts/${draftId}`, { cache: 'no-store' });
      const json = await res.json() as DraftResponse | { error: string };
      if (!res.ok) {
        setError((json as { error: string }).error || `HTTP ${res.status}`);
      } else {
        setData(json as DraftResponse);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore');
    } finally {
      setLoading(false);
    }
  }, [draftId]);

  useEffect(() => { load(); }, [load]);

  // Polling: refresh ogni 3s finché c'è work in corso.
  // Include: asset generation, publishing, caption-engine generation (~47s cold).
  useEffect(() => {
    if (!data) return;
    const needsPolling = data.variants.some(v => {
      if (v.status === 'asset_pending' || v.status === 'publishing') return true;
      // Caption-engine on Mac: pending finche daemon non scrive la caption hook
      const cs = v.captionJob?.status;
      if (cs === 'queued' || cs === 'claimed') return true;
      return false;
    });
    const dueNow=data.variants.filter(v=>v.status==='scheduled'&&v.scheduled_at).map(v=>Date.parse(v.scheduled_at!));
    if(!needsPolling&&!dueNow.length)return;
    const wait=needsPolling?3000:Math.min(60000,Math.max(15000,Math.min(...dueNow)-Date.now()));
    const t=setTimeout(()=>{if(document.visibilityState==='visible')void load();},wait);
    const refresh=()=>{if(document.visibilityState==='visible')void load()};
    document.addEventListener('visibilitychange',refresh);
    return ()=>{clearTimeout(t);document.removeEventListener('visibilitychange',refresh)};
  }, [data, load]);

  if (loading && !data) {
    return (
      <div className="vstack" style={{ gap: 'var(--s5)' }}>
        <div className="flex items-center justify-center h-32">
          <div className="w-7 h-7 border-2 border-[color:var(--accent-raw)] border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="vstack" style={{ gap: 'var(--s5)' }}>
        <Link href="/social" className="btn btn-ghost btn-sm self-start">
          <ArrowLeft className="w-4 h-4" /> Social
        </Link>
        <div className="card card-body" style={{ borderColor: 'var(--danger)' }}>
          <p style={{ color: 'var(--danger)' }}>Errore: {error}</p>
        </div>
      </div>
    );
  }

  const { draft, variants, source } = data;
  const editorial = variants[0]?.asset_meta?.editorial;
  const isPrivateDraft=variants.some(v=>v.asset_meta?.recipe==='editorial_private_v1');
  const verifyRights = isPrivateDraft||editorial?.sources?.some(s => s.rights === 'da_verificare');
  const sourceImage = source?.image_url ?? source?.thumbnail_url;
  const isApproved = Boolean(draft.approved_at) || draft.status === 'approved';

  return (
    <div className="vstack" style={{ gap: 'var(--s5)' }}>
      <div className="flex items-center gap-2 flex-wrap">
        <Link href="/social/drafts" className="btn btn-ghost btn-sm">
          <ArrowLeft className="w-4 h-4" /> Bozze
        </Link>
        <div className="grow" />
        <button onClick={load} className="btn btn-ghost btn-sm">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Ricarica
        </button>
        {!isPrivateDraft&&<button
          onClick={deleteDraft}
          disabled={deletingDraft}
          className="btn btn-ghost btn-sm"
          style={{ color: 'var(--danger)' }}
        >
          {deletingDraft
            ? <><RefreshCw className="w-4 h-4 animate-spin" /> Eliminazione…</>
            : <><X className="w-4 h-4" /> Elimina pacchetto</>}
        </button>}
      </div>

      <div>
        <h1 className="typ-h1">{draft.title}</h1>
        <p className="typ-caption mt-1" style={{ color: 'var(--text-muted)' }}>
          Pacchetto {draft.source_type} · {variants.length} variant{variants.length === 1 ? 'e' : 'i'} ·
          stato bozza: <strong>{draft.status}</strong>
        </p>
      </div>

      {data.atlasReview && <div className="card card-body" role={data.sourceChanged?'alert':'status'}>
        <strong>{data.sourceChanged ? 'Pill modificata o non disponibile' : 'Bozza privata · ATLAS'}</strong>
        <p className="typ-caption mt-1">{data.sourceChanged
          ? 'Controlla la fonte prima di procedere. Questa versione non può essere approvata.'
          : data.scheduleEnabled?'Rivedi immagini e testi, approva il pacchetto e pubblica subito o programma ogni canale con conferma esplicita. La Pill deve essere pubblicata prima dell’invio.':'Puoi rivedere le immagini, modificare i testi e approvare il materiale. Nessun invio ai social.'}</p>
      </div>}
      {editorial && <section className="card card-body vstack-tight">
        <h3>Controllo editoriale</h3>
        <p>{editorial.angle}</p>
        <EditorialMemory research={editorial.research} draftId={draftId} request={socialRequest} />
        {editorial.review && <p className="typ-caption">{editorial.review}</p>}
        <details><summary>Foto e diritti · solo per la redazione</summary>
          {editorial.sources?.map((s,i)=><p key={i}>{i+1}. {s.page?.startsWith('https://') ? <a href={s.page} target="_blank" rel="noopener noreferrer">{s.credit} ↗</a> : s.credit}{s.author && ' · '+s.author}{s.width && s.height ? ' · '+s.width+' × '+s.height : ''}{s.rights==='da_verificare' && ' · Diritti da verificare'}</p>)}
        </details>
        {editorial.audit && <details><summary>Valutazione AI della bozza iniziale</summary><p className="typ-caption">{Object.entries(editorial.audit.scores).map(([k,v])=>k+' '+v+'/10').join(' · ')}</p></details>}
        {verifyRights && !isApproved && <label className="typ-caption"><input type="checkbox" checked={rightsConfirmed} onChange={e=>setRightsConfirmed(e.target.checked)} /> Ho verificato i diritti d’uso e gli eventuali obblighi di credito delle foto.</label>}
      </section>}
      {draft.requires_approval && draft.status !== 'cancelled' && (
        <section className="card card-body" aria-labelledby="approval-title" style={{ borderColor: isApproved ? 'color-mix(in oklab, var(--ok) 35%, transparent)' : 'color-mix(in oklab, var(--accent-raw) 35%, transparent)' }}>
          <div className="flex items-start gap-3 flex-wrap">
            <ShieldCheck className="w-5 h-5 mt-0.5" style={{ color: isApproved ? 'var(--ok)' : 'var(--accent-raw)' }} />
            <div className="grow min-w-0">
              <h2 id="approval-title" className="typ-label">{isApproved ? 'Pacchetto approvato' : 'Da approvare'}</h2>
              <p className="typ-caption mt-1" style={{ color: 'var(--text-muted)' }}>
                {isApproved ? (data.scheduleEnabled&&!data.sourceChanged?'Revisione approvata. Puoi pubblicare subito o programmare i singoli canali disponibili qui sotto.':isPrivateDraft&&!data.privatePublishEnabled?'Revisione approvata; pubblicazione privata non disponibile.':'Le varianti pronte possono essere pubblicate singolarmente.') : 'Controlla visual e caption. Approvare non pubblica nulla automaticamente.'}
              </p>
            </div>
            {!isApproved && (
              <div className="flex gap-2 flex-wrap w-full sm:w-auto">
                <button className="btn btn-primary btn-sm grow sm:grow-0" disabled={approvalAction !== null || (verifyRights && !rightsConfirmed)||(isPrivateDraft&&!data.privateReviewDigest)} onClick={() => updateApproval('approve')}>
                  {approvalAction === 'approve' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Approva
                </button>
                <button className="btn btn-ghost btn-sm grow sm:grow-0" disabled={approvalAction !== null} onClick={() => updateApproval('reject')} style={{ color: 'var(--danger)' }}>
                  <X className="w-4 h-4" /> Scarta
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Source preview */}
      {sourceImage && (
        <div className="card card-body flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={sourceImage} alt="" style={{ width: 80, height: 80, borderRadius: 'var(--r-sm)', objectFit: 'cover' }} />
          <div className="grow min-w-0">
            <div className="typ-micro" style={{ color: 'var(--text-muted)' }}>Sorgente</div>
            <div className="typ-label truncate">{source?.title ?? source?.id}</div>
          </div>
        </div>
      )}

      {/* Variants */}
      <div className="vstack" style={{ gap: 'var(--s4)' }}>
        {variants.map(v => (
          <VariantCard key={v.id} variant={v} privateReviewDigest={data.privateReviewDigest??null} privatePublishEnabled={data.privatePublishEnabled===true} draftApproved={draft.status!=='cancelled'&&(isApproved || !draft.requires_approval)} scheduleEnabled={data.scheduleEnabled===true} sourcePublished={data.sourcePublished===true} onChanged={load} />
        ))}
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────
   VariantCard — preview asset + caption editor + publish button
   ────────────────────────────────────────────────────────────────── */

function VariantCard({ variant, privateReviewDigest, privatePublishEnabled, draftApproved, scheduleEnabled,sourcePublished,onChanged }: { variant: Variant; privateReviewDigest:string|null; privatePublishEnabled:boolean; draftApproved: boolean; scheduleEnabled:boolean; sourcePublished:boolean; onChanged: () => void }) {
  const meta = PLATFORM_META[variant.platform] ?? PLATFORM_META.instagram;
  const Icon = meta.Icon;
  const statusInfo = STATUS_LABEL[variant.status];

  const [captionDraft, setCaptionDraft] = useState(variant.caption ?? '');
  const [savingCaption, setSavingCaption] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [scheduleOpen,setScheduleOpen]=useState<'now'|'later'|null>(null);
  const [queueNotice,setQueueNotice]=useState<{expected:string;dueAt:string}|null>(null);
  const [scheduleAt,setScheduleAt]=useState(()=>romeInput(new Date(variant.scheduled_at??Date.now()+3600000)));
  const [rightsFor,setRightsFor]=useState<string|null>(null);
  const rightsKey=variant.updated_at+'|'+(privateReviewDigest??'');
  const scheduleRights=rightsFor===rightsKey;
  const setScheduleRights=(checked:boolean)=>setRightsFor(checked?rightsKey:null);
  const [scheduling,setScheduling]=useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** Carousel slide navigation (per asset_urls multi-image) */
  const [slideIdx, setSlideIdx] = useState(0);
  const privateDeck=variant.asset_meta?.recipe==='editorial_private_v1';
  const privateCount=privateDeck?Math.max(0,Math.min(8,variant.asset_meta?.slides_count??0)):0;
  const slides = privateDeck?(privateCount>1?Array.from({length:privateCount},(_,i)=>String(i+1)):null):variant.asset_urls && variant.asset_urls.length > 1 ? variant.asset_urls : null;
  const webPreview = privateDeck?undefined:variant.asset_meta?.editorial?.previews?.[slideIdx];
  const displayedAssetUrl = privateDeck?null:slides ? slides[slideIdx] : variant.asset_url;

  const captionDirty = captionDraft !== (variant.caption ?? '');

  const saveCaption = async () => {
    setSavingCaption(true);
    setActionError(null);
    try {
      const r = await socialRequest(`/api/social/variants/${variant.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caption: captionDraft }),
      });
      if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`);
      onChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Errore');
    } finally {
      setSavingCaption(false);
    }
  };

  const publishNow = async () => {
    if (publishing||(privateDeck&&!privatePublishEnabled)) return;
    if (!confirm(`Pubblicare ora su ${meta.label}? Andrà online subito sulla pagina LAVIKA.`)) return;
    setPublishing(true);
    setActionError(null);
    try {
      const r = await socialRequest(`/api/social/variants/${variant.id}/publish`, { method: 'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true}) });
      const data = await r.json() as { ok: boolean; error?: string };
      if (!r.ok || !data.ok) throw new Error(data.error || `HTTP ${r.status}`);
      onChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Errore');
    } finally {
      setPublishing(false);
    }
  };

  const removeVariant = async () => {
    if (!confirm('Rimuovere questa variante dal pacchetto?')) return;
    setDeleting(true);
    try {
      const r = await socialRequest(`/api/social/variants/${variant.id}`, { method: 'DELETE' });
      if (!r.ok) throw new Error((await r.json()).error || `HTTP ${r.status}`);
      onChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Errore');
    } finally {
      setDeleting(false);
    }
  };

  const schedule=async(cancel:boolean,immediate=false)=>{
    if(scheduling||captionDirty||queuePending)return;
    const instant=romeInstant(scheduleAt);
    if(!cancel&&!immediate&&(!instant||Date.parse(instant)<=Date.now()+30000||!scheduleRights)){setActionError('Scegli un orario futuro valido (Roma) e conferma i diritti.');return;}
    if(immediate&&(!immediateVariant(variant,variant.platform)||!scheduleRights||!sourcePublished||!privateReviewDigest||!draftApproved||!scheduleEnabled))return;
    if(!confirm(immediate?`Inserire in coda per pubblicare su ${meta.label}? Il contenuto sarà inviato al primo ciclo utile, solo su questo canale.`:cancel?'Annullare la programmazione?':`Programmare su ${meta.label} il ${scheduleAt.replace('T',' ')} (ora di Roma)? Il post verrà pubblicato automaticamente.`))return;
    setScheduling(true);setActionError(null);
    try {
      const r=await socialRequest(`/api/social/variants/${variant.id}/schedule`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,cancel,...(immediate?{immediate:true,channel:variant.platform}:{local:scheduleAt}),rightsConfirmed:scheduleRights,digest:privateReviewDigest,expected:variant.updated_at})});
      const b=await r.json();if(!r.ok||!b.ok)throw Error(b.error||'Errore programmazione');
      setScheduleOpen(null);setScheduleRights(false);setQueueNotice(immediate&&b.queued===true&&typeof b.dueAt==='string'?{expected:variant.updated_at,dueAt:b.dueAt}:null);onChanged();
    }catch(e){setActionError(e instanceof Error?e.message:'Errore');}finally{setScheduling(false)}
  };
  const isImage = variant.asset_type === 'image';
  const isVideo = variant.asset_type === 'video';
  const hasAsset = (privateDeck&&privateCount>=1)||Boolean(variant.asset_url) || Boolean(variant.asset_urls?.length);
  const assetCanPublish = hasAsset && (variant.status === 'asset_ready' || variant.status === 'scheduled' || (!privateDeck&&variant.status === 'failed'));
  const canPublish = assetCanPublish && variant.status!=='scheduled' && !(variant.status==='failed'&&variant.scheduled_at) && draftApproved && (!privateDeck||privatePublishEnabled);
  const isPublished = variant.status === 'published';
  const queuePending=queueNotice?.expected===variant.updated_at;
  const canOfferImmediate=scheduleEnabled&&draftApproved&&hasAsset&&Boolean(privateReviewDigest)&&immediateVariant(variant,variant.platform);

  // Constrain preview height on mobile so the card stays usable.
  // On tablet+ (md), switch to 2-col side-by-side.
  return (
    <div
      className="card variant-card"
      style={{
        padding: 16,
        borderColor: isPublished ? 'color-mix(in oklab, var(--ok) 30%, transparent)' : 'var(--hairline-soft)',
      }}
    >
      <div className="variant-card-grid">
        {/* Asset preview */}
        <div className="variant-asset" style={{
          background: 'var(--card-muted)',
          borderRadius: 'var(--r-sm)',
          overflow: 'hidden',
          aspectRatio: variant.asset_meta?.width && variant.asset_meta?.height
            ? `${variant.asset_meta.width} / ${variant.asset_meta.height}`
            : '4 / 5',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          position: 'relative',
        }}>
          {privateDeck&&privateCount>0&&<PrivateEditorialPreview variantId={variant.id} index={slideIdx+1} total={privateCount} revision={privateReviewDigest}/> }
          {displayedAssetUrl && isImage && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img key={displayedAssetUrl} src={webPreview || displayedAssetUrl} onError={e=>{if(webPreview && e.currentTarget.src===webPreview)e.currentTarget.src=displayedAssetUrl}} alt={slides ? "Slide "+(slideIdx+1)+" di "+slides.length : ""} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          )}
          {displayedAssetUrl && isVideo && (
            <video
              src={displayedAssetUrl}
              controls
              muted
              playsInline
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          )}
          {!variant.asset_url && variant.status === 'asset_pending' && (
            <div className="vstack-tight items-center" style={{ color: 'var(--text-muted)' }}>
              <div className="w-7 h-7 border-2 border-[color:var(--accent-raw)] border-t-transparent rounded-full animate-spin" />
              <span className="typ-caption">In generazione…</span>
            </div>
          )}
          {!variant.asset_url && variant.status === 'failed' && (
            <div className="vstack-tight items-center" style={{ color: 'var(--danger)' }}>
              <AlertTriangle className="w-7 h-7" />
              <span className="typ-caption">Errore generazione</span>
            </div>
          )}

          {/* Carousel slide navigator — solo se asset_urls multi-slide */}
          {slides && (
            <>
              {/* Frecce nav left/right */}
              {slideIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setSlideIdx(slideIdx - 1)}
                  aria-label="Slide precedente"
                  style={{
                    position: 'absolute',
                    left: 8, top: '50%', transform: 'translateY(-50%)',
                    width: 36, height: 36, borderRadius: '50%',
                    background: 'rgba(255,255,255,0.92)',
                    color: '#E40521', fontWeight: 700, fontSize: 18,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'pointer', border: 'none',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
                  }}
                >‹</button>
              )}
              {slideIdx < slides.length - 1 && (
                <button
                  type="button"
                  onClick={() => setSlideIdx(slideIdx + 1)}
                  aria-label="Slide successiva"
                  style={{
                    position: 'absolute',
                    right: 8, top: '50%', transform: 'translateY(-50%)',
                    width: 36, height: 36, borderRadius: '50%',
                    background: 'rgba(255,255,255,0.92)',
                    color: '#E40521', fontWeight: 700, fontSize: 18,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'pointer', border: 'none',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
                  }}
                >›</button>
              )}
              {/* Pagination dots in basso */}
              <div style={{
                position: 'absolute', bottom: 8, left: 0, right: 0,
                display: 'flex', justifyContent: 'center', gap: 6,
              }}>
                {slides.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSlideIdx(i)}
                    aria-label={`Slide ${i + 1}`}
                    style={{
                      width: 8, height: 8, borderRadius: '50%',
                      background: i === slideIdx ? '#FFFFFF' : 'rgba(255,255,255,0.45)',
                      border: 'none', padding: 0, cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
              {/* Counter top-right */}
              <div style={{
                position: 'absolute', top: 8, right: 8,
                background: 'rgba(0,0,0,0.5)',
                color: '#FFFFFF',
                fontSize: 11, fontWeight: 600,
                padding: '3px 8px', borderRadius: 10,
                pointerEvents: 'none',
              }}>{slideIdx + 1}/{slides.length}</div>
            </>
          )}
        </div>

      {/* Right side: meta + caption + actions */}
      <div className="vstack-tight" style={{ minWidth: 0 }}>
        <div className="flex items-center gap-2 flex-wrap">
          <Icon className="w-4 h-4" style={{ color: meta.color }} />
          <span className="typ-label">{meta.label}</span>
          <span className="pill" style={{ fontSize: 10, padding: '2px 8px' }}>{variant.format}</span>
          <span className="grow" />
          <span
            className="pill"
            style={{ fontSize: 10, padding: '2px 8px', color: statusInfo.color, borderColor: statusInfo.color }}
          >
            {statusInfo.label}
          </span>
        </div>

        {variant.asset_meta?.width && (
          <div className="typ-micro" style={{ color: 'var(--text-muted)' }}>
            {variant.asset_meta.width}×{variant.asset_meta.height}
            {privateDeck ? <> · Anteprima privata</> : variant.asset_meta.recipe && <> · {variant.asset_meta.recipe}</>}
          </div>
        )}

        {/* Caption editor */}
        <div style={{ marginTop: 8 }}>
          <div className="flex items-center gap-2 mb-1">
            <label className="typ-micro" style={{ color: 'var(--text-muted)' }}>Caption</label>
            {(variant.captionJob?.status === 'queued' || variant.captionJob?.status === 'claimed') && (
              <span className="typ-micro flex items-center gap-1" style={{ color: 'var(--accent-raw)' }}>
                <RefreshCw className="w-3 h-3 animate-spin" />
                Hook AI in generazione (~45s)…
              </span>
            )}
            {variant.captionJob?.status === 'failed' && (
              <span className="typ-micro" style={{ color: 'var(--warning)' }}>
                ⚠ Caption AI fallita, mostro placeholder
              </span>
            )}
          </div>
          <textarea
            value={captionDraft}
            onChange={e => setCaptionDraft(e.target.value)}
            disabled={isPublished || publishing || variant.status==='scheduled'||variant.status==='publishing'}
            rows={4}
            className="input"
            style={{ resize: 'vertical', minHeight: 80, fontFamily: 'inherit', fontSize: 13 }}
          />
          {captionDirty && !isPublished && (
            <button onClick={saveCaption} disabled={savingCaption} className="btn btn-ghost btn-sm mt-2">
              {savingCaption
                ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Salvataggio…</>
                : <><Save className="w-3.5 h-3.5" /> Salva caption</>}
            </button>
          )}
        </div>

        {/* Error from variant or action */}
        {(variant.error || actionError) && (
          <div className="card card-body mt-2" style={{ borderColor: 'var(--danger)', background: 'color-mix(in oklab, var(--danger) 8%, var(--card))', padding: '8px 12px' }}>
            <p className="typ-micro" style={{ color: 'var(--danger)', whiteSpace: 'pre-wrap', fontFamily: 'monospace' }}>
              {actionError || variant.error}
            </p>
          </div>
        )}

        {/* Action buttons */}
        <div className="flex items-center gap-2 flex-wrap mt-3">
          {canPublish && (
            <button onClick={publishNow} disabled={publishing} className="btn btn-primary btn-sm">
              {publishing
                ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Pubblicazione…</>
                : <><Send className="w-3.5 h-3.5" /> Pubblica subito</>}
            </button>
          )}
          {canOfferImmediate&&<button className="btn btn-primary btn-sm" disabled={scheduling||captionDirty||!sourcePublished||queuePending} onClick={()=>{setScheduleRights(false);setScheduleOpen(scheduleOpen==='now'?null:'now')}}><Send className="w-3.5 h-3.5" /> Pubblica subito</button>}
          {canOfferImmediate&&!sourcePublished&&<span className="typ-caption">Pubblica prima la Pill per procedere subito.</span>}
          {privateDeck && draftApproved && !privatePublishEnabled && !isPublished && variant.status!=='scheduled' && <span className="typ-caption">{scheduleEnabled&&privateReviewDigest?'Anteprima protetta · invio con conferma':'Pubblicazione privata non disponibile · anteprima protetta'}</span>}
          {assetCanPublish && !draftApproved && !privateDeck && (
            <span className="typ-caption" style={{ color: 'var(--text-muted)' }}>Approva il pacchetto per pubblicare</span>
          )}
          {isPublished && variant.external_post_url && (
            <a
              href={variant.external_post_url}
              target="_blank"
              rel="noreferrer"
              className="btn btn-ghost btn-sm"
              style={{ color: 'var(--ok)' }}
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Apri post <ExternalLink className="w-3 h-3" />
            </a>
          )}
          {!isPublished && (
            <>
              {scheduleEnabled && draftApproved && hasAsset && ['asset_ready','scheduled'].includes(variant.status) && ['instagram','facebook'].includes(variant.platform) && ['carousel','story','story_video','feed_post'].includes(variant.format) && (!privateDeck||Boolean(privateReviewDigest)) && <button className="btn btn-ghost btn-sm" disabled={scheduling||captionDirty||queuePending} onClick={()=>{setScheduleRights(false);setScheduleOpen(scheduleOpen==='later'?null:'later')}}><Clock className="w-3.5 h-3.5" /> {variant.status==='scheduled'?'Modifica orario':'Programma'}</button>}
              {variant.status==='scheduled'&&<button className="btn btn-ghost btn-sm" disabled={scheduling} onClick={()=>schedule(true)}>Annulla programmazione</button>}
              {!privateDeck&&!['scheduled','publishing'].includes(variant.status)&&<button onClick={removeVariant} disabled={deleting} className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }}>
                <Trash2 className="w-3.5 h-3.5" /> Rimuovi
              </button>}
            </>
          )}
        </div>
        {variant.status==='scheduled'&&variant.scheduled_at&&<p role="status" className="typ-caption mt-2">Programmato su {meta.label} · {new Intl.DateTimeFormat('it-IT',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Rome'}).format(new Date(variant.scheduled_at))} · Roma</p>}
        {scheduleOpen==='now'&&canOfferImmediate&&<section aria-label={`Pubblica subito su ${meta.label}`} className="space-y-2 border rounded-lg p-3 mt-2">
           <label className="flex items-center gap-2"><input type="checkbox" checked={scheduleRights} onChange={e=>setScheduleRights(e.target.checked)}/> Ho verificato la revisione e i diritti per {meta.label}.</label>
           <p className="typ-caption">Solo su {meta.label}. La presa in carico richiede di solito 45–105 secondi. Attendi lo stato Pubblicato.</p>
           <button className="btn btn-primary btn-sm" disabled={scheduling||!scheduleRights||captionDirty||!sourcePublished||queuePending} onClick={()=>schedule(false,true)}>Conferma su {meta.label}</button>
        </section>}
        {(queuePending||(queueNotice!==null&&variant.status==='scheduled'&&Date.parse(queueNotice.dueAt)===Date.parse(variant.scheduled_at??'')))&&<p role="status" className="typ-caption mt-2">Richiesta inserita in coda per {meta.label}. La pubblicazione non è ancora confermata.</p>}
        {scheduleOpen==='later'&&<section aria-label={`Programmazione ${meta.label}`} className="space-y-2 border rounded-lg p-3 mt-2">
           <label className="block" htmlFor={`schedule-${variant.id}`}>Data e ora · Roma</label>
           <input id={`schedule-${variant.id}`} type="datetime-local" value={scheduleAt} min={romeInput(new Date(Date.now()+60000))} onChange={e=>setScheduleAt(e.target.value)} className="w-full max-w-full" />
           <label className="flex items-center gap-2"><input type="checkbox" checked={scheduleRights} onChange={e=>setScheduleRights(e.target.checked)}/> Ho verificato la revisione e i diritti per {meta.label}.</label>
           <p className="typ-caption">Pubblicazione automatica anche a Control chiuso. Se l'orario viene superato di oltre 15 minuti o il contenuto cambia, il post non parte.</p>
           <button className="btn btn-primary btn-sm" onClick={()=>schedule(false)} disabled={scheduling||!scheduleRights||captionDirty}>Conferma programmazione</button>
        </section>}
      </div>
      </div>
    </div>
  );
}
