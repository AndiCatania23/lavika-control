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
        { ...end, photo: 1, title: 'Domani' },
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
    narrazione: 8,
    fotografia: 8,
    tipografia: 8,
    leggibilita: 8,
    originalita: 8,
    cta: 8,
    caption: 8,
  };
  assert.ok(acceptable({ scores, pass: true }));
  assert.ok(!acceptable({ scores: { ...scores, fotografia: 7 }, pass: true }));
});
