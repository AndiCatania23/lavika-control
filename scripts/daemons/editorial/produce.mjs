import { direct, align, challenge } from './direction.mjs';
import { checkCoverage } from './story.mjs';
import { plan, audit, chooseCover, copyReview } from './editor.mjs';
import { render } from './render.mjs';
import { collect, sheet } from './photos.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
export function validate(p, photos, beats) {
  checkCoverage(p.slides, photos, beats);
  const used = new Set();
  if (p.slides.length < 2 || p.slides.length > 8)
    throw Error('Servono da 2 a 8 slide');
  for (const [i, s] of p.slides.entries()) {
    const last = i === p.slides.length - 1;
    if (
      /\b(oggi|domani|ieri|stasera|entro stasera|entro oggi|in giornata|entro sera)\b/i.test(
        [s.title, s.italic, s.label, s.body].join(' '),
      )
    )
      throw Error(
        'Slide ' +
          (i + 1) +
          ': sostituisci il riferimento temporale relativo con la data della Pill o spostalo nella caption.',
      );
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
      // The archive already establishes the club, even for generic filenames.
      const clubWords =
        photos[s.photo - 1].meta?.club?.toLowerCase().split(/\s+/) || [];
      for (const name of names) {
        if (clubWords.includes(name)) continue;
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
    !a.better?.title?.trim() &&
    !a.better?.reason?.trim() &&
    !a.better?.italic?.trim() &&
    a.scores.verita >= 9 &&
    a.scores.narrazione >= 9 &&
    a.scores.leggibilita >= 9 &&
    Object.keys(a.scores).length === 9 &&
    Object.values(a.scores).every(
      (v) => Number.isInteger(v) && v >= 8 && v <= 10,
    )
  );
}
export async function produce(pill, step, recent = [], context = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'lavika-proof-'));
  try {
    await step('Confronto dei titoli e scelta del filo narrativo');
    const { beats, direction } = await direct(pill, context);
    await step('Ricerca online e taglio editoriale');
    const brief = await plan({ ...pill, beats }, null, []).catch((error) => {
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
    brief.beats = beats;
    brief.direction = direction;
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
    await step('Verifica di date, attribuzioni e tempi verbali');
    align(p, direction);
    p = await copyReview(pill, p, beats);
    let files;
    const corrections = [];
    let reviews = 0,
      layoutErrors = 0;
    while (reviews < 3) {
      let issue = '';
      try {
        align(p, direction);
        validate(p, photos, beats);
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
        if (reviews === 0) {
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
        if (
          ++layoutErrors >= 3 ||
          /Quota ChatGPT|Sessione editoriale/.test(issue)
        )
          throw e;
      }
      if (files) {
        await step('Revisione indipendente del provino e delle caption');
        reviews++;
        const result = await audit(pill, p, proof, meta, beats);
        if (acceptable(result)) {
          p.revisions = corrections.length;
          p.audit = result;
          p.checked = true;
          break;
        }
        if (result.better?.title.trim()) challenge(direction, result.better);
        issue =
          (result.issues.join(' ') || 'Valutazione insufficiente') +
          ' ' +
          JSON.stringify(result.scores);
      }
      corrections.push(issue);
      console.log('Revisione', reviews, '·', issue.slice(0, 480));
      if (reviews === 3)
        throw Error(
          'La revisione ha respinto la bozza. ' + issue.slice(0, 100),
        );
      await step('Correzione delle slide e delle caption');
      p = await plan(
        pill,
        meta,
        files ? [proof, crops, contact] : [contact],
        { ...p, issue, corrections },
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
