import http from "node:http";
import path from "node:path";
import express from "express";
import { WebSocketServer } from "ws";
import { config } from "./config";
import { DeviceRegistry } from "./registry";
import { scanBluetooth } from "./scanners/bluetooth";
import { scanMock } from "./scanners/mock";
import { scanNetwork } from "./scanners/network";
import { scanWifi } from "./scanners/wifi";
import type { DeltaPayload, ScannerState, SnapshotPayload } from "./types";

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

const registry = new DeviceRegistry({
  staleAfterMs: config.staleAfterMs,
  lostAfterMs: config.lostAfterMs,
  pruneLostAfterMs: config.pruneLostAfterMs,
  rssiWindowSize: config.rssiWindowSize,
});

let scannerStates: ScannerState[] = [
  { protocol: "wifi", source: "boot", healthy: false, lastCount: 0 },
  { protocol: "bluetooth", source: "boot", healthy: false, lastCount: 0 },
  { protocol: "network", source: "boot", healthy: false, lastCount: 0 },
];

app.use(express.static(path.join(process.cwd(), "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    now: Date.now(),
    config,
    scanners: scannerStates,
  });
});

app.get("/api/snapshot", (_req, res) => {
  res.json({
    generatedAt: Date.now(),
    devices: registry.getSnapshot(),
    stats: registry.getStats(),
    scanners: scannerStates,
  });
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
  };
}

function emitDelta(keys: string[], removedKeys: string[], now: number): void {
  if (keys.length === 0 && removedKeys.length === 0) {
    return;
  }

  const payload: DeltaPayload = {
    type: "delta",
    generatedAt: now,
    updates: registry.getByKeys(keys),
    removedKeys,
    stats: registry.getStats(now),
    scanners: scannerStates,
  };
  broadcast(payload);
}

async function scanOnce(): Promise<void> {
  const now = Date.now();

  if (config.mockMode) {
    const wifi = scanMock("wifi", now);
    const bluetooth = scanMock("bluetooth", now);
    const network = scanMock("network", now);
    scannerStates = [
      { protocol: "wifi", source: "mock", healthy: true, lastScanAt: now, lastCount: wifi.length },
      { protocol: "bluetooth", source: "mock", healthy: true, lastScanAt: now, lastCount: bluetooth.length },
      { protocol: "network", source: "mock", healthy: true, lastScanAt: now, lastCount: network.length },
    ];

    const changed = [...registry.ingest(wifi, now), ...registry.ingest(bluetooth, now), ...registry.ingest(network, now)];
    const aged = registry.age(now);
    const removed = registry.prune(now);
    emitDelta([...new Set([...changed, ...aged])], removed, now);
    return;
  }

  const [wifiResult, bluetoothResult, networkResult] = await Promise.all([
    scanWifi(now),
    scanBluetooth(now, config.bleScanDurationMs),
    scanNetwork(now),
  ]);
  scannerStates = [wifiResult.state, bluetoothResult.state, networkResult.state];

  const changed = [
    ...registry.ingest(wifiResult.devices, now),
    ...registry.ingest(bluetoothResult.devices, now),
    ...registry.ingest(networkResult.devices, now),
  ];
  const aged = registry.age(now);
  const removed = registry.prune(now);

  emitDelta([...new Set([...changed, ...aged])], removed, now);
}

function ageOnlyTick(): void {
  const now = Date.now();
  const changed = registry.age(now);
  const removed = registry.prune(now);
  emitDelta(changed, removed, now);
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

server.listen(config.port, () => {
  console.log(`Dashboard listening on http://localhost:${config.port}`);
  if (config.mockMode) {
    console.log("Mock mode is active: scanning with synthetic nearby devices.");
  }

  void scanOnce();
  setInterval(() => {
    void scanOnce();
  }, config.scanIntervalMs);

  setInterval(() => {
    ageOnlyTick();
  }, 1000);
});
