'use client';
import {supportsIgTags,normalizeIgHandle,igTagSummary,suggestIgTags,igTagLimit,IG_KNOWN_PAGES} from '@/lib/social/instagram-tags';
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
import { useCallback, useEffect, useRef, useState } from 'react';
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
  scheduledIgTags?:string[]|null;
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
  privateRightsApproved?:boolean;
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
  const [selectedVariantId,setSelectedVariantId]=useState<string|null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);
  const [approvalAction, setApprovalAction] = useState<'approve' | 'reject' | null>(null);

  const updateApproval = async (action: 'approve' | 'reject', approveRights=false) => {
    if (action === 'reject' && !confirm('Scartare questo pacchetto? Non verrà pubblicato.')) return;
    setApprovalAction(action);
    try {
      const response = await socialRequest(`/api/social/drafts/${draftId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...(action==='approve'&&approveRights?{rightsConfirmed:true}:{}),privateReviewDigest:data?.privateReviewDigest }),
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
  const verifyRights = isPrivateDraft||variants.some(v=>v.asset_meta?.editorial?.sources?.some(s=>s.rights==='da_verificare'));
  const sourceImage = source?.image_url ?? source?.thumbnail_url;
  const visibleVariantId=variants.some(v=>v.id===selectedVariantId)?selectedVariantId:variants[0]?.id;
  const isApproved = isPrivateDraft?(data.privateRightsApproved===true||draft.status==='published'):(Boolean(draft.approved_at) || draft.status === 'approved');

  return (
    <div className="vstack" style={{ gap: 'var(--s3)' }}>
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

      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="typ-h1" style={{minWidth:0,overflowWrap:'anywhere'}}>{draft.title}</h1>
        {isApproved&&<span className="pill" style={{color:'var(--ok)',borderColor:'var(--ok)'}}>Approvato</span>}
      </div>
      {data.sourceChanged&&<div className="card card-body" role="alert">
        <strong>Pill modificata o non disponibile</strong><p className="typ-caption mt-1">Controlla la fonte prima di procedere. Questa versione non può essere approvata.</p>
      </div>}
      {/* Variants */}
      <nav aria-label="Canali del pacchetto" className="flex flex-wrap gap-2">
        {variants.map(v=>{const m=PLATFORM_META[v.platform],TabIcon=m.Icon;return <button key={v.id} type="button" className={`btn ${visibleVariantId===v.id?'btn-primary':'btn-ghost'}`} style={{flex:'1 1 124px',minWidth:0,height:'auto',padding:'10px 12px'}} aria-pressed={visibleVariantId===v.id} onClick={()=>setSelectedVariantId(v.id)}><TabIcon className="w-4 h-4 shrink-0"/><span className="text-left min-w-0"><span className="block">{m.label}</span><small className="block font-normal">{STATUS_LABEL[v.status].label}</small></span></button>})}
      </nav>
      <div className="vstack" style={{ gap: 'var(--s4)' }}>
        {variants.map(v => (
          <div key={v.id} hidden={v.id!==visibleVariantId}><VariantCard draftTitle={draft.title} sourceTitle={source?.title??''} variant={v} privateReviewDigest={data.privateReviewDigest??null} privateRightsApproved={data.privateRightsApproved===true} privatePublishEnabled={data.privatePublishEnabled===true} draftApproved={draft.status!=='cancelled'&&(isApproved || !draft.requires_approval)} scheduleEnabled={data.scheduleEnabled===true} sourcePublished={data.sourcePublished===true} onChanged={load} /></div>
        ))}
      </div>
      {draft.requires_approval && draft.status !== 'cancelled'&&!isApproved && (
        <section className="card card-body" aria-labelledby="approval-title" style={{ borderColor: isApproved ? 'color-mix(in oklab, var(--ok) 35%, transparent)' : 'color-mix(in oklab, var(--accent-raw) 35%, transparent)' }}>
          <div className="flex items-start gap-3 flex-wrap">
            <ShieldCheck className="w-5 h-5 mt-0.5" style={{ color: isApproved ? 'var(--ok)' : 'var(--accent-raw)' }} />
            <div className="grow min-w-0">
              <h2 id="approval-title" className="typ-label">Da approvare</h2>
              <p className="typ-caption mt-1" style={{ color: 'var(--text-muted)' }}>
                {verifyRights?'Approva immagini, testi e diritti d’uso per questa revisione, inclusi eventuali crediti. Approvare non pubblica nulla.':'Controlla visual e caption. Approvare non pubblica nulla automaticamente.'}
              </p>
            </div>
            {!isApproved && (
              <div className="flex gap-2 flex-wrap w-full sm:w-auto">
                <button className="btn btn-primary btn-sm grow sm:grow-0" disabled={approvalAction !== null || (isPrivateDraft&&!data.privateReviewDigest)} onClick={() => updateApproval('approve',verifyRights)}>
                  {approvalAction === 'approve' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} {verifyRights?'Approva contenuto e diritti':'Approva'}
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
        <details className="card card-body"><summary className="typ-label">Sorgente</summary><div className="flex items-center gap-3 mt-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={sourceImage} alt="" style={{ width: 80, height: 80, borderRadius: 'var(--r-sm)', objectFit: 'cover' }} />
          <div className="grow min-w-0">
            <div className="typ-micro" style={{ color: 'var(--text-muted)' }}>Sorgente</div>
            <div className="typ-label truncate">{source?.title ?? source?.id}</div>
          </div>
        </div></details>
      )}

      {editorial && <details className="card card-body vstack-tight">
        <summary className="typ-label">Controllo editoriale e fonti</summary>
        <p>{editorial.angle}</p>
        <EditorialMemory research={editorial.research} draftId={draftId} request={socialRequest} />
        {editorial.review && <p className="typ-caption">{editorial.review}</p>}
        <details><summary>Foto e diritti · solo per la redazione</summary>
          {editorial.sources?.map((s,i)=><p key={i}>{i+1}. {s.page?.startsWith('https://') ? <a href={s.page} target="_blank" rel="noopener noreferrer">{s.credit} ↗</a> : s.credit}{s.author && ' · '+s.author}{s.width && s.height ? ' · '+s.width+' × '+s.height : ''}{s.rights==='da_verificare' && ' · Diritti da verificare'}</p>)}
        </details>
        {editorial.audit && <details><summary>Valutazione AI della bozza iniziale</summary><p className="typ-caption">{Object.entries(editorial.audit.scores).map(([k,v])=>k+' '+v+'/10').join(' · ')}</p></details>}
      </details>}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────
   VariantCard — preview asset + caption editor + publish button
   ────────────────────────────────────────────────────────────────── */

function VariantCard({ draftTitle,sourceTitle,variant, privateReviewDigest, privateRightsApproved, privatePublishEnabled, draftApproved, scheduleEnabled,sourcePublished,onChanged }: { draftTitle:string;sourceTitle:string;variant: Variant; privateReviewDigest:string|null; privateRightsApproved:boolean; privatePublishEnabled:boolean; draftApproved: boolean; scheduleEnabled:boolean; sourcePublished:boolean; onChanged: () => void }) {
  const meta = PLATFORM_META[variant.platform] ?? PLATFORM_META.instagram;

  const [captionDraft, setCaptionDraft] = useState(variant.caption ?? '');
  const [savingCaption, setSavingCaption] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [scheduleOpen,setScheduleOpen]=useState<'later'|null>(null);
  const [queueNotice,setQueueNotice]=useState<{expected:string;dueAt:string}|null>(null);
  const [scheduleAt,setScheduleAt]=useState(()=>romeInput(new Date(variant.scheduled_at??Date.now()+3600000)));
  const [scheduling,setScheduling]=useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** Carousel slide navigation (per asset_urls multi-image) */
  const [slideIdx, setSlideIdx] = useState(0);
  const swipe=useRef<{id:number;x:number;y:number}|null>(null);
  const [tagsOpen,setTagsOpen]=useState(false);
  const [tagInput,setTagInput]=useState('');
  const [tagError,setTagError]=useState('');
  const [tagEdit,setTagEdit]=useState<{baseStored:string;tags:string[]}|null>(null);
  const tagLimit=igTagLimit(variant.format);
  const tagEligible=supportsIgTags(variant.platform,variant.format);
  const tagStored=variant.scheduledIgTags??null;
  const storedKey=JSON.stringify(tagStored);
  const tags=tagEdit?.baseStored===storedKey&&['asset_ready','scheduled'].includes(variant.status)?tagEdit.tags:(tagStored??[]);
  const tagIntent=tagEligible&&(tags.length>0||tagStored!==null);
  const tagEditable=scheduleEnabled&&tagEligible&&['asset_ready','scheduled'].includes(variant.status);
  const suggestions=suggestIgTags([draftTitle,sourceTitle,variant.caption??''].join(' '));
  const tagSummary=igTagSummary(tags);
  const queuedTagsChanged=variant.status==='scheduled'&&JSON.stringify(tags)!==JSON.stringify(tagStored??[]);
  const setTags=(next:string[])=>{setTagEdit({baseStored:storedKey,tags:next});setTagError('')};
  const addTag=(raw:string)=>{
    const value=normalizeIgHandle(raw);
    if(!value){setTagError('Inserisci un nome utente Instagram valido.');return;}
    if(tags.includes(value)){setTagError('Tag già presente.');return;}
    if(tags.length>=tagLimit){setTagError(`Massimo ${tagLimit} tag.`);return;}
    setTags([...tags,value]);setTagInput('');
  };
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
    if (publishing||tagIntent||tagInput.trim()||(privateDeck&&!privatePublishEnabled)) return;
    if (!confirm(`Pubblicare ora su ${meta.label}? Andrà online subito sulla pagina LAVIKA.${tagEligible?' Tag: nessuno.':''}`)) return;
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
    if(scheduling||captionDirty||queuePending||(!cancel&&tagInput.trim()))return;
    const instant=romeInstant(scheduleAt);
    if(!cancel&&!immediate&&(!instant||Date.parse(instant)<=Date.now()+30000)){setActionError('Scegli un orario futuro valido (Roma).');return;}
    if(!cancel&&privateDeck&&!privateRightsApproved){setActionError('Approva contenuto e diritti per questa revisione.');return;}
    if(immediate&&(!immediateVariant(variant,variant.platform,tagIntent)||(variant.asset_meta?.atlasReview===true&&!sourcePublished)||(privateDeck&&!privateReviewDigest)||!draftApproved||!scheduleEnabled))return;
    const tagLine=tagEligible?` Tag: ${tagSummary}.`:'';
    const rightsLine=privateDeck?'':' Confermi anche i diritti d’uso e gli eventuali obblighi di credito per questo contenuto?';
    if(!confirm(immediate?`Inserire in coda per pubblicare su ${meta.label}? Solo questo canale. La presa in carico richiede di solito 45–105 s; attendi lo stato Pubblicato.${tagLine}${rightsLine}`:cancel?'Annullare la programmazione?':`Programmare su ${meta.label} il ${scheduleAt.replace('T',' ')} (ora di Roma)? Il post verrà pubblicato automaticamente.${tagLine}${rightsLine}`))return;
    setScheduling(true);setActionError(null);
    try {
      const r=await socialRequest(`/api/social/variants/${variant.id}/schedule`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,cancel,...(immediate?{immediate:true,channel:variant.platform}:{local:scheduleAt}),...(!cancel?(privateDeck?{reuseApprovedRights:true}:{rightsConfirmed:true}):{}),...(!cancel&&tagEligible?{igUserTags:tags}:{}),digest:privateReviewDigest,expected:variant.updated_at})});
      const b=await r.json();if(!r.ok||!b.ok)throw Error(b.error||'Errore programmazione');
      setScheduleOpen(null);setQueueNotice(immediate&&b.queued===true&&typeof b.dueAt==='string'?{expected:variant.updated_at,dueAt:b.dueAt}:null);onChanged();
    }catch(e){setActionError(e instanceof Error?e.message:'Errore');}finally{setScheduling(false)}
  };
  const isImage = variant.asset_type === 'image';
  const isVideo = variant.asset_type === 'video';
  const hasAsset = (privateDeck&&privateCount>=1)||Boolean(variant.asset_url) || Boolean(variant.asset_urls?.length);
  const assetCanPublish = hasAsset && (variant.status === 'asset_ready' || variant.status === 'scheduled' || (!privateDeck&&variant.status === 'failed'));
  const canPublish = assetCanPublish && variant.status!=='scheduled' && !(variant.status==='failed'&&variant.scheduled_at) && draftApproved && (!privateDeck||privatePublishEnabled);
  const isPublished = variant.status === 'published';
  const queuePending=queueNotice?.expected===variant.updated_at;
  const canOfferImmediate=scheduleEnabled&&draftApproved&&hasAsset&&(!privateDeck||(privateRightsApproved&&Boolean(privateReviewDigest)))&&immediateVariant(variant,variant.platform,tagIntent);
  const immediateBlocked=variant.asset_meta?.atlasReview===true&&!sourcePublished;
  const canLegacyPublish=canPublish&&!canOfferImmediate&&!tagIntent;
  const showTagPanel=tagEligible&&(tagEditable||tagStored!==null);

  // Constrain preview height on mobile so the card stays usable.
  // On tablet+ (md), switch to 2-col side-by-side.
  return (
    <div
      className="card variant-card"
      style={{
        padding: 12,
        borderColor: isPublished ? 'color-mix(in oklab, var(--ok) 30%, transparent)' : 'var(--hairline-soft)',
      }}
    >
      <div className="variant-card-grid">
        <style>{`@media(max-width:767px){.variant-card .variant-asset{max-height:68vh;max-width:100%}} @media(min-width:768px){.variant-card .variant-card-grid{grid-template-columns:minmax(260px,400px) minmax(0,1fr)}}`}</style>
        {/* Asset preview */}
        <div className="variant-asset" onTouchStart={e=>{
          if(!slides||e.touches.length!==1){swipe.current=null;return;}
          const t=e.touches[0];swipe.current={id:t.identifier,x:t.clientX,y:t.clientY};
        }} onTouchMove={e=>{if(e.touches.length!==1)swipe.current=null}} onTouchCancel={()=>{swipe.current=null}} onTouchEnd={e=>{
          const start=swipe.current;swipe.current=null;
          if(!slides||!start||e.touches.length!==0||e.changedTouches.length!==1)return;
          const t=e.changedTouches[0];if(t.identifier!==start.id)return;
          const dx=t.clientX-start.x,dy=t.clientY-start.y;
          if(Math.abs(dx)>=45&&Math.abs(dx)>Math.abs(dy)*1.3)setSlideIdx(i=>Math.max(0,Math.min(slides.length-1,i+(dx<0?1:-1))));
        }} style={{
          background: 'var(--card-muted)',
          borderRadius: 'var(--r-sm)',
          overflow: 'hidden',
          aspectRatio: variant.asset_meta?.width && variant.asset_meta?.height
            ? `${variant.asset_meta.width} / ${variant.asset_meta.height}`
            : '4 / 5',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          position: 'relative',
          touchAction:slides?'pan-y':undefined,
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
        <span className="typ-label">{variant.format==='carousel'?'Carosello':variant.format==='story'||variant.format==='story_video'?'Storia':variant.format==='feed_post'?'Post':variant.format}</span>
        {/* Caption editor */}
        {(!['story','story_video'].includes(variant.format)||Boolean(variant.caption)||Boolean(captionDraft))&&<div style={{ marginTop: 8 }}>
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
        </div>}
        {showTagPanel&&<section aria-label="Tag Instagram" style={{border:'1px solid var(--hairline-soft)',borderRadius:'var(--r-sm)',padding:'10px 12px',minWidth:0}}>
          <button type="button" className="btn btn-ghost btn-sm w-full justify-between" aria-expanded={tagsOpen} onClick={()=>setTagsOpen(!tagsOpen)}>
            <span>Tag Instagram · {tags.length}/{tagLimit}</span><span>{tagsOpen?'Chiudi':tagEditable?'Modifica':'Vedi'}</span>
          </button>
          {(!tagsOpen||variant.status==='scheduled')&&<p className="typ-caption break-words" style={{marginTop:4,color:'var(--text-muted)'}}>{variant.status==='scheduled'?<>In coda: {igTagSummary(tagStored??[])}</>:tagSummary}</p>}
          {queuedTagsChanged&&<p className="typ-caption" style={{color:'var(--warning)'}}>Modifiche da confermare: {tagSummary}. La coda conserva la scelta precedente finché non confermi.</p>}
          {tagsOpen&&<div className="space-y-2 mt-2">
            {tags.map(t=><span key={t} className="pill mr-1 mb-1 inline-flex items-center gap-1" style={{maxWidth:'100%',overflowWrap:'anywhere'}}>@{t}{tagEditable&&<button type="button" aria-label={`Rimuovi @${t}`} onClick={()=>setTags(tags.filter(x=>x!==t))}>×</button>}</span>)}
            {tagEditable&&<>
              <p className="typ-caption">{variant.format==='carousel'?'Tag sulla prima foto.':'Menzioni nella Storia.'} Nessun invio finché non confermi.</p>
              <div className="flex flex-wrap gap-2">
                <input type="text" aria-label="Nome utente Instagram" placeholder="@nomeutente" autoComplete="off" autoCapitalize="none" spellCheck={false} value={tagInput} onChange={e=>{setTagInput(e.target.value);setTagError('')}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addTag(tagInput)}}} className="input flex-1 min-w-0" />
                <button type="button" className="btn btn-ghost btn-sm" disabled={!tagInput.trim()||tags.length>=tagLimit} onClick={()=>addTag(tagInput)}>Aggiungi</button>
              </div>
              {tagError&&<p role="alert" className="typ-caption" style={{color:'var(--danger)'}}>{tagError}</p>}
              <p className="typ-micro">Suggeriti · seleziona tu</p>
              <div className="flex flex-wrap gap-1">{suggestions.filter(t=>!tags.includes(t)).map(t=><button key={t} type="button" className="btn btn-ghost btn-sm" disabled={tags.includes(t)||tags.length>=tagLimit} onClick={()=>addTag(t)}>+ @{t}</button>)}</div>
              <details><summary className="typ-caption">Altre pagine</summary><div className="flex flex-wrap gap-1 mt-2">{IG_KNOWN_PAGES.filter(t=>!suggestions.includes(t)&&!tags.includes(t)).map(t=><button key={t} type="button" className="btn btn-ghost btn-sm" disabled={tags.includes(t)||tags.length>=tagLimit} onClick={()=>addTag(t)}>+ @{t}</button>)}</div></details>
              {tags.length>0&&<button type="button" className="btn btn-ghost btn-sm" onClick={()=>setTags([])}>Rimuovi tutti</button>}
            </>}
          </div>}
        </section>}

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
          {canLegacyPublish && (
            <button onClick={publishNow} disabled={publishing||Boolean(tagInput.trim())} className="btn btn-primary btn-sm">
              {publishing
                ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Pubblicazione…</>
                : <><Send className="w-3.5 h-3.5" /> Pubblica subito</>}
            </button>
          )}
          {canOfferImmediate&&<button className="btn btn-primary btn-sm" disabled={scheduling||captionDirty||immediateBlocked||queuePending||Boolean(tagInput.trim())} onClick={()=>schedule(false,true)}><Send className="w-3.5 h-3.5" /> Pubblica subito</button>}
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
              {scheduleEnabled && draftApproved && hasAsset && ['asset_ready','scheduled'].includes(variant.status) && ['instagram','facebook'].includes(variant.platform) && ['carousel','story','story_video','feed_post'].includes(variant.format) && (!privateDeck||(privateRightsApproved&&Boolean(privateReviewDigest))) && <button className="btn btn-ghost btn-sm" disabled={scheduling||captionDirty||queuePending||Boolean(tagInput.trim())} onClick={()=>{setScheduleOpen(scheduleOpen==='later'?null:'later')}}><Clock className="w-3.5 h-3.5" /> {variant.status==='scheduled'?'Modifica orario':'Programma'}</button>}
              {variant.status==='scheduled'&&<button className="btn btn-ghost btn-sm" disabled={scheduling} onClick={()=>schedule(true)}>Annulla programmazione</button>}
              {!privateDeck&&!['scheduled','publishing'].includes(variant.status)&&<button onClick={removeVariant} disabled={deleting} className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }}>
                <Trash2 className="w-3.5 h-3.5" /> Rimuovi
              </button>}
            </>
          )}
        </div>
        {canOfferImmediate&&immediateBlocked&&<p className="typ-caption">Pubblica prima la Pill per procedere subito.</p>}
        {variant.status==='scheduled'&&variant.scheduled_at&&<p role="status" className="typ-caption mt-2">Programmato su {meta.label} · {new Intl.DateTimeFormat('it-IT',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Rome'}).format(new Date(variant.scheduled_at))} · Roma</p>}
        {(queuePending||(queueNotice!==null&&variant.status==='scheduled'&&Date.parse(queueNotice.dueAt)===Date.parse(variant.scheduled_at??'')))&&<p role="status" className="typ-caption mt-2">Richiesta inserita in coda per {meta.label}. La pubblicazione non è ancora confermata.</p>}
        {scheduleOpen==='later'&&<section aria-label={`Programmazione ${meta.label}`} className="space-y-2 border rounded-lg p-3 mt-2">
           <label className="block" htmlFor={`schedule-${variant.id}`}>Data e ora · Roma</label>
           <input id={`schedule-${variant.id}`} type="datetime-local" value={scheduleAt} min={romeInput(new Date(Date.now()+60000))} onChange={e=>setScheduleAt(e.target.value)} className="w-full max-w-full" />
           <p className="typ-caption">Pubblicazione automatica anche a Control chiuso. Se l'orario viene superato di oltre 15 minuti o il contenuto cambia, il post non parte.</p>
           <button className="btn btn-primary btn-sm" onClick={()=>schedule(false)} disabled={scheduling||captionDirty||Boolean(tagInput.trim())}>{privateDeck?'Conferma programmazione':'Conferma programmazione e diritti'}</button>
        </section>}
        {variant.asset_meta?.width&&<details className="typ-caption" style={{color:'var(--text-muted)'}}><summary>Dettagli tecnici</summary>{variant.asset_meta.width}×{variant.asset_meta.height}{privateDeck?' · Anteprima privata':''}</details>}
      </div>
      </div>
    </div>
  );
}
