'use client';

import Link from 'next/link';
import { ChevronRight, House, Play, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { SponsorAgreements } from '@/components/media/SponsorAgreements';

const API = '/api/media/sponsors';
const IMAGE_TYPES = 'image/jpeg,image/png,image/webp';

const SLOTS = {
  before_replay: {
    surface: 'home', homeSlot: 'before_replay', icon: House,
    title: 'Home · Prima di Replay',
    description: 'Card tra In evidenza e Replay, oppure logo sul video in evidenza.',
  },
  before_stories: {
    surface: 'home', homeSlot: 'before_stories', icon: House,
    title: 'Home · Prima di Altre storie',
    description: 'Card dedicata prima di Altre storie.',
  },
  pills: {
    surface: 'pills', homeSlot: null, icon: Zap, title: 'Pills',
    description: 'In Tutte, card dopo Flash e prima di Numeri, oppure logo sulla card editoriale.',
  },
  video: {
    surface: 'video', homeSlot: null, icon: Play, title: 'Video',
    description: 'Mini spot prima della puntata, per tutti o alcuni format.',
  },
} as const;

const MODES = {
  card: 'Card sponsor',
  logo: 'Logo sponsor',
  preroll: 'Spot prima della puntata',
} as const;

type Slot = keyof typeof SLOTS;
type Surface = (typeof SLOTS)[Slot]['surface'];
type HomeSlot = Extract<Slot, 'before_replay' | 'before_stories'>;
type Mode = keyof typeof MODES;
type AssetKind = 'graphic' | 'spot';
type Entity = 'sponsor' | 'asset' | 'placement';

const SPONSOR_DETAILS = [
  { key: 'legal_name', label: 'Ragione sociale', type: 'text', maxLength: 180 },
  { key: 'contact_name', label: 'Referente', type: 'text', maxLength: 180 },
  { key: 'email', label: 'Email', type: 'email', maxLength: 254 },
  { key: 'phone', label: 'Telefono', type: 'tel', maxLength: 80 },
  { key: 'tax_id', label: 'Partita IVA o codice fiscale', type: 'text', maxLength: 80 },
  { key: 'billing_address', label: 'Indirizzo di fatturazione', type: 'text', maxLength: 400 },
] as const;

type SponsorDetails = Record<(typeof SPONSOR_DETAILS)[number]['key'], string | null>;

type Sponsor = {
  id: string;
  name: string;
  website_url: string | null;
  logo_url: string | null;
  enabled: boolean;
} & SponsorDetails;

type Asset = {
  id: string;
  sponsor_id: string;
  name: string;
  kind: AssetKind;
  url: string;
};

type Placement = {
  id: string;
  sponsor_id: string;
  asset_id: string | null;
  agreement_id: string | null;
  surface: Surface;
  home_slot: HomeSlot | null;
  mode: Mode;
  format_ids: string[];
  starts_at: string | null;
  ends_at: string | null;
  enabled: boolean;
  priority: number;
};

type HomeSlotSettings = {
  slot: HomeSlot;
  strategy: 'fixed' | 'rotate';
  fixed_placement_id: string | null;
};

type SponsorData = {
  sponsors: Sponsor[];
  assets: Asset[];
  placements: Placement[];
  homeSlots: HomeSlotSettings[];
  formats: { id: string; name: string }[];
};

type PlacementAgreement = {
  id: string;
  title: string;
  status: 'draft' | 'confirmed' | 'cancelled';
  coverage: string[];
};

type Editor =
  | { entity: 'sponsor'; record?: Sponsor }
  | { entity: 'asset'; sponsorId: string; kind: AssetKind; record?: Asset }
  | { entity: 'placement'; slot: Slot; sponsorId?: string; record?: Placement };


async function adminRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi nuovamente a Control.');
  const headers = new Headers(options?.headers);
  headers.set('Authorization', `Bearer ${session.access_token}`);
  if (options?.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...options, headers, cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Richiesta fallita (${response.status}).`);
  return data as T;
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
}

function dateInputValue(iso: string | null | undefined) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function text(data: FormData, name: string) {
  return String(data.get(name) || '').trim();
}

function field(name: string, label: string, input: ReactNode) {
  return <label htmlFor={name} className="vstack-tight"><span className="typ-label">{label}</span>{input}</label>;
}

function Preview({ url, kind, name }: { url: string | null; kind: AssetKind | 'logo'; name: string }) {
  if (!url) return null;
  try {
    if (new URL(url).protocol !== 'https:') return null;
  } catch {
    return null;
  }
  if (kind === 'spot') {
    return <video controls playsInline preload="none" src={url} aria-label={name} className="aspect-video w-full max-w-md rounded-[var(--r)] bg-black" />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} loading="lazy" referrerPolicy="no-referrer" className={kind === 'logo' ? 'h-12 w-24 object-contain' : 'max-h-44 max-w-full rounded-[var(--r)] object-contain'} />
  );
}

function AssetField({ kind, initial, busy, onBusy, onError }: {
  kind: AssetKind | 'logo';
  initial: string;
  busy: boolean;
  onBusy: (value: boolean) => void;
  onError: (message: string) => void;
}) {
  const [url, setUrl] = useState(initial);

  async function upload(file: File) {
    onBusy(true);
    onError('');
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('Il file supera il limite di 4 MB.');
      const body = new FormData();
      body.set('kind', kind);
      body.set('file', file);
      const { url } = await adminRequest<{ url: string }>(`${API}/upload`, { method: 'POST', body });
      setUrl(url);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Caricamento fallito.');
    } finally {
      onBusy(false);
    }
  }

  return <div className="vstack-tight">
    <input type="hidden" name="media_url" value={url} />
    <label className="vstack-tight">
      <span className="typ-caption">{busy ? 'Operazione in corso…' : kind === 'spot' ? 'Carica un MP4 fino a 5 secondi e 4 MB' : 'Carica un JPG, PNG o WebP fino a 4 MB'}</span>
      <input
        type="file"
        disabled={busy}
        accept={kind === 'spot' ? 'video/mp4' : IMAGE_TYPES}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }}
      />
    </label>
    {kind === 'graphic' && <p className="typ-caption">Per le card usa una grafica 25:9, ad esempio 1500 × 540 px.</p>}
    <Preview url={url} kind={kind} name="Anteprima del materiale" />
    {kind === 'logo' && url && <button className="btn btn-secondary self-start" type="button" disabled={busy} onClick={() => setUrl('')}>Rimuovi logo</button>}
  </div>;
}

function placementMatchesSlot(placement: Placement, slot: Slot) {
  return placement.surface === SLOTS[slot].surface
    && (placement.surface !== 'home' || (placement.home_slot ?? 'before_replay') === slot);
}

function HomeSlotPolicy({ slot, settings, assignments, sponsors, assets, busy, onSave }: {
  slot: HomeSlot;
  settings?: HomeSlotSettings;
  assignments: Placement[];
  sponsors: Sponsor[];
  assets: Asset[];
  busy: boolean;
  onSave: (settings: HomeSlotSettings) => Promise<void>;
}) {
  const [strategy, setStrategy] = useState<HomeSlotSettings['strategy']>(settings?.strategy ?? 'fixed');
  const [placementId, setPlacementId] = useState(settings?.fixed_placement_id ?? '');
  const fixedExists = assignments.some(assignment => assignment.id === placementId);
  const changed = !settings || settings.strategy !== strategy
    || (strategy === 'fixed' && settings.fixed_placement_id !== placementId);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !changed || (strategy === 'fixed' && !fixedExists)) return;
    void onSave({ slot, strategy, fixed_placement_id: strategy === 'fixed' ? placementId : null });
  }

  return <section className="card card-body vstack-tight">
    <h2 className="typ-label">Visualizzazione dello spazio</h2>
    {settings?.strategy === 'fixed' && !settings.fixed_placement_id && assignments.length > 0 && (
      <p className="typ-caption">Scegli un’assegnazione per fissare la card. Nel frattempo lo spazio usa la prima disponibile.</p>
    )}
    <form onSubmit={save}>
      <fieldset className="vstack-tight" disabled={busy}>
        {field('home-slot-strategy', 'Modalità', (
          <select id="home-slot-strategy" className="input w-full" value={strategy} onChange={event => setStrategy(event.target.value as HomeSlotSettings['strategy'])}>
            <option value="fixed">Card fissa</option>
            <option value="rotate">Rotazione equa</option>
          </select>
        ))}
        {strategy === 'fixed' ? field('home-slot-fixed', 'Assegnazione fissa', (
          <select id="home-slot-fixed" className="input w-full" required value={placementId} onChange={event => setPlacementId(event.target.value)}>
            <option value="">Seleziona un’assegnazione di questo spazio</option>
            {placementId && !fixedExists && <option value={placementId}>Assegnazione non disponibile</option>}
            {assignments.map(placement => {
              const sponsor = sponsors.find(sponsor => sponsor.id === placement.sponsor_id);
              const asset = assets.find(asset => asset.id === placement.asset_id);
              return <option key={placement.id} value={placement.id}>
                {sponsor?.name ?? 'Sponsor'} · {asset?.name ?? MODES[placement.mode]}{!placement.enabled || !sponsor?.enabled ? ' · Disattivato' : ''}
              </option>;
            })}
          </select>
        )) : <p className="typ-caption">Le card attive in questo spazio hanno lo stesso peso, tenendo conto dello sponsor scelto nell’altro spazio.</p>}
        {strategy === 'fixed' && !assignments.length && <p className="typ-caption">Aggiungi un’assegnazione a questo spazio per scegliere lo sponsor fisso.</p>}
        <p className="typ-caption">Ogni sponsor compare al massimo una volta in Home. La card fissa ha precedenza sulla rotazione.</p>
        <button type="submit" className="btn btn-primary btn-sm self-start" disabled={!changed || (strategy === 'fixed' && !fixedExists)}>Salva modalità</button>
      </fieldset>
    </form>
  </section>;
}

function PlacementFields({ data, slot, initialSponsorId, record }: { data: SponsorData; slot: Slot; initialSponsorId?: string; record?: Placement }) {
  const { surface, title, description } = SLOTS[slot];
  const [sponsorId, setSponsorId] = useState(record?.sponsor_id ?? initialSponsorId ?? '');
  const [mode, setMode] = useState<Mode>(record?.mode ?? (surface === 'video' ? 'preroll' : 'card'));
  const [assetId, setAssetId] = useState(record?.asset_id ?? '');
  const [agreementId, setAgreementId] = useState(record?.agreement_id ?? '');
  const [agreementResponse, setAgreementResponse] = useState<{
    sponsorId: string;
    agreements: PlacementAgreement[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!sponsorId) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ sponsor_id: sponsorId });
    adminRequest<{ agreements: PlacementAgreement[] }>(`/api/sponsors/agreements?${query}`, { signal: controller.signal })
      .then(({ agreements }) => {
        if (!controller.signal.aborted) setAgreementResponse({ sponsorId, agreements });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAgreementResponse({ sponsorId, agreements: [], error: 'Impossibile caricare gli accordi.' });
      });
    return () => controller.abort();
  }, [sponsorId]);

  const currentResponse = agreementResponse?.sponsorId === sponsorId ? agreementResponse : null;
  const coverage = mode === 'preroll' ? 'video_spot' : `${surface}_${mode}`;
  const eligibleAgreements = currentResponse?.agreements.filter(agreement =>
    agreement.status === 'confirmed' && agreement.coverage.includes(coverage)) ?? [];
  const unavailableAgreement = !!agreementId && !eligibleAgreements.some(agreement => agreement.id === agreementId);
  const sponsor = data.sponsors.find(item => item.id === sponsorId);
  const availableAssets = data.assets.filter(asset =>
    asset.sponsor_id === sponsorId && asset.kind === (mode === 'preroll' ? 'spot' : 'graphic'));
  const selectedAsset = availableAssets.find(asset => asset.id === assetId);
  const formats = [
    ...data.formats,
    ...(record?.format_ids ?? []).filter(id => !data.formats.some(format => format.id === id))
      .map(id => ({ id, name: `${id} (non disponibile)` })),
  ];

  return <>
    <div>
      <p className="typ-label">{title}</p>
      <p className="typ-caption">{description}</p>
    </div>
    {field('placement-sponsor', 'Sponsor', (
      <select id="placement-sponsor" name="sponsor_id" className="input w-full" required value={sponsorId} onChange={event => {
        setSponsorId(event.target.value);
        setAssetId('');
        setAgreementId('');
      }}>
        <option value="">Seleziona uno sponsor</option>
        {data.sponsors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    ))}
    {slot === 'video' || slot === 'before_stories'
      ? <input type="hidden" name="mode" value={slot === 'video' ? 'preroll' : 'card'} />
      : field('placement-mode', 'Come appare', (
        <select id="placement-mode" name="mode" className="input w-full" value={mode} onChange={event => {
          setMode(event.target.value as Mode);
          setAssetId('');
          setAgreementId('');
        }}>
          <option value="card">Card dedicata</option>
          <option value="logo">Logo sulla card esistente</option>
        </select>
      ))}
    {sponsor && !sponsor.enabled && <p className="typ-caption">Questo sponsor è disattivato nella sua scheda.</p>}
    {mode === 'logo'
      ? sponsor?.logo_url
        ? <Preview url={sponsor.logo_url} kind="logo" name={sponsor.name} />
        : <p className="typ-caption">Aggiungi prima un logo alla scheda dello sponsor.</p>
      : field('placement-asset', 'Materiale', (
        <select id="placement-asset" name="asset_id" className="input w-full" required value={assetId} onChange={event => setAssetId(event.target.value)}>
          <option value="">{availableAssets.length ? 'Seleziona il materiale' : 'Nessun materiale compatibile'}</option>
          {availableAssets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select>
      ))}
    {selectedAsset && <Preview url={selectedAsset.url} kind={selectedAsset.kind} name={selectedAsset.name} />}
    {sponsor && mode !== 'logo' && !availableAssets.length && <p className="typ-caption">
      Carica {mode === 'preroll' ? 'un mini spot' : 'una card'} nella scheda di {sponsor.name} per completare l’assegnazione.
    </p>}
    {sponsorId && <>
      {field('placement-agreement', 'Accordo commerciale (facoltativo)', (
        <select id="placement-agreement" name="agreement_id" className="input w-full" value={agreementId} onChange={event => setAgreementId(event.target.value)}>
          <option value="">Nessun accordo</option>
          {unavailableAgreement && <option value={agreementId}>{currentResponse ? 'Accordo collegato non disponibile' : 'Accordo già collegato'}</option>}
          {eligibleAgreements.map(agreement => <option key={agreement.id} value={agreement.id}>{agreement.title}</option>)}
        </select>
      ))}
      <p className="typ-caption">Il collegamento serve per tenere traccia dell’accordo. La pubblicazione e le date si impostano qui.</p>
      {!currentResponse && <p role="status" className="typ-caption">Caricamento accordi…</p>}
      {currentResponse?.error && <p role="status" className="typ-caption">{currentResponse.error}</p>}
      {currentResponse && !currentResponse.error && !eligibleAgreements.length && <p className="typ-caption">Nessun accordo confermato include questo spazio.</p>}
    </>}
    {surface === 'video' && <fieldset className="vstack-tight">
      <legend className="typ-label">Format</legend>
      <p className="typ-caption">Lascia tutte le caselle vuote per applicare il posizionamento a tutti i format.</p>
      <div className="grid max-h-52 gap-2 overflow-y-auto sm:grid-cols-2">
        {formats.map(format => (
          <label key={format.id} className="flex items-center gap-2 typ-caption">
            <input type="checkbox" name="format_ids" value={format.id} defaultChecked={record?.format_ids.includes(format.id)} />
            {format.name}
          </label>
        ))}
      </div>
    </fieldset>}
    <div className="grid gap-3 sm:grid-cols-2">
      {field('placement-start', 'Inizio (facoltativo)', (
        <input id="placement-start" name="starts_at" className="input w-full" type="datetime-local" defaultValue={dateInputValue(record?.starts_at)} />
      ))}
      {field('placement-end', 'Fine (facoltativa)', (
        <input id="placement-end" name="ends_at" className="input w-full" type="datetime-local" defaultValue={dateInputValue(record?.ends_at)} />
      ))}
    </div>
    {surface !== 'home' && field('placement-priority', 'Priorità', (
      <input id="placement-priority" name="priority" type="number" min="0" max="1000" step="1" className="input w-full" defaultValue={record?.priority ?? 0} required />
    ))}
    <label className="flex items-center gap-2 typ-label">
      <input type="checkbox" name="enabled" defaultChecked={record?.enabled ?? false} />
      Attiva nello spazio
    </label>
  </>;
}

function SponsorEditor({ editor, data, busy, error, onBusy, onError, onCancel, onSave }: {
  editor: Editor;
  data: SponsorData;
  busy: boolean;
  error: string;
  onBusy: (value: boolean) => void;
  onError: (message: string) => void;
  onCancel: () => void;
  onSave: (editor: Editor, payload: Record<string, unknown>) => Promise<void>;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'start' });
    panel.current?.focus({ preventScroll: true });
  }, []);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = editor.record ? { id: editor.record.id } : {};

    if (editor.entity === 'sponsor') {
      Object.assign(payload, {
        name: text(form, 'name'),
        website_url: text(form, 'website_url') || null,
        logo_url: text(form, 'media_url') || null,
        enabled: form.has('enabled'),
        ...Object.fromEntries(SPONSOR_DETAILS.map(({ key }) => [key, text(form, key) || null])),
      });
    } else if (editor.entity === 'asset') {
      const url = text(form, 'media_url');
      if (!url) {
        onError(editor.kind === 'graphic' ? 'Carica la grafica della card.' : 'Carica il mini spot.');
        return;
      }
      Object.assign(payload, {
        sponsor_id: editor.sponsorId,
        name: text(form, 'name'),
        kind: editor.kind,
        url,
      });
    } else {
      const start = text(form, 'starts_at');
      const end = text(form, 'ends_at');
      if (start && end && new Date(start) >= new Date(end)) {
        onError('La fine deve essere successiva all’inizio.');
        return;
      }
      const mode = text(form, 'mode');
      const sponsorId = text(form, 'sponsor_id');
      if (mode === 'logo' && form.has('enabled') && !data.sponsors.find(sponsor => sponsor.id === sponsorId)?.logo_url) {
        onError('Aggiungi un logo allo sponsor prima di salvare il posizionamento.');
        return;
      }
      Object.assign(payload, {
        sponsor_id: sponsorId,
        asset_id: text(form, 'asset_id') || null,
        agreement_id: text(form, 'agreement_id') || null,
        surface: SLOTS[editor.slot].surface,
        home_slot: SLOTS[editor.slot].homeSlot,
        mode,
        format_ids: form.getAll('format_ids').map(String),
        starts_at: start ? new Date(start).toISOString() : null,
        ends_at: end ? new Date(end).toISOString() : null,
        priority: SLOTS[editor.slot].surface === 'home' ? editor.record?.priority ?? 0 : Number(text(form, 'priority')),
        enabled: form.has('enabled'),
      });
    }
    void onSave(editor, payload);
  };

  return <section ref={panel} tabIndex={-1} aria-labelledby="sponsor-editor-title" className="card card-body vstack scroll-mt-20">
    <h2 id="sponsor-editor-title" className="typ-h1">{editor.record ? 'Modifica' : 'Aggiungi'} {editor.entity === 'asset' ? (editor.kind === 'graphic' ? 'card' : 'mini spot') : editor.entity === 'placement' ? 'assegnazione' : 'sponsor'}</h2>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="vstack">
        {editor.entity !== 'placement' && field('sponsor-name', 'Nome', (
          <input id="sponsor-name" name="name" className="input w-full" maxLength={100} required defaultValue={editor.record?.name} />
        ))}
        {editor.entity === 'sponsor' && <>
          {field('sponsor-website', 'Sito web (facoltativo)', (
            <input id="sponsor-website" name="website_url" className="input w-full" type="url" placeholder="https://" defaultValue={editor.record?.website_url ?? ''} />
          ))}
          <fieldset className="vstack-tight">
            <legend className="typ-label">Dati amministrativi</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {SPONSOR_DETAILS.map(({ key, label, type, maxLength }) => <label key={key} className="vstack-tight">
                <span className="typ-caption">{label}</span>
                <input name={key} type={type} maxLength={maxLength} className="input w-full" defaultValue={editor.record?.[key] ?? ''} />
              </label>)}
            </div>
          </fieldset>
          <AssetField kind="logo" initial={editor.record?.logo_url ?? ''} busy={busy} onBusy={onBusy} onError={onError} />
          <label className="flex items-center gap-2 typ-label">
            <input type="checkbox" name="enabled" defaultChecked={editor.record?.enabled ?? true} />
            Attivo
          </label>
        </>}
        {editor.entity === 'asset' && (
          <AssetField kind={editor.kind} initial={editor.record?.url ?? ''} busy={busy} onBusy={onBusy} onError={onError} />
        )}
        {editor.entity === 'placement' && <PlacementFields data={data} slot={editor.slot} initialSponsorId={editor.sponsorId} record={editor.record} />}
        {error && <p role="alert" className="typ-label" style={{ color: 'var(--danger)' }}>{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary btn-sm">Salva</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Annulla</button>
        </div>
      </fieldset>
    </form>
  </section>;
}

function ManagerSection({ title, description, addLabel, onAdd, children, disabled }: {
  title: string;
  description: string;
  addLabel: string;
  onAdd: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return <section className="card card-body vstack">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="typ-h1">{title}</h2>
        <p className="typ-caption mt-1">{description}</p>
      </div>
      <button className="btn btn-primary btn-sm" type="button" disabled={disabled} onClick={onAdd}>{addLabel}</button>
    </div>
    {children}
  </section>;
}

function RowActions({ onEdit, onDelete, disabled }: { onEdit: () => void; onDelete: () => void; disabled: boolean }) {
  return <div className="flex shrink-0 gap-2">
    <button className="btn btn-ghost btn-sm" type="button" disabled={disabled} onClick={onEdit}>Modifica</button>
    <button className="btn btn-ghost btn-sm" type="button" disabled={disabled} onClick={onDelete}>Elimina</button>
  </div>;
}

export default function SponsorsPage() {
  const [data, setData] = useState<SponsorData | null>(null);
  const [view, setView] = useState<'sponsors' | 'slots'>('sponsors');
  const [sponsorId, setSponsorId] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ entity: Entity; id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const deletePanel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!pendingDelete) return;
    deletePanel.current?.scrollIntoView({ block: 'nearest' });
    deletePanel.current?.focus({ preventScroll: true });
  }, [pendingDelete]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      setData(await adminRequest<SponsorData>(API, { signal }));
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Caricamento fallito.');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  function openEditor(next: Editor) {
    setEditor(next);
    setPendingDelete(null);
    setError('');
    setMessage('');
  }

  async function mutate(options: RequestInit, action: string, url: string = API) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await adminRequest<{ id?: string }>(url, options);
      const newSponsorPlacement = result.id && editor?.entity === 'sponsor' && view === 'slots' && slot
        ? { entity: 'placement' as const, slot, sponsorId: result.id }
        : null;
      if (editor?.entity === 'sponsor' && result.id && view === 'sponsors') setSponsorId(result.id);
      if (pendingDelete?.entity === 'sponsor' && pendingDelete.id === sponsorId) setSponsorId(null);
      setEditor(newSponsorPlacement);
      setPendingDelete(null);
      setMessage(action);
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Operazione fallita.');
    } finally {
      setBusy(false);
    }
  }

  function resetPanel() {
    setEditor(null);
    setPendingDelete(null);
    setError('');
    setMessage('');
  }

  function requestDelete(entity: Entity, id: string, name: string) {
    resetPanel();
    setPendingDelete({ entity, id, name });
  }

  const selectedSponsor = data?.sponsors.find(sponsor => sponsor.id === sponsorId);
  const slotAssignments = slot ? data?.placements.filter(placement => placementMatchesSlot(placement, slot)) ?? [] : [];
  const homeSlot = slot ? SLOTS[slot].homeSlot : null;
  const homeSettings = homeSlot && data?.homeSlots?.find(settings => settings.slot === homeSlot);

  return <div className="vstack" style={{ gap: 'var(--s5)' }}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="typ-h1">Sponsor</h1>
      <Link className="btn btn-ghost btn-sm" href="/analytics?tab=revenue">Monetizzazione</Link>
    </header>
    <nav aria-label="Gestione sponsor" className="flex flex-wrap gap-2">
      {(['sponsors', 'slots'] as const).map(item => <button
        key={item}
        type="button"
        aria-pressed={view === item}
        className={`btn btn-sm ${view === item ? 'btn-primary' : 'btn-ghost'}`}
        disabled={busy}
        onClick={() => {
          if (view === item) return;
          resetPanel();
          setView(item);
          setSponsorId(null);
          setSlot(null);
        }}
      >{item === 'sponsors' ? 'Schede sponsor' : 'Spazi nell’app'}</button>)}
    </nav>
    {!editor && error && <p role="alert" className="typ-label" style={{ color: 'var(--danger)' }}>{error}</p>}
    {message && <p role="status" className="typ-caption">{message}</p>}
    {!data && (error
      ? <button className="btn btn-ghost btn-sm self-start" type="button" onClick={() => { setError(''); void refresh(); }}>Riprova</button>
      : <p className="typ-caption" role="status">Caricamento sponsor…</p>)}
    {data && <>
      {view === 'sponsors' && !selectedSponsor && <ManagerSection
        title="Schede sponsor"
        description="Apri una scheda per gestire logo, card e mini spot."
        addLabel="Nuovo sponsor"
        onAdd={() => openEditor({ entity: 'sponsor' })}
        disabled={busy}
      >
        {!data.sponsors.length && <p className="typ-caption">Nessuno sponsor aggiunto.</p>}
        <div className="grid gap-3 lg:grid-cols-2">
          {data.sponsors.map(sponsor => {
            const assets = data.assets.filter(asset => asset.sponsor_id === sponsor.id);
            return <button key={sponsor.id} type="button" disabled={busy} className="card card-body flex min-w-0 items-center gap-3 text-left hover:border-current"
              onClick={() => { resetPanel(); setSponsorId(sponsor.id); }}>
              <Preview url={sponsor.logo_url} kind="logo" name={sponsor.name} />
              <span className="min-w-0 flex-1">
                <span className="typ-label block break-words">{sponsor.name}</span>
                <span className="typ-caption block">{assets.filter(asset => asset.kind === 'graphic').length} card · {assets.filter(asset => asset.kind === 'spot').length} mini spot</span>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>;
          })}
        </div>
      </ManagerSection>}
      {view === 'sponsors' && selectedSponsor && <>
        <button className="btn btn-ghost btn-sm self-start" type="button" disabled={busy}
          onClick={() => { resetPanel(); setSponsorId(null); }}>Tutte le schede sponsor</button>
        <section className="card card-body flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Preview url={selectedSponsor.logo_url} kind="logo" name={selectedSponsor.name} />
            <div className="min-w-0">
              <h2 className="typ-h1 break-words">{selectedSponsor.name}</h2>
              <p className="typ-caption">{selectedSponsor.enabled ? 'Attivo' : 'Disattivato'}</p>
            </div>
          </div>
          <RowActions disabled={busy} onEdit={() => openEditor({ entity: 'sponsor', record: selectedSponsor })}
            onDelete={() => requestDelete('sponsor', selectedSponsor.id, selectedSponsor.name)} />
        </section>
        {SPONSOR_DETAILS.some(({ key }) => selectedSponsor[key]) && <section className="card card-body vstack-tight">
          <h3 className="typ-label">Dati amministrativi</h3>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SPONSOR_DETAILS.map(({ key, label }) => selectedSponsor[key] && <div key={key} className="min-w-0">
              <dt className="typ-caption">{label}</dt>
              <dd className="typ-label break-words">{selectedSponsor[key]}</dd>
            </div>)}
          </dl>
        </section>}
        <SponsorAgreements key={selectedSponsor.id} sponsorId={selectedSponsor.id} request={adminRequest} />
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {(['graphic', 'spot'] as const).map(kind => {
            const assets = data.assets.filter(asset => asset.sponsor_id === selectedSponsor.id && asset.kind === kind);
            return <ManagerSection key={kind}
              title={kind === 'graphic' ? 'Card' : 'Mini spot'}
              description={kind === 'graphic' ? 'Grafiche da assegnare a Home o Pills.' : 'Video MP4 fino a 5 secondi.'}
              addLabel={kind === 'graphic' ? 'Aggiungi card' : 'Aggiungi mini spot'}
              onAdd={() => openEditor({ entity: 'asset', sponsorId: selectedSponsor.id, kind })}
              disabled={busy}
            >
              {!assets.length && <p className="typ-caption">{kind === 'graphic' ? 'Nessuna card caricata.' : 'Nessun mini spot caricato.'}</p>}
              {assets.map(asset => <div key={asset.id} className="vstack-tight border-t border-[var(--border)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="typ-label break-words">{asset.name}</p>
                  <RowActions disabled={busy} onEdit={() => openEditor({ entity: 'asset', sponsorId: selectedSponsor.id, kind, record: asset })}
                    onDelete={() => requestDelete('asset', asset.id, asset.name)} />
                </div>
                <Preview url={asset.url} kind={kind} name={asset.name} />
              </div>)}
            </ManagerSection>;
          })}
        </div>
      </>}
      {view === 'slots' && !slot && <div className="grid gap-4 md:grid-cols-2">
        {(Object.keys(SLOTS) as Slot[]).map(key => {
          const { icon: Icon, title, description } = SLOTS[key];
          return <button key={key} type="button" disabled={busy} className="card card-body vstack text-left hover:border-current"
            onClick={() => {
              resetPanel();
              setSlot(key);
              if (!SLOTS[key].homeSlot && !data.placements.some(item => placementMatchesSlot(item, key)) && data.sponsors.length) {
                openEditor({ entity: 'placement', slot: key });
              }
            }}>
            <span className="flex items-center gap-2 typ-h1"><Icon size={20} aria-hidden="true" />{title}</span>
            <span className="typ-caption">{description}</span>
          </button>;
        })}
      </div>}
      {view === 'slots' && slot && <>
        <button className="btn btn-ghost btn-sm self-start" type="button" disabled={busy}
          onClick={() => { resetPanel(); setSlot(null); }}>Tutti gli spazi</button>
        {homeSlot && <HomeSlotPolicy
          key={`${homeSlot}-${homeSettings ? `${homeSettings.strategy}-${homeSettings.fixed_placement_id ?? ''}` : 'legacy'}`}
          slot={homeSlot}
          settings={homeSettings || undefined}
          assignments={slotAssignments}
          sponsors={data.sponsors}
          assets={data.assets}
          busy={busy || !!editor || !!pendingDelete}
          onSave={settings => mutate({
            method: 'POST', body: JSON.stringify({ entity: 'home_slot', data: settings }),
          }, 'Regola di visualizzazione salvata.')}
        />}
        <ManagerSection title={SLOTS[slot].title} description={SLOTS[slot].description}
          addLabel="Assegna sponsor" onAdd={() => openEditor({ entity: 'placement', slot })} disabled={busy || !data.sponsors.length}>
          {!data.sponsors.length && <button className="btn btn-ghost btn-sm self-start" type="button" disabled={busy} onClick={() => {
            openEditor({ entity: 'sponsor' });
          }}>Crea uno sponsor</button>}
          {!!data.sponsors.length && !slotAssignments.length && <p className="typ-caption">Nessuno sponsor assegnato.</p>}
          {slotAssignments.map(placement => {
            const sponsorName = data.sponsors.find(sponsor => sponsor.id === placement.sponsor_id)?.name ?? 'Sponsor';
            const assetName = data.assets.find(asset => asset.id === placement.asset_id)?.name;
            return <div key={placement.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-[var(--border)] pt-3">
              <div className="min-w-0">
                <p className="typ-label break-words">{sponsorName} · {assetName ?? MODES[placement.mode]}</p>
                <p className="typ-caption">
                  {placement.enabled ? 'Abilitato' : 'Disattivato'}
                  {homeSettings && placement.id === homeSettings.fixed_placement_id && ' · Fissato'}
                  {!homeSlot && ` · Priorità ${placement.priority}`}
                </p>
                {slot === 'video' && <p className="typ-caption break-words">{placement.format_ids.length
                  ? placement.format_ids.map(id => data.formats.find(format => format.id === id)?.name ?? id).join(', ')
                  : 'Tutti i format'}</p>}
                {(placement.starts_at || placement.ends_at) && <p className="typ-caption">
                  {placement.starts_at && `Da ${formatDate(placement.starts_at)}`}
                  {placement.starts_at && placement.ends_at && ' · '}
                  {placement.ends_at && `Fino a ${formatDate(placement.ends_at)}`}
                </p>}
              </div>
              <RowActions disabled={busy} onEdit={() => openEditor({ entity: 'placement', slot, record: placement })}
                onDelete={() => requestDelete('placement', placement.id, `l’assegnazione di ${sponsorName}`)} />
            </div>;
          })}
        </ManagerSection>
      </>}
      {editor && <SponsorEditor
        key={`${editor.entity}-${editor.record?.id ?? 'new'}-${editor.entity === 'asset' ? editor.kind : ''}`}
        editor={editor}
        data={data}
        busy={busy}
        error={error}
        onBusy={setBusy}
        onError={setError}
        onCancel={resetPanel}
        onSave={(selected, payload) => mutate({ method: 'POST', body: JSON.stringify({ entity: selected.entity, data: payload }) }, 'Modifiche salvate.')}
      />}
      {pendingDelete && <section className="card card-body vstack" ref={deletePanel} tabIndex={-1} aria-labelledby="sponsor-delete-title">
        <p id="sponsor-delete-title" className="typ-label">Eliminare {pendingDelete.name}?</p>
        {pendingDelete.entity === 'sponsor' && <p className="typ-caption">Saranno rimossi anche i materiali e i posizionamenti associati.</p>}
        <div className="flex gap-2">
          <button className="btn btn-danger btn-sm" type="button" disabled={busy} onClick={() => void mutate(
            { method: 'DELETE' },
            'Elemento eliminato.',
            `${API}?${new URLSearchParams({ entity: pendingDelete.entity, id: pendingDelete.id })}`,
          )}>Conferma eliminazione</button>
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={resetPanel}>Annulla</button>
        </div>
      </section>}
    </>}
  </div>;
}
