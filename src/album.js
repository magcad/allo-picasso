// Souvenirs : un album devient une grande image, et les parties finies restent sur le téléphone.

import { picture } from './draw.js';
import { pages, oracle, prophecyYear, de } from './game.js';

const WIDTH = 1080;
const TITLE = '"Titan One", "Arial Rounded MT Bold", sans-serif';
const BODY = 'Fredoka, "Segoe UI", system-ui, sans-serif';
const HUES = ['#ffc914', '#4fe0d0', '#ff8fc0', '#ff9a3d', '#8fd14f', '#8db4ff', '#d3a4ff', '#ff7a6b'];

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

function panel(ctx, x, y, w, height, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, height, 36); else ctx.rect(x, y, w, height);
  ctx.fill();
}

/** L'auvent rayé et les confettis des écrans, repris sur l'image. */
function decor(ctx, height) {
  ctx.fillStyle = '#d81e5b';
  ctx.fillRect(0, 0, WIDTH, height);
  const colors = ['#ffc914', '#4fe0d0', '#ff8fc0', '#ffffff', '#ff7b1c'];
  // Semé au hasard, mais toujours pareil : le même album donne la même image.
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < height / 9; i += 1) {
    ctx.save();
    ctx.translate(random() * WIDTH, 100 + random() * height);
    ctx.rotate(i);
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(-10, -5, 20, 10);
    ctx.restore();
  }
  for (let i = 0; i < 18; i += 1) {
    ctx.fillStyle = i % 2 ? '#ffffff' : '#ffc914';
    ctx.fillRect(i * 60, 0, 60, 46);
    ctx.beginPath();
    ctx.arc(i * 60 + 30, 46, 30, 0, Math.PI);
    ctx.fill();
  }
}

export function albumImage(game, entries, album) {
  const list = pages(game, entries, album);
  const seats = Object.keys(game.players).sort();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const textFont = `400 50px ${TITLE}`;
  ctx.font = textFont;
  const blocks = list.map(({ entry, by }) => {
    const who = { ...game.players[by], color: HUES[seats.indexOf(by) % HUES.length] };
    if (entry.k === 'd') return { who, ops: entry.o, height: 880 };
    const lines = wrap(ctx, entry.v, WIDTH - 200);
    return { who, lines, height: 90 + lines.length * 64 + 50 };
  });
  const fate = oracle(game, entries, album);
  if (fate) {
    const lines = wrap(ctx, `« ${fate.entry.v} »`, WIDTH - 200);
    blocks.push({ who: { ...game.players[fate.by], color: '#231335' }, fate: true, lines, height: 90 + lines.length * 64 + 100 });
  }
  canvas.width = WIDTH;
  canvas.height = 280 + blocks.reduce((sum, b) => sum + b.height + 40, 0) + 30;
  decor(ctx, canvas.height);
  panel(ctx, 50, 106, WIDTH - 100, 140, '#231335');
  ctx.fillStyle = '#ffc914';
  ctx.font = `400 56px ${TITLE}`;
  ctx.fillText(`L’album ${de(game.players[game.order[album]].name)}`, 90, 172, WIDTH - 180);
  ctx.fillStyle = '#ffffff';
  ctx.font = `500 32px ${BODY}`;
  ctx.fillText(`Allô Picasso ?  ${new Date(game.t ?? Date.now()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`, 90, 222);
  let y = 280;
  for (const block of blocks) {
    panel(ctx, 50, y, WIDTH - 100, block.height, block.who.color);
    ctx.fillStyle = '#231335';
    ctx.font = `600 36px ${BODY}`;
    if (block.fate) {
      ctx.fillStyle = '#ffc914';
      ctx.fillText(`🔮 En ${prophecyYear(game.t)}, il est écrit que…`, 90, y + 60, WIDTH - 200);
      ctx.fillText(`Ainsi sera le destin de ${block.who.av ?? ''} ${block.who.name}`, 90, y + block.height - 36, WIDTH - 200);
      ctx.fillStyle = '#ffffff';
    } else ctx.fillText(`${block.who.av ?? ''} ${block.who.name}`, 90, y + 60, WIDTH - 200);
    if (block.ops) {
      panel(ctx, 150, y + 86, 780, 766, '#ffffff');
      ctx.drawImage(picture(block.ops), 170, y + 99, 740, 740);
    } else {
      ctx.font = textFont;
      block.lines.forEach((line, i) => ctx.fillText(line, 90, y + 136 + i * 64));
    }
    y += block.height + 40;
  }
  return canvas;
}

const slug = (name) => name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'joueur';

export async function albumFile(game, entries, album) {
  // Sans attendre les polices, la première image sortirait dans une police de secours.
  await Promise.all([document.fonts.load(`50px ${TITLE}`), document.fonts.load(`500 32px ${BODY}`)]).catch(() => {});
  return new Promise((resolve) => {
    albumImage(game, entries, album).toBlob((blob) => {
      resolve(new File([blob], `allo-picasso-${album + 1}-${slug(game.players[game.order[album]].name)}.jpg`, { type: 'image/jpeg' }));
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

const SHELF = 'gribouille.albums'; // ancien nom du jeu, gardé pour ne pas perdre les souvenirs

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
