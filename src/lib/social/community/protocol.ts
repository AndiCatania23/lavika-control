import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[0-9]{5,32}$/.test(v);
const source=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.=:-]{1,512}$/.test(v);
export const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const sha=(v:Uint8Array|string)=>createHash('sha256').update(v).digest('hex');
const eq=(a:string,b:string)=>hex(a)&&hex(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export async function boundedBody(req:Request,max:number){const declared=req.headers.get('content-length');if(declared&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error('too large');const reader=req.body?.getReader();if(!reader)throw Error('body missing');const chunks:Uint8Array[]=[];let total=0;try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error('too large');}chunks.push(value)}return Buffer.concat(chunks,total)}finally{reader.releaseLock()}}
export function verifyAgent(req:Request,raw:Uint8Array,secret:string|undefined,scope:'community-proposal'|'composer-enqueue',now=Date.now()){
 const nonce=req.headers.get('x-lavika-nonce'),grant=req.headers.get('x-lavika-grant'),stamp=req.headers.get('x-lavika-time'),signature=req.headers.get('x-lavika-signature');
 if(!hex(secret)||!uuid(nonce)||!uuid(grant)||!stamp||!/^\d{13}$/.test(stamp)||Math.abs(now-Number(stamp))>60_000||!hex(signature)||req.method!=='POST')return null;
 const path=new URL(req.url).pathname,expectedPath=scope==='community-proposal'?'/api/social/community/agent-proposals':'/api/social/editorial/agent-enqueue';if(path!==expectedPath||new URL(req.url).search)return null;
 const expected=createHmac('sha256',Buffer.from(secret,'hex')).update(`lavika-${scope}-v1|POST|${path}|${grant}|${nonce}|${stamp}|${sha(raw)}`).digest('hex');
 return eq(signature,expected)?{nonce,grant}:null;
}
export function parseProposal(raw:Uint8Array){const x=JSON.parse(Buffer.from(raw).toString('utf8'));if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='account,kind,source,target,text'||!id(x.account)||!id(x.target)||!source(x.source)||!['reply','dm','like'].includes(x.kind))return null;if(x.kind==='like'?x.text!==null:typeof x.text!=='string'||!x.text.trim()||Buffer.byteLength(x.text)>1000||/(https?:\/\/|@|[\u0000-\u001f])/.test(x.text))return null;return {account:x.account as string,kind:x.kind as string,target:x.target as string,source:x.source as string,text:x.text as string|null,digest:sha(JSON.stringify([x.account,x.kind,x.target,x.source,x.text]))};}
export function verifyWebhook(raw:Uint8Array,signature:string|null,secret:string|undefined){if(!secret||secret.length<32||!signature?.startsWith('sha256='))return false;return eq(signature.slice(7),createHmac('sha256',secret).update(raw).digest('hex'));}
export function verifyChallenge(req:Request,secret:string|undefined){const p=new URL(req.url).searchParams,token=p.get('hub.verify_token'),challenge=p.get('hub.challenge');return !!secret&&secret.length>=32&&!!token&&eq(sha(token),sha(secret))&&p.get('hub.mode')==='subscribe'&&challenge&&/^\d{1,32}$/.test(challenge)?challenge:null;}
export function minimalInbound(raw:Uint8Array,account:string,now=Date.now()){
 const x=JSON.parse(Buffer.from(raw).toString('utf8'));if(x?.object!=='instagram'||!Array.isArray(x.entry)||x.entry.length>20||!id(account))return [];
 const events:{account:string;target:string;event:string;at:string;digest:string}[]=[];
 for(const e of x.entry){if(e?.id!==account||!Array.isArray(e.messaging)||e.messaging.length>20)continue;for(const m of e.messaging){const from=m?.sender?.id,to=m?.recipient?.id,mid=m?.message?.mid,t=m?.timestamp;if(!id(from)||from===account||to!==account||!source(mid)||!Number.isSafeInteger(t)||t>now||t<=now-86_400_000||m.message.is_echo||m.message.is_self||m.message.is_deleted||(!m.message.text&&!m.message.attachments?.length))continue;events.push({account,target:from,event:mid,at:new Date(t).toISOString(),digest:sha(JSON.stringify([account,from,mid,t]))});if(events.length>=20)return events;}}
 return events;
}
