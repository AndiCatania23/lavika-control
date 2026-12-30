/** Review candidate only: no route mounting, env access, client token, provider POST or DB mutation.
 * All dependencies server-only. In production only the gated route supplies them.
 */
const HEX=/^[0-9a-f]{64}$/; const NUM=/^[0-9]{5,32}$/; const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const noStore={'Cache-Control':'private, no-store','Vary':'Authorization','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const result=(status,code)=>Response.json({code},{status,headers:noStore});
const validId=x=>typeof x==='string'&&NUM.test(x);
function validBinding(b,now) {
 return record(b)&&UUID.test(b.id)&&validId(b.account)&&validId(b.media)&&validId(b.target)&&b.media!==b.target
 &&HEX.test(b.digest)&&HEX.test(b.stable)&&Number.isFinite(b.expires)&&b.expires>now
 &&record(b.publication)&&b.publication.count===1&&b.publication.platform==='instagram'&&b.publication.status==='published'
 &&['feed_post','carousel'].includes(b.publication.format)&&b.publication.external_post_id===b.media
 &&Number.isFinite(b.publication.at)&&b.publication.at<=now;
}
function sameBinding(a,b) { return a.id===b.id&&a.account===b.account&&a.media===b.media&&a.target===b.target
 &&a.digest===b.digest&&a.stable===b.stable&&a.expires===b.expires&&JSON.stringify(a.publication)===JSON.stringify(b.publication); }
function identityRow(v) {
 if(!record(v)||v.error)return null;
 if('data' in v) return Array.isArray(v.data)&&v.data.length===1&&record(v.data[0])?v.data[0]:null;
 return v;
}
async function boundedJSON(res,max=16384) {
 if(!res.body)throw Error('provider');
 const r=res.body.getReader(),chunks=[];let len=0;
 try{for(;;){const x=await r.read();if(x.done)break;len+=x.value.length;if(len>max){await r.cancel();throw Error('oversize');}chunks.push(x.value);}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));}finally{r.releaseLock();}
}
// Same usage fields as current shared read guard. Malformed headers produce no inferred usage.
// If provider throttle/cooldown is observed, stop; no paging, retry or fallback.
function usagePercent(headers){
 const gather=v=>!v||typeof v!=='object'?[]:Object.entries(v).flatMap(([k,x])=>['call_count','total_cputime','total_time'].includes(k)&&typeof x==='number'&&Number.isFinite(x)?[x]:gather(x));
 const read=k=>{try{return JSON.parse(headers.get(k)??'{}')}catch{return {}}};
 return Math.max(0,...['x-app-usage','x-page-usage','x-business-use-case-usage'].flatMap(k=>gather(read(k))));
}
// Next/Vercel may wrap a zero-byte POST in a non-null ReadableStream and expose
// an internal request URL origin. Origin is the configured browser origin; never
// trust Host or forwarded headers for authorization. Reject any body byte, even
// with Content-Length: 0. No buffering, no arbitrary body parsing.
async function emptyBody(req) {
 if(req.body===null)return true;
 if(req.bodyUsed||req.body.locked)return false;
 const deadline=new AbortController();
 const timer=setTimeout(()=>deadline.abort(),1000);
 const signal=AbortSignal.any([req.signal,deadline.signal]);
 if(signal.aborted){clearTimeout(timer);return false;}
 const reader=req.body.getReader();
 let onAbort;
 const abort=new Promise(resolve=>{onAbort=()=>resolve(null);signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort()});
 try{
  for(let n=0;n<4;n++){
   const r=await Promise.race([reader.read(),abort]);
   if(!r||signal.aborted)return false;
   if(r.value&&r.value.byteLength!==0)return false;
   if(r.done)return true;
  }
  return false;
 }catch{return false}finally{
  clearTimeout(timer);signal.removeEventListener('abort',onAbort);
  // Cancel an unfinished stream without waiting on network input.
  reader.cancel().catch(()=>{});
 }
}
// Narrow explicit server-only POST action: only outward GETs; no request body, no IDs supplied other than proposal UUID.
// No successful proof cached, stored, or available for immediate send; user-facing scope evidence only.
export function makeReadinessHandler(deps) {
 const now=deps.now??Date.now;
 return async function handler(req){
  if(req.method!=='POST')return result(405,'method_not_allowed');
  if(req.headers.get('origin')!==deps.origin||(req.headers.has('sec-fetch-site')&&req.headers.get('sec-fetch-site')!=='same-origin')||req.url.includes('?')||req.url.includes('#')||req.headers.has('transfer-encoding')||(req.headers.has('content-length')&&req.headers.get('content-length')!=='0'))return result(400,'invalid_request');
  const match=/^\/api\/social\/community\/proposals\/([a-f0-9-]{36})\/reply-readiness$/.exec(new URL(req.url).pathname);
  if(!match||!UUID.test(match[1]))return result(400,'invalid_request');
  if(!await emptyBody(req))return result(400,'invalid_request');
  // Dependency implementation must verify active getUser+getClaims session and configured owner UUID, not just admin.
  if(deps.enabled?.()!==true)return result(503,'disabled');
  const signal=AbortSignal.any([req.signal,AbortSignal.timeout(25000)]),deadline=now()+25000;
  const check=()=>{signal.throwIfAborted();if(now()>=deadline||deps.enabled()!==true)throw Error('expired');};
  try{
   check(); const owner=await deps.owner(req,signal);check();
   if(!owner||!UUID.test(owner.id)||!UUID.test(owner.session))return result(403,'unauthorized');
   const b=await deps.binding(match[1],owner,signal);check();
   if(!validBinding(b,now())||b.id!==match[1])return result(404,'target_unavailable');
   // Binding must independently revalidate actual signed V17 proposal, account/grant/reviewer/expiry and exact Control-published origin.
   // Token supplied ONLY by future dedicated server credential resolver. Never fallback to inbox/publisher.
   const token=await deps.dedicatedCredential(signal);check();
   if(typeof token!=='string'||!token)return result(503,'connection_unavailable');
   const recheck=async()=>{check();const a=await deps.owner(req,signal);check();if(!a||a.id!==owner.id||a.session!==owner.session)throw Error('auth changed');
    const fresh=await deps.binding(match[1],a,signal);check();if(!validBinding(fresh,now())||!sameBinding(b,fresh))throw Error('binding changed');};
   let calls=0;
   const read=async(path,fields)=>{
    await recheck();
    if(calls>=3||b.expires<=now()||deadline-now()<1000)throw Error('bound');
    // shared fixed account/page limiter, not user-supplied. Production adapter must use existing guard.
    if(await deps.reserve(signal)!==true)throw Error('rate');check();calls++;
    const u=new URL('https://graph.instagram.com/v27.0/'+path);u.searchParams.set('fields',fields);
    const res=await deps.transport(u,{method:'GET',headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});check();
    if(res.status===429||usagePercent(res.headers)>=80){const retry=Number(res.headers.get('retry-after')??0);await deps.cooldown(Math.max(60000,Math.min(3600000,Number.isFinite(retry)&&retry>0?retry*1000:60000)),signal);throw Error('rate');}
    const data=await boundedJSON(res);check();
    if([4,17,32,613,80001,80006].includes(data?.error?.code)){const retry=Number(res.headers.get('retry-after')??0);await deps.cooldown(Math.max(60000,Math.min(3600000,Number.isFinite(retry)&&retry>0?retry*1000:60000)),signal);throw Error('rate');}
    if(!res.ok||data?.error)throw Error('provider');
    return data;
   };
   const me=identityRow(await read('me','user_id,username'));
   if(!me||me.user_id!==b.account||me.username!=='lavikasport')return result(403,'identity_unverified');
   const media=await read(b.media,'id,owner,media_type,timestamp');
   const expectedType=b.publication.format==='carousel'?'CAROUSEL_ALBUM':'IMAGE';
   const mt=record(media)&&typeof media.timestamp==='string'?Date.parse(media.timestamp):NaN;
   if(!record(media)||media.error||media.id!==b.media||!record(media.owner)||media.owner.id!==b.account||media.media_type!==expectedType
      ||!Number.isFinite(mt)||mt>now()||Math.abs(mt-b.publication.at)>300000)return result(404,'ownership_unverified');
   const comment=await read(b.target,'id,hidden,parent_id,media,timestamp');
   // Parent ID is documented only on replies. Exact own media established before accessing target.
   const at=record(comment)&&typeof comment.timestamp==='string'?Date.parse(comment.timestamp):NaN;
   if(!record(comment)||comment.error||comment.id!==b.target||comment.hidden!==false
      ||('parent_id' in comment&&comment.parent_id!==null)||!record(comment.media)||comment.media.id!==b.media
      ||('media_product_type' in comment.media&&comment.media.media_product_type!=='FEED')
      ||!Number.isFinite(at)||at>now()||at<now()-172800000||at<mt)return result(404,'target_unavailable');
   await recheck();
   if(at<now()-172800000)return result(404,'target_unavailable');
   // This is empirical read capability for a single eligible target, not a POST permission guarantee.
   return result(200,'comment_read_capability_observed');
  }catch{return result(503,'readiness_unavailable');}
 };
}
