'use client';

import Link from 'next/link';
import { controlAuthFetch } from '@/lib/control-auth-fetch';
import { EditorialCarousel } from '@/components/EditorialCarousel';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ChevronDown,
  Wand2,
  Pill as PillIcon,
  Film,
  Check,
  Plus,
  Layers,
  ImageIcon,
  Images,
  Instagram,
  Facebook,
  RefreshCw,
  Clapperboard,
  Video,
  GalleryHorizontalEnd,
} from 'lucide-react';
import ui from './composer.module.css';
import {
  splitEditorialTitle,
  needsHeadlineWarning,
} from '@/lib/social/headlineSplit';
import { EpisodePickerSheet } from '@/components/social/EpisodePickerSheet';

/* ────────────────────────────────────────────────────────────────────
   Types
   ──────────────────────────────────────────────────────────────────── */

const channels = [
  { id: 'instagram', label: 'Instagram', Icon: Instagram },
  { id: 'facebook', label: 'Facebook', Icon: Facebook },
] as const;
const formats = [
  { id: 'story', label: 'Storia foto', aspect: '9:16', Icon: ImageIcon },
  { id: 'story_video', label: 'Storia video', aspect: '9:16', Icon: Video },
  { id: 'feed_post', label: 'Post', aspect: '4:5', Icon: Images },
  { id: 'reel', label: 'Reel', aspect: '9:16', Icon: Clapperboard },
] as const;
type Platform = (typeof channels)[number]['id'];
type Format = (typeof formats)[number]['id'];

interface SourcePill {
  id: string;
  title: string;
  type: string;
  image_url: string | null;
}

function ComposerInner() {
  const params = useSearchParams();
  const router = useRouter();
  const initialPillId = params.get('pill_id');
  const initialEpisodeId = params.get('episode_id');

  type SourceKind = 'pill' | 'episode';
  const [sourceKind, setSourceKind] = useState<SourceKind>(
    initialEpisodeId && !initialPillId ? 'episode' : 'pill',
  );
  const [sourceId, setSourceId] = useState<string>(
    initialPillId ?? initialEpisodeId ?? '',
  );

  const [pills, setPills] = useState<SourcePill[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [sourcesError, setSourcesError] = useState(false);
  const [sourcesRetry, setSourcesRetry] = useState(0);

  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  // Headline override per asset (Strategy #1 audit 2026-04-30).
  // Si attiva SOLO quando il pill.title supera HEADLINE_SOFT_MAX (60 char).
  // Default = headline proposta dallo split editoriale; utente può editare.
  const [headlineOverride, setHeadlineOverride] = useState<string>('');
  const [headlineDirty, setHeadlineDirty] = useState<boolean>(false);

  // Selection: which (platform, format) couples are active
  const [carousel, setCarousel] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const cellKey = (p: Platform, f: Format) => `${p}:${f}`;
  const toggle = (keys: string[]) => {
    setCarousel(false);
    setGenerateError(null);
    setSelected((prev) => {
      const on = !keys.every((key) => prev[key]);
      return { ...prev, ...Object.fromEntries(keys.map((key) => [key, on])) };
    });
  };

  // Load pills lazy when picker source is "pill". Gli episodi sono caricati
  // direttamente da <EpisodePickerSheet/> (bottom sheet mobile-first che
  // gestisce filtri format, search, e thumbnail).
  useEffect(() => {
    if (sourceKind === 'pill' && pills.length === 0) {
      let active = true;
      setLoadingSources(true);
      setSourcesError(false);
      import('@/lib/data')
        .then(({ getComposerPills }) => getComposerPills())
        .then((allPills) => {
          const filtered = allPills
            .filter((p) => p.image_url)
            .slice(0, 30)
            .map((p) => ({
              id: p.id,
              title: p.title,
              type: p.type,
              image_url: p.image_url ?? null,
            }));
          if (active) setPills(filtered);
        })
        .catch(() => {
          if (active) {
            setPills([]);
            setSourcesError(true);
          }
        })
        .finally(() => {
          if (active) setLoadingSources(false);
        });
      return () => {
        active = false;
      };
    }
  }, [sourceKind, sourcesRetry, pills.length]);

  const selectedCount = useMemo(
    () => Object.values(selected).filter(Boolean).length,
    [selected],
  );

  // Pill attualmente selezionata (per warning headline lungo)
  const selectedPill = useMemo(
    () =>
      sourceKind === 'pill' && sourceId
        ? pills.find((p) => p.id === sourceId)
        : undefined,
    [sourceKind, sourceId, pills],
  );
  const headlineNeedsWarning = !!(
    selectedPill && needsHeadlineWarning(selectedPill.title)
  );
  const autoHeadline = useMemo(
    () =>
      selectedPill ? splitEditorialTitle(selectedPill.title).headline : '',
    [selectedPill],
  );

  // Sync default headline quando cambia la pill selezionata e l'utente non l'ha
  // ancora editata a mano (headlineDirty=false).
  useEffect(() => {
    if (!headlineDirty) {
      setHeadlineOverride(autoHeadline);
    }
  }, [autoHeadline, headlineDirty]);

  // Quando cambia source, reset dirty flag (ricominciamo a tracciare auto vs manuale)
  useEffect(() => {
    setHeadlineDirty(false);
  }, [sourceId, sourceKind]);

  const sourceReady =
    !!sourceId &&
    (sourceKind === 'episode' || (!sourcesError && !loadingSources));
  const canGenerate = sourceReady && !carousel && selectedCount > 0;
  const keysFor = (id: Platform) => formats.map((f) => cellKey(id, f.id));
  const keys = channels.flatMap((c) => keysFor(c.id));

  const handleGenerate = async () => {
    if (!canGenerate || generating) return;
    setGenerating(true);
    setGenerateError(null);

    // Build variants array from selected matrix
    const variants: Array<{ platform: Platform; format: Format }> = [];
    for (const [key, on] of Object.entries(selected)) {
      if (!on) continue;
      const [platform, format] = key.split(':') as [Platform, Format];
      variants.push({ platform, format });
    }

    const endpoint =
      sourceKind === 'pill'
        ? '/api/social/drafts/from-pill'
        : '/api/social/drafts/from-episode';
    const idKey = sourceKind === 'pill' ? 'pillId' : 'episodeId';

    // Per pill: include headline override se differisce dal pill.title intero.
    // Se utente non ha toccato e pill ≤ 60 char, headlineOverride === pill.title → omettiamo
    // (il backend applica splitEditorialTitle che ritorna identity per ≤ 60).
    const body: Record<string, unknown> = { [idKey]: sourceId, variants };
    if (sourceKind === 'pill' && selectedPill) {
      const trimmed = headlineOverride.trim();
      if (trimmed && trimmed !== selectedPill.title) {
        body.headlineOverride = trimmed;
      }
    }

    try {
      const res = await controlAuthFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as {
        ok: boolean;
        redirectTo?: string;
        error?: string;
      };
      if (!res.ok || !data.ok)
        throw new Error(data.error ?? `HTTP ${res.status}`);
      router.push(data.redirectTo ?? '/social');
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Errore sconosciuto',
      );
      setGenerating(false);
    }
  };

  return (
    <div className={ui.page}>
      <div className={ui.top}>
        <Link href="/social" className={ui.back}>
          <ArrowLeft size={18} />
          Social
        </Link>
        <Link href="/social/drafts" className={ui.action}>
          <Layers size={17} />
          Bozze e storico
        </Link>
      </div>
      <h1 className={ui.heading}>Composer</h1>
      <fieldset disabled={generating} className={ui.workspace}>
        <div className={ui.panel}>
          <div
            className={ui.segment}
            role="group"
            aria-label="Contenuto di partenza"
          >
            {(
              [
                { id: 'pill', label: 'Pill', Icon: PillIcon },
                { id: 'episode', label: 'Episodio', Icon: Film },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                aria-pressed={id === sourceKind}
                onClick={() => {
                  if (id === sourceKind) return;
                  setSourceKind(id);
                  setSourceId('');
                  setCarousel(false);
                  setGenerateError(null);
                }}
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
          </div>
          {sourceKind === 'episode' ? (
            <EpisodePickerSheet
              value={sourceId}
              onChange={(id) => {
                setSourceId(id);
                setGenerateError(null);
              }}
              prefillId={initialEpisodeId ?? undefined}
            />
          ) : loadingSources ? (
            <p role="status">Carico le Pill…</p>
          ) : sourcesError ? (
            <div role="alert">
              Elenco non disponibile.{' '}
              <button
                className="btn btn-ghost"
                onClick={() => setSourcesRetry((n) => n + 1)}
              >
                Riprova
              </button>
            </div>
          ) : (
            <>
              <div className={selectedPill ? ui.picked : undefined}>
                <select
                  aria-label="Scegli una Pill"
                  className="input w-full"
                  value={sourceId}
                  onChange={(e) => {
                    setSourceId(e.target.value);
                    setGenerateError(null);
                  }}
                >
                  <option value="">
                    {pills.length
                      ? 'Scegli una Pill'
                      : 'Nessuna Pill con copertina'}
                  </option>
                  {sourceId && !selectedPill && (
                    <option value={sourceId}>Pill dal collegamento</option>
                  )}
                  {pills.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
                {selectedPill && (
                  <div className={ui.preview}>
                    {selectedPill.image_url && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        alt=""
                        src={selectedPill.image_url}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.hidden = true;
                        }}
                        key={selectedPill.id}
                      />
                    )}
                    <strong>{selectedPill.title}</strong>
                    <ChevronDown size={16} className="shrink-0" />
                  </div>
                )}
              </div>
              {headlineNeedsWarning && !carousel && (
                <div className={ui.headline}>
                  <label htmlFor="headline">Titolo breve sulla grafica</label>
                  <textarea
                    id="headline"
                    value={headlineOverride}
                    onChange={(e) => {
                      setHeadlineOverride(e.target.value);
                      setHeadlineDirty(true);
                    }}
                    rows={2}
                    placeholder={autoHeadline}
                    maxLength={70}
                    className="input w-full"
                  />
                  <div className={ui.top}>
                    <span>{headlineOverride.length}/70 caratteri</span>
                    {headlineDirty && (
                      <button
                        className={ui.icon}
                        aria-label="Ripristina titolo breve"
                        onClick={() => {
                          setHeadlineOverride(autoHeadline);
                          setHeadlineDirty(false);
                        }}
                      >
                        <RefreshCw size={17} />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className={ui.panel}>
          {sourceKind === 'pill' && (
            <button
              className={ui.album}
              aria-pressed={carousel}
              onClick={() => {
                setCarousel(!carousel);
                setGenerateError(null);
              }}
            >
              <GalleryHorizontalEnd size={22} />
              <span>
                Carosello <small>Instagram e Facebook · 4:5</small>
              </span>
              {carousel ? <Check size={18} /> : <Plus size={18} />}
            </button>
          )}
          {carousel ? (
            sourceReady ? (
              <EditorialCarousel key={sourceId} pillId={sourceId} />
            ) : (
              <p role="status">Scegli una Pill per creare il carosello.</p>
            )
          ) : (
            <>
              <div
                className={ui.matrix}
                role="group"
                aria-label="Formati per canale"
              >
                <button
                  className={ui.all}
                  aria-pressed={selectedCount === keys.length}
                  onClick={() => toggle(keys)}
                >
                  {selectedCount === keys.length
                    ? 'Deseleziona'
                    : 'Seleziona tutto'}
                </button>
                {channels.map(({ id, Icon, label }) => (
                  <button
                    className={ui.network}
                    key={id}
                    aria-label={'Tutti i formati ' + label}
                    aria-pressed={keysFor(id).every((k) => selected[k])}
                    onClick={() => toggle(keysFor(id))}
                  >
                    <Icon size={18} />
                    {label}
                  </button>
                ))}
                {formats.map(({ id, label, aspect, Icon }) => (
                  <div className={ui.line} key={id}>
                    <span>
                      <Icon size={16} />
                      {label}
                      <small>{aspect}</small>
                    </span>
                    {channels.map((c) => {
                      const k = cellKey(c.id, id);
                      return (
                        <button
                          aria-pressed={!!selected[k]}
                          aria-label={label + ' · ' + c.label}
                          key={k}
                          onClick={() => toggle([k])}
                        >
                          <span>
                            {selected[k] && <Check size={15} strokeWidth={3} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <button
                disabled={!canGenerate || generating}
                className={ui.primary}
                onClick={handleGenerate}
              >
                {generating ? (
                  <>
                    <RefreshCw size={17} className="animate-spin" />
                    Creazione…
                  </>
                ) : (
                  <>
                    <Wand2 size={17} />
                    Crea bozza
                    {selectedCount > 0
                      ? ' · ' +
                        selectedCount +
                        (selectedCount === 1 ? ' formato' : ' combinazioni')
                      : ''}
                  </>
                )}
              </button>
              {generateError && (
                <p role="alert" style={{ color: 'var(--danger)' }}>
                  {generateError}
                </p>
              )}
            </>
          )}
        </div>
      </fieldset>
    </div>
  );
}

export default function ComposerPage() {
  return (
    <Suspense fallback={<p role="status">Carico…</p>}>
      <ComposerInner />
    </Suspense>
  );
}
