// Tables and tiles shared by the pages that show the router's figures.
import { el } from "./dom.js";
import { deviceLink } from "./model.js";

const MAX_ROWS = 10;

export function table(title, headings, rows, count = ` (${rows.length})`) {
  const head = el("tr", "", ...headings.map((heading) => el("th", "", heading)));
  const body = rows.map((cells) => el("tr", "", ...cells.map((cell) => el("td", "", cell ?? "-"))));
  return el(
    "section",
    "router-section",
    el("h3", "", `${title}${count}`),
    el("div", "router-table", el("table", headings.length <= 4 ? "compact" : "", el("thead", "", head), el("tbody", "", ...body))),
  );
}

/** A table that starts with its first rows, and a button for the rest. */
export function longTable(title, headings, rows, expanded, toggle) {
  const list = table(title, headings, expanded ? rows : rows.slice(0, MAX_ROWS), ` (${rows.length})`);
  if (rows.length > MAX_ROWS) {
    const button = el("button", "button", expanded ? "Show fewer" : `Show all ${rows.length}`);
    button.type = "button";
    button.addEventListener("click", toggle);
    list.append(button);
  }
  return list;
}

export function section(title, text) {
  return el("section", "router-section", el("h3", "", title), el("p", "router-note", text));
}

export function facts(items) {
  return el("div", "router-facts", ...items.map(([label, value]) =>
    el("div", "router-fact", el("span", "card-label", label), el("strong", "", value)),
  ));
}

/** The name of a device, linked to its page if it has one. */
export function deviceName(mac, name, linked) {
  return linked.has(mac) ? Object.assign(el("a", "text-link", name), { href: deviceLink(`network:${mac}`) }) : name;
}
