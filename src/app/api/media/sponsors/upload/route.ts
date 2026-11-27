import { randomUUID } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { NextResponse } from 'next/server';
import sharp from 'sharp';
import { requireMediaAdmin } from '@/lib/requireMediaAdmin';
import { MEDIA_BUCKET_NAME, MEDIA_PUBLIC_BASE_URL, r2MediaClient } from '@/lib/r2MediaClient';
import { sponsorMediaLimit, sponsorMediaTypeAllowed, sponsorSpotDuration } from '@/lib/sponsorMedia';

export async function POST(request: Request) {
  const denied = await requireMediaAdmin(request);
  if (denied) return denied;
  if (!r2MediaClient) return NextResponse.json({ error: 'Archivio media non disponibile' }, { status: 503 });

  const requestSize = Number(request.headers.get('content-length'));
  if (requestSize > sponsorMediaLimit + 32 * 1024) {
    return NextResponse.json({ error: 'Il file deve pesare al massimo 4 MiB.' }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const kind = form?.get('kind');
  if (!(file instanceof File) || typeof kind !== 'string' || !sponsorMediaTypeAllowed(kind, file.type)) {
    return NextResponse.json({ error: 'Formato non valido. Usa JPG, PNG, WebP oppure MP4 per gli spot.' }, { status: 400 });
  }
  if (!file.size || file.size > sponsorMediaLimit) {
    return NextResponse.json({ error: 'Il file deve pesare al massimo 4 MiB.' }, { status: 413 });
  }

  let body: Buffer = Buffer.from(await file.arrayBuffer());
  const isSpot = kind === 'spot';
  if (isSpot) {
    const duration = sponsorSpotDuration(body);
    if (!duration || duration > 5.1) {
      return NextResponse.json({ error: 'Scegli un video MP4 fino a 5 secondi.' }, { status: 400 });
    }
  } else {
    try {
      body = await sharp(body, { limitInputPixels: 24_000_000 }).rotate()
        .resize({ width: kind === 'logo' ? 800 : 1800, withoutEnlargement: true })
        .webp({ quality: 90 }).toBuffer();
    } catch {
      return NextResponse.json({ error: 'Il file immagine non è leggibile.' }, { status: 400 });
    }
  }
  const key = `sponsors/${kind}/${randomUUID()}.${isSpot ? 'mp4' : 'webp'}`;
  try {
    await r2MediaClient.send(new PutObjectCommand({
      Bucket: MEDIA_BUCKET_NAME, Key: key, Body: body,
      ContentType: isSpot ? 'video/mp4' : 'image/webp',
      CacheControl: 'public, max-age=31536000, immutable',
    }));
    return NextResponse.json({ url: `${MEDIA_PUBLIC_BASE_URL}/${key}` }, { status: 201 });
  } catch (error) {
    console.error('[sponsors] upload failed', error);
    return NextResponse.json({ error: 'Caricamento non riuscito' }, { status: 502 });
  }
}
