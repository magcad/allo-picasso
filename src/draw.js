// Dessin. Une feuille est une liste de gestes, rejouée à l'identique sur chaque écran dans une
// image de 800 × 800 : quelques kilo-octets sur le réseau, et de quoi animer la révélation.
//
// geste : [couleur, épaisseur, x, y, x, y…]  |  remplissage : [couleur, -1, x, y]

import { h } from './ui.js';

export const SIDE = 800;
export const COLORS = [
  '#ffffff', '#1b1b1f', '#7c7f87', '#c9ccd1', '#7a4526', '#e8b98f',
  '#d92231', '#ff7a1a', '#ffd21f', '#8bd13f', '#1f8f4d', '#5fd0e0',
  '#2667d9', '#1c2f73', '#7b3fc4', '#ff78b5',
];
export const SIZES = [5, 12, 26, 60];

export function sheet() {
  const canvas = document.createElement('canvas');
  canvas.width = SIDE;
  canvas.height = SIDE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SIDE, SIDE);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return { canvas, ctx };
}

const points = (op) => op.length / 2 - 1;
const px = (op, i) => op[2 + 2 * i];
const py = (op, i) => op[3 + 2 * i];

/** Trace le tronçon `i` d'un geste. Le tracé en direct et la relecture passent tous deux par
 *  ici : le remplissage retrouve donc exactement les mêmes contours. */
export function segment(ctx, op, i, last) {
  const color = typeof op[0] === 'string' ? op[0] : COLORS[op[0]] ?? COLORS[1]; // le mur donne sa couleur en clair
  const width = SIZES[op[1]] ?? SIZES[0];
  if (i === 0) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px(op, 0), py(op, 0), width / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  const mx = (a) => (px(op, a) + px(op, a + 1)) / 2;
  const my = (a) => (py(op, a) + py(op, a + 1)) / 2;
  if (i === 1) { ctx.moveTo(px(op, 0), py(op, 0)); ctx.lineTo(mx(0), my(0)); } else {
    ctx.moveTo(mx(i - 2), my(i - 2));
    ctx.quadraticCurveTo(px(op, i - 1), py(op, i - 1), mx(i - 1), my(i - 1));
  }
  if (last) ctx.lineTo(px(op, i), py(op, i));
  ctx.stroke();
}

function fill(ctx, op) {
  const x0 = Math.round(op[2]);
  const y0 = Math.round(op[3]);
  if (x0 < 0 || y0 < 0 || x0 >= SIDE || y0 >= SIDE) return;
  const image = ctx.getImageData(0, 0, SIDE, SIDE);
  const d = image.data;
  const at = (y0 * SIDE + x0) * 4;
  const [r, g, b] = [d[at], d[at + 1], d[at + 2]];
  const color = COLORS[op[0]] ?? COLORS[1];
  const [nr, ng, nb] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const mask = new Uint8Array(SIDE * SIDE);
  const same = (p) => !mask[p] && Math.abs(d[p * 4] - r) + Math.abs(d[p * 4 + 1] - g) + Math.abs(d[p * 4 + 2] - b) < 100;
  const stack = [y0 * SIDE + x0];
  while (stack.length) {
    const p = stack.pop();
    if (!same(p)) continue;
    const row = Math.floor(p / SIDE) * SIDE;
    let left = p;
    let right = p;
    while (left > row && same(left - 1)) left -= 1;
    while (right < row + SIDE - 1 && same(right + 1)) right += 1;
    for (let q = left; q <= right; q += 1) mask[q] = 1;
    for (const next of [-SIDE, SIDE]) {
      let open = false;
      for (let q = left + next; q <= right + next; q += 1) {
        if (q < 0 || q >= mask.length) break;
        const ok = same(q);
        if (ok && !open) stack.push(q);
        open = ok;
      }
    }
  }
  // Un pixel de débord recouvre le liseré clair laissé par l'anticrénelage des traits.
  const paint = (p) => { d[p * 4] = nr; d[p * 4 + 1] = ng; d[p * 4 + 2] = nb; d[p * 4 + 3] = 255; };
  for (let p = 0; p < mask.length; p += 1) {
    if (!mask[p]) continue;
    paint(p);
    const x = p % SIDE;
    if (x > 0) paint(p - 1);
    if (x < SIDE - 1) paint(p + 1);
    if (p >= SIDE) paint(p - SIDE);
    if (p + SIDE < mask.length) paint(p + SIDE);
  }
  ctx.putImageData(image, 0, 0);
}

export function drawOp(ctx, op) {
  if (op[1] === -1) { fill(ctx, op); return; }
  const n = points(op);
  for (let i = 0; i < n; i += 1) segment(ctx, op, i, i === n - 1);
}

let scratch = null;

/** Feuille terminée, réduite à `size` pixels : les vignettes ne coûtent pas 2,5 Mo chacune. */
export function picture(ops, size = SIDE) {
  scratch ??= sheet();
  scratch.ctx.fillStyle = '#ffffff';
  scratch.ctx.fillRect(0, 0, SIDE, SIDE);
  for (const op of ops) drawOp(scratch.ctx, op);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d').drawImage(scratch.canvas, 0, 0, size, size);
  canvas.className = 'sheet';
  return canvas;
}

/** Feuille qui se redessine sous les yeux de tout le monde. */
export function replay(ops, ms = 3500) {
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return picture(ops);
  const { canvas, ctx } = sheet();
  canvas.className = 'sheet';
  const cost = (op) => (op[1] === -1 ? 25 : points(op) + 4);
  const total = ops.reduce((sum, op) => sum + cost(op), 0);
  const start = performance.now();
  let done = 0; let index = 0; let inside = 0;
  const step = (now) => {
    const goal = Math.min(1, (now - start) / ms) * total;
    while (index < ops.length && done < goal) {
      const op = ops[index];
      if (op[1] === -1) { fill(ctx, op); done += 25; index += 1; inside = 0; continue; }
      const n = points(op);
      while (inside < n && done < goal) { segment(ctx, op, inside, inside === n - 1); inside += 1; done += 1; }
      if (inside >= n) { index += 1; inside = 0; done += 4; }
    }
    if (index < ops.length) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return canvas;
}

/** Planche à dessin : la feuille et ses outils. */
export function pad(initial, onChange) {
  let ops = initial;
  let undone = [];
  let color = 1;
  let size = 1;
  let bucket = false;
  let live = null;
  let pointer = null;
  const { canvas, ctx } = sheet();
  canvas.className = 'sheet pad-sheet';

  const redraw = () => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, SIDE, SIDE);
    ops.forEach((op) => drawOp(ctx, op));
  };
  const commit = () => { sync(); onChange(ops); };
  const where = (e) => {
    const box = canvas.getBoundingClientRect();
    const clamp = (v) => Math.round(Math.max(-40, Math.min(SIDE + 40, v)));
    return [clamp(((e.clientX - box.left) / box.width) * SIDE), clamp(((e.clientY - box.top) / box.height) * SIDE)];
  };
  const extend = (e) => {
    const [x, y] = where(e);
    const n = points(live);
    if (Math.hypot(x - px(live, n - 1), y - py(live, n - 1)) < 4) return;
    live.push(x, y);
    segment(ctx, live, n, false);
  };
  const finish = () => {
    if (!live) return;
    const n = points(live);
    if (n > 1) segment(ctx, live, n - 1, true);
    ops.push(live);
    live = null;
    pointer = null;
    commit();
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (pointer !== null || e.button > 0) return; // la paume posée ne dessine pas
    undone = [];
    const [x, y] = where(e);
    if (bucket) { const op = [color, -1, x, y]; fill(ctx, op); ops.push(op); commit(); return; }
    pointer = e.pointerId;
    try { canvas.setPointerCapture(pointer); } catch { /* pointeur déjà relâché */ }
    live = [color, size, x, y];
    segment(ctx, live, 0, true);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!live || e.pointerId !== pointer) return;
    const all = e.getCoalescedEvents?.() ?? [];
    (all.length ? all : [e]).forEach(extend);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (e) => { if (e.pointerId === pointer) finish(); });
  }
  // Safari défile encore parfois malgré `touch-action: none`.
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  const undo = h('button.tool', { onclick: () => { if (ops.length) { undone.push(ops.pop()); redraw(); commit(); } }, 'aria-label': 'Annuler' }, '↩︎');
  const redo = h('button.tool', { onclick: () => { if (undone.length) { const op = undone.pop(); drawOp(ctx, op); ops.push(op); commit(); } }, 'aria-label': 'Rétablir' }, '↪︎');
  const clear = h('button.tool', { onclick: () => { if (ops.length && confirm('Effacer tout le dessin ?')) { ops = []; undone = []; redraw(); commit(); } }, 'aria-label': 'Tout effacer' }, '🗑️');
  const pail = h('button.tool', { onclick: () => { bucket = !bucket; sync(); }, 'aria-label': 'Remplir' }, '🪣');
  const sizes = SIZES.map((s, i) => h('button.tool', { onclick: () => { size = i; bucket = false; sync(); }, 'aria-label': `Trait ${i + 1}` },
    h('i.dot', { style: `width:${6 + i * 6}px;height:${6 + i * 6}px` })));
  const swatches = COLORS.map((c, i) => h('button.swatch', {
    onclick: () => { color = i; sync(); }, style: `--c:${c}`, 'aria-label': i === 0 ? 'Gomme (blanc)' : `Couleur ${i}`,
  }, i === 0 ? '🧽' : ''));
  function sync() {
    undo.disabled = !ops.length;
    redo.disabled = !undone.length;
    clear.disabled = !ops.length;
    pail.classList.toggle('on', bucket);
    sizes.forEach((b, i) => b.classList.toggle('on', !bucket && i === size));
    swatches.forEach((b, i) => b.classList.toggle('on', i === color));
  }
  redraw();
  sync();
  return {
    el: h('div.pad', {}, h('div.easel', {}, canvas),
      h('div.tools', {}, ...sizes, pail, undo, redo, clear),
      h('div.palette', {}, ...swatches)),
    get ops() { finish(); return ops; },
  };
}
