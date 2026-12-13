/** Small helpers to draw the screens: safe text, and `patch`, which changes only what differs so focus moves can glide in CSS. */

const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** A text from a team file or anywhere else, made safe to put in markup. */
export const esc = (s: string | number): string => String(s).replace(/[&<>"']/g, (ch) => ENT[ch]!);

/** Class names, the false ones left out. */
export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(' ');

function same(a: Node, b: Node): boolean {
  return a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a as Element).id === (b as Element).id && (a as HTMLElement).dataset?.k === (b as HTMLElement).dataset?.k;
}

function morph(have: Node, want: Node): void {
  if (have.nodeType !== Node.ELEMENT_NODE) {
    if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue;
    return;
  }
  const a = have as Element;
  const b = want as Element;
  for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  morphChildren(a, b);
}

function morphChildren(a: Node, b: Node): void {
  const want = [...b.childNodes];
  for (let i = 0; i < want.length; i++) {
    const w = want[i]!;
    const h = a.childNodes[i];
    if (!h) a.appendChild(w);
    else if (same(h, w)) morph(h, w);
    else a.replaceChild(w, h);
  }
  while (a.childNodes.length > want.length) a.removeChild(a.lastChild!);
}

/** Makes the children of `root` look like `html`. Elements that stay keep their identity, so CSS transitions run. `data-k` forces a fresh one. */
export function patch(root: Element, html: string): void {
  const next = document.createElement('template');
  next.innerHTML = html;
  morphChildren(root, next.content);
}
