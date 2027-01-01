// Le mur de gribouillis : un tableau commun à ceux qui ont fini, montré aussi sur la télé.
// Chacun dessine dans sa couleur et n'efface que ses propres traits.

import { h, toast } from './ui.js';
import { drawOp, segment } from './draw.js';

const WIDTH = 800;
const HEIGHT = 600;
const LONGEST = 500; // au-delà, le trait part en plusieurs morceaux

/** `strokes()` rend [{ key, op }] dans l'ordre où les peindre ; `edit(fn)` transforme mes traits.
 *  Sans `edit`, le mur se regarde seulement. */
export function wall({ strokes, color, edit }) {
  const canvas = h('canvas.wall-sheet', { width: WIDTH, height: HEIGHT, role: 'img', 'aria-label': 'Mur de gribouillis' });
  const ctx = canvas.getContext('2d');
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const empty = h('p.wall-empty', {}, edit ? 'Dessine ici avec ton doigt' : 'Ceux qui ont fini gribouillent ici');
  let painted = []; // clés déjà peintes, dans l'ordre
  let live = null;
  let pointer = null;
  let size = 1;

  const paint = (all = false) => {
    const list = strokes();
    const fresh = all || painted.length > list.length || painted.some((key, i) => list[i].key !== key);
    if (fresh) { ctx.clearRect(0, 0, WIDTH, HEIGHT); painted = []; }
    for (const { op } of list.slice(painted.length)) drawOp(ctx, op);
    painted = list.map(({ key }) => key);
    if (fresh && live) drawOp(ctx, live);
    empty.hidden = list.length > 0 || Boolean(live);
  };
  paint(true);
  const el = h('div.wall', {}, canvas, empty);
  if (!edit) return { el, paint };

  const where = (e) => {
    const box = canvas.getBoundingClientRect();
    const fit = (v, max) => Math.round(Math.max(-30, Math.min(max + 30, v)));
    return [fit(((e.clientX - box.left) / box.width) * WIDTH, WIDTH), fit(((e.clientY - box.top) / box.height) * HEIGHT, HEIGHT)];
  };
  const finish = () => {
    if (!live) return;
    const [, ...rest] = live;
    live = null;
    pointer = null;
    edit((mine) => [...mine, [Date.now(), ...rest]]);
    paint(true); // partout le même ordre, donc le même tableau
  };
  const extend = (e) => {
    if (!live) return;
    const [x, y] = where(e);
    const end = live.length;
    if (Math.hypot(x - live[end - 2], y - live[end - 1]) < 7) return;
    live.push(x, y);
    segment(ctx, live, live.length / 2 - 2, false);
    if (live.length < LONGEST) return;
    const id = pointer;
    finish();
    pointer = id;
    live = [color, size, x, y];
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (pointer !== null || e.button > 0) return;
    pointer = e.pointerId;
    try { canvas.setPointerCapture(pointer); } catch { /* pointeur déjà relâché */ }
    live = [color, size, ...where(e)];
    empty.hidden = true;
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
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  const sizes = [0, 1, 2].map((i) => h('button.tool', { onclick: () => { size = i; sync(); }, 'aria-label': `Trait ${i + 1}` },
    h('i.dot', { style: `width:${[7, 13, 21][i]}px;height:${[7, 13, 21][i]}px;color:${color}` })));
  const sync = () => sizes.forEach((b, i) => b.classList.toggle('on', i === size));
  sync();
  const change = (fn) => { edit(fn); paint(true); };
  el.append(h('div.tools', {}, ...sizes,
    h('button.tool', { onclick: () => change((mine) => mine.slice(0, -1)), 'aria-label': 'Annuler mon dernier trait' }, '↩︎'),
    h('button.tool', { onclick: () => { change(() => []); toast('Tes traits sont effacés.'); }, 'aria-label': 'Effacer mes traits' }, '🧹')));
  return { el, paint };
}
