import {createHmac,timingSafeEqual} from 'node:crypto';
export const allowedAgentOps=new Set(['igMedia','igComments','fbPosts','fbComments','igInbox','igMessages']);
export function isWorkerAuthorized(signature:string|null,id:string,secret:string|undefined){
 if(!secret||!/^([a-f0-9]{64})$/.test(secret)||!(/^[a-f0-9-]{36}$/.test(id))||!signature||!(/^[a-f0-9]{64}$/.test(signature)))return false;
 const expected=createHmac('sha256',Buffer.from(secret,'hex')).update('lavika-social-agent-v1|'+id).digest('hex');
 return timingSafeEqual(Buffer.from(signature),Buffer.from(expected));
}
export function requestForJob(job:Record<string,unknown>){
 if(typeof job.op!=='string'||!allowedAgentOps.has(job.op))return null;
 if(typeof job.canary!=='boolean'||typeof job.detail!=='boolean'||(job.canary&&job.detail))return null;
 const url=new URL('https://localhost/api/social/read');url.searchParams.set('op',job.op);
 if(job.resource!=null){if(typeof job.resource!=='string'||!/^([A-Za-z0-9_]{1,120})$/.test(job.resource))return null;url.searchParams.set('id',job.resource)}
 if(job.cursor!=null){if(typeof job.cursor!=='string'||!/^([a-f0-9-]{36})$/.test(job.cursor))return null;url.searchParams.set('cursor',job.cursor)}
 if(job.detail)url.searchParams.set('detail','1');return new Request(url);
}
