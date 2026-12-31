// Souvenirs : un album devient une grande image, et les parties finies restent sur le téléphone.

import { picture } from './draw.js';
import { pages } from './game.js';

const WIDTH = 1080;
const FONT = 'ui-rounded, "Arial Rounded MT Bold", "Segoe UI", system-ui, sans-serif';

function wrap(ctx, text, width) {
  const lines = [''];
  for (let word of text.split(/\s+/)) {
    // Un mot plus large que la page se coupe, sinon il sort de l'image.
    while (ctx.measureText(word).width > width) {
      let n = word.length - 1;
      while (n > 1 && ctx.measureText(word.slice(0, n)).width > width) n -= 1;
      lines.push(word.slice(0, n), '');
      word = word.slice(n);
    }
    const line = lines[lines.length - 1];
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width) lines.push(word); else lines[lines.length - 1] = next;
  }
  return lines.filter(Boolean);
}

export function albumImage(game, entries, album) {
  const list = pages(game, entries, album);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const textFont = `600 50px ${FONT}`;
  ctx.font = textFont;
  const blocks = list.map(({ entry, by }) => {
    const who = game.players[by];
    if (entry.k === 'd') return { who, ops: entry.o, height: 860 };
    const lines = wrap(ctx, entry.v, WIDTH - 200);
    return { who, lines, height: 80 + lines.length * 64 + 50 };
  });
  canvas.width = WIDTH;
  canvas.height = 190 + blocks.reduce((sum, b) => sum + b.height + 40, 0) + 40;
  ctx.fillStyle = '#0e3b2e';
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  ctx.fillStyle = '#ffd24a';
  ctx.font = `800 62px ${FONT}`;
  ctx.fillText(`L’album de ${game.players[game.order[album]].name}`, 60, 95, WIDTH - 120);
  ctx.fillStyle = '#cfe3d8';
  ctx.font = `500 34px ${FONT}`;
  ctx.fillText(`Gribouille · ${new Date(game.t ?? Date.now()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`, 60, 148);
  let y = 190;
  for (const block of blocks) {
    ctx.fillStyle = '#fffdf6';
    ctx.fillRect(50, y, WIDTH - 100, block.height);
    ctx.fillStyle = '#5b6b62';
    ctx.font = `600 34px ${FONT}`;
    ctx.fillText(`${block.who.av ?? ''} ${block.who.name}`, 90, y + 52, WIDTH - 200);
    if (block.ops) ctx.drawImage(picture(block.ops), 170, y + 78, 740, 740);
    else {
      ctx.fillStyle = '#14231d';
      ctx.font = textFont;
      block.lines.forEach((line, i) => ctx.fillText(line, 90, y + 125 + i * 64));
    }
    y += block.height + 40;
  }
  return canvas;
}

const slug = (name) => name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'joueur';

export function albumFile(game, entries, album) {
  return new Promise((resolve) => {
    albumImage(game, entries, album).toBlob((blob) => {
      resolve(new File([blob], `gribouille-${album + 1}-${slug(game.players[game.order[album]].name)}.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.9);
  });
}

/** Sur téléphone, le menu de partage mène à Photos ; ailleurs, téléchargement classique. */
export async function saveFiles(files) {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    await new Promise((r) => setTimeout(r, 350));
  }
}

const SHELF = 'gribouille.albums';

export function shelf() {
  try { return JSON.parse(localStorage.getItem(SHELF)) ?? []; } catch { return []; }
}

export function keep(game, entries) {
  let list = shelf().filter((g) => g.game.id !== game.id);
  list.unshift({ game, entries: [...entries] });
  // La mémoire d'un site est limitée à 5 Mo : les plus anciennes parties cèdent la place.
  while (list.length) {
    try { localStorage.setItem(SHELF, JSON.stringify(list)); return; } catch { list = list.slice(0, -1); }
  }
}
