import { describe, expect, test } from "vitest";
import { parseApps, parseHourly, parseNodes, parsePorts, parseReconnects, parseSettings, parseTemperature } from "../src/router/parse";

describe("usage", () => {
  test("adds up the hours, upload first as the router sends it", () => {
    expect(parseHourly("\uFEFFvar array_statistics = new Array();\narray_statistics = [[10, 200], [5, 300]];")).toEqual({ upBytes: 15, downBytes: 500 });
    expect(parseHourly("array_statistics = [];")).toEqual({ upBytes: 0, downBytes: 0 });
    expect(parseHourly("<html>login</html>")).toBeUndefined();
  });

  test("lists apps with the most used first", () => {
    expect(parseApps('array_statistics = [["Amazon", 1, 2], ["SSL/TLS", 5, 90], ["Idle", 0, 0]];')).toEqual([
      { name: "SSL/TLS", upBytes: 5, downBytes: 90 },
      { name: "Amazon", upBytes: 1, downBytes: 2 },
    ]);
  });
});

describe("connection health", () => {
  test("reads port speeds and the processor temperature", () => {
    expect(parsePorts({ portSpeed: { "WAN 0": "Q", "LAN 1": "G", "LAN 2": "M", "LAN 3": "X", "LAN 4": "?" } })).toEqual([
      { name: "WAN", connected: true, mbps: 2500 },
      { name: "LAN 1", connected: true, mbps: 1000 },
      { name: "LAN 2", connected: true, mbps: 100 },
      { name: "LAN 3", connected: false },
      { name: "LAN 4" },
    ]);
    expect(parsePorts("nope")).toEqual([]);
    expect(parseTemperature('fanctrl_info = ;\ncurr_cpuTemp = "63.587";')).toBe(64);
    expect(parseTemperature("nothing")).toBeUndefined();
  });

  test("reads the mesh link of the second unit only", () => {
    const [main, second, unknown] = parseNodes([
      { mac: "A", level: "0", rssi5g: "", pap5g: "" },
      { mac: "B", level: "1", rssi5g: "-59", pap5g: "E8:00" },
      { mac: "C", level: "1", rssi5g: "" },
    ]);
    expect(main?.uplinkRssi).toBeUndefined();
    expect(second?.uplinkRssi).toBe(-59);
    expect(unknown?.uplinkRssi).toBeUndefined();
  });

  const line = (time: string, event: string, mac: string) => `${time} wlceventd: wlceventd_proc_event(722): eth4: ${event} ${mac}, status: Successful (0), rssi:-72`;
  const BAD = "A0:00:00:00:00:01";
  const now = new Date(2027, 0, 1, 12).getTime(); // the router logs local time
  const many = (time: string, mac = BAD, count = 10) => Array.from({ length: count }, () => line(time, "Assoc", mac));

  test("reports devices that kept rejoining in the last 24 hours, across new year", () => {
    const log = [
      '{\n"nvram_dump-syslog.log":Dec 30 12:00:00 kernel: started',
      ...many("Dec 31 11:59:59"), // just too old
      ...many("Dec 31 12:00:01"),
      line("Jan  1 11:00:00", "Assoc", BAD),
      line("Jan  1 11:30:00", "Auth", BAD),
      line("Jan  1 11:30:00", "ReAssoc", BAD), // moving between radios is normal
      ...many("Jan  1 11:00:00", "A0:00:00:00:00:02", 9),
    ].join("\n");
    expect(parseReconnects(log, now)).toEqual([{ mac: BAD, count: 11, lastAt: "Jan  1 11:00" }]);
  });

  test("a problem that has stopped is no longer reported", () => {
    expect(parseReconnects(many("Dec 30 00:38:00", BAD, 200).join("\n"), now)).toEqual([]);
  });

  test("a log without Wi-Fi events is unknown, not healthy", () => {
    expect(parseReconnects("{}", now)).toBeUndefined();
  });
});

describe("security settings", () => {
  const safe = {
    fw_enable_x: "1", misc_http_x: "0", vts_enable_x: "0", vts_rulelist: "", dmz_ip: "", wan0_upnp_enable: "0", wps_enable: "0",
    sshd_enable: "0", telnetd_enable: "0", VPNServer_enable: "0", vpn_server1_state: "0", wgs_enable: "0", pptpd_enable: "0", ipsec_server_enable: "0",
  };
  const risks = (change: object) => parseSettings({ ...safe, ...change }).flatMap((s) => s.risks.map((r) => `${r.severity} ${r.id}`));

  test("a locked-down router has no risks", () => {
    const settings = parseSettings(safe);
    expect(settings.map((s) => `${s.label}: ${s.value}`)).toContain("Firewall: On");
    expect(risks({})).toEqual([]);
  });

  test.each([
    [{ fw_enable_x: "0" }, "high firewall"],
    [{ misc_http_x: "1" }, "high remote-admin"],
    [{ dmz_ip: "192.168.50.9" }, "high dmz 192.168.50.9"],
    [{ sshd_enable: "1" }, "high ssh"],
    [{ telnetd_enable: "1" }, "medium telnet"],
    [{ pptpd_enable: "1" }, "medium vpn-pptp"],
    [{ wgs_enable: "1" }, "notice vpn-wireguard"],
    [{ VPNServer_enable: "1", vpn_server1_state: "2" }, "notice vpn-openvpn"],
    [{ wan0_upnp_enable: "1" }, "notice upnp"],
    [{ wps_enable: "1" }, "notice wps"],
  ])("%o is flagged", (change, risk) => {
    expect(risks(change)).toEqual([risk]);
  });

  test("local SSH and a stopped VPN server are not flagged", () => {
    expect(risks({ sshd_enable: "2", VPNServer_enable: "1", vpn_server1_state: "0" })).toEqual([]);
  });

  test("flags every port forward by itself, in both encodings", () => {
    const rule = "<Web>8080>192.168.50.9>80>TCP><Game>3000>192.168.50.8>>UDP>";
    const expected = ["medium port-forward 8080 192.168.50.9:80 TCP", "medium port-forward 3000 192.168.50.8 UDP"];
    expect(risks({ vts_enable_x: "1", vts_rulelist: rule })).toEqual(expected);
    expect(risks({ vts_enable_x: "1", vts_rulelist: rule.replaceAll("<", "&#60").replaceAll(">", "&#62") })).toEqual(expected);
    expect(risks({ vts_rulelist: rule })).toEqual([]); // rules exist but are switched off
  });

  test("a setting the router does not report is unknown, not safe", () => {
    expect(parseSettings({}).every((s) => s.value === "Unknown" && !s.known)).toBe(true);
  });
});
