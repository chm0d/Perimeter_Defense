import http from "node:http";
import path from "node:path";
import express from "express";
import { WebSocketServer } from "ws";
import { config } from "./config";
import { discoverDevices } from "./discovery";
import { DeviceRegistry } from "./registry";
import { scanBluetooth } from "./scanners/bluetooth";
import { scanMock } from "./scanners/mock";
import { scanNetwork } from "./scanners/network";
import { scanWifi } from "./scanners/wifi";
import { startScanLoop } from "./scheduler";
import type { DeltaPayload, Protocol, ScannerState, ScanResult, SnapshotPayload } from "./types";
import { dashboardUrls } from "./utils/lan";
import { canManageAlerts } from "./security/access";
import { defaultGateway } from "./security/gateway";
import { SecurityMonitor } from "./security/monitor";
import { isAllowedOrigin } from "./utils/origin";

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: "/ws",
  verifyClient: ({ req }: { req: http.IncomingMessage }) => isAllowedOrigin(req.headers.origin, req.headers.host),
});

const registry = new DeviceRegistry({
  staleAfterMs: config.staleAfterMs,
  lostAfterMs: config.lostAfterMs,
  pruneLostAfterMs: config.pruneLostAfterMs,
  rssiWindowSize: config.rssiWindowSize,
});

// Mock devices must not be learned as real ones
const security = new SecurityMonitor({
  learningMs: config.securityLearningMs,
  file: config.mockMode ? undefined : config.securityFile,
});

let scannerStates: ScannerState[] = [
  { protocol: "wifi", source: "boot", healthy: false, lastCount: 0 },
  { protocol: "bluetooth", source: "boot", healthy: false, lastCount: 0 },
  { protocol: "network", source: "boot", healthy: false, lastCount: 0 },
];

app.use(express.static(path.join(process.cwd(), "public")));

app.get("/api/health", (_req, res) => {
  // The path would reveal the account name to everyone on the network
  const { securityFile: _private, ...settings } = config;
  res.json({
    now: Date.now(),
    config: settings,
    scanners: scannerStates,
  });
});

app.get("/api/snapshot", (_req, res) => {
  const { type: _type, ...snapshot } = snapshotPayload();
  res.json(snapshot);
});

app.post("/api/security/trust", express.json(), (req, res) => {
  if (!canManageAlerts(req.socket.remoteAddress, req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: "Alerts can only be marked as trusted from the computer running the dashboard." });
    return;
  }
  const id: unknown = req.body?.id;
  if (typeof id !== "string" || !security.trust(id)) {
    res.status(404).json({ error: "That alert no longer exists." });
    return;
  }
  emitDelta([], [], Date.now());
  res.json({ ok: true });
});

function broadcast(payload: DeltaPayload | SnapshotPayload): void {
  const encoded = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) {
      client.send(encoded);
    }
  }
}

function snapshotPayload(now = Date.now()): SnapshotPayload {
  return {
    type: "snapshot",
    generatedAt: now,
    devices: registry.getSnapshot(),
    stats: registry.getStats(now),
    scanners: scannerStates,
    security: security.status(now),
  };
}

function emitDelta(keys: string[], removedKeys: string[], now: number): void {
  if (wss.clients.size === 0) {
    return;
  }

  broadcast({
    type: "delta",
    generatedAt: now,
    updates: registry.getByKeys(keys),
    removedKeys,
    stats: registry.getStats(now),
    scanners: scannerStates,
    security: security.status(now),
  });
}

type Scanner = () => Promise<{ devices: ScanResult[]; state: ScannerState }>;

const scanners: Record<Protocol, Scanner> = {
  wifi: () => scanWifi(),
  bluetooth: () => scanBluetooth(Date.now(), config.bleScanDurationMs),
  network: () => scanNetwork(),
};

function mockScanner(protocol: Protocol): Scanner {
  return async () => {
    const devices = scanMock(protocol);
    return { devices, state: { protocol, source: "mock", healthy: true, lastCount: devices.length } };
  };
}

function setScannerState(state: ScannerState): void {
  scannerStates = scannerStates.map((current) => (current.protocol === state.protocol ? state : current));
}

async function scanAndPublish(scan: Scanner): Promise<void> {
  const { devices, state } = await scan();
  // Stamp with the finish time: scans take seconds, and devices were just seen.
  const now = Date.now();
  setScannerState({ ...state, lastScanAt: now });
  if (!config.mockMode && state.protocol === "network") {
    security.observeNetwork(devices, await defaultGateway(), now);
  } else if (!config.mockMode && state.protocol === "wifi") {
    security.observeWifi(devices, now);
  }
  // Always publish, so scanner errors reach the UI even when no devices changed.
  emitDelta(registry.ingest(devices, now), [], now);
}

function startScanner(protocol: Protocol): void {
  const scan = config.mockMode ? mockScanner(protocol) : scanners[protocol];
  startScanLoop(() => scanAndPublish(scan), config.scanIntervalMs, (error) => {
    console.error(`${protocol} scan failed:`, error);
    const now = Date.now();
    setScannerState({ protocol, source: "error", healthy: false, lastScanAt: now, lastError: String(error), lastCount: 0 });
    emitDelta([], [], now);
  });
}

function ageOnlyTick(): void {
  const now = Date.now();
  const changed = registry.age(now);
  const removed = registry.prune(now);
  if (changed.length > 0 || removed.length > 0) {
    emitDelta(changed, removed, now);
  }
}

wss.on("connection", (socket) => {
  socket.send(JSON.stringify(snapshotPayload()));

  socket.on("message", (rawMessage) => {
    const message = rawMessage.toString();
    if (message === "snapshot") {
      socket.send(JSON.stringify(snapshotPayload()));
    }
  });
});

server.listen(config.port, config.host, () => {
  console.log(`Dashboard listening on ${dashboardUrls(config.host, config.port).join(" and ")}`);
  if (config.mockMode) {
    console.log("Mock mode is active: scanning with synthetic nearby devices.");
  }

  // Independent loops, so fast scanners are not held up by slow ones.
  startScanner("wifi");
  startScanner("bluetooth");
  startScanner("network");
  if (config.discovery && !config.mockMode) {
    startScanLoop(discoverDevices, config.discoveryIntervalMs, (error) => console.error("Network discovery failed:", error));
  }
  setInterval(ageOnlyTick, 1000);
});
