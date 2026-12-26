type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/**
 * Tiny element builder. `on*` props are listeners, `class`/`aria-*`/`data-*` etc. are attributes,
 * false/null/undefined are skipped. Strings become text nodes, so user text can never inject HTML.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) el.append(child);
  return el;
}
