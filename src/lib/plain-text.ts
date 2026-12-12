/**
 * Text for Leaflet tooltips and pop-ups. Leaflet puts a string in with
 * innerHTML, so a rider or shop named "<img onerror=…>" would run code in the
 * admin's browser. It adds an element as it is, so hand it this instead:
 * whatever the name contains, it can only ever show as text.
 */
export function plainText(text: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = text;
  return el;
}
