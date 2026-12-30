import {NextResponse} from 'next/server';
import {isWorkerAuthorized,requestForJob} from '@/lib/meta/social-agent-auth';
import {getSocialReader} from '@/lib/meta/social-read-provider';
import {supabaseServer} from '@/lib/supabaseServer';
export const runtime='nodejs'; export const dynamic='force-dynamic'; export const maxDuration=30;
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const out=(status:number,code:string)=>NextResponse.json({code},{status,headers});
export async function POST(request:Request){
 if(!request.headers.get('x-lavika-signature'))return out(401,'unauthorized');
 try{
  const body=await request.text();if(body.length>256)return out(400,'bad_request');
  const value=JSON.parse(body) as {job_id?:unknown};if(typeof value.job_id!=='string'||!(/^[a-f0-9-]{36}$/.test(value.job_id)))return out(400,'bad_request');
  if(!isWorkerAuthorized(request.headers.get('x-lavika-signature'),value.job_id,process.env.LAVIKA_SOCIAL_AGENT_WORKER_SECRET))return out(401,'unauthorized');
  if(!supabaseServer)return out(503,'unavailable');
  const {data:job,error}=await supabaseServer.rpc('social_agent_claim',{p_id:value.job_id});
  if(error)return out(503,'claim_failed');if(!job)return out(409,'not_pending');
  const input=requestForJob(job);const reader=input?await getSocialReader(job.canary):null;
  const result=reader&&input?await reader.read('atlas-social-agent-v1',input,job.canary):{status:503,code:'capability_unverified'};
  // Result only to restricted queue, never in HTTP response, URL, log or browser. No automatic retry.
  const {error:finishError}=await supabaseServer.rpc('social_agent_finish',{p_id:value.job_id,p_result:result});
  return finishError?out(503,'completion_uncertain'):out(200,'completed');
 }catch{return out(503,'worker_unavailable')}
}
