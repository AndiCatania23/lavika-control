import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
const path = (x) => fileURLToPath(new URL(x, import.meta.url));
GlobalFonts.registerFromPath(
  path('../../../public/fonts/Anton-Regular.ttf'),
  'Lavika',
);
GlobalFonts.registerFromPath(
  '/System/Library/Fonts/Supplemental/Times New Roman Italic.ttf',
  'LSerif',
);
GlobalFonts.registerFromPath(
  '/System/Library/Fonts/Supplemental/Times New Roman Bold Italic.ttf',
  'LDisplay',
);
const logo = await loadImage(
  path('../../../public/brand/logo/lavika-wordmark-white.png'),
);
const badges = await loadImage(path('./badges.png'));
const W = 1080,
  H = 1350,
  clamp = (n, a, b) => Math.max(a, Math.min(n, b));
function lines(g, str, width) {
  const a = [];
  for (const word of str.trim().split(/\s+/)) {
    if (a.length && g.measureText(a.at(-1) + ' ' + word).width < width)
      a[a.length - 1] += ' ' + word;
    else a.push(word);
  }
  return a;
}
function block(g, text, width, max, min, font, count, lh = 1.1) {
  if (!text.trim()) return { draw() {}, height: 0 };
  for (const limit of count === 2 ? [1, 2] : [count])
    for (let size = max; size >= min; size -= 1) {
      const face = size + 'px ' + font;
      g.font = face;
      const arr = lines(g, text, width);
      if (arr.length > limit || arr.some((x) => g.measureText(x).width > width))
        continue;
      const height = Math.ceil(arr.length * size * lh);
      return {
        height,
        draw(x, y) {
          g.font = face;
          arr.forEach((v, i) => g.fillText(v, x, y + i * size * lh));
        },
      };
    }
  throw Error('Testo troppo lungo per il formato mobile. Riprova.');
}
function fade(g, x, y, x2, y2, stops) {
  const grad = g.createLinearGradient(x, y, x2, y2);
  stops.forEach(([p, a]) => grad.addColorStop(p, 'rgba(3,15,32,' + a + ')'));
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
}
export async function render(s, i, total, photos) {
  const c = createCanvas(W, H),
    g = c.getContext('2d');
  const end = i === total - 1,
    photo = !end && photos[s.photo - 1],
    left = photo && s.layout === 'left',
    top = photo && s.layout === 'top';
  g.fillStyle = '#061428';
  g.fillRect(0, 0, W, H);
  if (photo) {
    const im = await loadImage(photo.data),
      scale =
        Math.max(W / im.width, H / im.height) * [1, 1.24, 1.53][s.crop ?? 0];
    const w = im.width * scale,
      h = im.height * scale;
    const x = clamp(
        (left ? 0.79 : i === 0 ? 0.59 : 0.5) * W - (w * s.focusX) / 100,
        W - w,
        0,
      ),
      y = clamp((top ? 0.7 : 0.2) * H - (h * s.focusY) / 100, H - h, 0);
    g.drawImage(im, x, y, w, h);
    fade(g, 0, 0, 0, 220, [
      [0, 0.36],
      [1, 0],
    ]);
    fade(g, 0, H, 0, H - 165, [
      [0, 0.82],
      [1, 0],
    ]);
  } else {
    const grad = g.createRadialGradient(65, 0, 0, 65, 0, 1190);
    grad.addColorStop(0, '#112947');
    grad.addColorStop(0.85, '#041020');
    grad.addColorStop(1, '#030e1e');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    for (const [offset, color] of [
      [35, '#155491'],
      [65, '#ba1737'],
    ]) {
      g.strokeStyle = color;
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(0, offset);
      g.lineTo(offset, 0);
      g.stroke();
    }
  }
  g.textBaseline = 'top';
  const width = left ? 600 : 946;
  const title = block(
    g,
    s.title.toLocaleUpperCase('it'),
    width,
    left ? 136 : i === 0 || end ? 200 : 167,
    85,
    'Lavika',
    2,
    1.14,
  );
  const italic = block(
    g,
    s.italic,
    width,
    left ? 99 : 119,
    62,
    'LDisplay',
    2,
    1.0,
  );
  const body = block(
    g,
    s.body,
    width,
    i === 0 || end ? 49 : 41,
    38,
    i === 0 || end ? 'LSerif' : 'Arial',
    left ? 7 : 5,
    1.26,
  );
  const label = block(
    g,
    s.label.toLocaleUpperCase('it'),
    width - 90,
    28,
    23,
    'Arial',
    2,
    1.23,
  );
  const height = label.height + title.height + italic.height + body.height + 4;
  const maxY = end ? 820 : 1255;
  if (height > maxY - 134)
    throw Error('Ridurre il testo della slide ' + (i + 1));
  const start = end
    ? Math.min(187, maxY - height)
    : left || !photo
      ? (H - height) / 2
      : top
        ? 160
        : maxY - height;
  if (left)
    fade(g, 0, 0, 960, 0, [
      [0, 0.99],
      [0.48, 0.9],
      [0.68, 0.64],
      [1, 0],
    ]);
  else if (photo && top)
    fade(g, 0, 0, 0, start + height + 230, [
      [0, 0.96],
      [0.67, 0.88],
      [1, 0],
    ]);
  else if (photo)
    fade(g, 0, H, 0, start - 156, [
      [0, 1],
      [0.24, 0.93],
      [0.66, 0.43],
      [1, 0],
    ]);
  g.fillStyle = '#fff';
  g.drawImage(logo, 57, 49, 222, 38);
  g.font = '32px Arial';
  g.textAlign = 'right';
  g.fillText('0' + (i + 1) + '/0' + total, 1022, 52);
  g.textAlign = 'left';
  const x = end ? 82 : 59;
  g.shadowColor = 'rgba(0,0,0,0.28)';
  g.shadowBlur = 6;
  let y = start;
  g.letterSpacing = '4px';
  label.draw(x, y);
  g.letterSpacing = '0px';
  y += label.height + 16;
  title.draw(x, y);
  y += title.height - 12;
  italic.draw(x, y);
  y += italic.height + 12;
  body.draw(x, y);
  if (end) {
    block(g, 'LEGGI LA PILL COMPLETA', 920, 87, 64, 'Lavika', 1).draw(x, 861);
    block(g, 'Scarica gratis LAVIKA.', 920, 79, 50, 'LDisplay', 1).draw(x, 968);
    block(g, 'L’app dei tifosi rossazzurri.', 910, 39, 35, 'LSerif', 1).draw(
      x,
      1059,
    );
    g.drawImage(badges, x, 1130, 618, 98);
    g.font = 'italic 35px Times New Roman';
    g.fillText('Link in bio', x, 1262);
  } else {
    g.font = '28px Arial';
    g.textAlign = 'right';
    g.fillText('Scorri', 968, 1274);
    g.strokeStyle = '#fff';
    g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(981, 1291);
    g.lineTo(1020, 1291);
    g.lineTo(1007, 1279);
    g.moveTo(1020, 1291);
    g.lineTo(1007, 1303);
    g.stroke();
  }
  return sharp(c.toBuffer('image/png'))
    .jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
    .toBuffer();
}
