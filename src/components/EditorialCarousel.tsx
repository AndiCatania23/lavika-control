'use client';
import { useState, useEffect, useCallback } from 'react';
import { GalleryHorizontalEnd, ArrowUpRight, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabaseClient';

type Job = {
  status: 'idle' | 'queued' | 'working' | 'ready' | 'failed';
  draft_id?: string;
  note?: string;
  step?: string;
  queued_at?: string;
};
export function EditorialCarousel({ pillId }: { pillId: string }) {
  const [job, setJob] = useState<Job>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(
    async (start = false) => {
      setBusy(true);
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw Error('Rinnova la sessione di Control.');
        const res = await fetch(
          '/api/social/editorial?pill=' + encodeURIComponent(pillId),
          {
            method: start ? 'POST' : 'GET',
            headers: { Authorization: 'Bearer ' + data.session.access_token },
            cache: 'no-store',
          },
        );
        const j = await res.json();
        if (!res.ok) throw Error(j.error || 'Coda non disponibile');
        setJob(j);
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Connessione assente');
      } finally {
        setBusy(false);
      }
    },
    [pillId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const pending = job?.status === 'working' || job?.status === 'queued';
  useEffect(() => {
    if (!pending || busy || error) return;
    const t = setTimeout(() => void load(), 7500);
    return () => clearTimeout(t);
  }, [job, pending, busy, error, load]);
  const delayed =
    job?.status === 'queued' &&
    job.queued_at &&
    Date.now() - Date.parse(job.queued_at) > 120000;
  return (
    <section
      className="card card-body vstack-tight"
      aria-label="Carosello editoriale"
    >
      <div className="typ-micro">Social · Carosello</div>
      {error ? (
        <button
          className="btn btn-ghost"
          onClick={() => void load()}
          disabled={busy}
        >
          Ricontrolla la bozza
        </button>
      ) : job?.draft_id ? (
        <Link
          className="btn btn-primary"
          href={'/social/composer/draft/' + job.draft_id}
        >
          Apri carosello <ArrowUpRight size={17} />
        </Link>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || busy || !job}
          onClick={() => void load(true)}
        >
          {pending || busy ? (
            <LoaderCircle className="animate-spin" size={17} />
          ) : (
            <GalleryHorizontalEnd size={17} />
          )}
          {pending
            ? job?.step
            : busy || !job
              ? 'Verifica in corso…'
              : job.status === 'failed'
                ? 'Riprova a creare il carosello'
                : 'Crea carosello'}
        </button>
      )}
      <p className="typ-caption" role="status">
        {error ||
          job?.note ||
          (delayed
            ? 'In attesa del Mac. La richiesta è salvata.'
            : pending
              ? 'Puoi chiudere la scheda. Ritrovi la bozza qui e nel Composer.'
              : job?.draft_id
                ? 'Controlla slide, canali e caption nel Composer.'
                : 'Instagram e Facebook · Solo bozza, senza pubblicazione.')}
      </p>
    </section>
  );
}
