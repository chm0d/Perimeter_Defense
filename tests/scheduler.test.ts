import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startScanLoop } from "../src/scheduler";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const slowScan = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

test("never overlaps scans that outlast the interval", async () => {
  let running = 0;
  let peak = 0;
  let completed = 0;
  const stop = startScanLoop(async () => {
    peak = Math.max(peak, ++running);
    await slowScan(8000);
    running--;
    completed++;
  }, 3000);
  await vi.advanceTimersByTimeAsync(30_000);
  stop();
  expect(peak).toBe(1);
  expect(completed).toBe(3); // finishes at 8s, 19s, 30s
});

test("keeps scanning after a scan throws", async () => {
  const errors: unknown[] = [];
  let calls = 0;
  const stop = startScanLoop(
    async () => {
      calls++;
      throw new Error("boom");
    },
    1000,
    (error) => errors.push(error),
  );
  await vi.advanceTimersByTimeAsync(2500);
  stop();
  expect(calls).toBe(3);
  expect(errors).toHaveLength(3);
});

test("stop prevents further scans", async () => {
  let calls = 0;
  const stop = startScanLoop(async () => void calls++, 1000);
  await vi.advanceTimersByTimeAsync(500);
  stop();
  await vi.advanceTimersByTimeAsync(5000);
  expect(calls).toBe(1);
});
