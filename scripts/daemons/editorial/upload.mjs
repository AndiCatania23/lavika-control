import { PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
export async function encode(png, format) {
  const image = sharp(png);
  return format === 'webp'
    ? image.webp({ quality: 94, smartSubsample: true, effort: 5 }).toBuffer()
    : image.jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toBuffer();
}
export async function uploadSlides(s3, id, lease, files) {
  const urls = [],
    previews = [];
  for (const [i, png] of files.entries()) {
    for (const format of ['webp', 'jpeg']) {
      const Body = await encode(png, format);
      const Key =
        'social/editorial/' +
        id +
        '/' +
        lease +
        '/' +
        (i + 1) +
        (format === 'webp' ? '.webp' : '.jpg');
      if (Body.length > 8000000) throw Error('File troppo grande');
      await s3.send(
        new PutObjectCommand({
          Bucket: 'lavika-media',
          Key,
          Body,
          ContentType: 'image/' + format,
        }),
      );
      const url = 'https://media.lavikasport.app/' + Key;
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw Error('Immagine non disponibile');
      const bytes = Buffer.from(await r.arrayBuffer());
      const m = await sharp(bytes).metadata();
      if (
        !Body.equals(bytes) ||
        m.width !== 1080 ||
        m.height !== 1350 ||
        m.format !== format
      )
        throw Error('File non conforme');
      (format === 'webp' ? previews : urls).push(url);
    }
  }
  return { urls, previews };
}
