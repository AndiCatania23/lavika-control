import {createHmac,timingSafeEqual} from 'node:crypto';
export function signature(secret:string,time:string,nonce:string,op="schedule-worker"){
 const key=createHmac('sha256',secret).update('lavika-control-social-schedule-v1').digest();
 return createHmac('sha256',key).update('POST|'+op+'|'+time+'|'+nonce).digest('hex');
}
export function authorized(secret:string|undefined,time:string|null,nonce:string|null,sig:string|null,now=Date.now(),op="schedule-worker"){
 if(!secret||!time||!/^\d{13}$/.test(time)||Math.abs(now-Number(time))>45000||!nonce||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(nonce)||!sig||! /^[a-f0-9]{64}$/.test(sig))return false;
 return timingSafeEqual(Buffer.from(signature(secret,time,nonce,op),'hex'),Buffer.from(sig,'hex'));
}
