import { clubFeeds, newsClub, archiveLinks, diverse, needs } from './story.mjs';
import { history, compare, key as sourceKey } from './history.mjs';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
const archive = 'https://www.calciocatania.com/foto/index.php';
const sites = [
  'calciocatania.com',
  'cataniafc.it',
  'forzacatania.com',
  'cataniamood.com',
  'tuttomercatoweb.com',
  'tuttocatania.com',
  'catanista.net',
  'cataniatoday.it',
  'perthglory.com.au',
  'media.lavikasport.app',
];
export function allowed(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      sites.includes(u.hostname.replace(/^www\./, ''))
    );
  } catch {
    return false;
  }
}
export function originalUrl(url) {
  const u = new URL(url);
  if (
    u.hostname === 'perthglory.com.au' &&
    u.pathname.startsWith('/wp-content/uploads/')
  ) {
    for (const k of ['w', 'h', 'crop', 'resize', 'fit', 'quality'])
      u.searchParams.delete(k);
  }
  return u.href;
}
export async function download(url, image = false, n = 0) {
  if (!allowed(url) || n > 3) throw Error('Fonte non ammessa');
  const r = await fetch(url, {
    signal: AbortSignal.timeout(image ? 18000 : 9000),
    redirect: 'manual',
    headers: {
      'user-agent': 'LAVIKA Editorial/1.0',
      accept: image ? 'image/*' : 'text/html',
    },
  });
  if (r.status >= 300 && r.status < 400 && r.headers.get('location'))
    return download(new URL(r.headers.get('location'), url).href, image, n + 1);
  if (
    !r.ok ||
    !r.headers.get('content-type')?.startsWith(image ? 'image/' : 'text/html')
  )
    throw Error('Fonte non disponibile');
  const parts = [];
  let size = 0;
  for await (const part of r.body) {
    size += part.length;
    if (size > (image ? 20000000 : 2200000)) throw Error('File troppo grande');
    parts.push(part);
  }
  const b = Buffer.concat(parts);
  return image ? b : b.toString();
}
const attr = (s, k) =>
  s
    .match(new RegExp('(?:^|\\s)' + k + '=["\\x27]([^"\\x27]*)', 'i'))?.[1]
    ?.replaceAll('&amp;', '&');
const clean = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9]/g, ' ');
async function pool(arr, n, fn) {
  const result = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < arr.length) {
        let k = i++;
        try {
          result[k] = await fn(arr[k], k);
        } catch {
          result[k] = null;
        }
      }
    }),
  );
  return result.filter(Boolean);
}
export async function collect(pill, brief, step = async () => {}) {
  const prior = await history();

  const keys = [
    ...new Set(
      [...brief.subjects, ...pill.title.split(/\s+/)]
        .flatMap((x) => clean(x).split(' '))
        .filter(
          (x) =>
            x.length > 3 &&
            ![
              'catania',
              'contro',
              'della',
              'dalla',
              'dello',
              'sulla',
              'ancora',
              'come',
              'verso',
              'calcio',
              'rossazzurri',
              'partita',
              'squadra',
              'centro',
            ].includes(x),
        ),
    ),
  ];
  const score = (s) =>
    keys.reduce((n, k) => n + Number(clean(s).includes(k)), 0);
  let quotas = needs(brief);
  const feed = clubFeeds.find((f) => f.club === newsClub(pill));
  let clubPool = [];
  if (feed) {
    await step('Archivio ufficiale · ' + feed.club);
    const pages = await pool(
      Array.from({ length: 24 }, (_, i) => i + 1),
      4,
      async (i) => {
        const url =
          'https://' +
          feed.host +
          '/news/' +
          (i === 1 ? '' : 'page/' + i + '/');
        return archiveLinks(await download(url), feed, keys);
      },
    );
    clubPool = diverse(pages.flat());
  }
  const index = await download(archive).catch(() => '');
  const galleries = [
    ...new Set(
      [...index.matchAll(/href="(\/foto\/fotofox\.php\?[^"]+)"/g)].map(
        (m) => new URL(m[1], archive).href,
      ),
    ),
  ];
  const articles = [
    ...new Set([
      ...brief.articles.filter(allowed).slice(0, 6),
      ...(feed
        ? galleries.filter((u) => u.includes('i-tifosi')).slice(0, 2)
        : []),
      ...galleries
        .filter((url) => !url.includes('i-tifosi'))
        .slice(0, 12)
        .sort((a, b) => score(b) - score(a))
        .slice(0, 12),
    ]),
  ];
  const found = await pool(articles, 3, async (page, idx) => {
    const html = await download(page);
    const credit = new URL(page).hostname.replace(/^www\./, '');
    const imgs = [...html.matchAll(/<a\b[^>]*\bdata-gallery-item[^>]*>/gi)].map(
      ([a]) => ({
        url: new URL(attr(a, 'data-full'), page).href,
        scene: attr(a, 'data-alt') || '',
        credit: attr(a, 'data-credit') || credit,
        page,
      }),
    );
    if (imgs.length)
      return imgs.map((x) => ({
        ...x,
        club: 'Catania',
        rank:
          (feed &&
          /tifosi|curva|stadio|bandiera|massimino/i.test(x.url + ' ' + x.scene)
            ? 200
            : 0) +
          score(x.url.split('/').pop()) * 20 +
          score(x.scene) * 3 -
          idx / 10 +
          (clean(pill.title)
            .split(' ')
            .some(
              (k) => k.length > 4 && clean(x.url.split('/').pop()).includes(k),
            )
            ? 60
            : 0),
      }));
    const og = html
      .match(/<meta\b[^>]*(?:og:image["']|twitter:image["'])[^>]*>/gi)
      ?.map((a) => attr(a, 'content'))
      .find(Boolean);
    if (!og) return [];
    return [
      {
        url: new URL(og, page).href,
        scene:
          html
            .match(/<title[^>]*>([^<]+)/i)?.[1]
            ?.trim()
            .slice(0, 140) || '',
        credit,
        page,
        rank: 150 - idx,
      },
    ];
  });
  const unique = new Map();
  for (const x of clubPool)
    if (allowed(x.url) && !unique.has(x.url)) unique.set(x.url, x);
  for (const x of found.flat().sort((a, b) => b.rank - a.rank))
    if (allowed(x.url) && !unique.has(x.url)) unique.set(x.url, x);
  const groups = new Map();
  const picks = [],
    foreign = [];
  const classify = (x) =>
    x.club ||
    (feed && new URL(x.url).hostname === feed.host
      ? feed.club
      : /calciocatania|cataniafc|forzacatania|cataniamood|catanista|tuttocatania/i.test(
            x.page || '',
          )
        ? 'Catania'
        : 'altro');

  for (const x of unique.values()) {
    if (prior.sources.has(sourceKey(x.url))) continue;
    x.club = classify(x);
    if (feed && x.club === feed.club) {
      if (foreign.length < 30) foreign.push(x);
      continue;
    }
    const key = clean(x.url.split('/').pop())
      .split(' ')[0]
      .replace(/[0-9]/g, '');
    if (key.length > 3 && (groups.get(key) || 0) >= 3) continue;
    groups.set(key, (groups.get(key) || 0) + 1);
    if (picks.length < 32) picks.push(x);
  }
  if (allowed(pill.image_url) && !prior.sources.has(sourceKey(pill.image_url)))
    picks.splice(17, 0, {
      url: pill.image_url,
      scene: 'Cover originale Pill LAVIKA',
      credit: 'LAVIKA',
      page: null,
    });
  const seen = new Set();
  const fetchPhoto = async (x) => {
    let original = originalUrl(x.url);
    const buffer = await download(original, true).catch((err) => {
      if (original === x.url) throw err;
      original = x.url;
      return download(x.url, true);
    });

    const img = sharp(buffer, { limitInputPixels: 40000000 }).rotate();
    const m = await img.metadata();
    if (
      (m.autoOrient ?? m).width < 1080 ||
      (m.autoOrient ?? m).height < 1000 ||
      !['jpeg', 'webp', 'png', 'avif'].includes(m.format)
    )
      return;
    const fp = createHash('sha256').update(buffer).digest('hex');
    if (prior.digests.has(fp) || seen.has(fp)) return;
    seen.add(fp);
    return {
      data: buffer,
      meta: {
        width: (m.autoOrient ?? m).width,
        height: (m.autoOrient ?? m).height,
        club: x.club || 'altro',
        author: x.credit?.includes('.') ? null : x.credit,
        rights: 'da_verificare',
        sha256: fp,
        scene: x.scene,
        file: x.url.split('/').pop().split('?')[0],
        credit: x.credit,
        page: x.page,
        url: original,
      },
    };
  };
  let photos = [];
  const batches = feed
    ? [
        foreign.slice(0, 12),
        foreign.slice(12, 22),
        foreign.slice(22),
        picks.slice(0, 10),
        picks.slice(10, 22),
        picks.slice(22),
      ]
    : [picks.slice(0, 18), picks.slice(18)];
  for (const batch of batches) {
    if (!batch.length) continue;
    const count = (club) => photos.filter((x) => x.meta.club === club).length;
    if (
      feed &&
      batch[0].club === feed.club &&
      count(feed.club) >= Math.max(8, quotas.get(feed.club) || 0)
    )
      continue;
    if (
      feed &&
      batch[0].club !== feed.club &&
      count('Catania') >= Math.max(5, quotas.get('Catania') || 0) &&
      count('altro') >= (quotas.get('altro') || 0)
    )
      continue;
    if (
      !feed &&
      photos.length >= 10 &&
      [...quotas].every(([c, n]) => count(c) >= n)
    )
      break;
    const candidates = [...photos, ...(await pool(batch, 3, fetchPhoto))];
    if (candidates.length === photos.length) continue;
    await step('Verifica foto già usate negli altri caroselli');
    const used = await compare(prior.paths, candidates);
    if (used.length !== candidates.length)
      throw Error('Archivio fotografico non verificato');
    photos = candidates.filter((_, i) => used[i] === false);
  }
  if (useContext(brief.beats, photos, pill)) {
    await step('Verifica delle fotografie di contesto');
    quotas = needs(brief);
  }
  const mandatory = [];
  for (const [club, n] of quotas) {
    const pool = photos.filter((x) => x.meta.club === club);
    if (pool.length < n)
      throw Error(
        'Foto insufficienti per ' +
          club +
          ': ' +
          pool.length +
          ' disponibili su ' +
          n +
          '. Scaletta conservata.',
      );
    mandatory.push(...pool.slice(0, n));
  }
  photos = [...new Set([...mandatory, ...photos])];
  if (photos.length < 2)
    throw Error(
      'Servono almeno due foto nuove ad alta risoluzione. Cerca un altro scatto per la Pill e riprova.',
    );
  return photos.slice(0, 18);
}
export async function sheet(items, path, portrait = false) {
  const w = portrait ? 360 : 320,
    h = portrait ? 450 : 214,
    n = Math.min(items.length, portrait ? 3 : 4);
  const c = createCanvas(n * w, Math.ceil(items.length / n) * h),
    g = c.getContext('2d');
  g.fillStyle = '#192334';
  g.fillRect(0, 0, c.width, c.height);
  for (const [i, b] of items.entries()) {
    const im = await loadImage(b),
      r = Math.min((w - 3) / im.width, (h - 3) / im.height),
      x = (i % n) * w,
      y = Math.floor(i / n) * h;
    g.drawImage(
      im,
      x + (w - im.width * r) / 2,
      y + (h - im.height * r) / 2,
      im.width * r,
      im.height * r,
    );
    if (!portrait) {
      g.fillStyle = '#001127';
      g.fillRect(x, y, 40, 30);
      g.fillStyle = 'white';
      g.font = 'bold 22px Arial';
      g.fillText(String(i + 1), x + 6, y + 23);
    }
  }
  await sharp(c.toBuffer('image/png')).jpeg({ quality: 90 }).toFile(path);
}

export function useContext(beats = [], photos, pill) {
  const remaining = needs({ beats });
  const count = (club) => photos.filter((x) => x.meta.club === club).length;
  let changed = false;
  for (const beat of beats) {
    if ((remaining.get('altro') || 0) <= count('altro')) break;
    const club = beat.fallbackClub;
    if (
      beat.club !== 'altro' ||
      !club ||
      !['Catania', newsClub(pill)].includes(club) ||
      !pill.content.toLowerCase().includes(club.toLowerCase()) ||
      count(club) <= (remaining.get(club) || 0)
    )
      continue;
    beat.club = club;
    beat.visual =
      'Solo ambiente di ' +
      club +
      ', senza suggerire che la foto documenti il fatto o ritragga chi parla.';
    remaining.set('altro', remaining.get('altro') - 1);
    remaining.set(club, (remaining.get(club) || 0) + 1);
    changed = true;
  }
  return changed;
}
