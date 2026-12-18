import { plan, audit, chooseCover } from './editor.mjs';
import { render } from './render.mjs';
import { collect, sheet } from './photos.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
export function validate(p, photos) {
  const used = new Set();
  if (p.slides.length < 2 || p.slides.length > 8)
    throw Error('Servono da 2 a 8 slide');
  for (const [i, s] of p.slides.entries()) {
    const last = i === p.slides.length - 1;
    if (!s.title.trim() || !s.body.trim() || last !== (s.layout === 'end'))
      throw Error('Titolo, corpo o chiusura mancanti');
    if (
      !Number.isInteger(s.photo) ||
      s.photo <= 0 ||
      s.layout === 'type' ||
      (last && !s.cta?.trim()) ||
      (!last && s.cta?.trim())
    )
      throw Error('Foto e layout non corrispondono');
    if (s.photo) {
      if (!photos[s.photo - 1] || used.has(s.photo))
        throw Error('Fotografia mancante o ripetuta');
      const names = s.title.toLowerCase().match(/[a-zà-ÿ]{5,}/g) || [];
      for (const name of names) {
        const matches = (x) => x.meta?.file?.toLowerCase().includes(name);
        if (photos.some(matches) && !matches(photos[s.photo - 1]))
          throw Error(
            'Cerca lo scatto indicizzato per ' +
              name +
              ' o cambia titolo se non è pertinente.',
          );
      }
      used.add(s.photo);
    }
  }
  if (!p.slides[0].photo)
    throw Error('Serve una fotografia pertinente in copertina');
  for (const t of [p.instagram, p.facebook])
    if (
      !t.trim() ||
      t.length > 1400 ||
      /(?:^|\n)\s*(?:foto|photo|immagini|crediti fotografici)\s*[•:\-]/iu.test(
        t,
      ) ||
      (t.match(/#[\p{L}\d_]+/gu) || []).length > 5
    )
      throw Error('Verifica caption e hashtag');
}
export function acceptable(a) {
  return (
    a.pass &&
    a.scores.verita >= 9 &&
    Object.keys(a.scores).length === 9 &&
    Object.values(a.scores).every(
      (v) => Number.isInteger(v) && v >= 8 && v <= 10,
    )
  );
}
export async function produce(pill, step, recent = []) {
  const dir = await mkdtemp(join(tmpdir(), 'lavika-proof-'));
  try {
    await step('Ricerca online e taglio editoriale');
    const brief = await plan(pill, null, []).catch((error) => {
      if (!error.message.startsWith('Sessione editoriale interrotta'))
        throw error;
      return {
        subjects: [],
        articles: [],
        risks:
          'Ricerca web incompleta. Verifica gli ultimi aggiornamenti della Pill prima di approvare.',
        sequence:
          'Scegli il taglio dalla Pill. Usa solo i fatti riferiti dalla Pill e controlla la pertinenza delle foto di archivio.',
      };
    });
    await step('Confronto delle fotografie');
    brief.recent = recent;
    const photos = await collect(pill, brief, step);
    const meta = photos.map(({ meta }, i) => ({ id: i + 1, ...meta }));
    const contact = join(dir, 'photos.jpg'),
      proof = join(dir, 'slides.jpg'),
      crops = join(dir, 'crops.jpg');
    await sheet(
      photos.map((x) => x.data),
      contact,
    );
    await step('Composizione delle slide e delle caption');
    let p = await plan(pill, meta, [contact], null, brief);
    let files;
    for (let pass = 0; pass < 3; pass++) {
      let issue = '';
      try {
        validate(p, photos);
        files = [];
        for (const [i, s] of p.slides.entries())
          files.push(await render(s, i, p.slides.length, photos, 'png'));

        await sheet(
          await Promise.all(
            [0, 1, 2].map((crop) =>
              render({ ...p.slides[0], crop }, 0, p.slides.length, photos),
            ),
          ),
          crops,
          true,
        );
        if (pass === 0) {
          await step('Selezione della copertina');
          const selected = await chooseCover(crops);
          p.slides[0].crop = selected.crop;
          files[0] = await render(
            p.slides[0],
            0,
            p.slides.length,
            photos,
            'png',
          );
        }
        await sheet(files, proof, true);
      } catch (e) {
        issue = e.message;
        files = null;
        if (pass === 2) throw e;
      }
      if (files) {
        await step('Revisione indipendente del provino e delle caption');
        const result = await audit(pill, p, proof);
        if (acceptable(result)) {
          p.audit = result;
          p.checked = true;
          break;
        }
        issue =
          (result.issues.join(' ') || 'Valutazione insufficiente') +
          ' ' +
          JSON.stringify(result.scores);
      }
      if (pass === 2)
        throw Error(
          'La revisione ha respinto la bozza. ' + issue.slice(0, 100),
        );
      await step('Correzione delle slide e delle caption');
      p = await plan(
        pill,
        meta,
        files ? [proof, crops, contact] : [contact],
        { ...p, issue },
        brief,
      );
    }
    if (!files || !p.checked)
      throw Error('La revisione richiede un nuovo tentativo');
    const sources = p.slides
      .filter((s) => s.photo)
      .map((s) => meta[s.photo - 1]);
    p.signature = p.slides.map((s) => s.layout + '-' + s.crop).join('/');
    p.sources = sources;
    p.research = brief;
    p.review = [
      brief.risks,
      p.review,
      sources.some((s) => s.page)
        ? 'Verifica autorizzazione e crediti delle immagini esterne prima di approvare.'
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    return { files, plan: p };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
