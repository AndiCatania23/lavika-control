import { createClient } from '@supabase/supabase-js';
import {
  mkdir,
  access,
  writeFile,
  rename,
  rm,
  mkdtemp,
} from 'node:fs/promises';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
const root = join(homedir(), 'LAVIKA-SPORT');
const cache = join(root, 'cache', 'carousel-history');
const script = fileURLToPath(new URL('./match.py', import.meta.url));
const run = promisify(execFile);
const hash = (v) => createHash('sha256').update(v).digest('hex');
export const key = (url) => new URL(url).origin + new URL(url).pathname;
export async function history() {
  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } },
  );
  const urls = new Set(),
    sources = new Set(),
    digests = new Set(),
    drafts = new Set();
  for (let start = 0; ; start += 200) {
    const { data, error } = await db
      .from('social_variants')
      .select(
        'id,draft_id,asset_urls,asset_url,sources:asset_meta->editorial->sources,social_drafts!inner(status)',
      )
      .eq('format', 'carousel')
      .neq('social_drafts.status', 'cancelled')
      .order('id')
      .range(start, start + 199);
    if (error) throw Error('Archivio fotografico non disponibile');
    for (const v of data) {
      drafts.add(v.draft_id);
      for (const u of v.asset_urls?.length ? v.asset_urls : [v.asset_url])
        if (u) urls.add(u);
      for (const s of v.sources || []) {
        if (s.url) sources.add(key(s.url));
        if (s.sha256) digests.add(s.sha256);
      }
    }
    if (data.length < 200) break;
  }
  await mkdir(cache, { recursive: true });
  const paths = [],
    missing = [];
  let i = 0;
  const all = [...urls];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (i < all.length) {
        const u = all[i++],
          path = join(cache, hash(u) + '.jpg');
        try {
          await access(path);
        } catch {
          try {
            if (new URL(u).origin !== 'https://media.lavikasport.app')
              throw Error();
            const r = await fetch(u, {
              redirect: 'error',
              signal: AbortSignal.timeout(15000),
            });
            if (
              !r.ok ||
              !r.headers.get('content-type')?.startsWith('image/') ||
              Number(r.headers.get('content-length')) > 12000000
            )
              throw Error();
            const buf = await sharp(Buffer.from(await r.arrayBuffer()), {
              limitInputPixels: 40000000,
            })
              .resize({
                width: 720,
                height: 900,
                fit: 'inside',
                withoutEnlargement: true,
              })
              .greyscale()
              .jpeg({ quality: 90 })
              .toBuffer();
            await writeFile(path + '.' + process.pid, buf);
            await rename(path + '.' + process.pid, path);
          } catch {
            missing.push(u);
            continue;
          }
        }
        paths.push(path);
      }
    }),
  );
  console.log(
    'Storico caroselli',
    drafts.size,
    'slide',
    paths.length,
    'non leggibili',
    missing.length,
  );
  if (missing.length)
    throw Error(
      'Archivio fotografico incompleto. Riprova dopo aver verificato le slide mancanti.',
    );
  return { paths, sources, digests };
}
export async function compare(paths, photos) {
  const dir = await mkdtemp(join(tmpdir(), 'lavika-match-'));
  try {
    const candidates = await Promise.all(
      photos.map(async (x, i) => {
        const p = join(dir, i + '.jpg');
        await writeFile(p, x.data);
        return p;
      }),
    );
    const file = join(dir, 'input.json');
    await writeFile(file, JSON.stringify({ paths, candidates }));
    const { stdout } = await run(
      join(root, 'venv/bin/python3'),
      [script, file],
      { timeout: 180000 },
    );
    return JSON.parse(stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
