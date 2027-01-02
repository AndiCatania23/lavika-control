export const MAX_IG_TAGS=3;
export const MAX_IG_STORY_TAGS=8;
export function igTagLimit(format:unknown){return format==='story'||format==='story_video'?MAX_IG_STORY_TAGS:MAX_IG_TAGS;}
export const IG_KNOWN_PAGES=['asostegnodelcatania','catania46official','officialcataniafc','campobassofc','tuttoc_official','calciocataniacom','unica_sporttv','catanistaofficial','pianeta_rossoazzurro','catania_a_vita','news.rossazzurri','cataniasiamonoi46','le_tifose_rossazzurre','magicocataniachannel'] as const;
export const supportsIgTags=(platform:unknown,format:unknown)=>platform==='instagram'&&['story','story_video','carousel'].includes(String(format));
export function normalizeIgHandle(input:string){
 const value=input.trim().replace(/^@/,'').toLowerCase();
 return /^[a-z0-9_][a-z0-9._]{0,29}$/.test(value)&&!value.endsWith('.')&&!value.includes('..')?value:null;
}
/** Wire/storage values are canonical, never silently normalized, truncated or deduplicated. */
export function validIgTags(input:unknown,format?:unknown):input is string[]{
 return Array.isArray(input)&&input.length<=igTagLimit(format)&&input.every(v=>typeof v==='string'&&normalizeIgHandle(v)===v)&&new Set(input).size===input.length;
}
/** Names only in Stories; coordinates on first carousel photo only. Empty list leaves legacy payload unchanged. */
export function graphIgTagFields(tags:unknown,format:'story'|'carousel'):Record<string,string>{
 if(tags===undefined||tags===null)return {};
 if(!validIgTags(tags,format))throw Error('Invalid Instagram tags');
 if(!tags.length)return {};
 const x=[0.2,0.5,0.8];
 return {user_tags:JSON.stringify(tags.map((username,i)=>format==='story'?{username}:{username,x:x[i],y:0.72}))};
}
export function igTagSummary(tags:readonly string[]){return tags.length?tags.map(t=>'@'+t).join(', '):'Nessun tag';}
/** Explicit suggestions only. Fixed known accounts; local matching, no account lookup or auto-selection. */
export function suggestIgTags(text:string){
 const s=text.toLowerCase(),out:string[]=[];
 const add=(v:string)=>{if(!out.includes(v)&&out.length<MAX_IG_TAGS)out.push(v)};
 if(/\bcampobasso\b/.test(s))add('campobassofc');
 if(/\bunica\s+sport\b|\bunica_sporttv\b/.test(s))add('unica_sporttv');
 if(/\bcatanista\b/.test(s))add('catanistaofficial');
 if(/\bcalciocatania(?:\.com)?\b/.test(s))add('calciocataniacom');
 if(/\btuttoc\b|\bserie\s+c\b|\bregolament[oi]\b|\blega pro\b/.test(s))add('tuttoc_official');
 if(!/pronostic|prevision|predict/.test(s)&&/\bcatania\b|rossazzurr[oi]|massimino/.test(s))add('officialcataniafc');
 add('asostegnodelcatania');add('catania46official');
 return out;
}
