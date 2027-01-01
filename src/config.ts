import path from "node:path";

/** Reads a positive number, falling back when the setting is missing or invalid. */
export function readNumber(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const env = process.env;

export const config = {
  // Reachable from the LAN by default, without a login. Set HOST=127.0.0.1 to keep it on this computer.
  host: env.HOST || "0.0.0.0",
  port: readNumber(env.PORT, 4020),
  /** Pause between the end of one scan and the start of the next, per scanner. */
  scanIntervalMs: readNumber(env.SCAN_INTERVAL_MS, 3000),
  staleAfterMs: readNumber(env.STALE_AFTER_MS, 30_000),
  lostAfterMs: readNumber(env.LOST_AFTER_MS, 120_000),
  pruneLostAfterMs: readNumber(env.PRUNE_LOST_AFTER_MS, 30 * 60 * 1000),
  rssiWindowSize: readNumber(env.RSSI_WINDOW_SIZE, 5),
  bleScanDurationMs: readNumber(env.BLE_SCAN_DURATION_MS, 8000),
  /** Pause between sweeps of the local network for devices. DISCOVERY=0 turns them off. */
  discoveryIntervalMs: readNumber(env.DISCOVERY_INTERVAL_MS, 60_000),
  discovery: env.DISCOVERY !== "0",
  /** How long everything seen is accepted as normal, on first use and on a new network. */
  securityLearningMs: readNumber(env.SECURITY_LEARNING_MS, 10 * 60 * 1000),
  securityFile: env.SECURITY_FILE || path.join(process.cwd(), "data", "security.json"),
  mockMode: env.MOCK_MODE === "1",
};
