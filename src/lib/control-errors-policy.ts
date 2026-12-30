import type {ErrorLog} from '@/mocks/errors';
// Read-only /errors policy; acknowledgement is local view state, never a DB mutation.
export const ERRORS_LIMIT=100;
export const PRIVATE_ERROR_HEADERS={'Cache-Control':'private, no-store','Vary':'Authorization','Referrer-Policy':'no-referrer'};
export type ErrorFilters={statuses:('failed'|'cancelled')[];source:string|null;jobId?:'job_sync_video';resolution?:'open'|'resolved'};
export function parseErrorFilters(params:URLSearchParams):ErrorFilters|null{
  const severity=params.get('severity');const source=params.get('source');const jobId=params.get('jobId');const resolution=params.get('resolution');
  if((resolution!==null&&!['open','resolved','all'].includes(resolution))||(jobId!==null&&jobId!=='job_sync_video')||(severity!==null&&severity!==''&&severity!=='error'&&severity!=='warning')||(source!==null&&(source.length>128||!source.trim())))return null;
  return {statuses:severity==='error'?['failed']:severity==='warning'?['cancelled']:['failed','cancelled'],source,...(resolution==='open'||resolution==='resolved'?{resolution}:{}),...(jobId?{jobId:'job_sync_video' as const}:{})};
}
// All filters are applied by the database BEFORE the capped order/limit.
export interface ErrorQuery extends PromiseLike<{data:unknown;error:unknown}>{in(k:string,v:string[]):ErrorQuery;eq(k:string,v:string):ErrorQuery;or(v:string):ErrorQuery;order(k:string,v:{ascending:boolean}):ErrorQuery;limit(n:number):ErrorQuery}
export function applyErrorQuery(query:ErrorQuery,filters:ErrorFilters):ErrorQuery{
  let q=query.in('status',filters.statuses);
  if(filters.resolution)q=q.eq('resolution',filters.resolution);
  if(filters.jobId)q=q.eq('job_id',filters.jobId);
  if(filters.source==='job_queue')q=q.or('source.is.null,source.eq.job_queue');
  else if(filters.source)q=q.eq('source',filters.source);
  return q.order('created_at',{ascending:false}).limit(ERRORS_LIMIT);
}
export function viewHiddenIds(previous:readonly string[],visible:readonly string[]):string[]{
  // In-memory view only. IDs are exact snapshot, never an unbounded bulk request.
  return [...new Set([...previous,...visible])];
}

interface JobQueueRow {id:string;status:string;source:string|null;created_at:string;started_at:string|null;error_count:number|null;has_logs?:boolean;logs?:string|null;resolution?:'open'|'resolved';resolution_at?:string|null;resolution_evidence?:string|null;resolution_actor_kind?:string|null;resolution_version?:string;archived?:boolean}
type ListDeps={authorize(request:Request):Promise<{ok:true}|{ok:false;status:number;code:string}>;query(filters:ErrorFilters):Promise<{data:unknown;error:unknown}>};
export function makeErrorListHandler(deps:ListDeps){return async function GET(request:Request){
  const headers=PRIVATE_ERROR_HEADERS;
  try{
    const auth=await deps.authorize(request);if(!auth.ok)return Response.json({error:auth.code},{status:auth.status,headers});
    const filters=parseErrorFilters(new URL(request.url).searchParams);if(!filters)return Response.json({error:'Filtro non valido'},{status:400,headers});
    const {data,error}=await deps.query(filters);
    if(error||!Array.isArray(data))return Response.json({error:'Registro errori non disponibile'},{status:503,headers});
    const items:ErrorLog[]=(data as JobQueueRow[]).map(row=>({id:`jq_${row.id}`,severity:row.status==='cancelled'?'warning':'error',source:row.source??'job_queue',message:`Sync ${row.status}${row.source?` - ${row.source}`:''}`,metadata:{jobQueueId:row.id,rawSource:row.source,errorCount:row.error_count,hasLogs:row.has_logs??Boolean(row.logs),resolution:row.resolution??'open',resolutionAt:row.resolution_at??null,resolutionEvidence:row.resolution_evidence??null,resolutionActor:row.resolution_actor_kind??null,resolutionVersion:row.resolution_version??'none',archived:row.archived===true},timestamp:row.started_at??row.created_at,jobRunId:row.id}));
    return Response.json(items,{headers});
  }catch{return Response.json({error:'Registro errori non disponibile'},{status:503,headers});}
}}

export function jobErrorScope(jobId:string,source:string|null){return jobId==='job_sync_video'?{jobId:'job_sync_video' as const,...(source?{source}:{})}:null;}
export function jobScopeKey(jobId:string,source:string|null){return JSON.stringify([jobId,source]);}
export function jobScopeIsCurrent(captured:string,current:string,epoch:number,currentEpoch:number){return captured===current&&epoch===currentEpoch;}
