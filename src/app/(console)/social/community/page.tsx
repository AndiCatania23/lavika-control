'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clock3, Inbox, LockKeyhole, MessageCircle, RefreshCw, ThumbsUp } from 'lucide-react';
import { controlAuthFetch } from '@/lib/control-auth-fetch';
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
};
type Filter = 'pending' | 'finished';
type Action = 'claim' | 'reviewed' | 'rejected';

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

function ProposalCard({ item, locked, onDecide }: { item: Item; locked: boolean; onDecide: (i: Item, a: Action) => void }) {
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
        <div className="vstack" style={{ gap: 'var(--s1)', minWidth: 0 }}>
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
        </div>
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

  function refresh() { setNotice(''); setActionError(''); setRev(n => n + 1); }

  async function decide(i: Item, action: Action) {
    if (busy || loading || Date.parse(i.expires_at) <= Date.now()) return;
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
          <p className="typ-caption mt-1">Questa non è la posta di Instagram. Qui puoi rivedere o scartare proposte, senza mai inviare risposte o mettere Mi piace.</p>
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
              onClick={() => setFilter('pending')}>Da rivedere <span className="typ-mono">{pending.length}</span></button>
            <button type="button" aria-pressed={filter === 'finished'} className={'btn ' + (filter === 'finished' ? 'btn-primary' : 'btn-ghost')}
              onClick={() => setFilter('finished')}>Già gestite <span className="typ-mono">{finished.length}</span></button>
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
              {visible.map(i => <ProposalCard key={i.id} item={i} locked={busy || loading} onDecide={decide} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
