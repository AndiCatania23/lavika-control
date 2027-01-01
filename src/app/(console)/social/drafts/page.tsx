'use client';
import { controlAuthFetch } from '@/lib/control-auth-fetch';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  Plus,
  FileText,
  ImageIcon,
  ChevronRight,
  Instagram,
  Facebook,
  Music2,
  ListFilter,
} from 'lucide-react';

import ui from '../composer/composer.module.css';

interface Channel {
  platform: string;
  format: string;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
}

interface DraftItem {
  variantChannels?: Channel[];

  id: string;
  title: string;
  source_type: string;
  source_id: string | null;
  status: string;
  requires_approval: boolean;
  created_at: string;
  updated_at: string;
  approved_at: string | null;
  variantsSummary: {
    total: number;
    ready: number;
    published: number;
    failed: number;
    pending: number;
  };
  sourceImage: string | null;
}

const STATUS_FILTERS = [
  { id: '', label: 'Tutte' },
  { id: 'draft', label: 'Bozze' },
  { id: 'review', label: 'In revisione' },
  { id: 'approved', label: 'Approvate' },
  { id: 'scheduled', label: 'Programmate' },
  { id: 'published', label: 'Pubblicate' },
  { id: 'failed', label: 'Errori' },
  { id: 'cancelled', label: 'Annullate' },
] as const;

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  draft: { label: 'Bozza', color: 'var(--text-muted)' },
  review: { label: 'In revisione', color: 'var(--text-muted-hi)' },
  approved: { label: 'Approvata', color: 'var(--info)' },
  scheduled: { label: 'Programmata', color: 'var(--info)' },
  published: { label: 'Pubblicata', color: 'var(--ok)' },
  failed: { label: 'Errore', color: 'var(--danger)' },
  cancelled: { label: 'Annullata', color: 'var(--text-muted)' },
};

export default function DraftsListPage() {
  const [items, setItems] = useState<DraftItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [total, setTotal] = useState(0);

  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const PAGE_SIZE = 50;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (filter) params.set('status', filter);
    controlAuthFetch(`/api/social/drafts?${params}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok)
          throw Error(
            r.status === 401
              ? 'Sessione scaduta. Ricarica Control o accedi nuovamente.'
              : r.status === 403
                ? 'Accesso alle bozze non autorizzato.'
                : 'Elenco temporaneamente non disponibile. Riprova.',
          );
        return (await r.json()) as { items: DraftItem[]; total: number };
      })
      .then((d) => {
        if (!active) return;
        if (!Array.isArray(d.items) || !Number.isFinite(d.total))
          throw Error('Risposta non valida. Riprova.');
        setItems(d.items);
        setTotal(d.total);
      })
      .catch((e) => {
        if (!active) return;
        setItems([]);
        setTotal(0);
        setError(
          e instanceof Error && e.message === 'Accedi a Control'
            ? 'Sessione scaduta. Ricarica Control o accedi nuovamente.'
            : e instanceof Error
              ? e.message
              : 'Elenco non disponibile. Riprova.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [filter, offset, refresh]);

  function reload() {
    setLoading(true);
    setError(null);
    setRefresh((n) => n + 1);
  }
  function changePage(next: number) {
    reload();
    setOffset(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  return (
    <div className={ui.page}>
      <div className={ui.top}>
        <Link href="/social" className={ui.back}>
          <ArrowLeft size={18} />
          Social
        </Link>
        <Link className={ui.action} href="/social/composer">
          <Plus size={18} />
          Nuovo
        </Link>
      </div>
      <h1 className={ui.heading}>Bozze e storico</h1>
      <div className={ui.toolbar}>
        <label className={ui.filter}>
          <ListFilter size={17} />
          <select
            value={filter}
            aria-label="Filtra per stato"
            onChange={(e) => {
              reload();
              setFilter(e.target.value);
              setOffset(0);
            }}
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <span role="status">
          {!error &&
            !loading &&
            items.length > 0 &&
            offset + 1 + '–' + (offset + items.length) + ' di ' + total}
        </span>
        <button
          className={ui.icon}
          disabled={loading}
          onClick={reload}
          aria-label="Aggiorna elenco"
        >
          <RefreshCw className={loading ? 'animate-spin' : ''} size={17} />
        </button>
      </div>
      {loading ? (
        <p role="status" className={ui.empty}>
          Carico le bozze…
        </p>
      ) : error ? (
        <div role="alert" className={ui.empty}>
          {error}
          <button className={ui.action} onClick={reload}>
            Riprova
          </button>
        </div>
      ) : !items.length ? (
        <div className={ui.empty}>
          <FileText size={28} />
          Nessun contenuto
          {filter || offset > 0 ? (
            <button
              className={ui.action}
              onClick={() => {
                setFilter('');
                changePage(0);
              }}
            >
              Mostra tutti
            </button>
          ) : (
            <Link href="/social/composer" className={ui.action}>
              Crea bozza
            </Link>
          )}
        </div>
      ) : (
        <>
          <ul className={ui.list}>
            {items.map((d) => (
              <li key={d.id}>
                <DraftRow draft={d} />
              </li>
            ))}
          </ul>
          {(offset > 0 || offset + PAGE_SIZE < total) && (
            <nav className={ui.top} aria-label="Pagine bozze">
              <button
                type="button"
                className={ui.action}
                disabled={!offset}
                onClick={() => changePage(Math.max(0, offset - PAGE_SIZE))}
              >
                Precedenti
              </button>
              <button
                type="button"
                className={ui.action}
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => changePage(offset + PAGE_SIZE)}
              >
                Successive
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

const channelIcons: Record<string, typeof Instagram> = {
  instagram: Instagram,
  facebook: Facebook,
  tiktok: Music2,
};
const formats: Record<string, string> = {
  feed_post: 'Post',
  story: 'Storia',
  story_video: 'Storia video',
  reel: 'Reel',
  carousel: 'Carosello',
  photo_mode: 'Album',
  channel_post: 'Canale',
};
const sourceNames: Record<string, string> = {
  episode: 'Episodio',
  pill: 'Pill',
  manual: 'Manuale',
};
const dateFormatter = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'Europe/Rome',
  day: 'numeric',
  month: 'short',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const outcomes: Record<string, string> = {
  asset_ready: 'Pronto',
  scheduled: 'Programmato',
  published: 'Online',
  failed: 'Errore',
  publishing: 'In uscita',
  cancelled: 'Annullato',
};
function formatDate(value: string) {
  return Number.isFinite(Date.parse(value))
    ? dateFormatter.format(new Date(value))
    : '—';
}

function DraftRow({ draft: d }: { draft: DraftItem }) {
  const variants = d.variantChannels ?? [];
  const partiallyPublished =
    variants.some((v) => v.status === 'published') &&
    variants.some((v) => v.status !== 'published');
  const status = partiallyPublished
    ? { label: 'Parziale', color: 'var(--info)' }
    : (STATUS_LABEL[d.status] ?? {
        label: d.status,
        color: 'var(--text-muted-hi)',
      });
  const networks = [...new Set(variants.map((v) => v.platform))]
    .sort()
    .reverse();
  const types = [
    ...new Set(variants.map((v) => formats[v.format] ?? v.format)),
  ];
  const summary = d.variantsSummary;
  const scheduled = variants.filter((v) => v.status === 'scheduled');
  const times = [
    ...new Set(
      scheduled.map((v) => v.scheduled_at).filter((s): s is string => !!s),
    ),
  ];
  const published = variants
    .filter((v) => v.status === 'published' && v.published_at)
    .map((v) => v.published_at!)
    .sort();
  const eventTime =
    times.length === 1
      ? times[0]
      : !scheduled.length && (d.status === 'published' || partiallyPublished)
        ? published.at(-1)
        : null;
  const when = eventTime ?? d.created_at;
  const mixed =
    new Set(variants.map((v) => v.status)).size > 1 || times.length > 1;
  const showTimes = times.length > 1;
  const formatName =
    types.length === 1
      ? types[0]
      : types.length
        ? types.length + ' formati'
        : '';
  const sourceName = sourceNames[d.source_type] ?? d.source_type;
  const [failed, setFailed] = useState(false);
  return (
    <Link
      href={'/social/composer/draft/' + d.id}
      className={ui.row}
      prefetch={false}
    >
      <div className={ui.thumb}>
        {d.sourceImage && !failed ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={d.sourceImage}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
        ) : (
          <ImageIcon size={20} />
        )}
      </div>
      <div className={ui.info}>
        <div className={ui.meta}>
          <strong style={{ color: status.color }}>{status.label}</strong>
          <time
            dateTime={when}
            title={(eventTime ? 'Uscita' : 'Creazione') + ' · Ora italiana'}
          >
            {eventTime && times.length && d.status !== 'scheduled'
              ? 'In uscita '
              : !eventTime && ['scheduled', 'published'].includes(d.status)
                ? 'Creata '
                : ''}
            {formatDate(when)}
          </time>
        </div>
        <strong className={ui.title}>{d.title || 'Senza titolo'}</strong>
        <div className={ui.meta}>
          {networks.map((name) => {
            const Icon = channelIcons[name];
            const channel = variants.filter((v) => v.platform === name);
            const states = [...new Set(channel.map((v) => v.status))];
            return (
              <span key={name} className={ui.channel}>
                {Icon ? <Icon size={15} aria-label={name} /> : name}
                {mixed &&
                  states.map((state) => {
                    const group = channel.filter((v) => v.status === state);
                    return (
                      <span
                        key={state}
                        style={{
                          color:
                            state === 'failed'
                              ? 'var(--danger)'
                              : state === 'published'
                                ? 'var(--ok)'
                                : undefined,
                        }}
                      >
                        {group.length > 1 ? group.length + ' ' : ''}
                        {state === 'asset_ready' &&
                        !['published', 'approved', 'scheduled'].includes(
                          d.status,
                        )
                          ? 'Da approvare'
                          : (outcomes[state] ?? 'In attesa')}
                        {showTimes &&
                          state === 'scheduled' &&
                          group
                            .map((v) =>
                              v.scheduled_at
                                ? ' ' + formatDate(v.scheduled_at)
                                : '',
                            )
                            .join(', ')}
                      </span>
                    );
                  })}
              </span>
            );
          })}
          <span>
            {mixed && formatName
              ? formatName
              : [sourceName, formatName].filter(Boolean).join(' · ')}
          </span>
          {!mixed &&
            variants.length > 0 &&
            variants[0].status !== d.status &&
            variants[0].status !== 'asset_ready' && (
              <span>{outcomes[variants[0].status] ?? 'In attesa'}</span>
            )}
          {!variants.length && (
            <span>
              {summary.published}/{summary.total} online
              {summary.failed ? ' · ' + summary.failed + ' in errore' : ''}
            </span>
          )}
        </div>
      </div>
      <ChevronRight className={ui.chevron} size={17} />
    </Link>
  );
}
