// What the router's firewall lets through now, and what it has blocked.
import { $, el, redraw } from "./dom.js";
import { deviceName, facts, longTable, section, table } from "./figures.js";

const SERVICES = {
  21: "FTP", 22: "SSH", 23: "Telnet", 25: "Mail", 53: "DNS", 80: "Web (HTTP)", 123: "Clock (NTP)", 443: "Web (HTTPS)", 445: "Windows file sharing", 853: "DNS (encrypted)", 993: "Mail",
  1433: "SQL Server", 3306: "MySQL", 3389: "Remote Desktop", 5060: "Internet calls (SIP)", 5900: "Screen sharing (VNC)",
  5222: "Messaging", 5223: "Apple notifications", 5228: "Google notifications", 8883: "Smart home (MQTT)",
};

export function serviceName({ protocol, port }) {
  if (protocol === "ICMP") return "Ping";
  return SERVICES[port] ?? [protocol, port].filter(Boolean).join(" ");
}

/** One row per device, with the most open connections first. */
export function connectionsByDevice(connections) {
  const devices = new Map();
  for (const { mac, device, target, answered, count } of connections) {
    const row = devices.get(mac ?? device) ?? { mac, device, open: 0, servers: new Set(), unanswered: 0 };
    if (answered) {
      row.open += count;
      row.servers.add(target);
    } else row.unanswered += count;
    devices.set(mac ?? device, row);
  }
  return [...devices.values()]
    .map((row) => ({ ...row, servers: row.servers.size }))
    .sort((a, b) => b.open - a.open || b.unanswered - a.unanswered);
}

const OPENED_BY = { VSERVER: "Your own rule", VUPNP: "The device itself (UPnP)", UPNP: "The device itself (UPnP)" };

/** `linked` holds the addresses of devices with a page, and `expanded` the tables shown in full. */
export function drawFirewall(firewall, linked, expanded, toggle) {
  const { protections, threats, threatsSince, connections, openPorts } = firewall;
  const links = [...linked];
  const since = threatsSince ? ` since ${new Date(threatsSince).toLocaleDateString()}` : "";
  const sum = (rows) => rows.reduce((total, row) => total + row.count, 0);

  const figures = [
    ["Firewall", protections.find((protection) => protection.id === "firewall")?.value ?? "-"],
    ["Blocked", threats ? String(sum(threats)) : "-"],
    ["Last blocked", threats ? threats[0]?.at.slice(0, 10) ?? "Never" : "-"],
    ["Open connections", connections ? String(sum(connections.filter((connection) => connection.answered))) : "-"],
    ["Open ports", openPorts ? String(openPorts.length) : "-"],
  ];
  redraw($("firewallFacts"), figures, () => [facts(figures)]);

  redraw($("firewallThreats"), [threats, since, links, expanded.has("threats")], () => {
    if (!threats) return [];
    if (threats.length === 0) return [section("Blocked threats", `The router has not blocked anything${since}.`)];
    const rows = threats.map((threat) => [
      threat.target, el("span", "router-flag", threat.kind), deviceName(threat.mac, threat.device, linked), String(threat.count), threat.at.slice(0, 16),
    ]);
    return [longTable(`Blocked threats${since}`, ["Blocked", "Reason", "From", "Times", "Last time"], rows, expanded.has("threats"), () => toggle("threats"))];
  });

  redraw($("firewallDevices"), [connections, links, expanded.has("devices")], () => {
    if (!connections) return [];
    const rows = connectionsByDevice(connections).map((row) => [
      deviceName(row.mac, row.device, linked), String(row.open), String(row.servers), String(row.unanswered),
    ]);
    return [longTable("Activity by device, now", ["Device", "Open", "Servers", "No answer"], rows, expanded.has("devices"), () => toggle("devices"))];
  });

  redraw($("firewallConnections"), [connections, links, expanded.has("connections")], () => {
    if (!connections) return [];
    const rows = connections.map((connection) => [
      deviceName(connection.mac, connection.device, linked), connection.target, serviceName(connection),
      connection.answered ? "Open" : "No answer", String(connection.count),
    ]);
    return [longTable("Connections, now", ["Device", "Server", "Service", "State", "Count"], rows, expanded.has("connections"), () => toggle("connections"))];
  });

  const settings = protections.map(({ label, value }) => [label, value]);
  redraw($("firewallProtections"), settings, () => [table("Protection", ["Setting", "Now"], settings, "")]);

  redraw($("firewallPorts"), [openPorts, links], () => {
    if (!openPorts) return [];
    if (openPorts.length === 0) return [section("Ports open to the internet", "None.")];
    const rows = openPorts.map((port) => [
      `${port.port} ${port.protocol}`, deviceName(port.mac, port.device, linked), OPENED_BY[port.openedBy] ?? (port.openedBy || "-"),
    ]);
    return [table("Ports open to the internet", ["Port", "Leads to", "Opened by"], rows)];
  });
}
