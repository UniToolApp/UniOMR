/** Where floating UI (lists, calendars, tooltips) is mounted: inside the open
 * modal <dialog> that contains ``el`` (modal dialogs live in the browser's
 * top layer, above anything in <body>), else <body>. */
export function portalHost(el: Element | null | undefined): HTMLElement {
  const d = el?.closest("dialog[open]") as HTMLElement | null;
  return d ?? document.body;
}
