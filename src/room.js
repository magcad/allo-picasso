// Salon : l'état partagé de la partie, sans serveur à nous.
//
// Chaque message est un « registre » que son auteur seul écrit, conservé par deux relais MQTT
// publics. L'état du jeu se DÉDUIT de l'ensemble des registres : aucun téléphone n'est maître,
// et celui qui se rallume ou recharge la page retrouve tout.
//
// Les relais étant publics, tout est chiffré avec une clé tirée du code du salon, qui ne part
// jamais sur le réseau.

import { MqttLink } from './mqtt.js';

export const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const EXPIRY_S = 12 * 3600;

// Sans 0/O, 1/I/L : un code se dicte à table.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 6;

export function newCode() {
  let out = '';
  while (out.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < 248 && out.length < CODE_LENGTH) out += ALPHABET[byte % 31];
    }
  }
  return out;
}

export function parseCode(value) {
  const code = String(value ?? '').toUpperCase().replace(/[\s-]/g, '');
  return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export const formatCode = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

const utf8 = (value) => new TextEncoder().encode(value);
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function derive(code) {
  const base = await crypto.subtle.importKey('raw', utf8(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: utf8('gribouille/salon/1'), iterations: 200000 }, base, 512,
  ));
  return {
    key: await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
    channel: `grb/1/${hex(bits.slice(32, 48))}`,
  };
}

/** Le nom du registre est authentifié avec le contenu : rien ne se rejoue sous un autre nom. */
export async function seal(key, path, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(path) }, key, utf8(JSON.stringify(value)),
  ));
  const out = new Uint8Array(12 + data.length);
  out.set(iv);
  out.set(data, 12);
  return out;
}

export async function unseal(key, path, bytes) {
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: utf8(path) }, key, bytes.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(clear));
}

const randomId = () => hex(crypto.getRandomValues(new Uint8Array(6)));

export class Room {
  /** `onData(scope, name, value, retained)` pour chaque registre ; `onState()` pour la connexion. */
  constructor(code, { onData, onState, onCast = () => {}, brokers = BROKERS }) {
    Object.assign(this, { code, onData, onState, onCast, brokers });
    this.id = randomId();
    this.links = [];
    this.scopes = new Set(['m']);
    this.outbox = new Map(); // chemin → { bytes, at, acked } : nos propres écritures
    this.store = new Map(); // chemin → { t, iv, bytes } : dernière version connue de chaque registre
    this.relayed = new Map(); // chemin → heure du dernier passage sur le réseau
    this.heard = []; // derniers messages éphémères, qui arrivent par deux relais
    this.closed = false;
  }

  get connected() { return this.links.some((l) => l.connected); }

  async open() {
    Object.assign(this, await derive(this.code));
    if (this.closed) return;
    this.links = this.brokers.map((url) => {
      const link = new MqttLink(url, {
        onState: (l) => {
          if (l.connected) {
            for (const [path, item] of this.outbox) this._send(l, path, item.bytes);
            setTimeout(() => this.ask(), 1200);
          }
          this.onState();
        },
        onMessage: (m) => this._receive(m),
      });
      for (const scope of [...this.scopes, 'q', 'z']) link.subscribe(`${this.channel}/${scope}/+`);
      return link;
    });
    this.timer = setInterval(() => this._resend(), 2500);
    this.wake = () => {
      if (document.hidden) return;
      this.links.forEach((l) => l.wake());
      this.ask();
    };
    if (globalThis.document) {
      document.addEventListener('visibilitychange', this.wake);
      window.addEventListener('online', this.wake);
    }
  }

  follow(scope) {
    if (this.scopes.has(scope)) return;
    this.scopes.add(scope);
    this.links.forEach((l) => l.subscribe(`${this.channel}/${scope}/+`));
    setTimeout(() => this.ask(), 1200);
  }

  async put(scope, name, value) {
    const path = `${scope}/${name}`;
    // Horodatage strictement croissant : une vieille version relayée n'écrase jamais une neuve.
    const t = Math.max(Date.now(), (this.store.get(path)?.t ?? 0) + 1);
    const slot = { t, iv: '', bytes: null };
    this.store.set(path, slot);
    const bytes = await seal(this.key, path, { t, v: value });
    if (this.store.get(path) !== slot) return; // remplacé pendant le chiffrement
    slot.bytes = bytes;
    slot.iv = hex(bytes.subarray(0, 12));
    this.outbox.set(path, { bytes, iv: slot.iv, at: Date.now(), acked: false });
    this.links.forEach((l) => this._send(l, path, bytes));
  }

  /** Demande aux autres téléphones ce qui nous manque. Un relais public peut ne rien conserver
   *  (EMQX, constaté le 31/12/2026) : l'état vit donc aussi chez les joueurs. */
  async ask() {
    if (this.closed || !this.connected || Date.now() - (this.asked ?? 0) < 1000) return;
    this.asked = Date.now();
    const have = {};
    for (const [path, item] of this.store) if (item.bytes) have[path] = item.t;
    const path = `q/${this.id}`;
    const bytes = await seal(this.key, path, { scopes: [...this.scopes], have });
    this.links.forEach((l) => l.publish(`${this.channel}/${path}`, bytes));
  }

  /** Message éphémère : ni conservé, ni redemandé. S'il se perd, tant pis. */
  async cast(value) {
    const path = `z/${this.id}`;
    const bytes = await seal(this.key, path, value);
    this.links.forEach((l) => l.publish(`${this.channel}/${path}`, bytes));
  }

  _answer({ scopes, have }) {
    if (!Array.isArray(scopes) || !have) return;
    const asked = Date.now();
    for (const [path, item] of this.store) {
      if (!item.bytes || !scopes.includes(path.slice(0, path.indexOf('/'))) || have[path] >= item.t) continue;
      // Délai au hasard : le premier qui répond dispense les autres.
      setTimeout(() => {
        if (this.closed || (this.relayed.get(path) ?? 0) >= asked) return;
        const latest = this.store.get(path);
        if (latest?.bytes) this.links.forEach((l) => l.publish(`${this.channel}/${path}`, latest.bytes));
      }, 50 + Math.random() * 900);
    }
  }

  _send(link, path, bytes) {
    link.publish(`${this.channel}/${path}`, bytes, { retain: true, expiry: EXPIRY_S });
  }

  // QoS 0 ne garantit rien : l'écho de notre propre message sert d'accusé de réception.
  _resend() {
    const now = Date.now();
    for (const [path, item] of this.outbox) {
      if (item.acked || now - item.at < 4000) continue;
      item.at = now;
      this.links.forEach((l) => this._send(l, path, item.bytes));
    }
  }

  async _receive({ topic, payload, retained }) {
    if (!topic.startsWith(`${this.channel}/`) || payload.length < 28) return;
    const path = topic.slice(this.channel.length + 1);
    const cut = path.indexOf('/');
    const scope = path.slice(0, cut);
    const iv = hex(payload.subarray(0, 12));
    if (!retained) this.relayed.set(path, Date.now());
    const mine = this.outbox.get(path);
    if (mine?.iv === iv) mine.acked = true;
    if (this.store.get(path)?.iv === iv) return; // second relais, ou écho
    let value;
    try { value = await unseal(this.key, path, payload); } catch { return; }
    if (this.closed || !value) return;
    if (scope === 'q') {
      // Deux relais, une seule question : on n'y répond qu'une fois.
      if (path !== `q/${this.id}` && this.lastQuestion !== iv) { this.lastQuestion = iv; this._answer(value); }
      return;
    }
    if (scope === 'z') {
      if (path === `z/${this.id}` || this.heard.includes(iv)) return;
      this.heard = [iv, ...this.heard].slice(0, 60);
      this.onCast(value);
      return;
    }
    if (!Number.isFinite(value.t) || (this.store.get(path)?.t ?? 0) >= value.t) return;
    this.store.set(path, { t: value.t, iv, bytes: payload });
    this.onData(scope, path.slice(cut + 1), value.v, retained);
  }

  /** Oublie une partie terminée. */
  forget(scope) {
    this.scopes.delete(scope);
    for (const map of [this.store, this.outbox, this.relayed]) {
      for (const path of map.keys()) if (path.startsWith(`${scope}/`)) map.delete(path);
    }
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    if (globalThis.document) {
      document.removeEventListener('visibilitychange', this.wake);
      window.removeEventListener('online', this.wake);
    }
    this.links.forEach((l) => l.close());
  }
}
