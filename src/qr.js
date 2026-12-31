// QR code, version 4 (33 × 33), correction M : 62 octets, largement de quoi porter le lien.

const SIZE = 33;
const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i += 1) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function ecc(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i += 1) {
    const next = Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const f = rest[i];
    if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); });
  }
  return rest.slice(data.length);
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Matrice de booléens, ou `null` si le texte est trop long. */
export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 62) return null;
  let bits = `0100${bytes.length.toString(2).padStart(8, '0')}${Array.from(bytes, (b) => b.toString(2).padStart(8, '0')).join('')}0000`;
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').slice(0, 512);
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < 64; i += 1) data.push(i % 2 ? 17 : 236);
  const blocks = [data.slice(0, 32), data.slice(32)];
  const checks = blocks.map((b) => ecc(b, 18));
  const stream = [];
  for (let i = 0; i < 32; i += 1) stream.push(blocks[0][i], blocks[1][i]);
  for (let i = 0; i < 18; i += 1) stream.push(checks[0][i], checks[1][i]);

  const base = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r += 1) for (let c = -1; c <= 7; c += 1) {
      if (base[r0 + r]?.[c0 + c] === undefined) continue;
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      base[r0 + r][c0 + c] = ring !== 2 && ring !== 4;
    }
  };
  finder(0, 0); finder(0, SIZE - 7); finder(SIZE - 7, 0);
  for (let r = -2; r <= 2; r += 1) for (let c = -2; c <= 2; c += 1) base[26 + r][26 + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1;
  for (let i = 8; i < SIZE - 8; i += 1) { base[6][i] = i % 2 === 0; base[i][6] = i % 2 === 0; }
  const formats = [];
  for (let i = 0; i < 15; i += 1) {
    const a = i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i];
    const b = i < 8 ? [8, SIZE - 1 - i] : [SIZE - 15 + i, 8];
    formats.push([a, b]);
    base[a[0]][a[1]] = false; base[b[0]][b[1]] = false;
  }
  base[SIZE - 8][8] = true;

  const free = [];
  for (let col = SIZE - 1, up = true; col > 0; col -= 2, up = !up) {
    if (col === 6) col -= 1;
    for (let i = 0; i < SIZE; i += 1) {
      const row = up ? SIZE - 1 - i : i;
      for (const c of [col, col - 1]) if (base[row][c] === null) free.push([row, c]);
    }
  }
  const build = (mask) => {
    const grid = base.map((r) => [...r]);
    free.forEach(([r, c], i) => { grid[r][c] = Boolean(((stream[i >> 3] ?? 0) >> (7 - (i & 7))) & 1) !== MASKS[mask](r, c); });
    let rest = mask << 10; // correction M : 00
    for (let i = 14; i >= 10; i -= 1) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10);
    const format = ((mask << 10) | rest) ^ 0x5412;
    formats.forEach(([a, b], i) => { const v = Boolean((format >> i) & 1); grid[a[0]][a[1]] = v; grid[b[0]][b[1]] = v; });
    return grid;
  };
  const penalty = (g) => {
    let score = 0;
    for (let r = 0; r < SIZE; r += 1) for (const get of [(i) => g[r][i], (i) => g[i][r]]) {
      let run = 1;
      for (let i = 1; i <= SIZE; i += 1) {
        if (i < SIZE && get(i) === get(i - 1)) run += 1; else { if (run >= 5) score += run - 2; run = 1; }
      }
    }
    for (let r = 1; r < SIZE; r += 1) for (let c = 1; c < SIZE; c += 1) {
      if (g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) score += 3;
    }
    return score;
  };
  return MASKS.map((_, i) => build(i)).sort((a, b) => penalty(a) - penalty(b))[0];
}

export function qrImage(text) {
  const grid = qr(text);
  if (!grid) return null;
  const scale = 12;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (SIZE + 8) * scale;
  canvas.className = 'qr';
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#10231c';
  grid.forEach((row, r) => row.forEach((on, c) => { if (on) ctx.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale); }));
  return canvas;
}
