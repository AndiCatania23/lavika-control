import {createHmac,randomUUID} from 'node:crypto';
const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
if(!secret)throw Error('Missing local service credential');
const op=process.argv[2]==='--preflight'?'schedule-preflight':'schedule-worker';
try{
 if(op==='schedule-worker'){
  const base='https://znvykgdgjcvubodeoczr.supabase.co/rest/v1/';
  const get=async path=>{const r=await fetch(base+path,{redirect:'error',headers:{apikey:secret,Authorization:'Bearer '+secret},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('queue lookup failed');return r.json()};
  const due=await get('rpc/social_schedule_due_v1');
  if(!Array.isArray(due))throw Error('queue unavailable');
  if(!due.length){
   const stale=await get('social_schedule_v1?select=variant_id&state=eq.claimed&claimed_at=lt.'+encodeURIComponent(new Date(Date.now()-600000).toISOString())+'&limit=1');
   if(!Array.isArray(stale))throw Error('queue unavailable');
   if(!stale.length)process.exit(0);
  }
 }
 const time=String(Date.now()),nonce=randomUUID();
 const key=createHmac('sha256',secret).update('lavika-control-social-schedule-v1').digest();
 const signature=createHmac('sha256',key).update('POST|'+op+'|'+time+'|'+nonce).digest('hex');
 const r=await fetch('https://lavikacontrol.vercel.app/api/social/'+op,{method:'POST',redirect:'error',headers:{'x-schedule-time':time,'x-schedule-nonce':nonce,'x-schedule-signature':signature},signal:AbortSignal.timeout(125000)});
 if(!r.ok){console.error('Social schedule HTTP '+r.status);process.exitCode=1}
 else{const b=await r.json();if(op==='schedule-preflight'){console.log(JSON.stringify({instagram:b.instagram===true,facebook:b.facebook===true,privateReady:b.privateReady===true,enabled:b.enabled===true}));if(!b.instagram||!b.facebook||!b.privateReady)process.exitCode=2}else if(b.state!=='idle')console.log('Social schedule '+String(b.state).slice(0,40))}
}catch{console.error('Social schedule request unavailable');process.exitCode=1}
