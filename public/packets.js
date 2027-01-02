// The router's log of individual packets.
import { $, el, redraw } from "./dom.js";
import { deviceName, facts, longTable, section } from "./figures.js";
import { serviceName } from "./firewall.js";

const LOGGING = { none: "Off", drop: "Dropped only", accept: "Allowed only", both: "All" };
const KINDS = { attempt: "New connection", ping: "Ping", reply: "Late reply", other: "Other" };

const portName = ({ protocol, port }) => [protocol, port].filter(Boolean).join(" ");

/** Port and service, without repeating a port that has no known service. */
export function describePort(packet) {
  const service = serviceName(packet);
  return service === portName(packet) ? service : `${portName(packet)}, ${service}`;
}

export function drawPackets(packets, linked, expanded, toggle) {
  const links = [...linked];
  const list = (name, title, headings, rows) => longTable(title, headings, rows, expanded.has(name), () => toggle(name));

  const figures = [
    ["Logging", LOGGING[packets.logging] ?? "-"],
    ["Attempts", String(packets.attempts)],
    ["Sources", String(packets.sources.length)],
    ["Dropped", String(packets.dropped)],
    ["Allowed", String(packets.allowed)],
  ];
  redraw($("packetFacts"), figures, () => [facts(figures)]);

  const empty = packets.latest.length === 0;
  const note = packets.logging === "none"
    ? "The router is not logging packets. Turn it on in the router under Firewall > General > Logged packets type."
    : empty ? "Nothing logged yet."
    : `Since ${packets.since.slice(0, 12)}, as far back as the router's log goes. Attempts are dropped packets from the internet that tried to start a connection. Some are normal: every internet address gets scanned. Late replies come from servers after a connection has ended.`;
  redraw($("packetNote"), note, () => [el("p", "note", note)]);

  redraw($("packetPorts"), [packets.ports, expanded.has("ports")], () => {
    if (empty) return [];
    if (packets.ports.length === 0) return [section("Ports tried from the internet", "None.")];
    const rows = packets.ports.map((port) => [describePort(port), String(port.count), String(port.sources)]);
    return [list("ports", "Ports tried from the internet", ["Port", "Attempts", "Sources"], rows)];
  });
  redraw($("packetSources"), [packets.sources, expanded.has("sources")], () => {
    if (packets.sources.length === 0) return [];
    const rows = packets.sources.map((source) => [source.address, String(source.count), String(source.ports), source.lastAt]);
    return [list("sources", "Who tried", ["Address", "Attempts", "Ports", "Last time"], rows)];
  });
  redraw($("packetLatest"), [packets.latest, links, expanded.has("latest")], () => {
    if (empty) return [];
    const rows = packets.latest.map((packet) => [
      packet.at, packet.dropped ? el("span", "router-flag", "Dropped") : "Allowed", KINDS[packet.kind],
      deviceName(packet.fromMac, packet.from, linked), deviceName(packet.toMac, packet.to, linked), describePort(packet),
    ]);
    return [list("latest", "Latest packets", ["Time", "Result", "Kind", "From", "To", "Port"], rows)];
  });
}
