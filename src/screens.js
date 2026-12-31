// Les écrans. Chacun rend { el, update?, tick?, leave? } : `update` à chaque nouvelle du salon,
// `tick` quatre fois par seconde. Un écran n'est reconstruit que lorsqu'on en change, sans quoi
// un message reçu effacerait le dessin ou la phrase en cours.

import * as G from './game.js';
import {
  app, memory, AVATARS, setMe, online, isChief, chief, playing, enter, join, quit, startGame, backToLobby,
  submit, skip, revealAt, moveReveal, vote, step, startedAt, duration, late, takeSeat, newCode, parseCode,
  mySheet, canReopen, reopen,
} from './main.js';
import { formatCode } from './room.js';
import { h, swap, toast, clock, confetti } from './ui.js';
import { pad, picture, replay } from './draw.js';
import { IDEAS } from './ideas.js';
import { qrImage } from './qr.js';
import { albumFile, saveFiles, shelf } from './album.js';
import { VERSION } from './version.js';

const link = () => `${location.origin}${location.pathname}#${app.code}`;
const who = (pid) => app.game?.players?.[pid] ?? app.players.get(pid) ?? { name: '?', av: '🙂' };
const tag = (pid) => h('span.tag', {}, h('b', {}, who(pid).av), who(pid).name);
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const logo = () => h('h1.logo', {}, 'Gribouille');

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
  const face = h('button.face', { onclick: () => {
    setMe({ av: AVATARS[(AVATARS.indexOf(app.me.av) + 1) % AVATARS.length] });
    face.textContent = app.me.av;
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
      h('p.lead', {}, 'Une phrase, un dessin, une phrase, un dessin… et à la fin plus rien à voir.'),
      h('section.card', {},
        h('div.me', {}, face, name),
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
      if (navigator.share) await navigator.share({ title: 'Gribouille', url: link() });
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
    select.value = String(app.settings[key]);
    return select;
  };
  const controls = h('div.stack', {},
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
      swap(people, list.map(([pid, p]) => h(online(pid) ? 'li' : 'li.off', {}, h('b', {}, p.av), p.name,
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
  const { task: kind, from } = G.assignment(app.entries, G.albumFor(app.game, app.me.pid, s), s);
  const time = timer(s);
  const draftKey = `brouillon.${app.game.id}.${s}`;
  const before = mySheet(s); // présente si l'on modifie une feuille déjà validée
  let sent = false;
  const send = (entry) => { if (!sent) { sent = true; submit(s, entry); } };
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
    maxLength: G.MAX_TEXT, rows: 3, value: memory.get(draftKey) ?? before?.v ?? '', enterkeyhint: 'done',
    placeholder: kind === 'first' ? 'Une phrase à faire dessiner…' : 'Ce dessin montre…',
    'aria-label': kind === 'first' ? 'Ta phrase' : 'Ta description',
    oninput: () => memory.set(draftKey, field.value),
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); done(false); } },
  });
  const idea = () => IDEAS[Math.floor(Math.random() * IDEAS.length)];
  const done = (auto) => {
    const value = field.value.trim();
    if (value) send({ k: 't', v: value });
    else if (!auto) toast('Écris quelque chose d’abord.');
    else if (before?.v) send({ k: 't', v: before.v });
    else send(kind === 'first' ? { k: 't', v: idea() } : { k: 'x' });
  };
  return {
    el: h('main.play', {}, bar,
      h('p.order', {}, kind === 'first' ? 'Écris une phrase, la plus farfelue possible' : 'Que vois-tu sur ce dessin ?'),
      from && picture(from.o),
      field,
      kind === 'first' && h('button', { onclick: () => { field.value = idea(); memory.set(draftKey, field.value); } }, 'Donne-moi une idée'),
      h('button.primary', { onclick: () => done(false) }, 'J’ai fini')),
    tick() { if (time.left() <= 0) done(true); },
  };
}

function roster(s, el) {
  const waiting = G.missing(app.game, app.entries, s);
  swap(el, app.game.order.map((pid) => {
    const busy = waiting.includes(pid);
    const editing = busy && app.entries.get(G.keyOf(G.albumFor(app.game, pid, s), s))?.e;
    return h(busy ? 'li' : 'li.done', {}, h('b', {}, who(pid).av), who(pid).name,
      h('small', {}, !busy ? 'fini' : !online(pid) ? 'écran éteint' : editing ? 'modifie…' : 'en cours…'),
      busy && !app.tv && pid !== app.me.pid && late(pid, s) && h('button.mini', { onclick: () => skip(pid, s) }, editing ? 'Ne plus attendre' : 'Passer son tour'));
  }));
}

function wait(s) {
  const people = h('ul.people');
  const time = timer(s);
  const mine = mySheet(s);
  const edit = h('button', { onclick: () => reopen(s) }, mine?.k === 'd' ? 'Modifier mon dessin' : 'Modifier ma phrase');
  let painted = 0;
  return {
    el: h('main.play', {}, h('header.bar', {}, progress(s), time.el),
      h('h2', {}, 'C’est envoyé !'),
      mine?.k === 'd' ? picture(mine.o, 480) : mine?.k === 't' ? h('p.bubble', {}, mine.v) : h('p.lead', {}, 'Pas de feuille ce tour-ci, la suite arrive.'),
      edit,
      h('section.card', {}, h('h2', {}, 'On attend tout le monde'), people)),
    update() { roster(s, people); edit.hidden = !canReopen(s); },
    tick() { time.left(); edit.hidden = !canReopen(s); if (Date.now() - painted > 2000) { painted = Date.now(); roster(s, people); } },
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
  return {
    el: h('main.tvplay', {}, h('header.bar', {}, logo(), h('p.bigcode', {}, formatCode(app.code))), title, time, people),
    update() {
      const s = Math.min(step(), app.game.rounds - 1);
      title.textContent = s === 0 ? 'Chacun écrit sa phrase' : `Tour ${s + 1} sur ${app.game.rounds}`;
      roster(s, people);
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

function page({ entry, by }, animate) {
  return h(`article.page.${entry.k === 'd' ? 'drawn' : 'told'}`, {}, tag(by),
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
      const list = G.pages(app.game, app.entries, at.a);
      const owner = app.game.order[at.a];
      const visible = Math.min(at.s, list.length);
      if (at.a !== shown.a || visible < shown.s) { swap(feed); swap(trail); shown = { a: at.a, s: 0 }; }
      swap(title, `L’album de ${who(owner).name} `, h('small', {}, `${at.a + 1} sur ${app.game.order.length}`),
        // La phrase de départ reste sous les yeux : c'est tout le sel de la fin d'album.
        app.tv && visible > 1 && list[0].entry.k === 't' && h('span.origin', {}, `Au départ : « ${list[0].entry.v} »`));
      if (!list.length && !feed.childElementCount) feed.append(h('p.lead', {}, 'Album vide : personne n’a rendu sa feuille.'));
      for (; shown.s < visible; shown.s += 1) {
        const el = page(list[shown.s], shown.s === visible - 1);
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
      const label = !last ? 'Suite' : at.a + 1 < app.game.order.length ? 'Album suivant' : 'Passer aux votes';
      swap(controls, may
        ? h('div.row', {}, h('button', { onclick: back, 'aria-label': 'Revenir' }, '←'), h('button.primary', { onclick: forward }, label))
        : h('p.hint', {}, `${who(owner).name} fait défiler son album.`));
    },
  };
}

// ---- Votes ------------------------------------------------------------------------------

const PRIZES = [
  { key: 'b', result: 'beau', icon: '🎨', title: 'Le plus beau dessin' },
  { key: 'f', result: 'drole', icon: '😂', title: 'Le dessin le plus drôle' },
  { key: 'w', result: 'vrille', icon: '🌀', title: 'L’album le plus parti en vrille' },
];

function ballot() {
  const el = h('main.play');
  const choice = {};
  const drawings = G.allDrawings(app.game, app.entries).filter((d) => d.by !== app.me.pid)
    .map((d) => ({ ...d, thumb: picture(d.entry.o, 320) }));
  const albums = app.game.order.map((pid, a) => ({ pid, a, list: G.pages(app.game, app.entries, a) }))
    .filter(({ pid, list }) => pid !== app.me.pid && list.length > 1);
  const show = (i) => {
    if (i >= PRIZES.length) { vote(choice); return; }
    const prize = PRIZES[i];
    const pick = (value) => { choice[prize.key] = value; show(i + 1); };
    swap(el, h('header.bar', {}, h('span.progress', {}, `Vote ${i + 1} sur ${PRIZES.length}`)),
      h('h2', {}, `${prize.icon} ${prize.title}`),
      prize.key === 'w'
        ? h('div.stack', {}, ...albums.map(({ pid, a, list }) => {
          const told = list.filter((p) => p.entry.k === 't');
          return h('button.choice', { onclick: () => pick(a) }, tag(pid),
            h('span', {}, `« ${told[0]?.entry.v ?? '…'} »`), told.length > 1 && h('span', {}, `→ « ${told[told.length - 1].entry.v} »`));
        }))
        : h('div.grid', {}, ...drawings.map((d) => h('button.choice', { onclick: () => pick(d.key) }, d.thumb, h('span', {}, d.prompt)))),
      h('button.quiet', { onclick: () => pick(null) }, 'Je ne choisis pas'));
    scrollTo(0, 0);
  };
  show(0);
  return { el };
}

function votewait() {
  const people = h('ul.people');
  const actions = h('div.stack');
  return {
    el: h('main.play', {}, h('h2', {}, 'Le jury délibère'), h('section.card', {}, people), actions),
    update() {
      swap(people, app.game.order.map((pid) => h(app.votes.has(pid) ? 'li.done' : 'li', {}, h('b', {}, who(pid).av), who(pid).name,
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
  const prizes = h('div.prizes');
  const ranking = h('ol.ranking');
  const actions = h('div.stack');
  const box = app.tv ? null : keepsakes(app.game, app.entries);
  if (box) setTimeout(box.prepare, 800);
  const drawings = new Map(G.allDrawings(app.game, app.entries).map((d) => [d.key, d]));
  let signature = '';
  return {
    el: h('main.end', {}, h('h2.bigtitle', {}, 'Et les trophées vont à…'), prizes,
      h('section.card', {}, h('h2', {}, 'Classement'), ranking),
      box && h('section.card', {}, h('h2', {}, 'Souvenirs'), h('p.hint', {}, 'Chaque album devient une image à garder. Ils restent aussi dans « Souvenirs », sur l’accueil.'), box),
      actions),
    update() {
      const now = JSON.stringify([...app.votes]);
      if (now !== signature) {
        signature = now;
        const r = G.results(app.game, app.entries, app.votes);
        swap(prizes, PRIZES.map((prize) => {
          const { winners, votes } = r[prize.result];
          return h('section.card.prize', {}, h('h3', {}, `${prize.icon} ${prize.title}`),
            !winners.length && h('p.hint', {}, 'Personne n’a voté.'),
            ...winners.slice(0, 2).map((w) => {
              if (prize.key === 'w') {
                const told = G.pages(app.game, app.entries, w).filter((p) => p.entry.k === 't');
                return h('div', {}, tag(app.game.order[w]), h('p.bubble', {}, `« ${told[0]?.entry.v ?? '…'} » → « ${told[told.length - 1]?.entry.v ?? '…'} »`));
              }
              const d = drawings.get(w);
              return h('div', {}, tag(d.by), picture(d.entry.o, 480), h('p.hint', {}, d.prompt));
            }),
            winners.length > 0 && h('p.hint', {}, `${plural(votes, 'vote')}${winners.length > 1 ? ', ex æquo' : ''}`));
        }));
        const medals = ['🥇', '🥈', '🥉'];
        const scores = [...new Set(r.ranking.map((x) => x.points))];
        swap(ranking, r.ranking.map(({ pid, points }) => h('li', {}, h('b', {}, (points && medals[scores.indexOf(points)]) || '·'), tag(pid), h('small', {}, plural(points, 'vote')))));
      }
      swap(actions, !app.tv && (isChief()
        ? h('button.primary', { onclick: backToLobby }, 'Rejouer')
        : playing() && h('p.hint', {}, `${who(chief()).name} peut relancer une partie.`)));
    },
  };
}

export const SCREENS = { home, lobby, task, wait, watch, tvplay, reveal, vote: ballot, votewait, end };
