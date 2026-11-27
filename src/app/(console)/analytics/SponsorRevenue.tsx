'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';

type Amounts = {
  agreed_cents: number;
  collected_cents: number;
  outstanding_cents: number;
};

type SponsorRevenueSummary = {
  totals: Amounts;
  bySponsor: (Amounts & { sponsor_id: string; name: string })[];
  upcoming: {
    id: string;
    sponsor_name: string;
    agreement_title: string;
    amount_cents: number;
    due_on: string;
  }[];
};

const AMOUNTS = [
  { key: 'agreed_cents', label: 'Pattuito' },
  { key: 'collected_cents', label: 'Incassato' },
  { key: 'outstanding_cents', label: 'Da incassare' },
] as const;

const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const date = new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeZone: 'UTC' });
const businessDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' });

export function SponsorRevenue() {
  const [summary, setSummary] = useState<SponsorRevenueSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error('Accedi nuovamente per consultare i ricavi sponsor.');

        const response = await fetch('/api/sponsors/agreements?summary=1', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.status === 403) throw new Error('Il tuo account non ha accesso ai ricavi sponsor.');
        if (!response.ok) throw new Error('Impossibile caricare i ricavi sponsor.');

        const next: SponsorRevenueSummary = await response.json();
        if (!controller.signal.aborted) setSummary(next);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'Impossibile caricare i ricavi sponsor.');
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [requestId]);

  const today = businessDay.format(new Date());

  return (
    <section aria-labelledby="sponsor-revenue-heading" className="space-y-4 rounded-xl border border-border bg-card/60 p-4">
      <div>
        <h2 id="sponsor-revenue-heading" className="typ-h1">Ricavi sponsor</h2>
        <p className="mt-1 text-sm text-muted-foreground">Totali degli accordi confermati.</p>
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-muted-foreground">{error}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
            setError(null);
            setRequestId(value => value + 1);
          }}>Riprova</button>
        </div>
      )}
      {!summary && !error && <p role="status" className="text-sm text-muted-foreground">Caricamento ricavi sponsor…</p>}

      {summary && (
        <>
          <dl className="grid grid-cols-1 gap-2 min-[440px]:grid-cols-3">
            {AMOUNTS.map(({ key, label }) => (
              <div key={key} className="min-w-0 rounded-lg border border-border bg-background/60 px-3 py-2">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="break-words text-lg font-semibold tabular-nums">{euro.format(summary.totals[key] / 100)}</dd>
              </div>
            ))}
          </dl>

          {summary.bySponsor.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="pb-2 text-left font-semibold">Per sponsor</caption>
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">Sponsor</th>
                    {AMOUNTS.map(({ key, label }) => (
                      <th key={key} scope="col" className="whitespace-nowrap py-2 pl-3 text-right font-medium">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {summary.bySponsor.map(sponsor => (
                    <tr key={sponsor.sponsor_id} className="border-t border-border">
                      <th scope="row" className="py-2 pr-3 font-medium">{sponsor.name}</th>
                      {AMOUNTS.map(({ key }) => (
                        <td key={key} className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">
                          {euro.format(sponsor[key] / 100)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nessun accordo sponsor confermato.</p>
          )}

          {summary.upcoming.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold">Scadenze da incassare</h3>
              <ul className="divide-y divide-border">
                {summary.upcoming.map(due => (
                  <li key={due.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{due.sponsor_name}</p>
                      <p className="break-words text-muted-foreground">{due.agreement_title}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-medium tabular-nums">{euro.format(due.amount_cents / 100)}</p>
                      <p className="text-muted-foreground">
                        {due.due_on < today && <span className="font-medium">Scaduta · </span>}
                        <time dateTime={due.due_on}>{date.format(new Date(due.due_on))}</time>
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
