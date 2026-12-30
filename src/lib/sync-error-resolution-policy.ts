import {PRIVATE_ERROR_HEADERS as headers} from './control-errors-policy';
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type ResolutionInput={id:string;source:string|null;expected:'open'|'resolved';action:'resolved'|'reopened';expectedVersion:string;evidenceKind:'verified_run'|'reopen_review';reference:string};
export function parseResolution(value:unknown):ResolutionInput|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;if(Object.keys(v).sort().join(',')!=='action,evidenceKind,expected,expectedVersion,id,reference,source')return null;
 if(typeof v.id!=='string'||!UUID.test(v.id)||!(v.source===null||(typeof v.source==='string'&&v.source.length<=128&&v.source.trim()))||typeof v.expectedVersion!=='string'||!/^(none|[1-9][0-9]{0,18})$/.test(v.expectedVersion)||typeof v.reference!=='string'||!UUID.test(v.reference))return null;
 if(!((v.expected==='open'&&v.action==='resolved'&&v.evidenceKind==='verified_run'&&v.reference!==v.id)||(v.expected==='resolved'&&v.action==='reopened'&&v.evidenceKind==='reopen_review'&&v.reference===v.id)))return null;
 return v as ResolutionInput;
}
type Deps={authorize:(r:Request)=>Promise<{ok:true;id:string}|{ok:false;status:number;code:string}>;record:(input:ResolutionInput,actor:string)=>Promise<boolean>};
export function makeResolutionHandler(deps:Deps){return async function POST(request:Request){
 try{
 const auth=await deps.authorize(request);if(!auth.ok)return Response.json({error:auth.code},{status:auth.status,headers});
 if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return Response.json({error:'Richiesta non valida'},{status:400,headers});
 const raw=await request.text();if(raw.length>4096)return Response.json({error:'Richiesta non valida'},{status:400,headers});
 let input:ResolutionInput|null;try{input=parseResolution(JSON.parse(raw));}catch{input=null;}
 if(!input)return Response.json({error:'Richiesta non valida'},{status:400,headers});
 const ok=await deps.record(input,auth.id);return Response.json(ok?{ok:true}:{error:'Stato o sorgente cambiata'},{status:ok?200:409,headers});
 }catch{return Response.json({error:'Registro non disponibile'},{status:503,headers});}
};}
export function availableCount(result:{count:number|null;error:unknown}):number|null{return !result.error&&Number.isInteger(result.count)&&result.count!>=0?result.count:null;}
