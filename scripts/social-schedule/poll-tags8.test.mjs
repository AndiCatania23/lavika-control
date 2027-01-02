import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHmac,randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('./poll.mjs',import.meta.url),'utf8').replace(/^import .*?;\n/,'');
for(const [mode,due,stale] of [['normal',[{variant_id:'fixture'}],[]],['idle',[],[]],['stale',[],[{variant_id:'fixture'}]],['preflight',[],[]]]){
 const calls=[];let exited=false;
 const process={env:{SUPABASE_SERVICE_ROLE_KEY:'fixture'},argv:['node','poll',...(mode==='preflight'?['--preflight']:[])],exit(){exited=true;throw Error('fixture exit')}};
 await runInNewContext('(async()=>{'+source+'})()',{
  createHmac,randomUUID,process,console:{log(){},error(){}},AbortSignal,fetch:async(url,init)=>{
   calls.push(url);
   if(url.includes('due_v3'))return Response.json(due);
   if(url.includes('state=eq.claimed'))return Response.json(stale);
   assert.equal(init.method,'POST');return Response.json({state:'idle',instagram:true,facebook:true,privateReady:true,enabled:true});
 }});
 if(mode==='preflight')assert.equal(calls.length,1);
 else assert(calls[0].endsWith('rpc/social_schedule_due_v3'));
 if(mode==='normal'||mode==='stale')assert(calls.at(-1).endsWith('/schedule-worker'));
 if(mode==='idle')assert(exited&&calls.length===2);
 console.log('PASS',mode);
}
