// Allô Picasso ? : état local, lien avec le salon, et choix de l'écran à montrer.

import * as G from './game.js';
import { Room, newCode, parseCode } from './room.js';
import { SCREENS } from './screens.js';
import { keep } from './album.js';
import { toast, confetti, h } from './ui.js';
import { EMOTES } from './emotes.js';

const query = new URLSearchParams(location.search);
// Le jeu s'appelait Gribouille : la clé reste, pour garder prénoms et souvenirs déjà enregistrés.
// `?j=2` donne un second joueur dans le même navigateur, pour les essais.
const NS = `gribouille${query.get('j') ?? ''}.`;
export const memory = {
  get(key, fallback = null) { try { return JSON.parse(localStorage.getItem(NS + key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(NS + key, JSON.stringify(value)); } catch { /* mémoire pleine : tant pis */ } },
  drop(prefix) { Object.keys(localStorage).filter((k) => k.startsWith(NS + prefix)).forEach((k) => localStorage.removeItem(k)); },
};

export const AVATARS = ['🦊', '🦆', '🐻', '🐸', '🐼', '🦁', '🐷', '🐵', '🦉', '🐙', '🦄', '🐝', '🐢', '🦀', '🐳', '🦖', '🐧', '🐨', '🦩', '🐭', '🐰', '🍄', '🌵', '🤖', '👻'];
const HEARTBEAT_MS = 12000;
const OFFLINE_MS = 45000;

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');

const stored = memory.get('moi');
export const app = {
  me: stored ?? { pid: randomId(), name: '', av: AVATARS[Math.floor(Math.random() * AVATARS.length)] },
  code: null,
  tv: false,
  joined: false,
  room: null,
  players: new Map(), // pid → { name, av, j, seen }
  game: null,
  entries: new Map(),
  skips: new Set(), // feuilles que la table a décidé de ne plus attendre
  votes: new Map(),
  walls: new Map(), // pid → ses traits sur le mur de gribouillis
  reveal: null, // { p: 'a' | 'v' | 'e', a, s, n }
  settings: memory.get('reglages', { pace: 'normal', rounds: 0 }),
};
if (!stored) memory.set('moi', app.me);

export const setMe = (patch) => { Object.assign(app.me, patch); memory.set('moi', app.me); };
const HUES = ['#ffc914', '#4fe0d0', '#ff8fc0', '#ff9a3d', '#8fd14f', '#8db4ff', '#d3a4ff', '#ff7a6b'];
/** Une couleur par joueur, la même sur tous les écrans. */
export function hue(pid) {
  const all = Object.keys(app.game?.players ?? Object.fromEntries(app.players)).sort();
  return HUES[Math.max(0, all.indexOf(pid)) % HUES.length];
}
export const online = (pid) => pid === app.me.pid || Date.now() - (app.players.get(pid)?.seen ?? 0) < OFFLINE_MS;
export const playing = () => Boolean(app.game?.order?.includes(app.me.pid));

/** Le chef lance et relance : le premier arrivé encore présent. */
export function chief() {
  const inGame = app.game?.order;
  const list = [...app.players].filter(([pid]) => online(pid) && (!inGame || inGame.includes(pid)));
  list.sort(([a, x], [b, y]) => x.j - y.j || (a < b ? -1 : 1));
  return list[0]?.[0] ?? null;
}
export const isChief = () => !app.tv && chief() === app.me.pid;

// ---- Entrer et sortir -------------------------------------------------------------------

export function enter(code, { tv = false } = {}) {
  app.code = code;
  app.tv = tv;
  const hash = `#${code}${tv ? '/tv' : ''}`;
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);
  if (!app.room) {
    app.room = new Room(code, { onData: receive, onState: refresh, onCast: receiveEmote });
    app.room.open().catch(() => toast('Ce navigateur ne permet pas de se connecter. Essaie Chrome ou Safari à jour.'));
  }
  if (tv) document.documentElement.classList.add('tv');
  refresh();
}

export function join() {
  const since = memory.get(`arrivee.${app.code}`) ?? Date.now();
  memory.set(`arrivee.${app.code}`, since);
  app.joined = true;
  app.players.set(app.me.pid, { name: app.me.name, av: app.me.av, j: since, seen: Date.now() });
  announce();
  refresh();
}

export function quit() {
  if (app.joined) app.room.put('m', `p-${app.me.pid}`, { gone: true });
  memory.drop(`arrivee.${app.code}`);
  // Le temps que le message d'adieu parte.
  setTimeout(() => { history.replaceState(null, '', location.pathname + location.search); location.reload(); }, 400);
}

function announce() {
  if (!app.joined || !app.room?.key) return;
  const mine = app.players.get(app.me.pid);
  app.room.put('m', `p-${app.me.pid}`, { name: app.me.name, av: app.me.av, j: mine.j, at: Date.now() });
}

// ---- Ce qui arrive du salon -------------------------------------------------------------

function receive(scope, name, value, retained) {
  if (scope === 'm') {
    if (name.startsWith('p-')) receivePlayer(name.slice(2), value, retained);
    else if (name.startsWith('g-')) receiveGame(value);
  } else if (app.game && scope === app.game.id) {
    const [, kind, rest] = /^([a-z])-(.+)$/.exec(name) ?? [];
    if (kind === 'e' || kind === 'x') addEntry(rest, kind === 'x' ? { k: 'x' } : G.cleanEntry(value));
    else if (kind === 'v' && value && typeof value === 'object') app.votes.set(rest, value);
    else if (kind === 'r') receiveReveal(value);
    // Les miens ne servent qu'à retrouver un mur perdu : ici, j'ai toujours la dernière version.
    else if (kind === 'w' && app.game.order.includes(rest) && !(rest === app.me.pid && app.walls.has(rest))) {
      const mur = G.cleanWall(value);
      if (mur) app.walls.set(rest, mur);
    }
  }
  refresh();
}

function receivePlayer(pid, value, retained) {
  if (value?.gone) { app.players.delete(pid); return; }
  if (!value || typeof value.name !== 'string' || !Number.isFinite(value.j)) return;
  // Un message conservé peut dater : l'heure d'envoi fait foi, pas celle de réception.
  const seen = retained ? Math.min(Date.now(), Number(value.at) || 0) : Date.now();
  app.players.set(pid, {
    name: value.name.trim().slice(0, 16) || 'Anonyme',
    av: AVATARS.includes(value.av) ? value.av : '🙂',
    j: value.j,
    seen: Math.max(seen, app.players.get(pid)?.seen ?? 0),
  });
}

function receiveGame(raw) {
  const next = G.cleanGame(raw);
  if (!next) return;
  const now = app.game;
  if (now && (next.n < now.n || (next.n === now.n && next.id <= now.id))) return;
  if (now && !now.lobby) app.room.forget(now.id);
  app.game = next;
  app.entries = new Map();
  app.skips = new Set();
  app.votes = new Map();
  app.walls = new Map();
  app.reveal = null;
  pace = { floor: 0, next: 0, since: 0 };
  if (next.lobby) return;
  // Nos propres feuilles d'avant un rechargement, au cas où elles n'étaient pas parties.
  for (const [key, value] of Object.entries(memory.get(`rendu.${next.id}`, {}))) {
    app.entries.set(key, value);
    app.room.put(next.id, `e-${key}`, value);
  }
  const mur = memory.get('mur');
  if (mur?.id === next.id) app.walls.set(app.me.pid, mur.wall);
  app.room.follow(next.id);
}

function addEntry(key, entry) {
  if (!entry || !/^\d+-\d+$/.test(key)) return;
  const known = app.entries.get(key);
  if (entry.k === 'x') {
    app.skips.add(key);
    // Une vraie feuille l'emporte ; en cours de modification, on garde sa version validée.
    if (known) { if (known.e) app.entries.set(key, { ...known, e: 0 }); return; }
  }
  app.entries.set(key, app.skips.has(key) && entry.e ? { ...entry, e: 0 } : entry);
}

function receiveReveal(raw) {
  if (!raw || !['a', 'v', 'e'].includes(raw.p) || ![raw.a, raw.s, raw.n].every(Number.isInteger)) return;
  if (raw.a < 0 || raw.a >= app.game.order.length) return;
  // Deux appuis simultanés portent le même numéro : partout, la page la plus avancée gagne.
  const rank = (r) => [r.n, 'ave'.indexOf(r.p), r.a, r.s];
  const now = app.reveal && rank(app.reveal);
  const diff = now ? rank(raw).map((v, i) => v - now[i]).find((d) => d !== 0) ?? 0 : 1;
  if (diff > 0) app.reveal = raw;
}

// ---- Actions ----------------------------------------------------------------------------

export function startGame() {
  const list = [...app.players].filter(([pid]) => online(pid));
  if (list.length < G.MIN_PLAYERS) { toast(`Il faut être au moins ${G.MIN_PLAYERS}.`); return; }
  const order = G.shuffle(list.map(([pid]) => pid));
  const wanted = app.settings.rounds || Math.min(8, order.length);
  publishGame({
    id: randomId(),
    n: (app.game?.n ?? 0) + 1,
    t: Date.now(),
    order,
    players: Object.fromEntries(list.map(([pid, p]) => [pid, { name: p.name, av: p.av }])),
    rounds: Math.max(3, Math.min(wanted, order.length)),
    pace: app.settings.pace,
    mode: G.MODES[app.settings.mode] ? app.settings.mode : 'classique',
  });
}

export function backToLobby() { publishGame({ id: randomId(), n: app.game.n + 1, lobby: true }); }

function publishGame(game) {
  receiveGame(game);
  app.room.put('m', `g-${app.me.pid}`, game);
  refresh();
}

export function submit(step, entry) {
  const key = G.keyOf(G.albumFor(app.game, app.me.pid, step), step);
  const known = app.entries.get(key);
  if (known && known.k !== 'x' && !known.e) return;
  hand(key, entry);
}

function hand(key, entry) {
  app.entries.set(key, entry);
  memory.set(`rendu.${app.game.id}`, { ...memory.get(`rendu.${app.game.id}`, {}), [key]: entry });
  app.room.put(app.game.id, `e-${key}`, entry);
  refresh();
}

/** Ma feuille de ce tour, si elle est rendue ou rouverte. */
export const mySheet = (s) => app.entries.get(G.keyOf(G.albumFor(app.game, app.me.pid, s), s));

/** On peut reprendre sa feuille tant que la table n'est pas passée au tour suivant. */
export function canReopen(s) {
  const entry = mySheet(s);
  if (!entry || entry.k === 'x' || entry.e || !app.room.connected || step() !== s) return false;
  const allowed = duration(app.me.pid, s);
  return !allowed || (Date.now() - startedAt(s)) / 1000 < allowed - 3;
}

/** La version validée reste jointe : si l'auteur disparaît en pleine modification, elle sert. */
export function reopen(s) {
  if (!canReopen(s)) return;
  const key = G.keyOf(G.albumFor(app.game, app.me.pid, s), s);
  app.skips.delete(key);
  hand(key, { ...mySheet(s), e: 1 });
}

// ---- En attendant les autres ---------------------------------------------------------------

/** Modifie mes traits sur le mur. Envoi groupé : plusieurs traits rapides font un seul message. */
let wallTimer = null;
export function doodle(s, change) {
  const { id } = app.game;
  const mur = G.editWall(app.walls.get(app.me.pid), s, change);
  app.walls.set(app.me.pid, mur);
  memory.set('mur', { id, wall: mur });
  wallTimer ??= setTimeout(() => {
    wallTimer = null;
    if (app.game?.id === id) app.room.put(id, `w-${app.me.pid}`, app.walls.get(app.me.pid));
  }, 300);
  refresh();
}

let emoted = 0;
export function sendEmote(to, e) {
  if (Date.now() - emoted < 400) return;
  // Rien ne le renverrait plus tard : mieux vaut le dire que de faire semblant.
  if (!app.room.connected) { toast('Connexion en cours, réessaie dans un instant.'); return; }
  emoted = Date.now();
  const value = { g: app.game.id, from: app.me.pid, to, e };
  app.room.cast(value);
  receiveEmote(value);
}

/** Seuls l'écran d'attente et la télé montrent les émoticônes : elles ne dérangent pas qui joue. */
function receiveEmote(raw) {
  const { game } = app;
  if (!game?.order || raw?.g !== game.id || !EMOTES[raw.e] || raw.from === raw.to) return;
  if (game.order.includes(raw.from) && game.order.includes(raw.to)) current.emote?.(raw);
}

export function skip(pid, step) {
  const key = G.keyOf(G.albumFor(app.game, pid, step), step);
  if (app.entries.has(key) && !app.entries.get(key).e) return;
  addEntry(key, { k: 'x' });
  app.room.put(app.game.id, `x-${key}`, { k: 'x' });
  refresh();
}

export const revealAt = () => app.reveal ?? { p: 'a', a: 0, s: 1, n: 0 };

export function moveReveal(to) {
  app.reveal = { ...to, n: revealAt().n + 1 };
  app.room.put(app.game.id, `r-${app.me.pid}`, app.reveal);
  refresh();
}

export function vote(value) {
  app.votes.set(app.me.pid, value);
  app.room.put(app.game.id, `v-${app.me.pid}`, value);
  refresh();
}

// ---- Chronomètre ------------------------------------------------------------------------

// Quelqu'un peut rouvrir sa feuille à l'instant où le dernier joueur rend la sienne : on accepte
// de revenir en arrière pendant 3 s. Au-delà (message retardé par un réseau coupé), le tour est
// acquis, et personne ne se fait arracher le dessin suivant.
const SETTLE_MS = 3000;
let pace = { floor: 0, next: 0, since: 0 };

export function step() {
  if (app.reveal) return app.game.rounds;
  const s = Math.max(pace.floor, G.currentStep(app.game, app.entries));
  if (s < pace.next) memory.drop(`debut.${app.game.id}.${pace.next}`); // son chrono repartira de zéro
  if (s !== pace.next) { pace.next = s; pace.since = Date.now(); }
  if (s > pace.floor && Date.now() - pace.since > SETTLE_MS) pace.floor = s;
  return s;
}

/** Début du tour vu de cet écran, gardé en mémoire : recharger ne redonne pas de temps. */
export function startedAt(s) {
  const key = `debut.${app.game.id}.${s}`;
  let at = memory.get(key);
  if (!at) { at = Date.now(); memory.set(key, at); }
  return at;
}

export function duration(pid, s) {
  const { task } = G.assignment(app.entries, G.albumFor(app.game, pid, s), s);
  return G.PACES[app.game.pace][task];
}

/** Le tour a assez duré pour qu'on puisse passer ce joueur. */
export function late(pid, s) {
  const elapsed = (Date.now() - startedAt(s)) / 1000;
  const allowed = duration(pid, s);
  if (!online(pid) && elapsed > 20) return true;
  return elapsed > (allowed ? allowed + 10 : 240);
}

function autoSkip(s) {
  // Déjà passé au tour d'avant et toujours absent : inutile de faire attendre toute la table.
  if (s < 1 || !isChief()) return;
  for (const pid of G.missing(app.game, app.entries, s)) {
    const before = app.entries.get(G.keyOf(G.albumFor(app.game, pid, s - 1), s - 1));
    if (before?.k === 'x' && !online(pid)) skip(pid, s);
  }
}

// ---- Écran courant ----------------------------------------------------------------------

function phase() {
  if (!app.code) return 'home';
  if (!app.tv && !app.joined) return 'home';
  const { game } = app;
  if (!game || game.lobby) return 'lobby';
  const s = step();
  if (s < game.rounds) {
    if (app.tv) return `tvplay:${game.id}`;
    if (!playing()) return `watch:${game.id}`;
    return G.missing(game, app.entries, s).includes(app.me.pid) ? `task:${game.id}:${s}` : `wait:${game.id}:${s}`;
  }
  const at = revealAt();
  if (at.p === 'a') return `reveal:${game.id}`;
  if (at.p === 'v' && !game.order.every((pid) => app.votes.has(pid))) {
    return !app.tv && playing() && !app.votes.has(app.me.pid) ? `vote:${game.id}` : `votewait:${game.id}`;
  }
  return `end:${game.id}`;
}

const root = document.getElementById('app');
const net = h('div.net', { hidden: true }, 'Connexion perdue, on réessaie…');
document.body.append(net);
let current = { key: null };
let queued = false;
let touchedAt = 0;

export function refresh() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; render(); });
}

function render() {
  const key = phase();
  if (key !== current.key) {
    current.leave?.();
    const [name, , s] = key.split(':');
    current = { key, ...SCREENS[name](s === undefined ? undefined : Number(s)) };
    root.replaceChildren(current.el);
    root.dataset.screen = name;
    document.documentElement.dataset.ground = name;
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--ground').trim();
    // Un défilement animé en cours (révélation) reprendrait la main après coup.
    const shownAt = Date.now();
    scrollTo(0, 0);
    setTimeout(() => { if (current.key === key && touchedAt < shownAt) scrollTo(0, 0); }, 400);
    if (name === 'end') {
      confetti();
      if (app.game.kept !== true) { app.game.kept = true; if (!app.tv) keep(app.game, app.entries); }
    }
    if (name === 'task') navigator.vibrate?.(80);
    awake();
  }
  current.update?.();
}

let lostSince = 0;
let asked = 0;
setInterval(() => {
  if (app.room) {
    if (app.room.connected) lostSince = 0; else lostSince ||= Date.now();
    net.hidden = !lostSince || Date.now() - lostSince < 4000;
  }
  if (app.game && !app.game.lobby) {
    const s = step();
    if (s < app.game.rounds) {
      autoSkip(s);
      // On attend depuis un moment : peut-être que la feuille est partie mais pas arrivée ici.
      if (Date.now() - asked > 12000) { asked = Date.now(); app.room.ask(); }
    }
  }
  current.tick?.();
}, 250);
setInterval(announce, HEARTBEAT_MS);
setInterval(refresh, 3000); // les présences vieillissent sans message

// Un écran qui s'éteint coupe la connexion : on le garde allumé tant que la partie dure.
let lock = null;
async function awake() {
  if (!app.room || lock || document.hidden) return;
  try { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } catch { /* refusé : économie d'énergie */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { announce(); awake(); refresh(); } });
document.addEventListener('pointerdown', () => { touchedAt = Date.now(); awake(); });

function route() {
  const [, code, tv] = /^#([^/]*)(\/tv)?$/.exec(location.hash) ?? [];
  const parsed = parseCode(code);
  if (!parsed) { refresh(); return; }
  enter(parsed, { tv: Boolean(tv) });
  if (!tv && app.me.name && memory.get(`arrivee.${parsed}`)) {
    app.joined = true;
    const j = memory.get(`arrivee.${parsed}`);
    app.players.set(app.me.pid, { name: app.me.name, av: app.me.av, j, seen: Date.now() });
    const wait = setInterval(() => { if (app.room.key) { clearInterval(wait); announce(); } }, 100);
  }
  refresh();
}
window.addEventListener('hashchange', () => location.reload());

/** Prendre la place d'un joueur absent : téléphone déchargé, navigateur changé… */
export function takeSeat(pid) {
  const who = app.game.players[pid];
  setMe({ pid, name: who.name, av: who.av });
  memory.set(`arrivee.${app.code}`, app.players.get(pid)?.j ?? Date.now());
  location.reload();
}

export { newCode, parseCode };
route();
