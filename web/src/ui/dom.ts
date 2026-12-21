/** A small, escaping HTML builder and keyed patching, so polling never resets what a person is doing. */

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export class Html {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c]!);
}

type Part = Html | string | number | bigint | false | null | undefined | Part[];

function part(v: Part): string {
  if (v === false || v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(part).join("");
  if (v instanceof Html) return v.value;
  return esc(String(v));
}

/** Tagged template: interpolated values are escaped unless they are Html. */
export function html(strings: TemplateStringsArray, ...values: Part[]): Html {
  let out = strings[0] ?? "";
  values.forEach((v, i) => {
    out += part(v) + (strings[i + 1] ?? "");
  });
  return new Html(out);
}

/** Replaces `el`'s content only when the markup changed. */
export function patch(el: Element, markup: Html): void {
  const s = markup.value;
  if ((el as HTMLElement).dataset.html === s) return;
  (el as HTMLElement).dataset.html = s;
  el.innerHTML = s;
}

/** Reconciles `parent`'s children by `data-key`, replacing only rows whose markup changed. */
export function patchKeyed(parent: Element, items: { key: string; markup: Html }[]): void {
  const existing = new Map<string, Element>();
  for (const c of Array.from(parent.children)) {
    const k = (c as HTMLElement).dataset.key;
    if (k) existing.set(k, c);
    else c.remove();
  }
  let prev: Element | null = null;
  for (const { key, markup } of items) {
    let el = existing.get(key);
    if (!el || (el as HTMLElement).dataset.html !== markup.value) {
      const t = document.createElement("template");
      t.innerHTML = markup.value.trim();
      const fresh = t.content.firstElementChild!;
      (fresh as HTMLElement).dataset.key = key;
      (fresh as HTMLElement).dataset.html = markup.value;
      if (el) el.replaceWith(fresh);
      el = fresh;
    }
    existing.delete(key);
    const want: Element | null = prev ? prev.nextElementSibling : parent.firstElementChild;
    if (want !== el) parent.insertBefore(el, want);
    prev = el;
  }
  for (const el of existing.values()) el.remove();
}
