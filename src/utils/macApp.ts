import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "./command";

/**
 * Runs an app bundle through `open` and returns its stdout. Launched this way the app
 * has its own privacy permissions; run directly, it would be judged by the terminal's.
 * `open` does not pass on exit codes, so missing output is treated as failure.
 */
export async function runMacApp(app: string, timeoutMs: number, openCommand = "open"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "perimeter-defense-"));
  const stdoutFile = path.join(dir, "stdout");
  const stderrFile = path.join(dir, "stderr");
  const read = (file: string) => fs.readFile(file, "utf8").catch(() => "");
  try {
    await runCommand(openCommand, ["-g", "-W", "-n", "--stdout", stdoutFile, "--stderr", stderrFile, app], timeoutMs);
    const output = await read(stdoutFile);
    if (!output.trim()) {
      throw new Error((await read(stderrFile)).trim() || `${path.basename(app)} produced no output`);
    }
    return output;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
