import { describe, expect, test } from "vitest";
import { localSubnets, subnetHosts } from "../src/discovery/subnet";
import { decodeRecords, encodeQuery, identifyDevices } from "../src/discovery/mdns";
import { applyIdentities, parseArpOutput, withThisComputer } from "../src/scanners/network";

describe("subnet hosts", () => {
  test("covers every address except network, broadcast and our own", () => {
    expect(subnetHosts("192.168.1.2", "255.255.255.248")).toEqual([
      "192.168.1.1", "192.168.1.3", "192.168.1.4", "192.168.1.5", "192.168.1.6",
    ]);
    expect(subnetHosts("192.168.1.2", "255.255.255.0")).toHaveLength(253);
  });

  test("limits a huge network to the /24 around us", () => {
    const hosts = subnetHosts("10.20.30.40", "255.0.0.0");
    expect(hosts).toHaveLength(253);
    expect(hosts[0]).toBe("10.20.30.1");
  });

  test("only uses private networks on real interfaces", () => {
    const nic = (address: string, mac = "a0:00:00:00:00:01", internal = false) => [
      { address, netmask: "255.255.255.0", mac, internal, family: "IPv4" },
    ];
    const found = localSubnets({
      lo0: nic("127.0.0.1", "00:00:00:00:00:00", true),
      utun3: nic("10.8.0.2", "00:00:00:00:00:00"), // VPN
      en5: nic("203.0.113.9"), // public
      en0: nic("192.168.50.101"),
      en1: nic("172.16.4.4"),
    });
    expect(found.map((s) => s.address)).toEqual(["192.168.50.101", "172.16.4.4"]);
  });
});

const name = (n: string) => Buffer.concat([...n.split(".").map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const record = (owner: Buffer, type: number, data: Buffer) => Buffer.concat([owner, u16(type), u16(1), Buffer.alloc(4), u16(data.length), data]);
const packet = (...records: Buffer[]) => Buffer.concat([u16(0), u16(0x8400), u16(0), u16(records.length), u16(0), u16(0), ...records]);
const ptr = (owner: string, target: string) => record(name(owner), 12, name(target));
const srv = (owner: Buffer, host: string) => record(owner, 33, Buffer.concat([Buffer.alloc(6), name(host)]));
const a = (host: string, ip: string) => record(name(host), 1, Buffer.from(ip.split(".").map(Number)));
// Instance names may themselves contain dots, so build them from labels
const instance = (label: string, service: string) => Buffer.concat([Buffer.from([Buffer.byteLength(label)]), Buffer.from(label), name(service)]);

describe("Bonjour", () => {
  test("a query round-trips through its own question encoding", () => {
    const query = encodeQuery(["_airplay._tcp.local", "1.1.168.192.in-addr.arpa"]);
    expect(query.readUInt16BE(4)).toBe(2);
    expect(query.includes(name("_airplay._tcp.local"))).toBe(true);
  });

  test("names a device from its service, host and address", () => {
    const service = "_airplay._tcp.local";
    const found = identifyDevices(decodeRecords(packet(
      record(name(service), 12, instance("Living Room TV", service)),
      srv(instance("Living Room TV", service), "tv.local"),
      a("tv.local", "192.168.1.9"),
    )));
    expect(found.get("192.168.1.9")).toEqual({ name: "Living Room TV", services: ["AirPlay"] });
  });

  test("follows compressed names", () => {
    // Owner name sits at offset 12; the PTR target is "TV" + a pointer back to it
    const service = "_airplay._tcp.local";
    const records = decodeRecords(packet(record(name(service), 12, Buffer.concat([Buffer.from([2]), Buffer.from("TV"), Buffer.from([0xc0, 12])]))));
    expect(records[0]?.target?.join(".")).toBe("TV._airplay._tcp.local");
  });

  test("uses the friendly name from a Chromecast", () => {
    const service = "_googlecast._tcp.local";
    const owner = instance("Chromecast-abc123", service);
    const txt = (s: string) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s)]);
    const found = identifyDevices(decodeRecords(packet(
      srv(owner, "x.local"), record(owner, 16, Buffer.concat([txt("id=1"), txt("fn=Kitchen")])), a("x.local", "192.168.1.8"),
    )));
    expect(found.get("192.168.1.8")?.name).toBe("Kitchen");
  });

  test("falls back to the host name from a reverse lookup", () => {
    const found = identifyDevices(decodeRecords(packet(ptr("7.1.168.192.in-addr.arpa", "Annas-Mac.local"))));
    expect(found.get("192.168.1.7")).toEqual({ name: "Annas-Mac", services: [] });
  });

  test("strips the hardware address from AirPlay audio names", () => {
    const owner = instance("A0BBCCDDEEFF@Bedroom", "_raop._tcp.local");
    const found = identifyDevices(decodeRecords(packet(srv(owner, "b.local"), a("b.local", "192.168.1.6"))));
    expect(found.get("192.168.1.6")?.name).toBe("Bedroom");
  });

  test.each([
    ["truncated", Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 9, 0, 0, 0, 0, 5, 1])],
    ["self-referencing", packet(Buffer.concat([Buffer.from([0xc0, 12]), Buffer.alloc(10)]))],
    ["empty", Buffer.alloc(0)],
  ])("ignores a %s packet", (_label, data) => {
    expect(decodeRecords(data)).toEqual([]);
  });
});

describe("network device identities", () => {
  const arp = parseArpOutput("? (192.168.1.9) at a0:bb:cc:dd:ee:09 on en0 ifscope [ethernet]\nnas.lan (192.168.1.5) at a0:bb:cc:dd:ee:05 on en0 ifscope [ethernet]", 1);

  test("adds Bonjour names and services to ARP entries", () => {
    const [tv, nas] = applyIdentities(arp, new Map([["192.168.1.9", { name: "Living Room TV", services: ["AirPlay", "Printer"] }]]));
    expect(tv).toMatchObject({ name: "Living Room TV", metadata: { ip: "192.168.1.9", services: "AirPlay, Printer" } });
    expect(nas?.name).toBe("nas.lan");
  });

  test("includes this computer once", () => {
    const self = [{ name: "en0", address: "192.168.1.5", mac: "a0:bb:cc:dd:ee:05" }];
    const listed = withThisComputer(arp, self, "My-Mac.local", 1);
    expect(listed).toHaveLength(2);
    expect(listed.find((d) => d.metadata?.self)).toMatchObject({ name: "My-Mac", id: "A0:BB:CC:DD:EE:05" });
    expect(withThisComputer([], self, "My-Mac.local", 1)).toHaveLength(1);
  });

  test("recognises this computer by IP when its private Wi-Fi address differs", () => {
    const self = [{ name: "en0", address: "192.168.1.5", mac: "02:00:00:00:00:99" }];
    const listed = withThisComputer(arp, self, "My-Mac.local", 1);
    expect(listed).toHaveLength(2);
    // The ARP address is the one other devices see
    expect(listed.find((d) => d.metadata?.self)).toMatchObject({ name: "My-Mac", id: "A0:BB:CC:DD:EE:05" });
  });
});
