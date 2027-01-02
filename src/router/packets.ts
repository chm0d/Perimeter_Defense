import type { LoggedPacket, PacketKind, RouterPackets } from "../types";
import { type KnownDevices, identify } from "./firewall";

const MAX_LATEST = 200;
/** Services that answer from these ports, so a stray UDP packet from one is a late reply. */
const REPLY_PORTS = new Set([53, 123, 443]);
const LOG_LINE = /^(?:.*:)?(\w{3} [ \d]\d \d\d:\d\d:\d\d) /;
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.|f[cde])/i;

type Parsed = LoggedPacket & { fromInternet: boolean };

function kindOf(line: string, protocol: string, sourcePort: number | undefined): PacketKind {
  if (protocol === "ICMP") return / TYPE=8 /.test(line) ? "ping" : "other";
  if (protocol === "UDP") return REPLY_PORTS.has(sourcePort ?? 0) ? "reply" : "attempt";
  if (protocol !== "TCP") return "other";
  // Only the first packet of a connection has SYN without ACK
  const flags = (/ RES=\S+ (.*?)\s*URGP=/.exec(line)?.[1] ?? "").split(" ");
  if (flags.includes("SYN") && !flags.includes("ACK")) return "attempt";
  return flags.includes("ACK") || flags.includes("RST") ? "reply" : "other";
}

function parseLine(line: string, known: KnownDevices): Parsed[] {
  const [, at] = LOG_LINE.exec(line) ?? [];
  const [, action] = / kernel: (DROP|ACCEPT) IN=/.exec(line) ?? [];
  const field = (name: string) => new RegExp(` ${name}=(\\S+)`).exec(line)?.[1];
  const source = field("SRC");
  const target = field("DST");
  if (!at || !action || !source || !target) return [];
  const protocol = field("PROTO") ?? "";
  const port = Number(field("DPT")) || undefined;
  const from = identify(source, known);
  const to = identify(target, known);
  return [{
    at,
    dropped: action === "DROP",
    kind: kindOf(line, protocol, Number(field("SPT")) || undefined),
    protocol,
    ...(port ? { port } : {}),
    from: from.device,
    ...(from.mac ? { fromMac: from.mac } : {}),
    to: to.device,
    ...(to.mac ? { toMac: to.mac } : {}),
    fromInternet: !from.mac && !PRIVATE.test(source),
  }];
}

const mostFirst = <T extends { count: number }>(rows: T[]) => rows.sort((a, b) => b.count - a.count);

/** Packets in the router's system log, which it writes when logging is on. Undefined if this is not that log. */
export function parsePackets(log: string, known: KnownDevices): Omit<RouterPackets, "generatedAt" | "logging" | "unavailable"> | undefined {
  const lines = log.split("\n");
  if (!lines.some((line) => LOG_LINE.test(line))) return undefined;
  const packets = lines.flatMap((line) => parseLine(line, known));
  const dropped = packets.filter((packet) => packet.dropped);
  // Late replies are dropped too, but nobody is trying to get in with those
  const attempts = dropped.filter((packet) => packet.fromInternet && (packet.kind === "attempt" || packet.kind === "ping"));

  const sources = new Map<string, { address: string; count: number; ports: Set<string>; lastAt: string }>();
  const ports = new Map<string, { protocol: string; port?: number; count: number; sources: Set<string> }>();
  for (const { at, from, protocol, port } of attempts) {
    const target = `${protocol} ${port ?? ""}`;
    const source = sources.get(from) ?? { address: from, count: 0, ports: new Set(), lastAt: at };
    source.count++;
    source.ports.add(target);
    source.lastAt = at;
    sources.set(from, source);
    const tried = ports.get(target) ?? { protocol, ...(port ? { port } : {}), count: 0, sources: new Set() };
    tried.count++;
    tried.sources.add(from);
    ports.set(target, tried);
  }
  return {
    since: packets[0]?.at,
    dropped: dropped.length,
    allowed: packets.length - dropped.length,
    attempts: attempts.length,
    sources: mostFirst([...sources.values()].map((source) => ({ ...source, ports: source.ports.size }))),
    ports: mostFirst([...ports.values()].map((port) => ({ ...port, sources: port.sources.size }))),
    latest: packets.slice(-MAX_LATEST).reverse().map(({ fromInternet: _internal, ...packet }) => packet),
  };
}
