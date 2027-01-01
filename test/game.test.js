import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { VERSION } from '../src/version.js';
import { IDEAS, PREDICTIONS, ideasFor } from '../src/ideas.js';
import * as G from '../src/game.js';
import { connectPacket, publishPacket, splitPackets, parsePublish } from '../src/mqtt.js';
import { derive, seal, unseal, newCode, parseCode } from '../src/room.js';

const make = (n, rounds = n) => {
  const order = Array.from({ length: n }, (_, i) => `p${i}`);
  return { id: 'test', n: 1, order, rounds, pace: 'normal', players: Object.fromEntries(order.map((p) => [p, { name: p }])) };
};
const T = (v) => ({ k: 't', v });
const D = { k: 'd', o: [[1, 1, 0, 0]] };

test('chacun a une feuille différente à chaque tour, et jamais deux fois le même album', () => {
  for (let n = 3; n <= 20; n += 1) {
    const g = make(n);
    for (let s = 0; s < n; s += 1) {
      assert.equal(new Set(g.order.map((p) => G.albumFor(g, p, s))).size, n);
      for (const p of g.order) assert.equal(G.holder(g, G.albumFor(g, p, s), s), p);
    }
    for (const p of g.order) assert.equal(new Set(g.order.map((_, s) => G.albumFor(g, p, s))).size, n);
    g.order.forEach((p, a) => assert.equal(G.albumFor(g, p, 0), a));
  }
});

test('le tour avance quand tout le monde a rendu', () => {
  const g = make(3); const e = new Map();
  assert.equal(G.currentStep(g, e), 0);
  e.set('0-0', T('a')); e.set('1-0', T('b'));
  assert.deepEqual(G.missing(g, e, 0), ['p2']);
  e.set('2-0', { k: 'x' });
  assert.equal(G.currentStep(g, e), 1);
});

test('une feuille rouverte retient la table, sauf si le tour suivant a commencé', () => {
  const g = make(3); const e = new Map([['0-0', T('a')], ['1-0', { ...T('b'), e: 1 }], ['2-0', T('c')]]);
  assert.deepEqual(G.missing(g, e, 0), ['p1']);
  assert.equal(G.currentStep(g, e), 0);
  e.set('0-1', D);
  assert.equal(G.currentStep(g, e), 1);
  assert.deepEqual(G.cleanEntry({ ...T('b'), e: 1 }), { ...T('b'), e: 1 });
  assert.deepEqual(G.cleanEntry(T('b')), T('b'));
});

test('index.html charge tous les modules dans la version annoncée', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const file of readdirSync(new URL('../src', import.meta.url))) assert.ok(html.includes(`"./src/${file}?v=${VERSION}"`), file);
  assert.ok(html.includes(`app.css?v=${VERSION}`));
});

test('mur : même ordre partout, place bornée, un tour à la fois, rien de mal formé', () => {
  const line = (t, n = 2) => [t, 1, ...Array.from({ length: n * 2 }, (_, i) => i)];
  let a = G.editWall(null, 1, (o) => [...o, line(50)]);
  a = G.editWall(a, 1, (o) => [...o, line(10)]); // horloge qui recule
  assert.deepEqual(a.o.map((op) => op[0]), [50, 51]);
  const b = { s: 1, o: [line(50), line(70)] };
  const keys = (w) => G.wallStrokes(w, 1).map((x) => x.key);
  assert.deepEqual(keys(new Map([['a', a], ['b', b]])), ['a:50', 'b:50', 'a:51', 'b:70']);
  assert.deepEqual(keys(new Map([['b', b], ['a', a]])), keys(new Map([['a', a], ['b', b]])));
  assert.deepEqual(keys(new Map([['a', { ...a, s: 0 }]])), []);
  assert.deepEqual(G.editWall(a, 2, (o) => [...o, line(99)]).o.length, 1);
  assert.deepEqual(G.editWall(a, 1, (o) => o.slice(0, -1)).o.map((op) => op[0]), [50]);
  assert.deepEqual(G.editWall(a, 1, () => []).o, []);
  let full = null;
  for (let t = 1; t < 60; t += 1) full = G.editWall(full, 0, (o) => [...o, line(t, 200)]);
  assert.ok(JSON.stringify(full).length < 20000);
  assert.equal(full.o[full.o.length - 1][0], 59);
  assert.ok(G.cleanWall(full) && G.cleanWall({ s: 0, o: [] }));
  for (const bad of [null, {}, { s: 0 }, { s: 0, o: [[1, 1, 2]] }, { s: 0, o: [[1, 9, 2, 3]] }, { s: 0, o: [[1, 1, 'x', 3]] }, { s: 0, o: [line(1, 9000)] }]) assert.equal(G.cleanWall(bad), null);
});

test('prophéties : chacun est prédit une fois, par un autre, et ne dessine pas son propre sort', () => {
  for (let n = 3; n <= 16; n += 1) {
    const g = { ...make(n), mode: 'propheties' };
    const fates = g.order.map((_, a) => G.fated(g, a));
    assert.equal(new Set(fates).size, n);
    fates.forEach((pid, a) => { assert.notEqual(pid, g.order[a]); assert.notEqual(pid, G.holder(g, a, 1)); });
    const ideas = g.order.flatMap((pid) => ideasFor(g, pid, 'ABC234'));
    assert.equal(new Set(ideas).size, ideas.length);
    assert.ok(ideas.every((i) => PREDICTIONS.includes(i) && i.length < 100));
  }
  assert.equal(G.prophecyYear(new Date(2026, 11, 31)), 2027);
  assert.equal(G.prophecyYear(new Date(2027, 0, 1)), 2027);
  assert.deepEqual(['Inès', 'Élodie', 'Zoé'].map(G.de), ['d’Inès', 'd’Élodie', 'de Zoé']);
});

test('prophéties : l’oracle clôt l’album avec la dernière phrase ; rien ne change en classique', () => {
  const e = new Map();
  for (let a = 0; a < 4; a += 1) { e.set(`${a}-0`, T('départ')); e.set(`${a}-1`, D); e.set(`${a}-2`, T(`fin ${a}`)); e.set(`${a}-3`, D); }
  const g = { ...make(4), mode: 'propheties' };
  const list = G.acts(g, e, 2);
  assert.equal(list.length, 5);
  assert.equal(list[4].entry.v, 'fin 2');
  assert.ok(list[4].drawing);
  assert.equal(G.acts(make(4), e, 2).length, 4);
  let at = { p: 'a', a: 0, s: 1 }; let count = 0;
  while (at.p === 'a') { at = G.nextReveal(g, e, at); count += 1; }
  assert.equal(count, 20);
  assert.equal(G.acts(g, new Map([['0-0', { k: 'x' }]]), 0).length, 0);
});

test('personne ne reçoit une idée proposée à un autre, ni déjà vue aux parties précédentes', () => {
  assert.equal(new Set(IDEAS).size, IDEAS.length);
  assert.ok(IDEAS.length >= 240 && IDEAS.every((i) => i.length <= G.MAX_TEXT));
  for (let n = 3; n <= 16; n += 1) {
    const seen = [];
    for (let k = 0; k < 5; k += 1) {
      const g = { ...make(n), n: 1 + 2 * k };
      for (const pid of g.order) {
        const mine = ideasFor(g, pid, 'ABC234');
        assert.ok(mine.length >= 3, `${n} joueurs : ${mine.length} idées`);
        assert.deepEqual(mine, ideasFor(g, pid, 'ABC234'));
        seen.push(...mine);
      }
    }
    assert.equal(new Set(seen).size, seen.length);
  }
  assert.notDeepEqual(ideasFor(make(4), 'p0', 'ABC234'), ideasFor(make(4), 'p0', 'ABC235'));
});

test('après un tour sauté, on repart de la dernière vraie feuille', () => {
  const e = new Map([['0-0', T('a')], ['0-1', { k: 'x' }]]);
  assert.equal(G.assignment(e, 0, 1).task, 'draw');
  assert.equal(G.assignment(e, 0, 2).task, 'draw');
  e.set('0-2', D);
  assert.equal(G.assignment(e, 0, 3).task, 'tell');
  assert.equal(G.assignment(new Map([['0-0', { k: 'x' }]]), 0, 1).task, 'first');
});

test('la révélation parcourt tout puis passe au vote, même avec un album vide', () => {
  const g = make(3); const e = new Map();
  for (let a = 0; a < 3; a += 1) for (let s = 0; s < 3; s += 1) e.set(`${a}-${s}`, a === 1 ? { k: 'x' } : s === 1 ? D : T('z'));
  let at = { p: 'a', a: 0, s: 1 }; let count = 0;
  while (at.p === 'a') { at = G.nextReveal(g, e, at); count += 1; assert.ok(count < 50); }
  assert.equal(count, 7);
});

test('votes : pas pour soi, ex æquo gardés', () => {
  const g = make(3); const e = new Map();
  for (let a = 0; a < 3; a += 1) { e.set(`${a}-0`, T('z')); e.set(`${a}-1`, D); e.set(`${a}-2`, T('y')); }
  const by = (a) => G.holder(g, a, 1);
  const votes = new Map([[by(0), { b: '0-1' }], [by(1), { b: '0-1' }], [by(2), { b: '1-1' }]]);
  const r = G.results(g, e, votes);
  assert.equal(r.best, 1);
  assert.deepEqual(r.winners, ['0-1', '1-1']);
});

test('les messages mal formés sont écartés', () => {
  assert.equal(G.cleanEntry({ k: 'd', o: [['a', 1, 2, 3]] }), null);
  assert.equal(G.cleanEntry({ k: 't', v: '  ' }), null);
  assert.equal(G.cleanGame({ id: '../x', n: 1 }), null);
  assert.ok(G.cleanGame(make(4)));
});

test('MQTT : un gros message fait l’aller-retour', () => {
  const body = new Uint8Array(70000).fill(7);
  const { packets, rest } = splitPackets(publishPacket('a/b', body, { retain: true, expiry: 60 }));
  assert.equal(rest.length, 0);
  const m = parsePublish(packets[0]);
  assert.equal(m.topic, 'a/b'); assert.equal(m.payload.length, 70000); assert.equal(m.retained, true);
  assert.equal(connectPacket('x', 45)[0], 0x10);
});

test('chiffrement lié au nom du registre', async () => {
  const code = newCode();
  assert.equal(parseCode(`${code.slice(0, 3)} ${code.slice(3).toLowerCase()}`), code);
  const { key } = await derive(code);
  const bytes = await seal(key, 'm/g', { a: 'é' });
  assert.deepEqual(await unseal(key, 'm/g', bytes), { a: 'é' });
  await assert.rejects(unseal(key, 'm/h', bytes));
});
