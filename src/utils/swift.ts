import fs from "node:fs";
import { runCommand } from "./command";

export function needsBuild(source: string, binary: string): boolean {
  if (!fs.existsSync(binary)) return true;
  return fs.existsSync(source) && fs.statSync(source).mtimeMs > fs.statSync(binary).mtimeMs;
}

/** Compiles a Swift helper if it is missing or out of date. Throws if compilation fails. */
export async function ensureSwiftBinary(source: string, binary: string, frameworks: string[]): Promise<void> {
  if (!needsBuild(source, binary)) return;
  const frameworkArgs = frameworks.flatMap((name) => ["-framework", name]);
  await runCommand("swiftc", ["-O", ...frameworkArgs, source, "-o", binary], 60_000);
}
