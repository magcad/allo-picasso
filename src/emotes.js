// Les émoticônes qu'on s'envoie en attendant : elles volent d'une tête à l'autre, puis disparaissent.

import { h } from './ui.js';

export const EMOTES = ['👏', '😂', '😍', '🦆', '🎉', '💋'];

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** `from` et `to` : les têtes de l'auteur et du destinataire sur cet écran. */
export function fly(index, from, to) {
  if (document.hidden || !to || document.querySelectorAll('.emote').length > 12) return;
  const b = to.getBoundingClientRect();
  const el = h('span.emote', { style: `left:${b.left + b.width / 2}px;top:${b.top + b.height / 2}px;font-size:${b.width}px` },
    h(`i.e${index}`, {}, EMOTES[index]));
  document.body.append(el);
  if (from && !calm()) {
    const a = from.getBoundingClientRect();
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    el.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(.3)` },
      { transform: `translate(${dx / 2}px, ${dy / 2 - b.width * 1.6}px) scale(1.5)` },
      { transform: 'none' },
    ], { duration: 750, easing: 'ease-in-out' });
  }
  setTimeout(() => el.remove(), 2400);
}

/** En grand, chez celui qui la reçoit. */
export function receiveBig(index, name) {
  document.querySelector('.emote-big')?.remove();
  const el = h('div.emote-big', { role: 'status' }, h(`i.e${index}`, {}, EMOTES[index]), h('p', {}, name));
  document.body.append(el);
  navigator.vibrate?.(40);
  setTimeout(() => el.remove(), 2200);
}
