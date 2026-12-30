'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clock3, Inbox, LockKeyhole, MessageCircle, RefreshCw, ThumbsUp } from 'lucide-react';
import { controlAuthFetch } from '@/lib/control-auth-fetch';
import { supabase } from '@/lib/supabaseClient';
import styles from '../community-ux.module.css';

type Item = {
  id: string;
  kind: 'reply' | 'dm' | 'like';
  state: 'proposed' | 'claimed' | 'reviewed' | 'rejected';
  suggested_text: string | null;
  evidence_verified: boolean;
  body_digest: string;
  created_at: string;
  expires_at: string;
  context_available_for_lookup?: boolean;
  reply_readiness_available?: boolean;
};
type Filter = 'pending' | 'finished';
type Action = 'claim' | 'reviewed' | 'rejected';
type ContextData = { comment: { excerpt: string; time: string | null; possiblyTruncated: boolean }; post: { time: string | null } };
type ContextState = { id: string; state: 'loading' } | { id: string; state: 'ready'; data: ContextData; validUntil: number } | { id: string; state: 'error'; message: string };

function parseContextData(v: unknown): ContextData | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as {comment?: Record<string, unknown>; post?: Record<string, unknown>};
  const validTime = (t: unknown): t is string | null => t === null || typeof t === 'string' && Number.isFinite(Date.parse(t));
  if (!x.comment || !x.post || typeof x.comment.excerpt !== 'string' || x.comment.excerpt.length > 2000 ||
      typeof x.comment.possiblyTruncated !== 'boolean' || !validTime(x.comment.time) || !validTime(x.post.time)) return null;
  return {comment: {excerpt: x.comment.excerpt, time: x.comment.time, possiblyTruncated: x.comment.possiblyTruncated}, post: {time: x.post.time}};
}

function contextError(code: unknown, status: number) {
  if (status === 401) return 'Sessione scaduta. Accedi nuovamente a Control.';
  if (status === 403) return 'Accesso al contesto non disponibile.';
  if (status === 429) return 'Limite temporaneo. Riprova più tardi.';
  if (code === 'provider_reauth_required') return 'Il collegamento Instagram richiede una verifica. Nessuna azione è stata inviata.';
  if (code === 'ownership_unverified' || code === 'bounded_incomplete') return 'Post o commento non individuati nella ricerca limitata.';
  if (code === 'comment_unavailable') return 'Commento non disponibile o non incluso nelle pagine consultate.';
  if (status === 404) return 'Contesto non disponibile per questa proposta.';
  return 'Collegamento non disponibile al momento.';
}


const STATE = {
  proposed: { label: 'Da rivedere', badge: 'pill-info' },
  claimed: { label: 'In revisione', badge: 'pill-accent' },
  reviewed: { label: 'Rivista', badge: 'pill-ok' },
  rejected: { label: 'Scartata', badge: '' },
} as const;

const KIND = {
  reply: { title: 'Risposta a un commento', content: 'Risposta proposta', icon: MessageCircle },
  dm: { title: 'Risposta a un messaggio', content: 'Testo proposto', icon: MessageCircle },
  like: { title: 'Mi piace a un contenuto', content: 'Azione proposta', icon: ThumbsUp },
} as const;

function isPending(i: Item) { return i.state === 'proposed' || i.state === 'claimed'; }
function dateLabel(s: string) {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? 'Non disponibile' : new Intl.DateTimeFormat('it-IT', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome',
  }).format(d);
}

// The local draft is mounted only inside a verified, current reply context.
// No network, persistence, agent feedback or outbound action occurs here.
function PrivateReplyEditor({ item, validUntil, locked }: { item: Item; validUntil: number; locked: boolean }) {
  const original = item.suggested_text ?? '';
  const [draft, setDraft] = useState(original);
  const [editing, setEditing] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const lifecycle = useRef(0);
  const copying = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const restoreEditFocus = useRef(false);
  useEffect(() => {
    if (editing) {
      textarea.current?.focus();
    } else if (restoreEditFocus.current) {
      restoreEditFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    lifecycle.current += 1;
    return () => { lifecycle.current += 1; };
  }, []);
  const current = () => validUntil > Date.now() && Date.parse(item.expires_at) > Date.now();
  function changeDraft(next: string) {
    setDraft(next);
    setCopyState('idle');
  }
  async function copyReply() {
    if (locked || copying.current || !current() || !draft.trim() || document.visibilityState !== 'visible') return;
    if (!navigator.clipboard?.writeText) { setCopyState('error'); return; }
    copying.current = true;
    const generation = lifecycle.current;
    setCopyState('copying');
    try {
      await navigator.clipboard.writeText(draft);
      if (lifecycle.current === generation && current() && document.visibilityState === 'visible') setCopyState('copied');
    } catch {
      if (lifecycle.current === generation && current() && document.visibilityState === 'visible') setCopyState('error');
    } finally { copying.current = false; }
  }
  const editable = !locked && copyState !== 'copying';
  return (
    <section className="rounded-[var(--r)] vstack" aria-label="Risposta da copiare"
      style={{ border: '1px solid var(--hairline-soft)', padding: 'var(--s3)', minWidth: 0, gap: 'var(--s2)' }}>
      <p className="typ-label">Personalizza la risposta</p>
      <p className="typ-caption">Invio diretto non disponibile. Puoi copiare il testo e pubblicarlo tu su Instagram.</p>
      {!editing ? (
        <div className="flex flex-wrap gap-2">
          <button ref={editButton} type="button" className="btn btn-ghost w-full md:w-auto" disabled={!editable} onClick={() => {setEditing(true);setCopyState('idle');}}>Modifica il testo</button>
          <button type="button" className="btn btn-primary w-full md:w-auto" disabled={!editable || !draft.trim()} onClick={copyReply}>Copia risposta proposta</button>
        </div>
      ) : (
        <>
          <label htmlFor={'reply-draft-' + item.id} className="typ-label">La tua risposta (bozza locale)</label>
          <textarea ref={textarea} id={'reply-draft-' + item.id} className={styles.replyEditor} rows={4} value={draft}
            aria-describedby={'reply-local-' + item.id} disabled={!editable} spellCheck={false} autoCorrect="off" autoComplete="off" autoCapitalize="off" onChange={e => changeDraft(e.target.value)} />
          <p id={'reply-local-' + item.id} className="typ-caption">Non salvata: chiudendo il contesto, cambiando pagina o alla scadenza, perdi la modifica. La proposta originale resta invariata.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary w-full md:w-auto" disabled={!editable || !draft.trim()} onClick={copyReply}>Copia la tua risposta</button>
            <button type="button" className="btn btn-ghost w-full md:w-auto" disabled={!editable} onClick={() => {restoreEditFocus.current = true;changeDraft(original);setEditing(false);}}>Annulla modifica</button>
          </div>
        </>
      )}
      {copyState === 'copied' && <p role="status" className="typ-caption">Copiata negli appunti, non inviata su Instagram.</p>}
      {copyState === 'error' && <p role="alert" className="typ-caption">Copia non riuscita. Seleziona il testo e copialo manualmente.</p>}
      {copyState === 'copying' && <p role="status" className="typ-caption">Copia in corso…</p>}
    </section>
  );
}

// Explicit read-only provider check. Nothing is sent and no readiness proof is retained.
function ReplyReadinessCheck({item,validUntil,locked}:{item:Item;validUntil:number;locked:boolean}) {
  const request = useRef<AbortController|null>(null);
  const [state,setState]=useState<'idle'|'loading'|'observed'|'unavailable'>('idle');
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  const current=()=>validUntil>Date.now()&&Date.parse(item.expires_at)>Date.now()&&document.visibilityState==='visible';
  async function check() {
    if(locked||state==='loading'||request.current||!current())return;
    const controller=new AbortController();request.current=controller;setState('loading');
    try{
      const response=await controlAuthFetch('/api/social/community/proposals/'+encodeURIComponent(item.id)+'/reply-readiness',{method:'POST',signal:controller.signal});
      const data=await response.json().catch(()=>null);
      if(request.current===controller&&!controller.signal.aborted&&current())setState(response.ok&&data?.code==='comment_read_capability_observed'?'observed':'unavailable');
    }catch{if(request.current===controller&&!controller.signal.aborted&&current())setState('unavailable');}
    finally{if(request.current===controller)request.current=null;}
  }
  return <section className="rounded-[var(--r)] vstack" aria-label="Verifica collegamento Instagram" style={{border:'1px solid var(--hairline-soft)',padding:'var(--s3)',minWidth:0,gap:'var(--s2)'}}>
    <p className="typ-label">Collegamento risposte Instagram</p>
    <p className="typ-caption">La verifica controlla solo il collegamento al commento. Non invia nulla.</p>
    <button type="button" className="btn btn-ghost self-start" disabled={locked} aria-disabled={locked||state==='loading'} onClick={check}>{state==='loading'?'Verifica in corso…':'Verifica collegamento'}</button>
    {state==='observed'&&<p role="status" className="typ-caption">Lettura del commento verificata. L’invio diretto non è ancora attivo.</p>}
    {state==='unavailable'&&<p role="status" className="typ-caption">Verifica non disponibile per questo commento. Puoi usare la copia manuale; nessuna azione è stata inviata.</p>}
  </section>;
}

function ProposalCard({ item, locked, onDecide, context, onContext }: {
  item: Item; locked: boolean; onDecide: (i: Item, a: Action) => void; context: ContextState | null; onContext: (i: Item) => void
}) {
  const type = KIND[item.kind];
  const state = STATE[item.state];
  const Icon = type.icon;
  const expired = Date.parse(item.expires_at) <= Date.now();
  return (
    <article className="card" aria-label={type.title} style={{ minWidth: 0 }}>
      <div className="card-head flex-wrap" style={{ alignItems: 'flex-start' }}>
        <div className="flex items-start gap-3 grow min-w-0">
          <span className="inline-grid place-items-center shrink-0 rounded-[var(--r)]"
            style={{ width: 40, height: 40, background: 'var(--card-muted)', color: 'var(--text-muted-hi)' }}>
            <Icon size={20} strokeWidth={1.7} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="typ-h2" style={{ margin: 0, overflowWrap: 'anywhere' }}>{type.title}</h2>
            <p className="typ-caption mt-1">Proposta del {dateLabel(item.created_at)}</p>
          </div>
        </div>
        <span className={'pill ' + state.badge + ' ' + styles.status}>{state.label}</span>
      </div>
      <div className="card-body vstack" style={{ gap: 'var(--s4)' }}>
        <div className="vstack" style={{ gap: 'var(--s2)', minWidth: 0 }}>
          <p className="typ-label">{type.content}</p>
          <div className="rounded-[var(--r)]" style={{ background: 'var(--card-muted)', padding: 'var(--s3)', minWidth: 0 }}>
            <p className="typ-body" style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {item.kind === 'like' ? 'Mi piace proposto, non effettuato.' : item.suggested_text || 'Nessun testo disponibile.'}
            </p>
          </div>
        </div>
        {item.context_available_for_lookup === true && isPending(item) && !expired && (
          <div className="vstack" style={{ gap: 'var(--s2)', minWidth: 0 }}>
            <button type="button" className="btn btn-ghost self-start" aria-expanded={!!context} aria-controls={'context-' + item.id}
              onClick={() => onContext(item)} disabled={locked}>{context ? 'Chiudi contesto' : 'Apri contesto originale'}</button>
            {context && (
              <div id={'context-' + item.id} className="rounded-[var(--r)] vstack" style={{ background: 'var(--card-muted)', padding: 'var(--s3)', minWidth: 0, gap: 'var(--s2)' }}>
                {context.state === 'loading' ? <p role="status" className="typ-caption">Recupero il contesto…</p>
                  : context.state === 'error' ? <p role="status" className="typ-caption">{context.message}</p>
                  : context.validUntil > Date.now() ? (
                    <>
                      <p role="status" className="typ-label">Contesto ritrovato ora</p>
                      <blockquote className="typ-body" style={{margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>
                        {context.data.comment.excerpt}{context.data.comment.possiblyTruncated ? '…' : ''}
                      </blockquote>
                      {context.data.comment.possiblyTruncated && <p className="typ-caption">Estratto del commento.</p>}
                      <p className="typ-caption">Commento: {context.data.comment.time ? dateLabel(context.data.comment.time) : 'Data non disponibile'} · Post: {context.data.post.time ? dateLabel(context.data.post.time) : 'Data non disponibile'}</p>
                      <p className="typ-caption">Testo restituito ora dal collegamento. Non dimostra lo stato di visibilità o l’esatta versione al momento della proposta.</p>
                    </>
                  ) : <p role="status" className="typ-caption">Contesto scaduto.</p>}
              </div>
            )}
          </div>
        )}
        {item.kind === 'reply' && item.context_available_for_lookup === true && isPending(item) && !expired && context?.state === 'ready' && context.validUntil > Date.now()
          && <PrivateReplyEditor key={'editor:' + item.id + ':' + item.body_digest + ':' + context.validUntil} item={item} validUntil={context.validUntil} locked={locked} />}
        {item.reply_readiness_available === true && item.kind === 'reply' && item.context_available_for_lookup === true && isPending(item) && !expired && context?.state === 'ready' && context.validUntil > Date.now()
          && <ReplyReadinessCheck key={'readiness:' + item.id + ':' + item.body_digest + ':' + context.validUntil} item={item} validUntil={context.validUntil} locked={locked} />}
        {item.context_available_for_lookup !== true && <div className="vstack" style={{ gap: 'var(--s1)', minWidth: 0 }}>
          <p className="typ-label">
            {item.evidence_verified ? 'Verifica tecnica registrata' : 'Contesto non verificato'}
          </p>
          <p className="typ-caption" style={{ margin: 0 }}>
            {item.kind === 'dm'
              ? 'Il messaggio originale non è visibile in questa coda.'
              : item.kind === 'like'
                ? 'Il contenuto originale non è visibile in questa coda.'
                : 'Il commento originale e il post non sono visibili in questa coda.'}
          </p>
        </div>}
        <div className="flex items-center gap-2 flex-wrap typ-caption" style={{ borderTop: '1px solid var(--hairline-soft)', paddingTop: 'var(--s3)' }}>
          <Clock3 size={15} aria-hidden />
          <span>{expired ? 'Proposta scaduta' : `Visibile fino al ${dateLabel(item.expires_at)}`}</span>
        </div>
        {isPending(item) && !expired && (
          <div className="flex gap-2 flex-wrap">
            {item.state === 'proposed' ? (
              <button type="button" className="btn btn-primary w-full md:w-auto" disabled={locked} onClick={() => onDecide(item, 'claim')}>
                Prendi in revisione
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-primary w-full md:w-auto" disabled={locked} onClick={() => onDecide(item, 'reviewed')}>
                  Segna come rivista
                </button>
                <button type="button" className="btn btn-ghost w-full md:w-auto" disabled={locked} onClick={() => onDecide(item, 'rejected')}>Scarta</button>
              </>
            )}
          </div>
        )}
        {item.state === 'reviewed' && <p className="typ-caption" style={{ margin: 0 }}>Revisione completata. Nessuna azione inviata.</p>}
        {item.state === 'rejected' && <p className="typ-caption" style={{ margin: 0 }}>Proposta scartata. Nessuna azione inviata.</p>}
      </div>
    </article>
  );
}

export default function Community() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [loading, setLoading] = useState(true);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>('pending');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const actionErrorRef = useRef<HTMLParagraphElement>(null);
  const [context, setContext] = useState<ContextState | null>(null);
  const contextRequest = useRef<{id: string; controller: AbortController; expiresAt: number; paneTimer?: number} | null>(null);
  const closeContext = useCallback(() => {
    const current=contextRequest.current;
    if(current?.paneTimer!==undefined)window.clearTimeout(current.paneTimer);
    current?.controller.abort();
    contextRequest.current = null;
    setContext(null);
  }, []);

  useEffect(() => {
    // No original content survives auth changes or component disposal.
    const { data: subscription } = supabase.auth.onAuthStateChange(event => {
      if (event !== 'INITIAL_SESSION') closeContext();
    });
    const onVisibility = () => { if (document.visibilityState === 'hidden') closeContext(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      subscription.subscription.unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      const current=contextRequest.current;
      if(current?.paneTimer!==undefined)window.clearTimeout(current.paneTimer);
      current?.controller.abort();
      contextRequest.current = null;
    };
  }, [closeContext]);

  useEffect(() => {
    const current = contextRequest.current;
    if (current && (current.expiresAt <= now || !items.some(i => i.id === current.id && i.context_available_for_lookup === true && isPending(i)))) closeContext();
  }, [items, now, closeContext]);

  function openContext(i: Item) {
    if (contextRequest.current?.id === i.id) { closeContext(); return; }
    const expiresAt = Date.parse(i.expires_at);
    if (busy || loading || i.context_available_for_lookup !== true || !isPending(i) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
    closeContext();
    const request: NonNullable<typeof contextRequest.current> = { id: i.id, controller: new AbortController(), expiresAt };
    contextRequest.current = request;
    setContext({ id: i.id, state: 'loading' });
    // Exactly one explicit click initiates the fetch. No effect/request retry or prefetch.
    const current = () => contextRequest.current === request && !request.controller.signal.aborted && request.expiresAt > Date.now();
    controlAuthFetch('/api/social/community/proposals/' + encodeURIComponent(i.id) + '/context', { signal: request.controller.signal })
      .then(async r => {
        const body = await r.json().catch(() => null);
        if (!current()) return;
        const parsed = r.ok && body?.code === 'verified_context' ? parseContextData(body.data) : null;
        if (parsed) {
          const until: unknown=body.validUntil,now=Date.now();
          if(typeof until!=='number'||!Number.isSafeInteger(until)||until<=now||until>now+300000) { closeContext(); return; }
          const validUntil=Math.min(until,request.expiresAt,now+300000);
          if(validUntil<=now) { closeContext(); return; }
          request.expiresAt=validUntil;
          request.paneTimer=window.setTimeout(()=>{if(contextRequest.current===request)closeContext();},Math.max(0,validUntil-Date.now()));
          setContext({ id: i.id, state: 'ready', data: parsed, validUntil });
        }
        else setContext({ id: i.id, state: 'error', message: contextError(body?.code, r.status) });
      })
      .catch(() => { if (current()) setContext({ id: i.id, state: 'error', message: 'Collegamento non disponibile al momento.' }); });
  }


  // The endpoint returns only non-expired records, but an open tab can outlive
  // an item. Recompute locally at the next expiry (and on resume/focus).
  // This deliberately does not poll the network or change stored data.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const next = Math.min(...items.map(i => Date.parse(i.expires_at)).filter(t => t > now));
    const timer = Number.isFinite(next) ? window.setTimeout(tick, Math.min(2147483647, Math.max(0, next - Date.now() + 10))) : undefined;
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [items, now]);

  // A successful action reloads the card. Restore keyboard focus to the
  // actual result rather than letting it fall back to the document body.
  useEffect(() => {
    if (!loading && notice) noticeRef.current?.focus();
    if (!loading && actionError) actionErrorRef.current?.focus();
  }, [notice, actionError, loading]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError('');
    controlAuthFetch('/api/social/community/proposals', { signal: controller.signal })
      .then(async r => {
        if (!r.ok) throw Error(r.status === 401 ? 'Sessione scaduta. Accedi nuovamente a Control.'
          : r.status === 403 ? 'Non hai accesso alle proposte Community.'
          : r.status === 503 ? 'La coda Community non è disponibile al momento.' : 'Impossibile caricare le proposte.');
        return await r.json();
      })
      .then(d => {
        if (!active) return;
        if (!Array.isArray(d.items)) throw Error('Risposta non valida. Riprova.');
        setNow(Date.now());
        setItems(d.items);
      })
      .catch(e => {
        if (active) {
          setItems([]);
          setError(e instanceof Error && e.message === 'Accedi a Control'
            ? 'Sessione scaduta. Accedi nuovamente a Control.'
            : e instanceof Error ? e.message : 'Impossibile caricare le proposte.');
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [rev]);

  function refresh() { closeContext(); setNotice(''); setActionError(''); setRev(n => n + 1); }

  async function decide(i: Item, action: Action) {
    if (busy || loading || Date.parse(i.expires_at) <= Date.now()) return;
    closeContext();
    setBusy(true);
    setNotice('');
    setActionError('');
    try {
      const r = await controlAuthFetch('/api/social/community/proposals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: i.id, action, digest: i.body_digest }),
      });
      if (!r.ok) throw Error(r.status === 409 ? 'Lo stato della proposta è cambiato. Aggiorna la coda.'
        : r.status === 401 ? 'Sessione scaduta. Accedi nuovamente a Control.'
        : 'Non è stato possibile aggiornare la proposta. Aggiorna la coda.');
      setNotice(action === 'claim' ? 'Proposta presa in revisione.'
        : action === 'reviewed' ? 'Proposta rivista. Nulla è stato inviato.'
        : 'Proposta scartata. Nulla è stato inviato.');
      setRev(n => n + 1);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Non è stato possibile aggiornare la proposta.');
    } finally { setBusy(false); }
  }

  const unexpired = items.filter(i => Date.parse(i.expires_at) > now);
  const pending = unexpired.filter(isPending).sort((a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at));
  const finished = unexpired.filter(i => !isPending(i));
  const visible = filter === 'pending' ? pending : finished;

  return (
    <div className={"vstack w-full " + styles.surface} style={{ gap: 'var(--s4)', maxWidth: 880, minWidth: 0 }}>
      <nav aria-label="Strumenti Social" className="flex gap-2 flex-wrap items-center">
        <Link href="/social" className="btn btn-ghost"><ArrowLeft size={16} aria-hidden />Social</Link>
        <Link href="/social/composer" className="btn btn-quiet">Composer</Link>
        <Link href="/social/drafts" className="btn btn-quiet">Bozze</Link>
      </nav>
      <header className="flex flex-wrap justify-between items-end gap-3">
        <div className="min-w-0">
          <h1 className="typ-h1" style={{ margin: 0 }}>Community</h1>
          <p className="typ-caption mt-1">Proposte da rivedere</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={refresh} disabled={loading || busy}>
          <RefreshCw size={16} aria-hidden className={loading ? 'animate-spin' : ''} /> Aggiorna
        </button>
      </header>
      <aside className="card card-body flex items-start gap-3" style={{ boxShadow: 'none' }}>
        <LockKeyhole size={20} className="shrink-0 mt-0.5" style={{ color: 'var(--text-muted-hi)' }} aria-hidden />
        <div className="min-w-0">
          <p className="typ-label" style={{ margin: 0 }}>Solo revisione privata</p>
          <p className="typ-caption mt-1">Questa non è la posta di Instagram. Qui puoi rivedere o scartare proposte. Per i commenti con contesto disponibile, puoi anche modificare e copiare il testo. Nessuna risposta o Mi piace parte da Control.</p>
        </div>
      </aside>

      {loading ? (
        <div className="card card-body" role="status"><p className="typ-caption">Caricamento delle proposte…</p></div>
      ) : error ? (
        <div className="card card-body vstack" role="alert" style={{ gap: 'var(--s2)' }}>
          <p className="typ-label">Impossibile caricare la coda</p>
          <p className="typ-caption">{error}</p>
          <button type="button" className="btn btn-primary self-start" onClick={refresh}>Riprova</button>
        </div>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap" role="group" aria-label="Filtra proposte">
            <button type="button" aria-pressed={filter === 'pending'} className={'btn ' + (filter === 'pending' ? 'btn-primary' : 'btn-ghost')}
              onClick={() => { closeContext(); setFilter('pending'); }}>Da rivedere <span className="typ-mono">{pending.length}</span></button>
            <button type="button" aria-pressed={filter === 'finished'} className={'btn ' + (filter === 'finished' ? 'btn-primary' : 'btn-ghost')}
              onClick={() => { closeContext(); setFilter('finished'); }}>Già gestite <span className="typ-mono">{finished.length}</span></button>
          </div>
          {items.length === 50 && <p className="typ-caption">Mostrate fino a 50 proposte non scadute.</p>}
          {actionError && <p ref={actionErrorRef} role="alert" tabIndex={-1} className={"typ-label " + styles.feedback}>{actionError}</p>}
          {notice && <p ref={noticeRef} role="status" tabIndex={-1} className={"typ-label " + styles.feedback}>{notice}</p>}
          {filter === 'pending' && pending.length > 1 && <p className="typ-caption">Prima le proposte che scadono più presto.</p>}
          {filter === 'finished' && finished.length > 0 && <p className="typ-caption">Riviste o scartate, disponibili fino alla scadenza.</p>}
          {visible.length === 0 ? (
            <div className="card card-body text-center vstack" style={{ padding: 'var(--s6)', alignItems: 'center', gap: 'var(--s2)' }}>
              {filter === 'pending' ? <Inbox size={32} style={{ color: 'var(--text-muted)' }} aria-hidden />
                : <CheckCircle2 size={32} style={{ color: 'var(--text-muted)' }} aria-hidden />}
              <p className="typ-h2">{filter === 'pending' ? 'Nessuna proposta da rivedere' : 'Nessuna proposta gestita'}</p>
              <p className="typ-caption" style={{ maxWidth: 360 }}>{filter === 'pending'
                ? 'Quando sarà preparata una nuova proposta, la troverai qui. Questo non significa che Instagram non abbia commenti o messaggi.'
                : 'Le proposte segnate come riviste o scartate restano qui fino alla loro scadenza.'}</p>
            </div>
          ) : (
            <div className="vstack" style={{ gap: 'var(--s3)' }}>
              {visible.map(i => <ProposalCard key={i.id} item={i} locked={busy || loading} onDecide={decide} context={context?.id === i.id ? context : null} onContext={openContext} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
