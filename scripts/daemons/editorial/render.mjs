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
export function safeHeight({ fy, ih, top, left, start, height }) {
  const limit = top
    ? (H - start - height - 106) / Math.max(0.01, 1 - fy)
    : (start - 118) / Math.max(0.01, fy);
  return Math.round(Math.min(H, ih, left ? H : Math.max(740, limit)));
}
export async function render(s, i, total, photos, format = 'jpeg') {
  const c = createCanvas(W, H),
    g = c.getContext('2d');
  const end = i === total - 1,
    photo = photos[s.photo - 1],
    left = photo && s.layout === 'left',
    top = photo && s.layout === 'top';
  g.fillStyle = '#061428';
  g.fillRect(0, 0, W, H);
  if (!photo) throw Error('Fotografia mancante nella slide ' + (i + 1));
  const source = sharp(photo.data, { limitInputPixels: 40000000 }).autoOrient();
  const m = await source.metadata();
  const { width: iw, height: ih } = m.autoOrient ?? m;
  if (iw < 1080 || ih < 1000)
    throw Error('Fotografia insufficiente per il formato mobile');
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
  const maxY = end ? 1125 : 1255;
  if (height > maxY - 134)
    throw Error('Ridurre il testo della slide ' + (i + 1));
  const start = left ? (H - height) / 2 : top ? 160 : maxY - height;
  // Keep the original pixels. A shorter landscape image dissolves into the text area.
  // Reserve the focal point plus breathing room before applying the gradient.
  const fy = clamp(s.focusY / 100, 0, 1);
  const frameH = safeHeight({ fy, ih, top, left, start, height });
  const scale = Math.min(
    1,
    Math.max(W / iw, frameH / ih) * [1, 1.24, 1.53][s.crop ?? 0],
  );
  const cw = Math.min(iw, Math.round(W / scale)),
    ch = Math.min(ih, Math.round(frameH / scale));
  const cropX = clamp(
    Math.round(
      (iw * s.focusX) / 100 - (left ? 0.79 : i === 0 ? 0.56 : 0.5) * cw,
    ),
    0,
    iw - cw,
  );
  const cropY = clamp(
    Math.round((ih * s.focusY) / 100 - (top ? 0.72 : 0.27) * ch),
    0,
    ih - ch,
  );
  const point = (top ? H - frameH : 0) + ((ih * fy - cropY) * frameH) / ch;
  if (!left && (top ? point < start + height + 40 : point > start - 40))
    throw Error(
      'Slide ' +
        (i + 1) +
        ': il testo copre il soggetto. Cambia posizione o scatto, accorcia il testo.',
    );
  const pixels = await source
    .extract({ left: cropX, top: cropY, width: cw, height: ch })
    .resize(W, frameH, { kernel: sharp.kernel.lanczos3 })
    .linear(top ? 1.035 : 1, top ? 4 : 0)
    .png()
    .toBuffer();
  const offset = top ? H - frameH : 0;
  g.drawImage(await loadImage(pixels), 0, offset);
  if (frameH < H) {
    if (top)
      fade(g, 0, offset, 0, offset + 320, [
        [0, 1],
        [1, 0],
      ]);
    else
      fade(g, 0, frameH, 0, frameH - 220, [
        [0, 1],
        [1, 0],
      ]);
  }
  fade(g, 0, 0, 0, 240, [
    [0, 0.74],
    [1, 0],
  ]);
  fade(g, 0, H, 0, H - 165, [
    [0, 0.82],
    [1, 0],
  ]);
  if (left)
    fade(g, 0, 0, 960, 0, [
      [0, 0.99],
      [0.48, 0.9],
      [0.68, 0.64],
      [1, 0],
    ]);
  else if (top)
    fade(g, 0, 0, 0, start + height + 75, [
      [0, 0.96],
      [0.78, 0.81],
      [1, 0],
    ]);
  else
    fade(g, 0, H, 0, start - (end ? 300 : 180), [
      [0, 1],
      [0.24, 0.93],
      [0.66, end ? 0.78 : 0.55],
      [1, 0],
    ]);
  g.fillStyle = '#fff';
  g.drawImage(logo, 57, 49, 222, 38);
  g.font = '32px Arial';
  g.textAlign = 'right';
  g.fillText('0' + (i + 1) + '/0' + total, 1022, 52);
  g.textAlign = 'left';
  const x = 59;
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
    const cta = s.cta?.trim() || 'Leggi la Pill su LAVIKA';
    g.fillStyle = '#2671ce';
    g.fillRect(x, 1180, 56, 5);
    g.fillStyle = '#ef3e50';
    g.fillRect(x + 56, 1180, 56, 5);
    g.fillStyle = '#fff';
    block(g, cta, 945, 44, 36, 'Arial', 1).draw(x, 1214);
  } else {
    g.font = '28px Arial';
    g.textAlign = 'right';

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
  const png = c.toBuffer('image/png');
  if (format === 'png') return png;
  return sharp(png)
    .jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
    .toBuffer();
}
