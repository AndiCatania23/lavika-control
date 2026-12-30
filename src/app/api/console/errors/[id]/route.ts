import { NextResponse } from 'next/server';
import type { ErrorLog } from '@/mocks/errors';
import { supabaseServer } from '@/lib/supabaseServer';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import {PRIVATE_ERROR_HEADERS as headers} from '@/lib/control-errors-policy';

interface JobQueueRow {
  id: string;
  status: string;
  source: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  error_count: number | null;
  logs: string | null;
  triggered_by: string | null;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth=await requireControlAdmin(request);if(!auth.ok)return NextResponse.json({error:auth.code},{status:auth.status,headers});
  const { id } = await params;
  const jobId = id.startsWith('jq_') ? id.slice(3) : id;

  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(jobId))return NextResponse.json({error:'ID non valido'},{status:400,headers});
  if (!supabaseServer) return NextResponse.json({error:'Registro errori non disponibile'},{status:503,headers});
  try {

  const ledger=await supabaseServer.from('sync_error_register').select('id,status,source,created_at,started_at,error_count,resolution,resolution_at,resolution_evidence,resolution_actor_kind,resolution_version,archived').eq('id',jobId).maybeSingle();
  if(ledger.error)return NextResponse.json({error:'Registro errori non disponibile'},{status:503,headers});
  if(!ledger.data)return NextResponse.json(null,{status:404,headers});
  const { data,error } = await supabaseServer
    .from('job_queue')
    .select('id, status, source, created_at, started_at, finished_at, error_count, logs, triggered_by')
    .eq('id', jobId)
    .maybeSingle();

  if(error)return NextResponse.json({error:'Registro errori non disponibile'},{status:503,headers});
  const row = (data??ledger.data) as JobQueueRow | null;
  if (!row || (row.status !== 'failed' && row.status !== 'cancelled')) {
    return NextResponse.json(null, { status: 404,headers });
  }

  const payload: ErrorLog = {
    id: `jq_${row.id}`,
    severity: row.status === 'cancelled' ? 'warning' : 'error',
    source: row.source ?? 'job_queue',
    message: `Sync ${row.status} - ${row.source ?? row.id}`,
    metadata: {
      jobQueueId: row.id,rawSource:row.source,resolution:ledger.data.resolution,resolutionAt:ledger.data.resolution_at,resolutionEvidence:ledger.data.resolution_evidence,resolutionActor:ledger.data.resolution_actor_kind,resolutionVersion:ledger.data.resolution_version,archived:ledger.data.archived,
      triggeredBy: row.triggered_by,
      errorCount: row.error_count,
      logs: row.logs,
      status: row.status,
    },
    timestamp: row.started_at ?? row.created_at,
    jobRunId: row.id,
  };

  return NextResponse.json(payload,{headers});
  }catch{return NextResponse.json({error:'Registro errori non disponibile'},{status:503,headers});}
}
