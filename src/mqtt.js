// Client MQTT 5 minimal sur WebSocket (repris de Ski7Laux) : publier et s'abonner, en QoS 0.
// MQTT 5 pour une raison précise : lui seul donne une date de péremption (`expiry`) aux
// messages conservés par le relais. Rien de la soirée n'y reste.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function varint(n) {
  const out = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 128;
    out.push(byte);
  } while (n > 0);
  return out;
}

export function readVarint(bytes, at) {
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    if (at + i >= bytes.length) return null;
    value += (bytes[at + i] & 127) * 128 ** i;
    if (!(bytes[at + i] & 128)) return [value, i + 1];
  }
  throw new Error('longueur MQTT invalide');
}

const text = (value) => {
  const bytes = encoder.encode(value);
  return [bytes.length >> 8, bytes.length & 255, ...bytes];
};

function packet(header, head, payload = []) {
  const size = varint(head.length + payload.length);
  const out = new Uint8Array(1 + size.length + head.length + payload.length);
  out[0] = header;
  out.set(size, 1);
  out.set(head, 1 + size.length);
  out.set(payload, 1 + size.length + head.length);
  return out;
}

export const connectPacket = (clientId, keepAlive) => packet(0x10, [
  ...text('MQTT'), 5, 0x02 /* session neuve */, keepAlive >> 8, keepAlive & 255, 0, ...text(clientId),
]);

export const subscribePacket = (topic) => packet(0x82, [0, 1, 0, ...text(topic), 0]);

export function publishPacket(topic, payload, { retain = false, expiry = 0 } = {}) {
  const props = expiry
    ? [2, (expiry >>> 24) & 255, (expiry >>> 16) & 255, (expiry >>> 8) & 255, expiry & 255]
    : [];
  return packet(0x30 | (retain ? 1 : 0), [...text(topic), ...varint(props.length), ...props], payload);
}

/** Découpe le tampon en paquets complets ; renvoie aussi le reste non consommé. */
export function splitPackets(buffer) {
  const packets = [];
  let at = 0;
  while (at + 1 < buffer.length) {
    const size = readVarint(buffer, at + 1);
    if (!size) break;
    const start = at + 1 + size[1];
    if (start + size[0] > buffer.length) break;
    packets.push({ type: buffer[at] >> 4, flags: buffer[at] & 15, body: buffer.subarray(start, start + size[0]) });
    at = start + size[0];
  }
  return { packets, rest: buffer.slice(at) };
}

export function parsePublish({ flags, body }) {
  const size = (body[0] << 8) | body[1];
  const topic = decoder.decode(body.subarray(2, 2 + size));
  let at = 2 + size + ((flags >> 1) & 3 ? 2 : 0);
  const props = readVarint(body, at);
  at += props[0] + props[1];
  return { topic, payload: body.slice(at), retained: Boolean(flags & 1) };
}

const KEEP_ALIVE_S = 45;
const PING_MS = 15000;
const SILENCE_MS = 35000;

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');

export class MqttLink {
  constructor(url, { onState, onMessage }) {
    Object.assign(this, { url, onState, onMessage });
    this.topics = new Set();
    this.connected = false;
    this.closed = false;
    this.attempts = 0;
    this.lastRx = 0;
    this._open();
    this.ping = setInterval(() => this._pulse(), PING_MS);
  }

  _open() {
    clearTimeout(this.retry);
    clearTimeout(this.deadline);
    if (this.closed) return;
    const socket = new WebSocket(this.url, 'mqtt');
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    let buffer = new Uint8Array(0);
    this.deadline = setTimeout(() => this._drop(socket), 10000);

    socket.onopen = () => socket.send(connectPacket(`grb${randomId()}`, KEEP_ALIVE_S));
    socket.onmessage = ({ data }) => {
      if (socket !== this.socket) return;
      this.lastRx = Date.now();
      const chunk = new Uint8Array(data);
      let joined = chunk;
      if (buffer.length) {
        joined = new Uint8Array(buffer.length + chunk.length);
        joined.set(buffer);
        joined.set(chunk, buffer.length);
      }
      let packets;
      try {
        ({ packets, rest: buffer } = splitPackets(joined));
      } catch { this._drop(socket); return; }
      for (const p of packets) {
        if (p.type === 2) {
          if (p.body[1] !== 0) { this._drop(socket); return; }
          clearTimeout(this.deadline);
          this.attempts = 0;
          for (const topic of this.topics) socket.send(subscribePacket(topic));
          this._setConnected(true);
        } else if (p.type === 3) {
          this.onMessage(parsePublish(p));
        } else if (p.type === 14) {
          this._drop(socket);
        }
      }
    };
    socket.onclose = () => this._drop(socket);
  }

  /** Abandonne une connexion sans attendre sa fermeture, qui peut traîner sur un réseau mort. */
  _drop(socket) {
    if (socket !== this.socket) return;
    this.socket = null;
    clearTimeout(this.deadline);
    try { socket.close(); } catch { /* déjà fermée */ }
    this._setConnected(false);
    if (this.closed) return;
    this.attempts += 1;
    this.retry = setTimeout(() => this._open(), Math.min(10000, 500 * 2 ** this.attempts));
  }

  _pulse() {
    if (!this.connected) return;
    if (Date.now() - this.lastRx > SILENCE_MS) { this._drop(this.socket); return; }
    this._raw(Uint8Array.of(0xc0, 0));
  }

  _raw(bytes) {
    if (!this.connected || !this.socket || this.socket.readyState !== 1) return false;
    this.socket.send(bytes);
    return true;
  }

  _setConnected(value) {
    if (this.connected === value) return;
    this.connected = value;
    this.onState(this);
  }

  /** Au retour au premier plan : une connexion morte pendant la veille a l'air ouverte. */
  wake() {
    if (this.closed) return;
    if (!this.connected) { this.attempts = 0; if (!this.socket) this._open(); return; }
    const asked = Date.now();
    const { socket } = this;
    this._raw(Uint8Array.of(0xc0, 0));
    setTimeout(() => { if (this.lastRx < asked) { this.attempts = 0; this._drop(socket); } }, 3000);
  }

  subscribe(topic) {
    this.topics.add(topic);
    this._raw(subscribePacket(topic));
  }

  publish(topic, payload, options) { return this._raw(publishPacket(topic, payload, options)); }

  close() {
    this.closed = true;
    clearInterval(this.ping);
    clearTimeout(this.retry);
    this._raw(Uint8Array.of(0xe0, 0));
    if (this.socket) this._drop(this.socket);
  }
}
