export const $ = (id) => document.getElementById(id);

/** Creates an element. Children that are strings become text, never HTML. */
export function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child !== undefined && child !== ""));
  return node;
}

/** Redraws an element only when its data has changed, so focus and scrolling survive live updates. */
export function redraw(node, data, draw) {
  const key = JSON.stringify(data);
  if (node.dataset.drawn === key) return;
  node.dataset.drawn = key;
  node.replaceChildren(...draw());
}
