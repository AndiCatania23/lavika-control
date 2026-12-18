import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed } from './photos.mjs';
import { validate } from './produce.mjs';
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
const end = { ...cover, photo: 0, layout: 'end' };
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
  validate(plan, [{}]);
  for (const slides of [
    [cover, cover, end],
    [end, cover],
    [cover],
    [cover, { ...end, photo: 1 }],
  ])
    assert.throws(() => validate({ ...plan, slides }, [{}]));
  assert.throws(() => validate({ ...plan, instagram: '#a '.repeat(6) }, [{}]));
});
test('Formato e limiti di testo', async () => {
  const data = await sharp({
    create: { width: 800, height: 640, channels: 3, background: '#369' },
  })
    .jpeg()
    .toBuffer();
  for (const [i, s] of plan.slides.entries()) {
    const m = await sharp(await render(s, i, 2, [{ data }])).metadata();
    assert.deepEqual([m.width, m.height, m.format], [1080, 1350, 'jpeg']);
  }
  await assert.rejects(
    render({ ...cover, title: 'W'.repeat(60) }, 0, 2, [{ data }]),
  );
});
test('La copertina privilegia il protagonista indicizzato', () => {
  const photos = [
    { meta: { file: 'longo.jpg' } },
    { meta: { file: 'lunetta-003.jpg' } },
  ];
  assert.throws(() => validate(plan, photos), /lunetta/);
  validate({ ...plan, slides: [{ ...cover, photo: 2 }, end] }, photos);
});
