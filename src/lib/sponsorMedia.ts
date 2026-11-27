import { MEDIA_PUBLIC_BASE_URL } from '@/lib/r2MediaClient';

const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const sponsorMediaLimit = 4 * 1024 * 1024;

export function sponsorMediaTypeAllowed(kind: string, type: string) {
  if (kind === 'spot') return type === 'video/mp4';
  return (kind === 'logo' || kind === 'graphic') && imageTypes.includes(type);
}

export function isSponsorMediaUrl(value: string, kind: 'logo' | 'graphic' | 'spot') {
  const base = new URL(MEDIA_PUBLIC_BASE_URL);
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  const extension = kind === 'spot' ? 'mp4' : 'webp';
  return url.origin === base.origin && !url.username && !url.password && !url.search && !url.hash
    && new RegExp(`^/sponsors/${kind}/[0-9a-f-]{36}\\.${extension}$`).test(url.pathname);
}

// Read bounded ISO BMFF boxes. Ordinary MP4 files contain a movie header in moov.
function box(buffer: Buffer, type: string) {
  for (let offset = 0; offset + 8 <= buffer.length;) {
    let size = buffer.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > buffer.length) return null;
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = buffer.length - offset;
    }
    if (size < header || size > buffer.length - offset) return null;
    if (buffer.toString('ascii', offset + 4, offset + 8) === type) {
      return buffer.subarray(offset + header, offset + size);
    }
    offset += size;
  }
  return null;
}

export function sponsorSpotDuration(buffer: Buffer) {
  if (!box(buffer, 'ftyp') || !box(buffer, 'mdat')) return null;
  const movie = box(buffer, 'moov');
  const header = movie && box(movie, 'mvhd');
  if (!header || header.length < 20) return null;
  const version = header[0];
  if (version !== 0 && (version !== 1 || header.length < 32)) return null;
  const timescale = header.readUInt32BE(version === 0 ? 12 : 20);
  const duration = version === 0 ? header.readUInt32BE(16) : Number(header.readBigUInt64BE(24));
  return timescale && duration ? duration / timescale : null;
}
