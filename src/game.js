// Règles du jeu, sans écran ni réseau : que des fonctions pures, testées par test/.
//
// game    : { id, n, order: [pid], players: { pid: { name, av } }, rounds, pace, mode }
// entries : Map « album-tour » → { k: 't', v } phrase | { k: 'd', o } dessin | { k: 'x' } rien
//           avec e: 1 tant que l'auteur a rouvert sa feuille pour la modifier

export const PACES = {
  calme: { label: 'Tranquille', first: 90, draw: 150, tell: 75 },
  normal: { label: 'Normal', first: 60, draw: 90, tell: 45 },
  vif: { label: 'Rapide', first: 40, draw: 60, tell: 30 },
  libre: { label: 'Sans chrono', first: 0, draw: 0, tell: 0 },
};

export const MODES = { classique: 'Classique', propheties: 'Prophéties' };

export const MIN_PLAYERS = 3;
export const MAX_TEXT = 120;

/** 0, 1, N-1, 2, N-2… : tous les albums passent par des mains différentes, et l'on ne reçoit
 *  pas toujours la feuille du même voisin comme avec une simple rotation. */
export function offsets(count) {
  const out = [0];
  for (let i = 1; out.length < count; i += 1) {
    out.push(i);
    if (out.length < count) out.push(count - i);
  }
  return out;
}

const mod = (a, n) => ((a % n) + n) % n;

export const holder = (game, album, step) => game.order[mod(album + offsets(game.order.length)[step], game.order.length)];

export function albumFor(game, pid, step) {
  const seat = game.order.indexOf(pid);
  return seat < 0 ? -1 : mod(seat - offsets(game.order.length)[step], game.order.length);
}

/** Mode Prophéties : celui dont l'album prédit l'avenir. Chacun est nommé une seule fois, jamais
 *  par lui-même, et c'est le dernier à qui l'album passerait : il ne dessine pas son propre sort. */
export const fated = (game, album) => holder(game, album, game.order.length - 1);

/** « de Zoé », mais « d’Inès ». */
export const de = (name) => (/^[aeiou]/i.test(name.normalize('NFD')) ? `d’${name}` : `de ${name}`);

/** Année prédite : en décembre, la suivante. */
export function prophecyYear(t = Date.now()) {
  const day = new Date(t);
  return day.getFullYear() + (day.getMonth() === 11 ? 1 : 0);
}

export const keyOf = (album, step) => `${album}-${step}`;

/** Joueurs dont on attend encore la feuille à ce tour. */
export function missing(game, entries, step) {
  // Une feuille du tour suivant existe : la table a avancé, une réouverture arrive trop tard.
  const passed = game.order.some((_, album) => entries.has(keyOf(album, step + 1)));
  return game.order.filter((pid) => {
    const entry = entries.get(keyOf(albumFor(game, pid, step), step));
    return !entry || (entry.e && !passed);
  });
}

/** Premier tour incomplet, ou `rounds` quand tout est rendu. */
export function currentStep(game, entries) {
  for (let step = 0; step < game.rounds; step += 1) if (missing(game, entries, step).length) return step;
  return game.rounds;
}

/** Ce que le joueur a sous les yeux : la dernière vraie feuille de l'album. Après un tour
 *  sauté, on enchaîne donc sur la précédente au lieu de montrer une page blanche. */
export function assignment(entries, album, step) {
  for (let s = step - 1; s >= 0; s -= 1) {
    const entry = entries.get(keyOf(album, s));
    if (entry && entry.k !== 'x') return { task: entry.k === 't' ? 'draw' : 'tell', from: entry, fromStep: s };
  }
  return { task: 'first', from: null, fromStep: -1 };
}

/** Feuilles à montrer pour un album, dans l'ordre, avec leur auteur. */
export function pages(game, entries, album) {
  const out = [];
  for (let step = 0; step < game.rounds; step += 1) {
    const entry = entries.get(keyOf(album, step));
    if (entry && entry.k !== 'x') out.push({ key: keyOf(album, step), step, entry, by: holder(game, album, step) });
  }
  return out;
}

/** Carte finale du mode Prophéties : la dernière phrase écrite, et le dessin qui l'a suivie. */
export function oracle(game, entries, album) {
  if (game.mode !== 'propheties') return null;
  const list = pages(game, entries, album);
  const told = list.filter((p) => p.entry.k === 't');
  if (!told.length) return null;
  const last = list[list.length - 1];
  return { key: `${album}-oracle`, oracle: true, entry: told[told.length - 1].entry, drawing: last.entry.k === 'd' ? last.entry : null, by: fated(game, album) };
}

/** Tout ce que la révélation fait défiler pour un album. */
export function acts(game, entries, album) {
  const end = oracle(game, entries, album);
  return [...pages(game, entries, album), ...(end ? [end] : [])];
}

export function allDrawings(game, entries) {
  const out = [];
  for (let album = 0; album < game.order.length; album += 1) {
    const list = pages(game, entries, album);
    list.forEach((page, i) => { if (page.entry.k === 'd') out.push({ ...page, album, prompt: list[i - 1]?.entry.v ?? '' }); });
  }
  return out;
}

/** Position suivante de la révélation. */
export function nextReveal(game, entries, at) {
  if (at.p !== 'a') return at;
  if (at.s < acts(game, entries, at.a).length) return { p: 'a', a: at.a, s: at.s + 1 };
  if (at.a + 1 < game.order.length) return { p: 'a', a: at.a + 1, s: 1 };
  return { p: 'v', a: at.a, s: at.s };
}

export function prevReveal(game, entries, at) {
  if (at.p !== 'a') return at;
  if (at.s > 1) return { p: 'a', a: at.a, s: at.s - 1 };
  if (at.a > 0) return { p: 'a', a: at.a - 1, s: Math.max(1, acts(game, entries, at.a - 1).length) };
  return at;
}

/** Dessins gagnants (ex æquo compris) et classement. `votes` : Map pid → { b: clé du dessin }. */
export function results(game, entries, votes) {
  const authors = new Map(allDrawings(game, entries).map((d) => [d.key, d.by]));
  const score = new Map(game.order.map((pid) => [pid, 0]));
  const counts = new Map();
  for (const [voter, vote] of votes) {
    const owner = authors.get(vote?.b);
    if (!owner || owner === voter || !game.order.includes(voter)) continue;
    counts.set(vote.b, (counts.get(vote.b) ?? 0) + 1);
    score.set(owner, score.get(owner) + 1);
  }
  const best = Math.max(0, ...counts.values());
  return {
    best,
    winners: [...counts].filter(([, n]) => n === best).map(([key]) => key).sort(),
    ranking: [...score].map(([pid, points]) => ({ pid, points })).sort((a, b) => b.points - a.points),
  };
}

export function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Ce qui vient du réseau n'est retenu que bien formé. */
export function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.k === 'x') return { k: 'x' };
  const open = raw.e ? { e: 1 } : {};
  if (raw.k === 't' && typeof raw.v === 'string' && raw.v.trim()) return { k: 't', v: raw.v.trim().slice(0, MAX_TEXT), ...open };
  if (raw.k === 'd' && Array.isArray(raw.o) && raw.o.length && raw.o.length < 5000
    && raw.o.every((op) => Array.isArray(op) && op.length >= 4 && op.length % 2 === 0 && op.every(Number.isFinite))) {
    return { k: 'd', o: raw.o, ...open };
  }
  return null;
}

// ---- Mur de gribouillis : chaque joueur tient la liste de ses traits pour le tour en cours ----
// mur : { s: tour, o: [[heure, épaisseur, x, y, x, y…]] }

const WALL_NUMBERS = 3000; // environ 12 ko par joueur : le mur ne doit jamais retarder le jeu

/** Ajoute ce que `change` fait à mes traits ; quand la place manque, les plus anciens s'effacent. */
export function editWall(mine, s, change) {
  const o = change(mine?.s === s ? mine.o : []);
  const last = o[o.length - 1];
  // Toujours après le trait d'avant, même si l'horloge recule.
  if (o.length > 1 && last[0] <= o[o.length - 2][0]) o[o.length - 1] = [o[o.length - 2][0] + 1, ...last.slice(1)];
  let total = o.reduce((sum, op) => sum + op.length, 0);
  while (o.length > 1 && total > WALL_NUMBERS) total -= o.shift().length;
  return { s, o };
}

export function cleanWall(raw) {
  if (!raw || !Number.isInteger(raw.s) || !Array.isArray(raw.o) || raw.o.length > WALL_NUMBERS) return null;
  const fine = raw.o.every((op) => Array.isArray(op) && op.length >= 4 && op.length % 2 === 0 && op.every(Number.isFinite) && [0, 1, 2].includes(op[1]));
  return fine && raw.o.reduce((sum, op) => sum + op.length, 0) <= WALL_NUMBERS * 2 ? { s: raw.s, o: raw.o } : null;
}

/** Tous les traits d'un tour, dans le même ordre sur chaque écran. */
export function wallStrokes(walls, s) {
  const out = [];
  for (const [pid, w] of walls) if (w.s === s) for (const op of w.o) out.push({ key: `${pid}:${op[0]}`, pid, op });
  return out.sort((a, b) => a.op[0] - b.op[0] || (a.pid < b.pid ? -1 : 1));
}

export function cleanGame(raw) {
  if (!raw || typeof raw.id !== 'string' || !/^[a-z0-9]{4,20}$/.test(raw.id) || !Number.isFinite(raw.n)) return null;
  if (raw.lobby) return { id: raw.id, n: raw.n, lobby: true };
  if (!Array.isArray(raw.order) || raw.order.length < 2 || !raw.players || !PACES[raw.pace]) return null;
  if (!raw.order.every((pid) => typeof pid === 'string' && typeof raw.players[pid]?.name === 'string')) return null;
  if (!Number.isInteger(raw.rounds) || raw.rounds < 2 || raw.rounds > raw.order.length) return null;
  return raw;
}
