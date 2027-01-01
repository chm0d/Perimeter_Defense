// Just enough of multicast DNS (Bonjour) to ask local devices for their names.

export type DeviceIdentity = { name?: string; services: string[] };

/** Names are kept as labels because a Bonjour instance name can contain dots. */
export type DnsRecord = { owner: string[]; type: number; target?: string[]; address?: string; text?: string[] };

const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 };

/** Service types to ask for, best source of a human-readable name first. */
const SERVICES: Record<string, string> = {
  "_googlecast._tcp": "Google Cast",
  "_airplay._tcp": "AirPlay",
  "_sonos._tcp": "Sonos",
  "_raop._tcp": "AirPlay audio",
  "_ipp._tcp": "Printer",
  "_ipps._tcp": "Printer",
  "_printer._tcp": "Printer",
  "_pdl-datastream._tcp": "Printer",
  "_hap._tcp": "HomeKit",
  "_matter._tcp": "Matter",
  "_companion-link._tcp": "Apple device",
  "_smb._tcp": "File sharing",
  "_rfb._tcp": "Screen sharing",
  "_ssh._tcp": "SSH",
  "_http._tcp": "Web page",
  "_spotify-connect._tcp": "Spotify Connect",
  "_androidtvremote2._tcp": "Android TV",
  "_amzn-wplay._tcp": "Fire TV",
  "_workstation._tcp": "Computer",
};
const SERVICE_ORDER = Object.keys(SERVICES);

export const SERVICE_QUERIES = SERVICE_ORDER.map((service) => `${service}.local`);

export function reverseName(ip: string): string {
  return `${ip.split(".").reverse().join(".")}.in-addr.arpa`;
}

/** Encodes one PTR question per name. */
export function encodeQuery(names: string[]): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(names.length, 4);
  const questions = names.map((name) => {
    const labels = name.split(".").map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)]));
    return Buffer.concat([...labels, Buffer.from([0, 0, TYPE.PTR, 0, 1])]);
  });
  return Buffer.concat([header, ...questions]);
}

function readName(packet: Buffer, start: number): { labels: string[]; end: number } {
  const labels: string[] = [];
  let offset = start;
  let end: number | undefined;
  for (let steps = 0; steps < 128; steps++) {
    const length = packet.readUInt8(offset);
    if (length === 0) return { labels, end: end ?? offset + 1 };
    if (length >= 0xc0) {
      end ??= offset + 2;
      offset = packet.readUInt16BE(offset) & 0x3fff;
    } else {
      labels.push(packet.toString("utf8", offset + 1, offset + 1 + length));
      offset += 1 + length;
    }
  }
  throw new Error("DNS name loops");
}

function readTexts(data: Buffer): string[] {
  const texts: string[] = [];
  for (let offset = 0; offset < data.length; offset += 1 + data[offset]) {
    texts.push(data.toString("utf8", offset + 1, offset + 1 + data[offset]));
  }
  return texts;
}

/** Returns no records for malformed packets: anything on the network can send us one. */
export function decodeRecords(packet: Buffer): DnsRecord[] {
  try {
    const records: DnsRecord[] = [];
    const questions = packet.readUInt16BE(4);
    const count = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10);
    let offset = 12;
    for (let i = 0; i < questions; i++) offset = readName(packet, offset).end + 4;
    for (let i = 0; i < count; i++) {
      const { labels: owner, end } = readName(packet, offset);
      const type = packet.readUInt16BE(end);
      const start = end + 10;
      const length = packet.readUInt16BE(end + 8);
      const data = packet.subarray(start, start + length);
      const record: DnsRecord = { owner, type };
      if (type === TYPE.PTR) record.target = readName(packet, start).labels;
      if (type === TYPE.SRV) record.target = readName(packet, start + 6).labels;
      if (type === TYPE.A && length === 4) record.address = data.join(".");
      if (type === TYPE.TXT) record.text = readTexts(data);
      records.push(record);
      offset = start + length;
    }
    return records;
  } catch {
    return [];
  }
}

const keyOf = (labels: string[]): string => labels.join(".").toLowerCase();

/**
 * Maps IP addresses to names. Addresses come from the records, not from who sent them,
 * because Apple devices also answer on behalf of others that are asleep.
 */
export function identifyDevices(records: DnsRecord[]): Map<string, DeviceIdentity> {
  const addresses = new Map<string, Set<string>>();
  const friendly = new Map<string, string>();
  const hostNames = new Map<string, string>();
  for (const { owner, type, address, target, text } of records) {
    const key = keyOf(owner);
    if (address) addresses.set(key, (addresses.get(key) ?? new Set()).add(address));
    const castName = text?.find((entry) => entry.startsWith("fn="))?.slice(3);
    if (castName) friendly.set(key, castName);
    const reverse = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\.in-addr\.arpa$/.exec(key);
    if (type === TYPE.PTR && target?.[0] && reverse) hostNames.set(reverse.slice(1).reverse().join("."), target[0]);
  }

  const best = new Map<string, { name: string; rank: number }>();
  const services = new Map<string, Set<string>>();
  for (const { owner, type, target } of records) {
    if (type !== TYPE.SRV || !target || owner.length < 4) continue;
    const service = owner.slice(-3, -1).join(".").toLowerCase();
    const rank = SERVICE_ORDER.indexOf(service);
    if (rank < 0) continue;
    const instance = owner.slice(0, -3).join(".").replace(/^[0-9a-f]{12}@/i, "");
    const name = friendly.get(keyOf(owner)) ?? instance;
    for (const ip of addresses.get(keyOf(target)) ?? []) {
      services.set(ip, (services.get(ip) ?? new Set()).add(SERVICES[service]));
      const current = best.get(ip);
      if (!current || rank < current.rank) best.set(ip, { name, rank });
    }
  }

  const ips = new Set([...services.keys(), ...hostNames.keys()]);
  return new Map(
    [...ips].map((ip) => [ip, { name: best.get(ip)?.name ?? hostNames.get(ip), services: [...(services.get(ip) ?? [])] }]),
  );
}
