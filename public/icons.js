// Line icons, drawn on a 24 by 24 grid.
const PATHS = {
  router: "M4 14h16v6H4zM8 17h.01M12 17h.01M12 14V9M8.5 7a5 5 0 0 1 7 0M6 4.5a9 9 0 0 1 12 0",
  phone: "M8 2.5h8a1 1 0 0 1 1 1v17a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1zM11 18.5h2",
  computer: "M3 5h18v11H3zM8 20h8M12 16v4",
  tv: "M3 7h18v12H3zM8 3l4 4 4-4",
  audio: "M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H4zM17 14h3v6h-3z",
  home: "M4 11l8-7 8 7v9H4zM10 20v-5h4v5",
  watch: "M8 7h8v10H8zM9 7l1-4h4l1 4M9 17l1 4h4l1-4",
  keyboard: "M3 7h18v10H3zM7 11h.01M12 11h.01M17 11h.01M8 14h8",
  camera: "M3 7h12v10H3zM15 11l6-3v8l-6-3",
  wifi: "M2.5 9.5a14 14 0 0 1 19 0M6 13a9 9 0 0 1 12 0M9.3 16.3a4 4 0 0 1 5.4 0M12 19.5h.01",
  bluetooth: "M7 7l10 10-5 4V3l5 4L7 17",
  device: "M6 6h12v12H6zM10 10h4v4h-4zM9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3",
};
const SVG = "http://www.w3.org/2000/svg";

export function icon(name, protocol) {
  const svg = document.createElementNS(SVG, "svg");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", PATHS[name]);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.append(path);
  const tile = document.createElement("span");
  tile.className = `icon ${protocol}`;
  tile.append(svg);
  return tile;
}
