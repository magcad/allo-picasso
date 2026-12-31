// Petits outils d'affichage. Tout texte passe par des nœuds : rien n'est interprété en HTML.

/** h('button.primary', { onclick }, 'Texte', enfant) */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== 'style' && key !== 'list') el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

export const swap = (el, ...children) => el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));

let timer;
export function toast(message) {
  document.querySelector('.toast')?.remove();
  const el = h('div.toast', { role: 'status' }, message);
  document.body.append(el);
  clearTimeout(timer);
  timer = setTimeout(() => el.remove(), 3500);
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function confetti(ms = 6000, count = 140) {
  if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = h('canvas.confetti', { width: innerWidth, height: innerHeight });
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  const colors = ['#ffc914', '#ff3d7f', '#ffffff', '#4fe0d0', '#ff7b1c', '#8db4ff'];
  const bits = Array.from({ length: count }, (_, i) => ({
    x: Math.random() * innerWidth, y: -Math.random() * innerHeight, v: (ms > 4000 ? 90 : 420) + Math.random() * 160,
    a: Math.random() * 6, s: 6 + Math.random() * 8, c: colors[i % colors.length],
  }));
  const start = performance.now();
  let before = start;
  const frame = (now) => {
    const dt = Math.min(0.05, (now - before) / 1000);
    before = now;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const b of bits) {
      b.y += b.v * dt; b.a += dt * 4;
      if (b.y > innerHeight && now - start < ms - 2500 && ms > 4000) b.y = -20;
      ctx.save();
      ctx.translate(b.x + Math.sin(b.a) * 18, b.y);
      ctx.rotate(b.a);
      ctx.fillStyle = b.c;
      ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
      ctx.restore();
    }
    if (now - start < ms) requestAnimationFrame(frame); else canvas.remove();
  };
  requestAnimationFrame(frame);
}
