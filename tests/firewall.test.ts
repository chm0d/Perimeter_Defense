import { describe, expect, test } from "vitest";
import { groupThreats, parseConnections, parseOpenPorts, parseProtections, parseThreats } from "../src/router/firewall";
// @ts-expect-error plain browser module without type declarations
import { connectionsByDevice, serviceName } from "../public/firewall.js";

const PHONE = "A0:00:00:00:00:01";
const people = new Map([[PHONE, { mac: PHONE, name: "phone" }], ["192.168.50.7", { mac: PHONE, name: "phone" }]]);

describe("blocked threats", () => {
  test("reads sites with the category the router gave them", () => {
    const answer = `\uFEFFdata = '[["2026-08-02 13:28:37", "75", "a0:00:00:00:00:01", "bad.example"], ["2026-08-01 10:00:00", "999", "B0:00:00:00:00:01", "odd.example"]]';\n`;
    expect(parseThreats(answer, "mals", people)).toEqual([
      { at: "2026-08-02 13:28:37", kind: "Phishing", mac: PHONE, device: "phone", target: "bad.example" },
      { at: "2026-08-01 10:00:00", kind: "Malicious site", mac: "B0:00:00:00:00:01", device: "B0:00:00:00:00:01", target: "odd.example" },
    ]);
  });

  test("reads intrusions, which have columns of their own", () => {
    const answer = `data = '[["2026-08-02 13:28:37", "H", "203.0.113.5", "192.168.50.7", "EXPLOIT Shell", "2"]]';`;
    expect(parseThreats(answer, "vp", people)).toEqual([
      { at: "2026-08-02 13:28:37", kind: "EXPLOIT Shell", device: "203.0.113.5", target: "phone" },
    ]);
  });

  test("no events is not the same as no answer", () => {
    expect(parseThreats("data = '[]';", "cc", people)).toEqual([]);
    expect(parseThreats("<html></html>", "cc", people)).toBeUndefined();
    expect(parseThreats("data = '[broken]';", "cc", people)).toBeUndefined();
  });

  test("repeats become one row with a count, latest first", () => {
    const event = (at: string, target: string) => ({ at, kind: "Phishing", mac: PHONE, device: "phone", target });
    const grouped = groupThreats([event("2026-01-01 10:00:00", "a"), event("2026-01-03 10:00:00", "b"), event("2026-01-04 10:00:00", "a")]);
    expect(grouped.map((t) => [t.target, t.count, t.at])).toEqual([["a", 2, "2026-01-04 10:00:00"], ["b", 1, "2026-01-03 10:00:00"]]);
  });
});

const page = (rows: string) => `<p>x</p><textarea class="t" readonly="readonly" wrap=off >${rows}</textarea>`;

describe("connections", () => {
  const table = page(`Proto NATed Address                            Destination Address                      State 
tcp   192.168.50.7:59024                         142.251.1.1:443                      ESTABLISHED
tcp   192.168.50.7:59025                         142.251.1.1:443                      ESTABLISHED
tcp   192.168.50.7:59026                         142.251.1.1:443                      TIME_WAIT
udp   192.168.50.9:500                           35.186.1.1:443                       ASSURED    
tcp   192.168.50.7:59027                         10.0.0.9:22                          SYN_SENT
icmp  192.168.50.7                               8.8.8.8                                             
icmp  192.168.50.7                               9.9.9.9                              UNREPLIED  
`);

  test("groups them, and leaves out those that have ended", () => {
    expect(parseConnections(table, people)).toEqual([
      { mac: PHONE, device: "phone", target: "142.251.1.1", port: 443, protocol: "TCP", answered: true, count: 2 },
      { device: "192.168.50.9", target: "35.186.1.1", port: 443, protocol: "UDP", answered: true, count: 1 },
      { mac: PHONE, device: "phone", target: "10.0.0.9", port: 22, protocol: "TCP", answered: false, count: 1 },
      { mac: PHONE, device: "phone", target: "8.8.8.8", protocol: "ICMP", answered: true, count: 1 },
      { mac: PHONE, device: "phone", target: "9.9.9.9", protocol: "ICMP", answered: false, count: 1 },
    ]);
  });

  test("another page is unknown, not quiet", () => {
    expect(parseConnections("<html></html>", people)).toBeUndefined();
    expect(parseConnections(page("something else"), people)).toBeUndefined();
  });

  test("adds them up per device, busiest first", () => {
    expect(connectionsByDevice(parseConnections(table, people))).toEqual([
      { mac: PHONE, device: "phone", open: 3, servers: 2, unanswered: 2 },
      { mac: undefined, device: "192.168.50.9", open: 1, servers: 1, unanswered: 0 },
    ]);
    expect([serviceName({ protocol: "TCP", port: 443 }), serviceName({ protocol: "UDP", port: 32100 }), serviceName({ protocol: "ICMP" })])
      .toEqual(["Web (HTTPS)", "UDP 32100", "Ping"]);
  });
});

test("open ports leave out the router's internal redirects", () => {
  const row = (...cells: string[]) => cells.map((cell, i) => cell.padEnd([20, 20, 7, 12, 21, 16, 21, 11][i] ?? 0)).join("");
  const rows = [
    row("Source", "Destination", "Proto", "Port range", "Open by", "Redirect to", "Client name", "Local port"),
    row("ALL", "ALL", "ALL", "", "DNSFILTER", "94.140.14.14", "", ""),
    row("192.168.50.8", "!192.168.50.0/24", "TCP", "80", "PCREDIRECT", "192.168.50.1", "", "18099"),
    row("ALL", "ALL", "TCP", "3000:3010", "UPNP", "192.168.50.7", "", "3000"),
  ];
  expect(parseOpenPorts(page(rows.join("\n")), people)).toEqual([
    { port: "3000:3010", protocol: "TCP", openedBy: "UPNP", device: "phone", mac: PHONE, localPort: "3000" },
  ]);
  expect(parseOpenPorts(page(rows[0] ?? ""), people)).toEqual([]);
  expect(parseOpenPorts("<html></html>", people)).toBeUndefined();
});

test("protections say what is on, and do not guess", () => {
  const values = (raw: unknown) => Object.fromEntries(parseProtections(raw).map((p) => [p.id, p.value]));
  expect(values({ fw_enable_x: "1", fw_log_x: "none", fw_dos_x: "0", misc_ping_x: "0", ipv6_service: "disabled", ipv6_fw_enable: "1", wrs_protect_enable: "1", wrs_mals_enable: "1", wrs_vp_enable: "0", wrs_cc_enable: "1" })).toEqual({
    firewall: "On", dos: "Off", ping: "Ignored", ipv6: "IPv6 not in use", sites: "On", intrusions: "Off", infected: "On", log: "Off",
  });
  // The main AiProtection switch turns all three off
  expect(values({ wrs_protect_enable: "0", wrs_mals_enable: "1" })).toMatchObject({ sites: "Off", firewall: "Unknown", log: "Unknown" });
});
