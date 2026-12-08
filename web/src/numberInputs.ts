// Browsers change the value of a focused <input type="number"> when the mouse
// wheel or trackpad scrolls over it. On money and day fields that silently
// changes figures (a salary or LOP value) while the user only meant to scroll
// the page. One listener for the whole app: when a scroll starts over the
// focused number field, take focus off it, so the value stays as typed and the
// page scrolls normally.

type FocusTarget = { tagName?: string; type?: string; blur?: () => void } | null;

/** True when a wheel event over `target` would change the value of the focused number field. */
export function wheelWouldChangeNumber(target: EventTarget | null, active: FocusTarget): boolean {
  if (!active || active.tagName !== 'INPUT' || active.type !== 'number') return false;
  // Only the focused field reacts to the wheel; scrolling elsewhere is harmless.
  return target === active || (typeof Node !== 'undefined' && target instanceof Node && (active as unknown as Node).contains?.(target) === true);
}

let installed = false;

export function preventWheelOnNumberInputs(doc: Document = document) {
  if (installed) return;
  installed = true;
  // Capture phase so it runs before anything else sees the event; passive so page scrolling is never delayed.
  doc.addEventListener('wheel', event => {
    const active = doc.activeElement as (HTMLElement & { type?: string }) | null;
    if (wheelWouldChangeNumber(event.target, active)) active?.blur();
  }, { capture: true, passive: true });
}
