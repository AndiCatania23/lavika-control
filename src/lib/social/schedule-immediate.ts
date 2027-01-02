import {supportsIgTags,validIgTags} from './instagram-tags';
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
 return b.immediate===true&&b.cancel===false&&b.confirmed===true&&(b.rightsConfirmed===true||b.reuseApprovedRights===true)
 &&(b.channel==='instagram'||b.channel==='facebook')&&b.local===undefined
 &&((typeof b.digest==='string'&&/^[a-f0-9]{64}$/.test(b.digest))||(b.channel==='instagram'&&b.rightsConfirmed===true&&validIgTags(b.igUserTags,'story')))
 &&typeof b.expected==='string'&&Number.isFinite(Date.parse(b.expected));
}
export function immediateVariant(v:unknown,channel:unknown,tagged=false){
 if(!v||typeof v!=='object')return false;
 const r=v as Record<string,unknown>,meta=r.asset_meta as Record<string,unknown>|null;
 const atlas=meta?.recipe==='editorial_private_v1'&&meta?.atlasReview===true&&['story','carousel'].includes(String(r.format));
 const traditional=tagged&&meta?.atlasReview!==true&&supportsIgTags(channel,r.format);
 return (atlas||traditional)&&r.status==='asset_ready'
 &&r.platform===channel&&(channel==='instagram'||channel==='facebook')
 &&r.scheduled_at===null&&r.external_post_id===null&&r.published_at===null&&r.caption_needs_review!==true;
}

/** Only an actual persisted private approval for this exact digest is reusable.
 * The queue RPC rechecks the digest from the locked current draft atomically.
 */
export function approvedRevisionRights(draft:unknown,deck:unknown,digest:unknown){
 if(!draft||typeof draft!=='object'||!deck||typeof deck!=='object'||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))return false;
 const d=draft as Record<string,unknown>,r=deck as Record<string,unknown>;
 return d.requires_approval===true&&d.status==='approved'&&typeof d.approved_at==='string'&&Number.isFinite(Date.parse(d.approved_at))&&r.rights_confirmed===true&&r.approved_digest===digest;
}
