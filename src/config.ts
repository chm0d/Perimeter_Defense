export const config = {
  port: Number(process.env.PORT ?? 4020),
  scanIntervalMs: Number(process.env.SCAN_INTERVAL_MS ?? 3000),
  staleAfterMs: Number(process.env.STALE_AFTER_MS ?? 15000),
  lostAfterMs: Number(process.env.LOST_AFTER_MS ?? 45000),
  pruneLostAfterMs: Number(process.env.PRUNE_LOST_AFTER_MS ?? 10 * 60 * 1000),
  rssiWindowSize: Number(process.env.RSSI_WINDOW_SIZE ?? 5),
  mockMode: process.env.MOCK_MODE === "1",
};
