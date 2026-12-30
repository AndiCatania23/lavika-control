'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getErrorsData, ErrorLog, recordErrorResolution } from '@/lib/data';
import {viewHiddenIds} from '@/lib/control-errors-policy';
import { StatusPill } from '@/components/StatusPill';
import { Search, AlertTriangle, Clock, ChevronRight, X, Database, EyeOff } from 'lucide-react';

function useIsWide() {
  const [w, setW] = useState<boolean>(typeof window !== 'undefined' ? window.innerWidth >= 1024 : true);
  useEffect(() => {
    const onR = () => setW(window.innerWidth >= 1024);
    window.addEventListener('resize', onR);
    return () => window.removeEventListener('resize', onR);
  }, []);
  return w;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function ErrorsPage() {
  const router = useRouter();
  const isWide = useIsWide();
  const [errors, setErrors] = useState<ErrorLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [resolution,setResolution]=useState<'open'|'resolved'|'all'>('open');
  const [severityFilter, setSeverityFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadError,setLoadError]=useState(false);
  const [hiddenIds,setHiddenIds]=useState<string[]>([]);

  useEffect(() => {
    let active=true;setLoading(true);setLoadError(false);setErrors([]);setSelectedId(null);
    const filters = {resolution,...(severityFilter?{severity:severityFilter}:{})};
    getErrorsData(filters).then(data => {if(active)setErrors(data);}).catch(()=>{if(active)setLoadError(true);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  }, [severityFilter, resolution, reloadTick]);

  const filtered = useMemo(() => {
    const q=search.toLowerCase();const hidden=new Set(hiddenIds);
    return errors.filter(e=>!hidden.has(e.id)&&(!q||e.message.toLowerCase().includes(q)||e.source.toLowerCase().includes(q)));
  }, [errors, search, hiddenIds]);
  function dismissOne(id:string){
    if(loading||loadError||!filtered.some(e=>e.id===id))return;
    setHiddenIds(previous=>viewHiddenIds(previous,[id]));
    if(selectedId===id)setSelectedId(null);
  }
  function dismissAll(){
    if(loading||loadError)return;
    const exact=filtered.map(e=>e.id);if(!exact.length)return;
    if(!confirm(`Nascondere ${exact.length} errori visibili solo in questa vista? Lo storico resta disponibile e puoi ripristinarli.`))return;
    setHiddenIds(previous=>viewHiddenIds(previous,exact));
    setSelectedId(null);
  }

  const selected = selectedId ? filtered.find(e => e.id === selectedId) ?? null : null;

  return (
    <div className="vstack" style={{ gap: 'var(--s4)' }}>
      {/* Toolbar */}
      <div className="flex items-center gap-2 flex-col sm:flex-row">
        <div className="relative w-full sm:grow">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder="Cerca messaggio o sorgente..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="input pl-10"
          />
        </div>
        <select aria-label='Stato risoluzione' value={resolution} onChange={e=>setResolution(e.target.value as 'open'|'resolved'|'all')} className='input' style={{width:'auto'}}><option value='open'>Aperti</option><option value='resolved'>Risolti</option><option value='all'>Tutti</option></select>
        <select value={severityFilter} onChange={e => setSeverityFilter(e.target.value)} className="input" style={{ width: 'auto', minWidth: 140 }}>
          <option value="">Tutte severità</option>

          <option value="error">Errore</option>
          <option value="warning">Avviso</option>
        </select>
        {!loading && !loadError && filtered.length > 0 && (
          <button
            type="button"
            onClick={dismissAll}
            disabled={loading || loadError}
            className="btn btn-quiet btn-sm"
            title="Nascondi solo gli errori visibili, senza cancellarli"
          >
            <EyeOff className="w-4 h-4" /> Nascondi visibili
          </button>
        )}
      </div>
      <div className="typ-caption" role="status">La ricerca riguarda al massimo gli ultimi 100 errori della severità selezionata, non tutto lo storico. Nascondere vale solo mentre questa vista è aperta: nessun errore viene cancellato.</div>
      {hiddenIds.length>0&&<button type="button" className="btn btn-quiet btn-sm" onClick={()=>setHiddenIds([])}>Ripristina tutti ({hiddenIds.length})</button>}

      {loading ? (
        <div className="flex items-center justify-center h-32">
          <div className="w-7 h-7 border-2 border-[color:var(--accent-raw)] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : loadError ? (
        <div className="card card-body" role="alert"><p>Registro errori non disponibile. Non equivale a zero errori.</p><button className="btn btn-quiet btn-sm" onClick={()=>setReloadTick(t=>t+1)}>Riprova</button></div>
      ) : filtered.length === 0 ? (
        <div className="card card-body text-center">
          <AlertTriangle className="w-8 h-8 mx-auto mb-3" style={{ color: 'var(--text-muted)', opacity: 0.4 }} />
          <p className="typ-caption">{hiddenIds.length||search||severityFilter?'Nessun errore visibile con questi filtri.':'Nessun errore nell’elenco selezionato.'}</p>
        </div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: isWide && selected ? 'minmax(320px, 440px) 1fr' : '1fr' }}>
          {/* List */}
          <div className="vstack-tight">
            {filtered.map(error => {
              const isSelected = selected?.id === error.id;
              return (
                <div
                  key={error.id}
                  onClick={() => setSelectedId(error.id)}
                  className="card card-hover card-body"
                  style={{
                    cursor: 'pointer',
                    borderColor: isSelected ? 'var(--accent-raw)' : 'var(--hairline-soft)',
                    boxShadow: isSelected ? 'none' : 'var(--shadow-card)',
                  }}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusPill status={error.severity} size="sm" /><span className='typ-micro'>{error.metadata?.resolution==='resolved'?'Risolto':'Aperto'}</span>
                    <span className="typ-micro">{error.source}</span>
                    <span className="typ-micro ml-auto inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {fmtDate(error.timestamp)}
                    </span>
                  </div>
                  <div className="typ-label mt-2 truncate-2">{error.message}</div>
                  {error.jobRunId && (
                    <div className="typ-caption mt-1 typ-mono" style={{ fontSize: 11 }}>
                      Run: {error.jobRunId}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Detail (wide only inline) */}
          {isWide && selected && (
            <div className="card card-body" style={{ position: 'sticky', top: 80, alignSelf: 'start', maxHeight: 'calc(100vh - 100px)', overflowY: 'auto' }}>
              <ErrorDetail key={selected.id} error={selected} onClose={() => setSelectedId(null)} onOpenRun={(runId) => router.push(`/jobs/runs/${runId}`)} onDismiss={() => dismissOne(selected.id)} onResolved={()=>setReloadTick(t=>t+1)} busy={loading || loadError} />
            </div>
          )}
        </div>
      )}

      {/* Detail sheet (mobile) */}
      {!isWide && selected && (
        <>
          <div className="sheet-backdrop" onClick={() => setSelectedId(null)} />
          <div className="sheet" style={{ maxHeight: '92vh' }}>
            <div className="sheet-grip" />
            <ErrorDetail key={selected.id} error={selected} onClose={() => setSelectedId(null)} onOpenRun={(runId) => router.push(`/jobs/runs/${runId}`)} onDismiss={() => dismissOne(selected.id)} onResolved={()=>setReloadTick(t=>t+1)} busy={loading || loadError} />
          </div>
        </>
      )}
    </div>
  );
}

function ErrorDetail({ error, onClose, onOpenRun, onDismiss, onResolved, busy }: { error: ErrorLog; onClose: () => void; onOpenRun: (runId: string) => void; onDismiss?: () => void; onResolved?:()=>void; busy?: boolean }) {
  const [reference,setReference]=useState(''),[saving,setSaving]=useState(false),[failure,setFailure]=useState('');
  useEffect(()=>{setReference('');setFailure('');},[error.id]);
  const resolved=error.metadata?.resolution==='resolved';
  async function save(){
    if(error.metadata?.archived===true||saving||busy||(!resolved&&!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference.trim())))return;
    const action=resolved?'reopened':'resolved';
    if(!confirm(resolved?'Riaprire questo singolo errore?':'Confermi che il problema di questo singolo job è verificato e risolto? Lo storico resta disponibile.'))return;
    setSaving(true);setFailure('');
    try{await recordErrorResolution(error,action,resolved?(error.jobRunId??''):reference.trim());setReference('');onResolved?.();}
    catch(e){setFailure(e instanceof Error?e.message:'Registrazione non disponibile');}
    finally{setSaving(false);}
  }
  return (
    <div className="vstack" style={{ gap: 'var(--s5)' }}>
      <div className="flex items-start justify-between gap-2">
        <div className="grow min-w-0">
          <div className="typ-micro">Errore · {error.source}</div>
          <div className="flex items-center gap-2 flex-wrap mt-1">
            <StatusPill status={error.severity} size="sm" /><span className='typ-micro'>{error.metadata?.resolution==='resolved'?'Risolto':'Aperto'}</span>
            <span className="typ-caption inline-flex items-center gap-1">
              <Clock className="w-3 h-3" /> {fmtDate(error.timestamp)}
            </span>
          </div>
          <p className="typ-mono mt-1" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{error.id}</p>
        </div>
        <div className="flex items-center gap-1">
          {onDismiss && (
            <button
              className="btn btn-quiet btn-sm"
              onClick={onDismiss}
              disabled={busy}
              title="Nascondi questo errore solo in questa vista"
            >
              <EyeOff className="w-4 h-4" /> Nascondi
            </button>
          )}
          <button className="btn btn-quiet btn-icon btn-sm" onClick={onClose} aria-label="Chiudi">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div>
        <div className="typ-micro mb-1.5">Messaggio</div>
        <div className="card card-body">
          <p className="typ-body">{error.message}</p>
        </div>
      </div>

      <div className='card card-body vstack-tight'>
        <div className='typ-label'>{resolved?'Risolto':'Aperto'}</div>
        {typeof error.metadata?.resolutionEvidence==='string'&&<p className='typ-body'>{error.metadata.resolutionEvidence}</p>}
        {typeof error.metadata?.resolutionAt==='string'&&<p className='typ-caption'>{fmtDate(error.metadata.resolutionAt)} · {error.metadata.resolutionActor==='atlas_verified'?'Verifica IT Atlas':'Operatore Control'}</p>}
        {error.metadata?.archived===true?<p className='typ-caption'>Storico archiviato: consultazione soltanto.</p>:!resolved&&<><label className='typ-caption' htmlFor='resolution-reference'>ID del giro di recupero verificato (UUID)</label><input id='resolution-reference' className='input' maxLength={36} value={reference} onChange={e=>setReference(e.target.value)} disabled={saving}/><p className='typ-caption'>Attesta l’esito effettivo, non il semplice successo tecnico: non inserire log, link, token o dati personali.</p></>}
        {failure&&<p role='alert' className='typ-caption'>{failure}</p>}
        {error.metadata?.archived!==true&&<button type='button' className='btn btn-quiet btn-sm' disabled={saving||busy||(!resolved&&!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference.trim()))} onClick={save}>{saving?'Registrazione…':resolved?'Riapri errore':'Segna risolto'}</button>}
      </div>
      {error.stack && (
        <div>
          <div className="typ-micro mb-1.5">Stack trace</div>
          <pre className="typ-mono" style={{
            fontSize: 11,
            padding: 12,
            background: 'var(--card-muted)',
            borderRadius: 'var(--r)',
            border: '1px solid var(--hairline-soft)',
            color: 'var(--danger)',
            whiteSpace: 'pre-wrap',
            overflowX: 'auto',
          }}>{error.stack}</pre>
        </div>
      )}

      {error.metadata && (
        <div>
          <div className="typ-micro mb-1.5">Metadata</div>
          <pre className="typ-mono" style={{
            fontSize: 11,
            padding: 12,
            background: 'var(--card-muted)',
            borderRadius: 'var(--r)',
            border: '1px solid var(--hairline-soft)',
            whiteSpace: 'pre-wrap',
            overflowX: 'auto',
          }}>{JSON.stringify(error.metadata, null, 2)}</pre>
        </div>
      )}

      {error.jobRunId && (
        <button onClick={() => onOpenRun(error.jobRunId!)} className="btn btn-ghost">
          <Database className="w-4 h-4" /> Apri job run <span className="typ-mono">{error.jobRunId}</span>
        </button>
      )}
    </div>
  );
}
