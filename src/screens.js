// Les écrans. Chacun rend { el, update?, tick?, leave? } : `update` à chaque nouvelle du salon,
// `tick` quatre fois par seconde. Un écran n'est reconstruit que lorsqu'on en change, sans quoi
// un message reçu effacerait le dessin ou la phrase en cours.

import * as G from './game.js';
import {
  app, memory, AVATARS, setMe, online, isChief, chief, playing, enter, join, quit, startGame, backToLobby,
  submit, skip, revealAt, moveReveal, vote, step, startedAt, duration, late, takeSeat, newCode, parseCode,
  mySheet, canReopen, reopen, hue, doodle, sendEmote,
} from './main.js';
import { formatCode } from './room.js';
import { h, swap, toast, clock, confetti } from './ui.js';
import { pad, picture, replay } from './draw.js';
import { wall } from './wall.js';
import { EMOTES, fly, receiveBig } from './emotes.js';
import { ideasFor } from './ideas.js';
import { qrImage } from './qr.js';
import { albumFile, saveFiles, shelf } from './album.js';
import { VERSION } from './version.js';

const link = () => `${location.origin}${location.pathname}#${app.code}`;
const who = (pid) => app.game?.players?.[pid] ?? app.players.get(pid) ?? { name: '?', av: '🙂' };
const face = (pid) => h('b.av', { style: `--c:${hue(pid)}` }, who(pid).av);
const tag = (pid) => h('span.tag', { style: `--c:${hue(pid)}` }, face(pid), who(pid).name);
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const word = (text, from) => h('span.word', { 'aria-hidden': 'true' }, ...[...text].map((c, i) => h('i', { style: `--i:${from + i}` }, c)));
const logo = () => h('h1.logo', { 'aria-label': 'Allô Picasso ?' },
  h('img', { src: 'mascotte.svg', alt: '' }), h('span.words', {}, word('Allô', 0), word('Picasso\u00a0?', 4)));

// ---- Minuit -----------------------------------------------------------------------------

function midnight() {
  const now = new Date();
  const year = now.getFullYear() + 1;
  if (now.getMonth() !== 11 || now.getDate() !== 31) return null;
  const s = Math.floor((new Date(year, 0, 1) - now) / 1000);
  return { year, s, text: `${year} dans ${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min ${String(s % 60).padStart(2, '0')} s` };
}

let party = midnight()?.year;
setInterval(() => {
  const now = new Date();
  // La télé seule s'interrompt à minuit : personne ne perd son dessin.
  if (!app.tv || !party || now.getFullYear() !== party) return;
  const card = h('div.midnight', {}, h('p', {}, 'Bonne année'), h('strong', {}, String(party)));
  party = null;
  document.body.append(card);
  confetti(25000);
  setTimeout(() => card.remove(), 25000);
}, 500);

// ---- Accueil ----------------------------------------------------------------------------

function home() {
  const invited = Boolean(app.code);
  const name = h('input', { type: 'text', value: app.me.name, maxLength: 16, placeholder: 'Ton prénom', 'aria-label': 'Ton prénom', autocomplete: 'given-name', enterkeyhint: 'go' });
  const head = h('button.face', { onclick: () => {
    setMe({ av: AVATARS[(AVATARS.indexOf(app.me.av) + 1) % AVATARS.length] });
    head.textContent = app.me.av;
  }, 'aria-label': 'Changer de tête' }, app.me.av);
  const code = h('input.code', { type: 'text', maxLength: 7, placeholder: 'ABC 234', 'aria-label': 'Code de la partie', autocapitalize: 'characters', autocomplete: 'off', spellcheck: false });
  const named = () => {
    const value = name.value.trim();
    if (!value) { toast('Dis-nous d’abord ton prénom.'); name.focus(); return false; }
    setMe({ name: value });
    return true;
  };
  const go = (target) => {
    if (!named()) return;
    enter(target);
    ready().then(join);
  };
  const typed = () => {
    const value = parseCode(code.value);
    if (!value) { toast('Le code fait 6 lettres ou chiffres.'); code.focus(); }
    return value;
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && invited) go(app.code); });
  const countdown = h('p.countdown');
  const saved = shelf();
  return {
    el: h('main.home', {}, logo(),
      h('p.lead', {}, 'Tu dessines, ton voisin devine, et tout part en vrille.'),
      h('section.card', {},
        h('div.me', {}, head, name),
        h('p.hint', {}, 'Touche la tête pour en changer.'),
        invited
          ? h('button.primary', { onclick: () => go(app.code) }, `Rejoindre la partie ${formatCode(app.code)}`)
          : h('button.primary', { onclick: () => go(newCode()) }, 'Créer une partie')),
      !invited && h('section.card', {},
        h('h2', {}, 'Tu as un code ?'),
        h('div.row', {}, code, h('button', { onclick: () => { const c = typed(); if (c) go(c); } }, 'Rejoindre'))),
      !invited && h('section.card', {},
        h('h2', {}, 'Sur la télé ou un ordinateur'),
        h('p.hint', {}, 'Affiche le QR code, puis les dessins en grand. Avec un code ci-dessus, il rejoint cette partie.'),
        h('button', { onclick: () => {
          const c = code.value.trim() ? typed() : newCode();
          if (c) enter(c, { tv: true });
        } }, 'Ouvrir l’écran télé')),
      !invited && saved.length > 0 && h('section.card', {},
        h('h2', {}, 'Souvenirs'),
        ...saved.map(({ game, entries }) => h('details', {},
          h('summary', {}, `${new Date(game.t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}, ${plural(game.order.length, 'joueur')}`),
          keepsakes(game, new Map(entries))))),
      countdown,
      h('p.version', {}, `version ${VERSION}`)),
    tick() { const m = midnight(); countdown.textContent = m ? m.text : ''; },
  };
}

const ready = () => new Promise((resolve) => {
  const wait = setInterval(() => { if (app.room?.key) { clearInterval(wait); resolve(); } }, 50);
});

// ---- Salon ------------------------------------------------------------------------------

function lobby() {
  const people = h('ul.people');
  const count = h('h2');
  const actions = h('div.stack');
  const countdown = h('p.countdown');
  const invite = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Allô Picasso ?', url: link() });
      else { await navigator.clipboard.writeText(link()); toast('Lien copié.'); }
    } catch { /* partage annulé */ }
  };
  const start = h('button.primary', { onclick: startGame }, 'C’est parti !');
  const note = h('p.hint');
  const setting = (key, options) => {
    const select = h('select', { onchange: () => {
      app.settings[key] = key === 'rounds' ? Number(select.value) : select.value;
      memory.set('reglages', app.settings);
    } }, ...options.map(([value, label]) => h('option', { value }, label)));
    select.value = String(app.settings[key] ?? options[0][0]);
    return select;
  };
  const about = h('p.hint', {}, 'Chacun prédit l’avenir d’un joueur tiré au sort. À la fin, la dernière phrase de l’album devient la prophétie officielle.');
  const mode = setting('mode', [['classique', 'Classique'], ['propheties', `Prophéties ${G.prophecyYear()} 🔮`]]);
  const explain = () => { about.hidden = mode.value !== 'propheties'; };
  mode.addEventListener('change', explain);
  explain();
  const controls = h('div.stack', {},
    h('div.settings', {}, h('label', {}, 'Mode de jeu', mode)), about,
    h('div.settings', {},
      h('label', {}, 'Rythme', setting('pace', Object.entries(G.PACES).map(([k, p]) => [k, p.draw ? `${p.label}, ${p.draw} s` : p.label]))),
      h('label', {}, 'Tours', setting('rounds', [[0, 'Automatique'], [4, '4 (court)'], [6, '6'], [8, '8'], [10, '10'], [12, '12']]))),
    start, note);
  return {
    el: h('main.lobby', {}, logo(),
      h('section.card.invite', {}, qrImage(link()),
        h('div', {}, h('p.hint', {}, app.tv ? 'Scannez avec l’appareil photo du téléphone, ou allez sur' : 'Fais scanner ce QR code, ou donne le code'),
          app.tv && h('p.url', {}, `${location.host}${location.pathname}`.replace(/\/$/, '')),
          h('p.bigcode', {}, formatCode(app.code)),
          !app.tv && h('button', { onclick: invite }, 'Envoyer le lien'))),
      h('section.card', {}, count, people),
      actions,
      countdown,
      !app.tv && h('button.quiet', { onclick: () => { if (confirm('Quitter la partie ?')) quit(); } }, 'Quitter')),
    update() {
      const list = [...app.players].sort(([, a], [, b]) => a.j - b.j);
      const present = list.filter(([pid]) => online(pid));
      const boss = chief();
      count.textContent = present.length ? `${plural(present.length, 'joueur')} à table` : 'On attend les joueurs';
      swap(people, list.map(([pid, p]) => h(online(pid) ? 'li' : 'li.off', {}, face(pid), h('span', {}, p.name),
        pid === boss && h('small', {}, 'lance la partie'), !online(pid) && h('small', {}, 'écran éteint'))));
      const enough = present.length >= G.MIN_PLAYERS;
      if (isChief()) {
        if (controls.parentNode !== actions) swap(actions, controls);
        start.disabled = !enough;
        const asleep = list.length - present.length;
        note.textContent = !enough ? `Il faut être au moins ${G.MIN_PLAYERS}.`
          : asleep ? `${plural(asleep, 'joueur')} à l’écran éteint ne ${asleep > 1 ? 'seront' : 'sera'} pas dans la partie.` : '';
      } else swap(actions, h('p.lead', {}, boss ? `${who(boss).name} lance la partie quand tout le monde est là.` : ''));
    },
    tick() { const m = midnight(); countdown.textContent = m ? m.text : ''; },
  };
}

// ---- Jouer ------------------------------------------------------------------------------

function timer(s) {
  const el = h('span.timer');
  const total = duration(app.me.pid, s);
  return {
    el,
    left() {
      if (!total) { el.textContent = ''; return Infinity; }
      const left = Math.max(0, total - (Date.now() - startedAt(s)) / 1000);
      el.textContent = clock(Math.ceil(left));
      el.classList.toggle('hurry', left <= 10);
      return left;
    },
  };
}

const progress = (s) => h('span.progress', {}, `Tour ${s + 1} sur ${app.game.rounds}`);

function task(s) {
  const album = G.albumFor(app.game, app.me.pid, s);
  const { task: kind, from } = G.assignment(app.entries, album, s);
  const seer = app.game.mode === 'propheties';
  const year = G.prophecyYear(app.game.t);
  const target = seer && kind === 'first' ? who(G.fated(app.game, album)).name : null;
  const time = timer(s);
  const draftKey = `brouillon.${app.game.id}.${s}`;
  const before = mySheet(s); // présente si l'on modifie une feuille déjà validée
  let sent = false;
  const send = (entry) => { if (!sent) { sent = true; confetti(1800, 45); submit(s, entry); } };
  const bar = h('header.bar', {}, progress(s), time.el);

  if (kind === 'draw') {
    const board = pad(memory.get(draftKey) ?? [...(before?.o ?? [])], (ops) => memory.set(draftKey, ops));
    const done = (auto) => {
      const { ops } = board;
      if (!ops.length) { if (auto) send(before?.o?.length ? { k: 'd', o: before.o } : { k: 'x' }); else toast('La feuille est encore blanche.'); return; }
      send({ k: 'd', o: ops });
    };
    return {
      el: h('main.play.drawing', {}, bar, h(from.v.length > 60 ? 'p.order.long' : 'p.order', {}, h('small', {}, 'Dessine'), from.v), board.el,
        h('button.primary', { onclick: () => done(false) }, 'J’ai fini')),
      tick() { if (time.left() <= 0) done(true); },
    };
  }

  const field = h('textarea', {
    maxLength: G.MAX_TEXT, rows: 3, value: memory.get(draftKey) ?? before?.v ?? (target ? `${target} ` : ''), enterkeyhint: 'done',
    placeholder: target ? `${target}…` : kind === 'first' ? 'Une phrase à faire dessiner…' : seer ? `En ${year}, …` : 'Ce dessin montre…',
    'aria-label': kind === 'first' ? 'Ta phrase' : 'Ta description',
    oninput: () => memory.set(draftKey, field.value),
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); done(false); } },
  });
  const idea = () => {
    const mine = ideasFor(app.game, app.me.pid, app.code);
    const seen = memory.get(`idees.${app.game.id}`, 0);
    memory.set(`idees.${app.game.id}`, seen + 1);
    const found = mine[seen % mine.length];
    return target ? `${target} ${found}` : found;
  };
  const done = (auto) => {
    const typed = field.value.trim();
    const value = typed === target ? '' : typed; // le prénom seul, déjà écrit d'avance, ne compte pas
    if (value) send({ k: 't', v: value });
    else if (!auto) toast(target ? `Et alors, qu’arrive-t-il à ${target} ?` : 'Écris quelque chose d’abord.');
    else if (before?.v) send({ k: 't', v: before.v });
    else send(kind === 'first' ? { k: 't', v: idea() } : { k: 'x' });
  };
  return {
    el: h('main.play', {}, bar,
      h('p.order.ask', {}, target ? `Prédis l’année ${year} ${G.de(target)}` : kind === 'first' ? 'Écris une phrase, la plus farfelue possible' : seer ? `Que prédit ce dessin pour ${year}\u00a0?` : 'Mais qu’est-ce que c’est que ce dessin\u00a0?'),
      target && h('p.hint', {}, 'Gentil et absurde. Personne ne sait encore que c’est toi.'),
      from && picture(from.o),
      field,
      kind === 'first' && h('button', { onclick: () => { field.value = idea(); memory.set(draftKey, field.value); } }, 'Donne-moi une idée'),
      h('button.primary', { onclick: () => done(false) }, 'J’ai fini')),
    tick() { if (time.left() <= 0) done(true); },
  };
}

/** Où en est chacun. La liste n'est refaite que si elle change : sinon un message reçu entre
 *  l'appui et le relâchement ferait perdre le clic. */
function roster(s, el, draw = row) {
  const waiting = G.missing(app.game, app.entries, s);
  const list = app.game.order.map((pid) => {
    const busy = waiting.includes(pid);
    const editing = Boolean(busy && app.entries.get(G.keyOf(G.albumFor(app.game, pid, s), s))?.e);
    const state = !busy ? 'fini' : !online(pid) ? 'écran éteint' : editing ? 'modifie…' : 'en cours…';
    return { pid, busy, editing, state, slow: busy && !app.tv && pid !== app.me.pid && late(pid, s) };
  });
  const now = JSON.stringify(list);
  if (el.signature === now) return list;
  el.signature = now;
  swap(el, list.map((p) => draw(p, s)));
  return list;
}

const pass = ({ pid, editing }, s, name = '') => h('button.mini', { onclick: () => skip(pid, s) }, `${editing ? 'Ne plus attendre' : 'Passer son tour'}${name}`);
const row = (p, s) => h(p.busy ? 'li' : 'li.done', { 'data-pid': p.pid }, face(p.pid), h('span', {}, who(p.pid).name), h('small', {}, p.state), p.slow && pass(p, s));

const headOf = (el, pid) => [...el.children].find((li) => li.dataset.pid === pid)?.querySelector('.av');
const flight = (el, { from, to, e }) => fly(e, headOf(el, from), headOf(el, to));

/** Les traits de tous, chacun dans la couleur de son auteur. */
const scribbles = (s) => G.wallStrokes(app.walls, s).map(({ key, pid, op }) => ({ key, op: [hue(pid), ...op.slice(1)] }));

function wait(s) {
  const people = h('ul.faces');
  const slow = h('div.chips');
  const picker = h('div.picker', { hidden: true });
  const hint = h('p.hint');
  let target = null;
  const aim = (pid) => {
    target = pid;
    picker.hidden = !pid;
    hint.hidden = Boolean(pid);
    for (const li of people.children) li.classList.toggle('aimed', li.dataset.pid === pid);
    if (pid) swap(picker, h('p.hint', {}, `Pour ${who(pid).name}`), h('div.tools', {}, ...EMOTES.map((c, e) => h('button.tool', { onclick: () => sendEmote(pid, e), 'aria-label': `Envoyer ${c}` }, c))));
  };
  const head = (p) => {
    const inside = [face(p.pid), h('span', {}, p.pid === app.me.pid ? 'Toi' : who(p.pid).name), h('small', {}, p.state)];
    const open = !p.busy && p.pid !== app.me.pid;
    return h(p.busy ? 'li' : 'li.done', { 'data-pid': p.pid },
      open ? h('button.head', { onclick: () => aim(target === p.pid ? null : p.pid), 'aria-label': `Envoyer un emoji à ${who(p.pid).name}` }, ...inside) : h('div.head', {}, ...inside));
  };
  const board = wall({ strokes: () => scribbles(s), color: hue(app.me.pid), edit: (fn) => doodle(s, fn) });
  const show = () => {
    const before = people.signature;
    const list = roster(s, people, head);
    if (people.signature === before) return;
    swap(slow, list.filter((p) => p.slow).map((p) => pass(p, s, ` : ${who(p.pid).name}`)));
    aim(list.some((p) => p.pid === target && !p.busy) ? target : null);
    hint.textContent = list.some((p) => !p.busy && p.pid !== app.me.pid) ? 'Touche une tête pour envoyer un emoji.' : 'Tu es le premier à finir !';
  };
  const time = timer(s);
  const mine = mySheet(s);
  const edit = h('button', { onclick: () => reopen(s) }, mine?.k === 'd' ? 'Modifier mon dessin' : 'Modifier ma phrase');
  let painted = 0;
  return {
    el: h('main.play', {}, h('header.bar', {}, progress(s), time.el),
      h('div.mine', {}, mine?.k === 'd' && picture(mine.o, 240),
        h('div.stack', {}, h('h2', {}, mine && mine.k !== 'x' ? 'C’est dans la boîte !' : 'Pas de feuille ce tour-ci, la suite arrive.'),
          mine?.k === 't' && h('p.said', {}, `« ${mine.v} »`), edit)),
      h('section.card.company', {}, people, hint, picker, slow),
      h('section.stack', {}, h('h2', {}, 'Le mur de gribouillis'), board.el, h('p.hint', {}, 'Tout le monde le voit, même la télé. Ne dévoile pas ta feuille !'))),
    update() { show(); board.paint(); edit.hidden = !canReopen(s); },
    tick() { time.left(); edit.hidden = !canReopen(s); if (Date.now() - painted > 2000) { painted = Date.now(); show(); } },
    emote(value) { flight(people, value); if (value.to === app.me.pid) receiveBig(value.e, who(value.from).name); },
  };
}

function watch() {
  const absent = h('div.stack');
  const people = h('ul.people');
  return {
    el: h('main.play', {}, logo(), h('p.lead', {}, 'La partie est en cours. Tu joueras à la prochaine !'),
      h('section.card', {}, people), absent,
      h('button.quiet', { onclick: quit }, 'Quitter')),
    update() {
      roster(Math.min(step(), app.game.rounds - 1), people);
      const gone = app.game.order.filter((pid) => !online(pid));
      swap(absent, gone.length > 0 && h('section.card', {},
        h('h2', {}, 'Tu jouais déjà ?'), h('p.hint', {}, 'Reprends ta place si tu as changé de téléphone ou de navigateur.'),
        ...gone.map((pid) => h('button', { onclick: () => { if (confirm(`Tu es bien ${who(pid).name} ?`)) takeSeat(pid); } }, `Je suis ${who(pid).name}`))));
    },
  };
}

function tvplay() {
  const title = h('h2');
  const people = h('ul.people');
  const time = h('p.tvtime');
  const board = wall({ strokes: () => scribbles(step()) });
  return {
    el: h('main.tvplay', {}, h('header.bar', {}, logo(), h('p.bigcode', {}, formatCode(app.code))), title, time, people, board.el),
    emote(value) { flight(people, value); },
    update() {
      const s = Math.min(step(), app.game.rounds - 1);
      title.textContent = s === 0 ? (app.game.mode === 'propheties' ? `Chacun prédit l’année ${G.prophecyYear(app.game.t)} de quelqu’un` : 'Chacun écrit sa phrase') : `Tour ${s + 1} sur ${app.game.rounds}`;
      roster(s, people);
      board.paint();
    },
    tick() {
      const s = step();
      if (s >= app.game.rounds) return;
      const total = Math.max(...G.missing(app.game, app.entries, s).map((pid) => duration(pid, s)));
      const left = Math.max(0, total - (Date.now() - startedAt(s)) / 1000);
      time.textContent = total ? clock(Math.ceil(left)) : '';
      time.classList.toggle('hurry', Boolean(total) && left <= 10);
    },
  };
}

// ---- Révélation -------------------------------------------------------------------------

function prophecy({ entry, drawing, by }) {
  return h('article.page.oracle', {},
    h('p.decree', {}, `🔮 En ${G.prophecyYear(app.game.t)}, il est écrit que…`),
    h('p.bubble', {}, `« ${entry.v} »`),
    app.tv && drawing && picture(drawing.o, 640),
    h('p.fate', {}, 'Ainsi sera le destin de', tag(by)));
}

function page(item, animate) {
  if (item.oracle) return prophecy(item);
  const { entry, by } = item;
  return h(`article.page.${entry.k === 'd' ? 'drawn' : 'told'}`, { style: `--c:${hue(by)}` }, tag(by),
    entry.k === 'd' ? (animate ? replay(entry.o) : picture(entry.o, app.tv ? 800 : 640)) : h('p.bubble', {}, entry.v));
}

function reveal() {
  const title = h('h2');
  const feed = h('div.feed');
  const trail = h('div.trail');
  const controls = h('div.stack.controls');
  let shown = { a: -1, s: 0 };
  let pressed = 0;
  const move = (fn) => {
    if (Date.now() - pressed < 500) return; // deux appuis de suite ne sautent pas une page
    pressed = Date.now();
    moveReveal(fn(app.game, app.entries, revealAt()));
  };
  const forward = () => move(G.nextReveal);
  const back = () => move(G.prevReveal);
  const keys = (e) => {
    if (['ArrowRight', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); forward(); }
    if (e.key === 'ArrowLeft') back();
  };
  if (app.tv) document.addEventListener('keydown', keys);
  return {
    el: h('main.reveal', {}, title, trail, feed, controls),
    leave() { document.removeEventListener('keydown', keys); },
    update() {
      const at = revealAt();
      const list = G.acts(app.game, app.entries, at.a);
      const owner = app.game.order[at.a];
      const visible = Math.min(at.s, list.length);
      if (at.a !== shown.a || visible < shown.s) { swap(feed); swap(trail); shown = { a: at.a, s: 0 }; }
      swap(title, `L’album ${G.de(who(owner).name)} `, h('small', {}, `${at.a + 1} sur ${app.game.order.length}`),
        // La phrase de départ reste sous les yeux : c'est tout le sel de la fin d'album.
        app.tv && visible > 1 && list[0].entry.k === 't' && h('span.origin', {}, `Au départ : « ${list[0].entry.v} »`));
      if (!list.length && !feed.childElementCount) feed.append(h('p.lead', {}, 'Album vide : personne n’a rendu sa feuille.'));
      for (; shown.s < visible; shown.s += 1) {
        const el = page(list[shown.s], shown.s === visible - 1);
        if (list[shown.s].oracle) confetti(3000, 80);
        if (app.tv) {
          swap(feed, el);
          if (shown.s > 0) trail.append(page(list[shown.s - 1], false));
          trail.scrollLeft = trail.scrollWidth;
        } else {
          feed.append(el);
          if (shown.s > 0) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
        }
      }
      const last = visible >= list.length;
      const may = app.tv || isChief() || owner === app.me.pid;
      const label = !last ? (list[visible]?.oracle ? 'Lire la prophétie' : 'Suite') : at.a + 1 < app.game.order.length ? 'Album suivant' : 'Passer aux votes';
      swap(controls, may
        ? h('div.row', {}, h('button', { onclick: back, 'aria-label': 'Revenir' }, '←'), h('button.primary', { onclick: forward }, label))
        : h('p.hint', {}, `${who(owner).name} fait défiler son album.`));
    },
  };
}

// ---- Votes ------------------------------------------------------------------------------

function ballot() {
  const drawings = G.allDrawings(app.game, app.entries).filter((d) => d.by !== app.me.pid);
  return {
    el: h('main.play', {}, h('h2.bigtitle', {}, 'Le plus beau dessin\u00a0?'),
      h('p.lead', {}, 'Touche ton préféré. Les tiens n’y sont pas, bien essayé.'),
      h('div.grid', {}, ...drawings.map((d) => h('button.choice', { onclick: () => vote({ b: d.key }) }, picture(d.entry.o, 320), h('span', {}, d.prompt)))),
      h('button.quiet', { onclick: () => vote({ b: null }) }, 'Je ne choisis pas')),
  };
}

function votewait() {
  const people = h('ul.people');
  const actions = h('div.stack');
  return {
    el: h('main.play', {}, h('h2', {}, 'Le jury délibère'), h('section.card', {}, people), actions),
    update() {
      swap(people, app.game.order.map((pid) => h(app.votes.has(pid) ? 'li.done' : 'li', {}, face(pid), h('span', {}, who(pid).name),
        h('small', {}, app.votes.has(pid) ? 'a voté' : online(pid) ? 'hésite…' : 'écran éteint'))));
      swap(actions, isChief() && h('button', { onclick: () => moveReveal({ ...revealAt(), p: 'e' }) }, 'Voir les résultats sans attendre'));
    },
  };
}

// ---- Fin --------------------------------------------------------------------------------

function keepsakes(game, entries) {
  const files = new Map();
  const make = (a) => { if (!files.has(a)) files.set(a, albumFile(game, entries, a)); return files.get(a); };
  const all = game.order.map((_, a) => a).filter((a) => G.pages(game, entries, a).length);
  const busy = async (button, list) => {
    button.disabled = true;
    try { await saveFiles(await Promise.all(list.map(make))); } catch { toast('L’enregistrement n’a pas marché. Essaie album par album.'); }
    button.disabled = false;
  };
  // Préparées d'avance : le menu de partage doit s'ouvrir dans la foulée de l'appui.
  const box = h('div.stack', {},
    h('button', { onclick: (e) => busy(e.currentTarget, all) }, 'Enregistrer tous les albums'),
    h('div.chips', {}, ...all.map((a) => h('button.mini', { onclick: (e) => busy(e.currentTarget, [a]) }, `${game.players[game.order[a]].av ?? ''} ${game.players[game.order[a]].name}`))));
  box.prepare = async () => { for (const a of all) { await make(a); await new Promise((r) => setTimeout(r, 60)); } };
  return box;
}

function end() {
  const title = h('h2.bigtitle');
  const prizes = h('section.card.prizes');
  const ranking = h('ol.ranking');
  const podium = h('div.podium');
  const actions = h('div.stack');
  const box = app.tv ? null : keepsakes(app.game, app.entries);
  if (box) setTimeout(box.prepare, 800);
  const drawings = new Map(G.allDrawings(app.game, app.entries).map((d) => [d.key, d]));
  let signature = '';
  return {
    el: h('main.end', {}, title, prizes,
      h('section.card.standing', {}, h('h2', {}, 'Classement'), podium, ranking),
      box && h('section.card', {}, h('h2', {}, 'Souvenirs'), h('p.hint', {}, 'Chaque album devient une image à garder. Enregistre-les : la copie dans « Souvenirs », sur l’accueil, peut être effacée par le téléphone au bout de quelques jours.'), box),
      actions),
    update() {
      const now = JSON.stringify([...app.votes]);
      if (now !== signature) {
        signature = now;
        const r = G.results(app.game, app.entries, app.votes);
        title.textContent = r.winners.length > 1 ? 'Les plus beaux dessins\u00a0!' : 'Le plus beau dessin\u00a0!';
        prizes.dataset.count = String(Math.min(4, r.winners.length));
        swap(prizes, !r.winners.length && h('p.hint', {}, 'Personne n’a voté. L’art est mort.'),
          ...r.winners.slice(0, 4).map((key) => {
            const d = drawings.get(key);
            return h('div.prize', {}, picture(d.entry.o, 640), tag(d.by), h('p.hint', {}, d.prompt));
          }));
        const medals = ['🥇', '🥈', '🥉'];
        const scores = [...new Set(r.ranking.map((x) => x.points))];
        const top = r.ranking.filter((x) => x.points).slice(0, 3);
        swap(podium, [1, 0, 2].filter((i) => top[i]).map((i) => {
          const place = scores.indexOf(top[i].points);
          return h(`div.place.p${place + 1}`, {}, face(top[i].pid), h('strong', {}, who(top[i].pid).name), h('span.block', {}, String(place + 1)));
        }));
        swap(ranking, r.ranking.map(({ pid, points }) => h('li', {}, h('b', {}, (points && medals[scores.indexOf(points)]) || '·'), tag(pid), h('small', {}, plural(points, 'vote')))));
      }
      swap(actions, !app.tv && (isChief()
        ? h('button.primary', { onclick: backToLobby }, 'Rejouer')
        : playing() && h('p.hint', {}, `${who(chief()).name} peut relancer une partie.`)));
    },
  };
}

export const SCREENS = { home, lobby, task, wait, watch, tvplay, reveal, vote: ballot, votewait, end };
