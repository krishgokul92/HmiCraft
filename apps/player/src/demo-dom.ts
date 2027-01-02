/** Small helpers for the elements of a client demo (07 § 7.25). Each belongs to one document. */

export function make<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls !== '') e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * After a click the keys belong to the prototype again; after Enter they stay on the button. `press`
 * hears whether it was a key: if it takes the button away, something else has to get the focus.
 */
export function pressButton(
  doc: Document,
  cls: string,
  text: string,
  press: (byKey: boolean) => void,
): HTMLButtonElement {
  const b = make(doc, 'button', cls, text);
  b.type = 'button';
  b.addEventListener('click', (e) => {
    if (e.detail > 0) b.blur();
    press(e.detail === 0);
  });
  return b;
}

/** True if the event comes from a field in which text is typed. */
export function typing(e: Event): boolean {
  const from = e.composedPath()[0] as Partial<HTMLInputElement> | undefined;
  return from?.tagName === 'TEXTAREA' || (from?.tagName === 'INPUT' && from.type !== 'range');
}

/** A style sheet for a shadow root: it belongs to the window of `doc`. */
export function useSheet(shadow: ShadowRoot, doc: Document, css: string): void {
  const Sheet = doc.defaultView?.CSSStyleSheet;
  if (Sheet === undefined || !('replaceSync' in Sheet.prototype)) return;
  const sheet = new Sheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];
}
