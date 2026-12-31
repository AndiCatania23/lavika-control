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

// Private staging adapter: never creates a public URL. Needs reviewed dedicated private bucket.
export async function uploadPrivateSlides(db, id, lease, files, storage=db.storage.from('social-draft-assets'),kind='carousel') {
  const height=kind==='story'?1920:1350;
  const {createHash}=await import('node:crypto');
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  if(!uuid.test(id)||!uuid.test(lease)||(kind==='story'?files.length!==1:kind!=='carousel'||files.length<2||files.length>8))throw Error('Manifest non valido');
  const cards=[],prepared=[];let total=0;
  // Validate ALL card bytes/dimensions and budget BEFORE first storage write.
  for(const [i,png] of files.entries()){
    if(!Buffer.isBuffer(png)||png.length>20_000_000)throw Error('Input non conforme');
    const card={index:i+1,width:1080,height};
    for(const format of ['webp','jpeg']){
      const Body=await encode(png,format),m=await sharp(Body).metadata();
      total+=Body.length;
      if(Body.length>8000000||m.width!==1080||m.height!==height||m.format!==format||total>32_000_000)throw Error('File o budget non conforme');
      const digest=hash(Body);const key=`${id}/${lease}/${i+1}-${digest}.${format==='jpeg'?'jpg':'webp'}`;
      card[format]={key,sha:digest,length:Body.length,mime:'image/'+format};prepared.push({key,Body,digest,format});
    }
    cards.push(card);
  }
  for(const {key,Body,digest,format} of prepared){
      const put=await storage.upload(key,Body,{contentType:'image/'+format,upsert:false,cacheControl:'0'});
      if(put.error&&String(put.error.statusCode)!=='409')throw Error('Storage privato non disponibile');
      const read=await storage.download(key);if(read.error||!read.data||hash(Buffer.from(await read.data.arrayBuffer()))!==digest)throw Error('Verifica storage privato fallita');
  }
  return {version:1,sourceId:id,lease,cards};
}
