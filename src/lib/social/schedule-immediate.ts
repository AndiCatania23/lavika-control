/** The existing queue runs once a minute; allow the RPC >30s safety margin.
 * Do not change the scheduler's delivery/expiry rules or bypass the private claim.
 */
export const IMMEDIATE_DELAY_MS=45000;
export function immediateDue(now=Date.now()){return new Date(now+IMMEDIATE_DELAY_MS).toISOString()}
export function publishedPill(p:unknown,now=Date.now()){
 if(!p||typeof p!=='object')return false;
 const s=p as Record<string,unknown>,t=typeof s.published_at==='string'?Date.parse(s.published_at):NaN;
 return s.status==='published'&&s.is_published===true&&Number.isFinite(t)&&t<=now;
}
export function immediateRequest(b:Record<string,unknown>){
 return b.immediate===true&&b.cancel===false&&b.confirmed===true&&b.rightsConfirmed===true
 &&(b.channel==='instagram'||b.channel==='facebook')&&b.local===undefined
 &&typeof b.digest==='string'&&/^[a-f0-9]{64}$/.test(b.digest)
 &&typeof b.expected==='string'&&Number.isFinite(Date.parse(b.expected));
}
export function immediateVariant(v:unknown,channel:unknown){
 if(!v||typeof v!=='object')return false;
 const r=v as Record<string,unknown>,meta=r.asset_meta as Record<string,unknown>|null;
 return meta?.recipe==='editorial_private_v1'&&meta?.atlasReview===true&&r.status==='asset_ready'
 &&r.platform===channel&&(channel==='instagram'||channel==='facebook')&&['story','carousel'].includes(String(r.format))
 &&r.scheduled_at===null&&r.external_post_id===null&&r.published_at===null&&r.caption_needs_review!==true;
}
