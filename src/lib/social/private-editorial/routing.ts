/** Legacy generic carousel and photo-mode daemons write public R2; never use for private editorial drafts. */
export function isLegacyCarousel(v:unknown){
 return Boolean(v&&typeof v==='object'&&['carousel','photo_mode'].includes(String((v as {format?:unknown}).format)));
}
