'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

const API = '/api/sponsors/agreements';
const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const calendar = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeZone: 'UTC' });
const romeDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' });

const COVERAGE = {
  home_card: 'Home · Card',
  home_logo: 'Home · Logo',
  pills_card: 'Pills · Card',
  pills_logo: 'Pills · Logo',
  video_spot: 'Video · Mini spot',
} as const;

const STATUSES = {
  draft: 'Bozza',
  confirmed: 'Confermato',
  cancelled: 'Annullato',
} as const;

type Agreement = {
  id: string;
  sponsor_id: string;
  title: string;
  amount_cents: number;
  coverage: string[];
  coverage_notes: string | null;
  starts_on: string;
  ends_on: string;
  status: keyof typeof STATUSES;
};

type Payment = {
  id: string;
  agreement_id: string;
  amount_cents: number;
  due_on: string | null;
  paid_on: string | null;
  note: string | null;
};

type AgreementsData = {
  agreements: Agreement[];
  payments: Payment[];
  totals: { agreed_cents: number; collected_cents: number; outstanding_cents: number };
};

type Editor =
  | { entity: 'agreement'; agreement?: Agreement }
  | { entity: 'payment'; agreement: Agreement; payment?: Payment };

type PendingDelete = { entity: Editor['entity']; id: string; label: string };

type AdminRequest = <T>(url: string, options?: RequestInit) => Promise<T>;

function euros(cents: number) {
  return euro.format(cents / 100);
}

function date(value: string) {
  return calendar.format(new Date(`${value}T00:00:00Z`));
}

function getText(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}

function moneyFieldValue(cents?: number) {
  return cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ',');
}

function amountCents(value: string, minimum: number) {
  const match = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents >= minimum && cents <= 100_000_000_000 ? cents : null;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="vstack-tight"><span className="typ-label">{label}</span>{children}</label>;
}

function AgreementForm({ agreement }: { agreement?: Agreement }) {
  return <>
    <Field label="Titolo dell’accordo">
      <input name="title" className="input w-full" required maxLength={150} defaultValue={agreement?.title} />
    </Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Importo concordato in euro">
        <input name="amount" className="input w-full" required inputMode="decimal" placeholder="0,00" defaultValue={moneyFieldValue(agreement?.amount_cents)} />
      </Field>
      <Field label="Stato">
        <select name="status" className="input w-full" defaultValue={agreement?.status ?? 'draft'}>
          {Object.entries(STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Dal"><input name="starts_on" className="input w-full" type="date" required defaultValue={agreement?.starts_on} /></Field>
      <Field label="Al"><input name="ends_on" className="input w-full" type="date" required defaultValue={agreement?.ends_on} /></Field>
    </div>
    <fieldset className="vstack-tight">
      <legend className="typ-label">Spazi inclusi nell’accordo</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {Object.entries(COVERAGE).map(([value, label]) => <label key={value} className="flex items-center gap-2 typ-caption">
          <input type="checkbox" name="coverage" value={value} defaultChecked={agreement?.coverage.includes(value)} />
          {label}
        </label>)}
      </div>
    </fieldset>
    <Field label="Note sulla copertura">
      <textarea name="coverage_notes" rows={3} maxLength={2500} className="input w-full" defaultValue={agreement?.coverage_notes ?? ''} />
    </Field>
  </>;
}

function PaymentForm({ payment, canRecordReceipt }: { payment?: Payment; canRecordReceipt: boolean }) {
  return <>
    <Field label="Importo del pagamento in euro">
      <input name="amount" className="input w-full" required inputMode="decimal" placeholder="0,00" defaultValue={moneyFieldValue(payment?.amount_cents)} />
    </Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Scadenza"><input name="due_on" className="input w-full" type="date" defaultValue={payment?.due_on ?? ''} /></Field>
      <Field label="Data di incasso"><input name="paid_on" className="input w-full" type="date" max={romeDate.format(new Date())} disabled={!canRecordReceipt} defaultValue={payment?.paid_on ?? ''} /></Field>
    </div>
    <p className="typ-caption">{canRecordReceipt
      ? 'Lascia vuota la data di incasso per un pagamento ancora da ricevere.'
      : 'Conferma l’accordo per registrare un incasso.'}</p>
    <Field label="Note sul pagamento">
      <textarea name="note" rows={3} maxLength={500} className="input w-full" defaultValue={payment?.note ?? ''} />
    </Field>
  </>;
}

function RecordActions({ edit, remove, busy, editDisabled, deleteReason }: {
  edit: () => void;
  remove: () => void;
  busy: boolean;
  editDisabled?: boolean;
  deleteReason?: string;
}) {
  return <div className="flex flex-wrap gap-2">
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || editDisabled} onClick={edit}>Modifica</button>
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !!deleteReason} title={deleteReason} onClick={remove}>Elimina</button>
  </div>;
}

function MoneySummary({ amounts }: { amounts: [string, number][] }) {
  return <dl className="grid gap-3 sm:grid-cols-3">
    {amounts.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="typ-caption">{label}</dt>
      <dd className="typ-label">{euros(value)}</dd>
    </div>)}
  </dl>;
}

export function SponsorAgreements({ sponsorId, request }: { sponsorId: string; request: AdminRequest }) {
  const [data, setData] = useState<AgreementsData | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const panel = useRef<HTMLElement>(null);
  const query = `${API}?${new URLSearchParams({ sponsor_id: sponsorId })}`;

  useEffect(() => {
    const controller = new AbortController();
    request<AgreementsData>(query, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(problem => {
      if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Impossibile caricare gli accordi.');
    });
    return () => controller.abort();
  }, [query, request]);

  useEffect(() => {
    if (editor || pendingDelete) {
      panel.current?.scrollIntoView({ block: 'start' });
      panel.current?.focus({ preventScroll: true });
    }
  }, [editor, pendingDelete]);

  function closePanel() {
    setEditor(null);
    setPendingDelete(null);
    setError('');
    setSaved('');
  }

  function openEditor(next: Editor) {
    closePanel();
    setEditor(next);
  }

  function prepareDelete(next: PendingDelete) {
    closePanel();
    setPendingDelete(next);
  }

  async function refresh() {
    setBusy(true);
    setError('');
    try {
      setData(await request<AgreementsData>(query));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Impossibile aggiornare gli accordi.');
    } finally {
      setBusy(false);
    }
  }

  async function mutate(url: string, options: RequestInit, confirmation: string) {
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await request(url, options);
      setEditor(null);
      setPendingDelete(null);
      setSaved(confirmation);
      setData(await request<AgreementsData>(query));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Operazione non riuscita.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy) return;
    const form = new FormData(event.currentTarget);
    const amount = amountCents(getText(form, 'amount'), editor.entity === 'payment' ? 1 : 0);
    if (amount === null) {
      setError(editor.entity === 'payment'
        ? 'Inserisci un importo superiore a zero, fino a un miliardo di euro e con al massimo due decimali.'
        : 'Inserisci un importo fino a un miliardo di euro, con al massimo due decimali.');
      return;
    }
    let payload: Record<string, unknown>;
    if (editor.entity === 'agreement') {
      const start = getText(form, 'starts_on');
      const end = getText(form, 'ends_on');
      if (start > end) {
        setError('La fine deve coincidere con l’inizio o essere successiva.');
        return;
      }
      const coverage = form.getAll('coverage').map(String);
      if (!coverage.length) {
        setError('Seleziona almeno uno spazio incluso nell’accordo.');
        return;
      }
      payload = {
        id: editor.agreement?.id,
        sponsor_id: sponsorId,
        title: getText(form, 'title'),
        amount_cents: amount,
        coverage,
        coverage_notes: getText(form, 'coverage_notes') || null,
        starts_on: start,
        ends_on: end,
        status: getText(form, 'status'),
      };
    } else {
      const due = getText(form, 'due_on');
      const paid = getText(form, 'paid_on');
      if (!due && !paid) {
        setError('Indica la scadenza o la data di incasso.');
        return;
      }
      payload = {
        id: editor.payment?.id,
        agreement_id: editor.agreement.id,
        amount_cents: amount,
        due_on: due || null,
        paid_on: paid || null,
        note: getText(form, 'note') || null,
      };
    }
    void mutate(API, { method: 'POST', body: JSON.stringify({ entity: editor.entity, data: payload }) }, 'Modifiche salvate.');
  }

  const paymentsByAgreement = new Map<string, Payment[]>();
  for (const payment of data?.payments ?? []) {
    const payments = paymentsByAgreement.get(payment.agreement_id) ?? [];
    payments.push(payment);
    paymentsByAgreement.set(payment.agreement_id, payments);
  }

  return <section className="card card-body vstack" aria-label="Accordi e pagamenti">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2 className="typ-h1">Accordi e pagamenti</h2>
      <button type="button" className="btn btn-primary btn-sm" disabled={busy || !data} onClick={() => openEditor({ entity: 'agreement' })}>Nuovo accordo</button>
    </div>
    {saved && <p role="status" className="typ-caption">{saved}</p>}
    {error && !editor && !pendingDelete && <div className="vstack-tight">
      <p className="typ-label" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>
      <button className="btn btn-ghost btn-sm self-start" type="button" disabled={busy} onClick={() => void refresh()}>Aggiorna elenco</button>
    </div>}
    {!data && !error && <p className="typ-caption" role="status">Caricamento accordi…</p>}
    {data && <>
      <div className="vstack-tight border-b border-[var(--border)] pb-3">
        <p className="typ-caption">Totali degli accordi confermati</p>
        <MoneySummary amounts={[
          ['Pattuito', data.totals.agreed_cents],
          ['Incassato', data.totals.collected_cents],
          ['Da incassare', data.totals.outstanding_cents],
        ]} />
      </div>
      {!data.agreements.length && <p className="typ-caption">Nessun accordo registrato.</p>}
      {data.agreements.map(agreement => {
        const payments = paymentsByAgreement.get(agreement.id) ?? [];
        const collected = payments.reduce((sum, payment) => sum + (payment.paid_on ? payment.amount_cents : 0), 0);
        return <article key={agreement.id} className="card card-body vstack">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="typ-label break-words">{agreement.title}</h3>
              <p className="typ-caption">{STATUSES[agreement.status]} · {date(agreement.starts_on)} – {date(agreement.ends_on)}</p>
            </div>
            <RecordActions busy={busy}
              edit={() => openEditor({ entity: 'agreement', agreement })}
              remove={() => prepareDelete({ entity: 'agreement', id: agreement.id, label: `l’accordo «${agreement.title}»` })}
              deleteReason={payments.length ? 'Rimuovi prima i pagamenti associati.' : undefined} />
          </header>
          <MoneySummary amounts={[
            ['Importo', agreement.amount_cents],
            ['Incassato', collected],
            ['Residuo', Math.max(agreement.amount_cents - collected, 0)],
          ]} />
          {(agreement.coverage.length > 0 || agreement.coverage_notes) && <div className="vstack-tight">
            <p className="typ-label">Copertura</p>
            {agreement.coverage.length > 0 && <p className="typ-caption">{agreement.coverage.map(key => COVERAGE[key as keyof typeof COVERAGE] ?? key).join(', ')}</p>}
            {agreement.coverage_notes && <p className="typ-caption whitespace-pre-wrap break-words">{agreement.coverage_notes}</p>}
          </div>}
          <div className="vstack-tight border-t border-[var(--border)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="typ-label">Pagamenti</h4>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy || agreement.status === 'cancelled'} onClick={() => openEditor({ entity: 'payment', agreement })}>Aggiungi pagamento</button>
            </div>
            {!payments.length && <p className="typ-caption">Nessun pagamento registrato.</p>}
            {payments.map(payment => <div key={payment.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-[var(--border)] py-2">
              <div className="min-w-0">
                <p className="typ-label">{euros(payment.amount_cents)} · {payment.paid_on ? 'Incassato' : 'Da incassare'}</p>
                {payment.due_on && <p className="typ-caption">Scadenza {date(payment.due_on)}</p>}
                {payment.paid_on && <p className="typ-caption">Incassato il {date(payment.paid_on)}</p>}
                {payment.note && <p className="typ-caption whitespace-pre-wrap break-words">{payment.note}</p>}
              </div>
              <RecordActions busy={busy} editDisabled={agreement.status === 'cancelled'}
                edit={() => openEditor({ entity: 'payment', agreement, payment })}
                remove={() => prepareDelete({ entity: 'payment', id: payment.id, label: `il pagamento di ${euros(payment.amount_cents)}` })} />
            </div>)}
          </div>
        </article>;
      })}
    </>}
    {editor && <section ref={panel} tabIndex={-1} className="card card-body vstack scroll-mt-20" aria-labelledby="sponsor-agreement-editor">
      <h3 id="sponsor-agreement-editor" className="typ-label">{editor.entity === 'agreement'
        ? editor.agreement ? 'Modifica accordo' : 'Nuovo accordo'
        : editor.payment ? 'Modifica pagamento' : 'Nuovo pagamento'}</h3>
      {editor.entity === 'payment' && <p className="typ-caption break-words">{editor.agreement.title}</p>}
      <form key={editor.entity === 'agreement' ? `agreement-${editor.agreement?.id ?? 'new'}` : `payment-${editor.payment?.id ?? editor.agreement.id}`} onSubmit={submit}>
        <fieldset className="vstack" disabled={busy}>
          {editor.entity === 'agreement' ? <AgreementForm agreement={editor.agreement} /> : <PaymentForm payment={editor.payment} canRecordReceipt={editor.agreement.status === 'confirmed'} />}
          {error && <p role="alert" className="typ-label" style={{ color: 'var(--danger)' }}>{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary btn-sm">Salva</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={closePanel}>Annulla</button>
          </div>
        </fieldset>
      </form>
    </section>}
    {pendingDelete && <section ref={panel} tabIndex={-1} className="card card-body vstack scroll-mt-20" aria-label="Conferma eliminazione">
      <p className="typ-label">Eliminare {pendingDelete.label}?</p>
      {error && <p role="alert" className="typ-label" style={{ color: 'var(--danger)' }}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void mutate(
          `${API}?${new URLSearchParams({ entity: pendingDelete.entity, id: pendingDelete.id })}`,
          { method: 'DELETE' },
          'Elemento eliminato.',
        )}>Conferma eliminazione</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={closePanel}>Annulla</button>
      </div>
    </section>}
  </section>;
}
