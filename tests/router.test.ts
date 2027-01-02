import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { readFingerprint } from "../src/router/connection";
import { RouterMonitor } from "../src/router/monitor";
import { cpuPercent, parseClients, parseNetworks, parseNodes, parseUptime, trafficRate } from "../src/router/parse";

const MAIN = "E8:00:00:00:00:60";
const NODE = "E8:00:00:00:00:B0";

describe("router data", () => {
  const nodes = parseNodes([
    { mac: MAIN, alias: "Hallway", ui_model_name: "ZenWiFi XT9", ip: "192.168.50.1", online: "1", fwver: "3.0.0.4.388", newfwver: "", ap2g: MAIN, ap5g: "E8:00:00:00:00:64", apdwb: "E8:00:00:00:00:68" },
    { mac: NODE, alias: NODE, model_name: "XT9", ip: "192.168.50.242", online: "0", fwver: "1", newfwver: "2" },
  ]);

  test("lists mesh units with their radios", () => {
    expect(nodes[0]).toMatchObject({ name: "Hallway", model: "ZenWiFi XT9", online: true, updateAvailable: false });
    expect(nodes[0]?.radios).toContainEqual({ label: "Mesh link", bssid: "E8:00:00:00:00:68" });
    expect(nodes[1]).toMatchObject({ name: "XT9", online: false, updateAvailable: true });
  });

  test("lists only online clients, with band and mesh unit", () => {
    const clients = parseClients({
      "A0:00:00:00:00:01": { mac: "A0:00:00:00:00:01", name: "iPhone", nickName: "Anna's phone", ip: "192.168.50.9", isOnline: "1", isWL: "2", rssi: "-51", curTx: "866.7", curRx: "780", isGN: "", amesh_papMac: NODE },
      "A0:00:00:00:00:02": { mac: "A0:00:00:00:00:02", name: "nas", nickName: "", ip: "192.168.50.8", isOnline: "1", isWL: "0", rssi: "", isGN: "" },
      "A0:00:00:00:00:03": { mac: "A0:00:00:00:00:03", name: "gone", isOnline: "0", isWL: "1" },
      "A0:00:00:00:00:04": { mac: "A0:00:00:00:00:04", name: "visitor", ip: "192.168.50.7", isOnline: "1", isWL: "1", isGN: "1" },
      maclist: ["A0:00:00:00:00:01"],
      ClientAPILevel: "4",
    }, nodes);
    expect(clients.map((c) => c.name)).toEqual(["Anna's phone", "nas", "visitor"]);
    expect(clients[0]).toMatchObject({ connection: "5GHz", rssi: -51, downMbps: 866.7, upMbps: 780, node: "XT9", guest: false });
    expect(clients[1]).toMatchObject({ connection: "Wired", rssi: undefined, node: "Hallway" });
    expect(clients[2]?.guest).toBe(true);
  });

  test("lists main networks and only enabled guest networks", () => {
    expect(parseNetworks({
      wl0_ssid: "hub", wl0_auth_mode_x: "psk2", wl1_ssid: "hub_5G", wl1_auth_mode_x: "sae", wl2_ssid: "",
      "wl0.1_ssid": "Guests", "wl0.1_bss_enabled": "1", "wl0.1_auth_mode_x": "open",
      "wl1.1_ssid": "ASUS_Guest", "wl1.1_bss_enabled": "0",
    })).toEqual([
      { ssid: "hub", band: "2.4GHz", security: "WPA2", guest: false },
      { ssid: "hub_5G", band: "5GHz", security: "WPA3", guest: false },
      { ssid: "Guests", band: "2.4GHz", security: "Open", guest: true },
    ]);
  });

  test("computes load and speed from two readings", () => {
    expect(cpuPercent({ cpu1_total: "100", cpu1_usage: "10", cpu2_total: "100", cpu2_usage: "10" }, { cpu1_total: "200", cpu1_usage: "60", cpu2_total: "200", cpu2_usage: "10" })).toBe(25);
    expect(cpuPercent(undefined, { cpu1_total: "1", cpu1_usage: "1" })).toBeUndefined();
    expect(trafficRate(1000, 6000, 5000)).toBe(8000); // 5000 bytes in 5s, in bits per second
    expect(trafficRate(6000, 100, 5000)).toBeUndefined(); // counter restarted
    expect(parseUptime('{"uptime":Fri, 01 Jan 2027 01:00:00 -0500(93784 secs since boot)}')).toBe(93784);
  });

  test("tolerates data in an unexpected shape", () => {
    expect(parseNodes("nope")).toEqual([]);
    expect(parseClients(undefined, [])).toEqual([]);
    expect(parseNetworks(null)).toEqual([]);
  });
});

describe("router session", () => {
  let server: https.Server;
  let port: number;
  let logins: number;
  let logouts: number;
  let token: string;
  let requests: string[];
  let sparse: boolean;
  let analyzer: string;
  let syslog: string;
  const PASSWORD = "p@ss&word=1";

  beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "router-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/k`, "-out", `${dir}/c`, "-subj", "/CN=router.asus.com", "-days", "1"], { stdio: "ignore" });
    server = https.createServer({ key: fs.readFileSync(`${dir}/k`), cert: fs.readFileSync(`${dir}/c`) }, (req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        requests.push(`${req.method} ${req.url} ${body}`);
        if (req.url === "/login.cgi") {
          logins++;
          const sent = Buffer.from(new URLSearchParams(body).get("login_authorization") ?? "", "base64").toString();
          if (sent !== `admin:${PASSWORD}`) return res.end('{"error_status":"3"}');
          token = `t${logins}`;
          return res.end(JSON.stringify({ asus_token: token }));
        }
        if (req.headers.cookie !== `asus_token=${token}`) return res.end('{"error_status":"2"}');
        if (req.url === "/Logout.asp") { logouts++; token = ""; return res.end(""); }
        if (req.url === "/ajax_coretmp.asp") return res.end('curr_cpuTemp = "63.5";');
        if (req.url?.startsWith("/getWanTraffic.asp")) {
          const query = new URL(req.url, "https://router").searchParams;
          if (query.get("mode") === "detail" && query.get("client") !== "all") return res.end('array_statistics = [["Spotify", 2, 30], ["Zoom", 9, 40]];');
          if (query.get("mode") === "detail") return res.end('array_statistics = [["Netflix", 1, 50]];');
          return res.end(query.get("client") === "all" ? "array_statistics = [[10, 100]];" : "array_statistics = [[4, 60]];");
        }
        if (req.url?.startsWith("/getIPSDetailEvent.asp")) {
          return res.end(req.url.includes("type=mals") ? `data = '[["2026-08-02 13:28:37", "75", "A0:00:00:00:00:02", "bad.example"]]';` : "data = '[]';");
        }
        if (req.url === "/Main_ConnStatus_Content.asp") {
          return res.end("<textarea wrap=off>Proto NATed Address Destination Address State\ntcp 192.168.50.9:5000 142.251.1.1:443 ESTABLISHED\n</textarea>");
        }
        if (req.url === "/Main_IPTStatus_Content.asp") return res.end("<html></html>");
        // Like the real router, treat a bare ";" as the end of the field
        const hook = new URLSearchParams(body.split(";")[0]).get("hook") ?? "";
        if (!hook.includes(";") && hook.includes("cpu_usage")) return res.end('{"cpu_usage":{}}');
        if (!hook.includes(";") && hook.includes("productid")) return res.end('{"productid":"XT9"}');
        if (hook.includes("syslog")) return res.end(syslog);
        if (hook.includes("fw_log_x") && hook.includes("wan0_ipaddr")) return res.end('{"fw_log_x":"both","wan0_ipaddr":"198.51.100.1"}');
        if (hook.includes("fw_dos_x")) return res.end('{"fw_enable_x":"1","wrs_mals_t":"1747516658","wrs_vp_t":"0"}');
        if (hook.includes("fw_enable_x")) return res.end(JSON.stringify({ fw_enable_x: "0", bwdpi_db_enable: analyzer }));
        if (hook.includes("get_wan_lan_status")) return res.end('{"get_wan_lan_status":{"portSpeed":{"WAN 0":"G"}}}');
        if (sparse && /netdev|productid/.test(hook)) return res.end("{}");
        if (hook.includes("uptime")) return res.end('{"uptime":Fri(100 secs since boot)}');
        if (hook.includes("get_clientlist")) return res.end('{"get_clientlist":{"A0:00:00:00:00:02":{"mac":"A0:00:00:00:00:02","name":"nas","ip":"192.168.50.9","isOnline":"1","isWL":"0"}}}');
        if (hook.includes("get_cfg_clientlist")) return res.end("broken {");
        if (hook.includes("netdev")) return res.end('{"cpu_usage":{"cpu1_total":"10","cpu1_usage":"1"},"memory_usage":{"mem_total":"1000","mem_used":"250"},"netdev":{"INTERNET_rx":"0x3e8","INTERNET_tx":"0x10"}}');
        return res.end('{"productid":"XT9","firmver":"3.0.0.4","buildno":"388","wan0_state_t":"2","wl0_ssid":"hub"}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => void server.close());
  beforeEach(() => { logins = 0; logouts = 0; token = ""; requests = []; sparse = false; analyzer = "1"; syslog = "no log"; });

  const monitorFor = async (password = PASSWORD, fingerprint?: string) => {
    const account = { host: "127.0.0.1", port, username: "admin", fingerprint: fingerprint ?? (await readFingerprint("127.0.0.1", port)) };
    return new RouterMonitor({ account: () => account, password: async () => password, cacheMs: 0 });
  };

  test("signs in once and reports status", async () => {
    const monitor = await monitorFor();
    const status = await monitor.status();
    await monitor.status();
    expect(logins).toBe(1);
    expect(status).toMatchObject({ model: "XT9", firmware: "3.0.0.4.388", uptimeSeconds: 100, memoryPercent: 25, internet: { connected: true, receivedBytes: 1000 } });
    expect(status.clients).toHaveLength(1);
    // One broken answer must not hide the rest
    expect(status.unavailable).toEqual(["mesh units"]);
  });

  test("says so when the router leaves out traffic, memory or networks", async () => {
    sparse = true;
    const status = await (await monitorFor()).status();
    expect(status.unavailable).toEqual(["Wi-Fi networks", "internet status", "memory", "traffic", "mesh units"]);
  });

  test("reports usage, health and settings", async () => {
    const details = await (await monitorFor()).details();
    expect(details).toMatchObject({
      temperatureC: 64,
      ports: [{ name: "WAN", mbps: 1000 }],
      usage: {
        enabled: true,
        total: { downBytes: 100, upBytes: 10 },
        devices: [{ mac: "A0:00:00:00:00:02", name: "nas", downBytes: 60, upBytes: 4 }],
        apps: [{ name: "Netflix", downBytes: 50, upBytes: 1 }],
      },
    });
    expect(details.settings.find((s) => s.id === "firewall")).toMatchObject({ value: "Off", known: true });
    expect(details.unavailable).toEqual(["reconnections"]);
  });

  test("does not ask for usage when Traffic Analyzer is off", async () => {
    analyzer = "0";
    const { usage } = await (await monitorFor()).details();
    expect(usage).toEqual({ enabled: false, devices: [], apps: [] });
    expect(requests.join()).not.toContain("getWanTraffic");
  });

  test("lists what one device used, by app", async () => {
    const monitor = await monitorFor();
    expect(await monitor.deviceApps("a0:00:00:00:00:02")).toEqual([
      { name: "Zoom", downBytes: 40, upBytes: 9 },
      { name: "Spotify", downBytes: 30, upBytes: 2 },
    ]);
    expect(requests.at(-1)).toContain("client=A0%3A00%3A00%3A00%3A00%3A02&mode=detail");
    analyzer = "0";
    expect(await (await monitorFor()).deviceApps("A0:00:00:00:00:02")).toEqual([]);
  });

  test("reports what the firewall blocked and lets through, by device name", async () => {
    const monitor = await monitorFor();
    const firewall = await monitor.firewall();
    await monitor.firewall();
    expect(requests.filter((r) => r.includes("ConnStatus"))).toHaveLength(1); // kept for a few seconds
    expect(firewall).toMatchObject({
      threats: [{ device: "nas", kind: "Phishing", target: "bad.example", count: 1 }],
      threatsSince: 1_747_516_658_000,
      connections: [{ device: "nas", target: "142.251.1.1", port: 443, count: 1 }],
      unavailable: ["open ports"],
    });
    expect(firewall.openPorts).toBeUndefined();
  });

  test("reports the packet log, without the router's own internet address", async () => {
    expect(await (await monitorFor()).packets()).toMatchObject({ logging: "both", latest: [], unavailable: ["packet log"] });
    syslog = "Jan  1 10:00:00 kernel: DROP IN=eth0 OUT= MAC=00 SRC=203.0.113.5 DST=198.51.100.1 LEN=40 PROTO=TCP SPT=1 DPT=23 RES=0x00 SYN URGP=0 ";
    const packets = await (await monitorFor()).packets();
    expect(packets).toMatchObject({ attempts: 1, latest: [{ from: "203.0.113.5", to: "Your router", port: 23 }], unavailable: [] });
    expect(JSON.stringify(packets)).not.toContain("198.51.100.1");
  });

  test("sends the router nothing but a real hardware address", async () => {
    const monitor = await monitorFor();
    await expect(monitor.deviceApps("all")).rejects.toThrow(/address/);
    await expect(monitor.deviceApps("A0:00:00:00:00:02&mode=x")).rejects.toThrow(/address/);
    expect(requests).toEqual([]);
  });

  test("status and details opened together share one sign-in", async () => {
    const monitor = await monitorFor();
    await Promise.all([monitor.status(), monitor.details()]);
    expect(logins).toBe(1);
  });

  test("only ever reads: no settings endpoints and no Wi-Fi passwords", async () => {
    const monitor = await monitorFor();
    await monitor.status();
    await monitor.details();
    await monitor.firewall();
    await monitor.packets();
    expect(requests.every((r) => /^(POST \/(login|appGet)\.cgi |GET \/(getWanTraffic|ajax_coretmp|getIPSDetailEvent|Main_ConnStatus_Content|Main_IPTStatus_Content)\.asp)/.test(r))).toBe(true);
    expect(requests.join()).not.toMatch(/psk|passwd|apply/i);
  });

  test("does not retry a rejected password", async () => {
    const monitor = await monitorFor("wrong");
    await expect(monitor.status()).rejects.toThrow(/rejected/);
    await expect(monitor.status()).rejects.toThrow(/rejected/);
    expect(logins).toBe(1);
  });

  test("never sends the password to a router with a different certificate", async () => {
    const monitor = await monitorFor(PASSWORD, "AA:BB");
    await expect(monitor.status()).rejects.toThrow(/certificate/);
    expect(requests).toEqual([]);
  });

  test("signs in again when the session has ended", async () => {
    const monitor = await monitorFor();
    await monitor.status();
    token = "taken-over";
    expect((await monitor.status()).model).toBe("XT9");
    expect(logins).toBe(2);
  });

  test("shares one sign-in between simultaneous viewers, and signs out", async () => {
    const monitor = await monitorFor();
    await Promise.all([monitor.status(), monitor.status()]);
    expect(logins).toBe(1);
    await monitor.signOut();
    expect(logouts).toBe(1);
  });
});
