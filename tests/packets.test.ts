import { expect, test } from "vitest";
import { parsePackets } from "../src/router/packets";
// @ts-expect-error plain browser module without type declarations
import { describePort } from "../public/packets.js";

const PHONE = "A0:00:00:00:00:01";
const known = new Map([["192.168.50.7", { mac: PHONE, name: "phone" }], ["198.51.100.1", { mac: "", name: "Your router" }]]);
const tcp = (time: string, source: string, port: number, flags: string) =>
  `Jan  1 ${time} kernel: DROP IN=eth0 OUT= MAC=00 SRC=${source} DST=198.51.100.1 LEN=40 TOS=0x00 PREC=0x00 TTL=247 ID=1 PROTO=TCP SPT=443 DPT=${port} SEQ=1 ACK=0 WINDOW=1 RES=0x00 ${flags} URGP=0 MARK=0x8000000 `;
const log = [
  '{\n"nvram_dump-syslog.log":Jan  1 09:00:00 wlceventd: something else',
  tcp("10:00:00", "203.0.113.5", 23, "SYN"),
  tcp("10:00:01", "203.0.113.5", 22, "SYN"),
  tcp("10:00:02", "203.0.113.6", 23, "SYN"),
  tcp("10:00:03", "203.0.113.7", 46466, "ACK PSH"),
  tcp("10:00:04", "203.0.113.7", 46466, "ACK SYN"),
  "Jan  1 10:00:05 kernel: DROP IN=eth0 OUT= MAC=00 SRC=203.0.113.8 DST=198.51.100.1 LEN=36 TTL=50 ID=1 DF PROTO=ICMP TYPE=8 CODE=0 ID=7600 SEQ=3 ",
  "Jan  1 10:00:06 kernel: DROP IN=eth0 OUT= MAC=00 SRC=203.0.113.9 DST=198.51.100.1 LEN=36 TTL=50 ID=1 PROTO=UDP SPT=443 DPT=5000 LEN=9 ",
  "Jan  1 10:00:07 kernel: DROP IN=br0 OUT= MAC=00 SRC=192.168.50.9 DST=192.168.50.1 LEN=36 TTL=50 ID=1 PROTO=UDP SPT=999 DPT=5000 LEN=9 ",
  "Jan  1 10:00:08 kernel: ACCEPT IN=br0 OUT=eth0 MAC=00 SRC=192.168.50.7 DST=203.0.113.53 LEN=69 TTL=63 ID=1 DF PROTO=UDP SPT=17049 DPT=53 LEN=49 ",
  "Jan  1 10:00:09 kernel: DROP IN=eth0 cut off",
].join("\n");

test("separates attempts from the internet from late replies and local traffic", () => {
  const packets = parsePackets(log, known);
  expect(packets).toMatchObject({ since: "Jan  1 10:00:00", dropped: 8, allowed: 1, attempts: 4 });
  expect(packets?.sources[0]).toEqual({ address: "203.0.113.5", count: 2, ports: 2, lastAt: "Jan  1 10:00:01" });
  expect(packets?.ports.map((p) => [p.protocol, p.port, p.count, p.sources])).toEqual([["TCP", 23, 2, 2], ["TCP", 22, 1, 1], ["ICMP", undefined, 1, 1]]);
  expect(packets?.latest.map((p) => p.kind)).toEqual(["attempt", "attempt", "reply", "ping", "reply", "reply", "attempt", "attempt", "attempt"]);
});

test("lists the latest first, by device name", () => {
  expect(parsePackets(log, known)?.latest[0]).toEqual({
    at: "Jan  1 10:00:08", dropped: false, kind: "attempt", protocol: "UDP", port: 53, from: "phone", fromMac: PHONE, to: "203.0.113.53",
  });
  expect(parsePackets(log, known)?.latest.at(-1)?.to).toBe("Your router");
});

test("a log without packets is empty, and no log is unknown", () => {
  expect(parsePackets("Jan  1 09:00:00 wlceventd: x", known)).toMatchObject({ dropped: 0, attempts: 0, latest: [] });
  expect(parsePackets("no log", known)).toBeUndefined();
});

test("names the port and its service", () => {
  expect([describePort({ protocol: "TCP", port: 23 }), describePort({ protocol: "TCP", port: 46466 }), describePort({ protocol: "ICMP" })])
    .toEqual(["TCP 23, Telnet", "TCP 46466", "ICMP, Ping"]);
});
