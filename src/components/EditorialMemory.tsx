'use client';
import { useState } from 'react';
type Candidate = { title: string; italic: string; angle?: string };
export type Research = {
  direction?: {
    chosen: Candidate;
    reason: string;
    path: string;
    candidates: Candidate[];
    revised?: boolean;
  };
  beats?: { question: string; payoff: string }[];
};
type Rule = { id: string; principle: string; active: boolean };
const label = (c: Candidate) => [c.title, c.italic].join(' ').trim();
export function EditorialMemory({
  draftId,
  research,
  request,
}: {
  draftId: string;
  research?: Research;
  request: (url: string, init: RequestInit) => Promise<Response>;
}) {
  const d = research?.direction;
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [edit, setEdit] = useState<Rule | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function sync(rule?: Rule) {
    setBusy(true);
    setMessage('');
    try {
      const res = await request(
        '/api/social/preferences',
        rule
          ? {
              method: rule.id ? 'PATCH' : 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...rule, draftId }),
            }
          : { cache: 'no-store' },
      );
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!rule) setRules(data);
      else {
        setRules((prev) => [
          data,
          ...(prev || []).filter((r) => r.id !== data.id),
        ]);
        setEdit(null);
        setMessage('Preferenza salvata per le prossime bozze.');
      }
    } catch {
      setMessage('Operazione non riuscita. Riprova.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {d && (
        <details>
          <summary>Perché questo titolo</summary>
          <div className="vstack-tight">
            <strong>
              {label(d.chosen)}
              {d.revised ? ' · Rivisto' : ''}
            </strong>
            <p>{d.reason}</p>
            <details>
              <summary>Altri titoli valutati</summary>
              {d.candidates
                .filter((c) => label(c) !== label(d.chosen))
                .map((c) => (
                  <p key={label(c)}>
                    <strong>{label(c)}</strong> · {c.angle}
                  </p>
                ))}
            </details>
            <strong>Filo narrativo</strong>
            <p>{d.path}</p>
            {research?.beats?.map((b, i) => (
              <p key={i} className="typ-caption">
                {i + 1}. {b.question} {b.payoff}
              </p>
            ))}
          </div>
        </details>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && !rules && !busy) void sync();
        }}
      >
        <summary>Memoria editoriale</summary>
        <div className="vstack-tight">
          <p className="typ-caption">
            Salva il motivo di una scelta. Control lo valuterà nelle prossime
            Pill quando pertinente. La bozza attuale resta invariata.
          </p>
          {rules?.map((r) => (
            <div key={r.id}>
              <p>
                {!r.active && <strong>In pausa · </strong>}
                {r.principle}
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy || !!edit}
                onClick={() => setEdit(r)}
              >
                Modifica
              </button>{' '}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy || !!edit}
                onClick={() => sync({ ...r, active: !r.active })}
              >
                {r.active ? 'Disattiva' : 'Riattiva'}
              </button>
            </div>
          ))}
          {rules && !edit && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => setEdit({ id: '', principle: '', active: true })}
            >
              Aggiungi criterio
            </button>
          )}
          {edit && (
            <>
              <textarea
                className="input"
                aria-label="Criterio editoriale"
                value={edit.principle}
                rows={4}
                maxLength={400}
                placeholder="Quale criterio vuoi ricordare? Da 10 a 400 caratteri."
                onChange={(e) =>
                  setEdit({ ...edit, principle: e.target.value })
                }
              />
              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || edit.principle.trim().length < 10}
                  onClick={() => sync(edit)}
                >
                  Salva criterio
                </button>{' '}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => setEdit(null)}
                >
                  Annulla
                </button>
              </div>
            </>
          )}
          <span role="status">{busy ? 'Attendi…' : message}</span>
        </div>
      </details>
    </>
  );
}
