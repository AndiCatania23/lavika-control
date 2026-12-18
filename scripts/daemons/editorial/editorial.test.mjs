import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed, originalUrl } from './photos.mjs';
import { validate, acceptable } from './produce.mjs';
import { render } from './render.mjs';
import sharp from 'sharp';

const cover = {
  label: 'Verso il Foggia',
  title: 'Lunetta',
  italic: 'ancora al centro?',
  body: 'Longo può confermarlo tra Cavuoti e Insigne.',
  photo: 1,
  layout: 'bottom',
  focusX: 52,
  focusY: 22,
  crop: 2,
};
const end = { ...cover, photo: 2, cta: 'Leggi su LAVIKA', layout: 'end' };
const plan = { slides: [cover, end], instagram: 'Test', facebook: 'Test' };
test('URL fotografici solo da fonti HTTPS note', () => {
  assert.equal(allowed('https://www.calciocatania.com/foto/'), true);
  for (const url of [
    'http://cataniafc.it',
    'https://cataniafc.it.example.com',
    'https://cataniafc.it@localhost',
    'https://127.0.0.1',
  ])
    assert.equal(allowed(url), false);
});
test('Fotografie, finale e caption obbligatori', () => {
  validate(plan, [{}, {}]);
  for (const slides of [
    [cover, cover, end],
    [end, cover],
    [cover],
    [cover, { ...end, photo: 1 }],
  ])
    assert.throws(() => validate({ ...plan, slides }, [{}, {}]));
  assert.throws(() =>
    validate({ ...plan, instagram: '#a '.repeat(6) }, [{}, {}]),
  );
});
test('Formato e limiti di testo', async () => {
  const data = await sharp({
    create: { width: 1600, height: 1400, channels: 3, background: '#369' },
  })
    .jpeg()
    .toBuffer();
  for (const [i, s] of plan.slides.entries()) {
    const m = await sharp(
      await render(s, i, 2, [{ data }, { data }]),
    ).metadata();
    assert.deepEqual([m.width, m.height, m.format], [1080, 1350, 'jpeg']);
  }
  await assert.rejects(
    render({ ...cover, title: 'W'.repeat(60) }, 0, 2, [{ data }, { data }]),
  );
});
test('La copertina privilegia il protagonista indicizzato', () => {
  const photos = [
    { meta: { file: 'longo.jpg' } },
    { meta: { file: 'lunetta-003.jpg' } },
  ];
  assert.throws(() => validate(plan, photos), /lunetta/);
  validate(
    {
      ...plan,
      slides: [
        { ...cover, photo: 2 },
        { ...end, photo: 1, title: 'La scelta' },
      ],
    },
    photos,
  );
});

test('Niente foto piccole, crediti pubblici o voti insufficienti', async () => {
  assert.equal(
    originalUrl('https://perthglory.com.au/wp-content/uploads/shot.jpg?w=1200'),
    'https://perthglory.com.au/wp-content/uploads/shot.jpg',
  );
  const data = await sharp({
    create: { width: 1200, height: 677, channels: 3, background: '#369' },
  })
    .jpeg()
    .toBuffer();
  await assert.rejects(render(cover, 0, 2, [{ data }]), /insufficiente/);
  assert.throws(() =>
    validate({ ...plan, instagram: 'Test\nFoto • esempio' }, [{}, {}]),
  );
  assert.throws(() =>
    validate({ ...plan, slides: [cover, { ...end, photo: 0 }] }, [{}, {}]),
  );
  const scores = {
    verita: 9,
    angolo: 8,
    narrazione: 9,
    fotografia: 8,
    tipografia: 8,
    leggibilita: 9,
    originalita: 8,
    cta: 8,
    caption: 8,
  };
  assert.ok(acceptable({ scores, pass: true }));
  assert.ok(!acceptable({ scores: { ...scores, fotografia: 7 }, pass: true }));
});

import {
  checkStory,
  checkCoverage,
  needs,
  archiveLinks,
  clubFeeds,
} from './story.mjs';
import { safeHeight } from './render.mjs';
test('La quantità di foto non decide il numero di slide o il club', () => {
  const pill = {
    title: 'Perth Glory, stipendi',
    content:
      'Perth Glory in ritardo.\n\nLa risposta.\n\nIl sindacato.\n\nA Catania.',
  };
  const beats = pill.content.split('\n\n').map((evidence, i) => ({
    evidence,
    fact: evidence,
    club: i === 3 ? 'Catania' : 'Perth Glory',
  }));
  assert.throws(() => checkStory({ beats: beats.slice(0, 2) }, pill));
  checkStory({ beats }, pill);
  assert.equal(needs({ beats }).get('Perth Glory'), 3);
  const slides = beats.map((_, i) => ({ beat: i + 1, photo: i + 1 })),
    photos = beats.map((b) => ({ meta: { club: b.club } }));
  checkCoverage(slides, photos, beats);
  assert.throws(() => checkCoverage(slides.slice(0, 2), photos, beats));
  assert.throws(() =>
    checkCoverage([{ beat: 1, photo: 4 }, ...slides.slice(1)], photos, beats),
  );
});
test('Il punto focale resta fuori dalla zona del titolo', () => {
  const h = safeHeight({
    fy: 0.42,
    ih: 1500,
    top: true,
    left: false,
    start: 160,
    height: 490,
  });
  assert.ok(1350 - h + 0.42 * h > 700);
});
test('Archivio esterno con contesto e dominio verificati', () => {
  const a =
    '<a href="https://perthglory.com.au/news/club/" class="entry-thumbnail block"><img src="https://perthglory.com.au/wp-content/uploads/players.jpg?w=600">';
  assert.equal(archiveLinks(a, clubFeeds[0], [])[0].club, 'Perth Glory');
  assert.deepEqual(
    archiveLinks(
      a.replaceAll('perthglory.com.au', 'example.org'),
      clubFeeds[0],
      [],
    ),
    [],
  );
});

test('Un riferimento relativo non sopravvive alla revisione', () => {
  assert.throws(
    () =>
      validate(
        {
          ...plan,
          slides: [{ ...cover, body: 'Rientro atteso entro sera.' }, end],
        },
        [{}, {}],
      ),
    /temporale/,
  );
});

import { align, challenge, checkIdeas, headline } from './direction.mjs';
test('La selezione richiede prospettive e titoli distinti, senza parole obbligatorie', () => {
  const candidates = [
    'Una corsa',
    'Tre punti',
    'La curva',
    'Al novantesimo',
  ].map((title, i) => ({
    title,
    italic: '',
    angle: ['Giocatore', 'Classifica', 'Tifosi', 'Cronaca'][i],
  }));
  checkIdeas({ candidates });
  assert.throws(() =>
    checkIdeas({
      candidates: candidates.map((c) => ({ ...c, angle: 'Stessa idea' })),
    }),
  );
  assert.throws(() =>
    checkIdeas({
      candidates: [
        ...candidates,
        { title: 'TRE PUNTI!', italic: '', angle: 'Altro' },
      ],
    }),
  );
});
test('Una proposta motivata del revisore blocca la consegna anche con voti massimi', () => {
  const scores = Object.fromEntries(
    [
      'verita',
      'narrazione',
      'leggibilita',
      'angolo',
      'grafica',
      'ritmo',
      'foto',
      'caption',
      'cta',
    ].map((k) => [k, 10]),
  );
  const better = {
    title: 'La curva',
    italic: 'a Genova',
    reason: 'Il luogo distingue questa trasferta.',
  };
  assert.equal(acceptable({ scores, pass: true, better }), false);
  const direction = { chosen: cover };
  challenge(direction, better);
  const copy = { slides: [{ ...cover }, end] };
  align(copy, direction);
  assert.equal(headline(copy.slides[0]), 'La curva a Genova');
  assert.equal(copy.slides[0].photo, cover.photo);
  assert.equal(copy.slides[1], end);
  assert.throws(() => challenge(direction, better));
  assert.throws(() =>
    challenge(direction, { ...better, title: 'Ipotesi', reason: '' }),
  );
});

import { useContext } from './photos.mjs';
test('Solo un contesto pertinente già indicato può sostituire una foto esterna assente', () => {
  const pill = { title: 'Perth Glory', content: 'Perth Glory e Catania' };
  const beats = [
    { club: 'Perth Glory', fallbackClub: 'Catania' },
    { club: 'altro', fallbackClub: 'Perth Glory', fact: 'La replica' },
  ];
  const photos = ['Perth Glory', 'Catania'].map((club) => ({ meta: { club } }));
  assert.equal(useContext(beats, photos, pill), false);
  photos.push({ meta: { club: 'Perth Glory' } });
  assert.equal(
    useContext(beats, [...photos, { meta: { club: 'altro' } }], pill),
    false,
  );
  assert.equal(useContext(beats, photos, pill), true);
  assert.equal(beats[0].club, 'Perth Glory');
  assert.equal(beats[1].club, 'Perth Glory');
  assert.equal(beats[1].fact, 'La replica');
  assert.match(beats[1].visual, /Solo ambiente/);
  assert.equal(
    useContext([{ club: 'altro', fallbackClub: 'Catania' }], photos, {
      ...pill,
      content: 'Perth Glory',
    }),
    false,
  );
});
test('Il nome del club non è un cognome da cercare nel file', () => {
  const photos = ['training.jpg', 'perth-glory.jpg'].map((file) => ({
    meta: { club: 'Perth Glory', file },
  }));
  validate(
    {
      ...plan,
      slides: [
        { ...cover, title: 'Perth Glory' },
        { ...end, title: 'Il punto' },
      ],
    },
    photos,
  );
});
