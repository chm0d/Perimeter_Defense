import { execFile } from "node:child_process";

export function runCommand(
  command: string,
  args: string[],
  timeoutMs = 8000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr?.trim() || error.message));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

const knownCommands = new Set<string>();

export async function commandExists(command: string): Promise<boolean> {
  if (knownCommands.has(command)) return true;
  try {
    await runCommand("which", [command], 2500);
    knownCommands.add(command);
    return true;
  } catch {
    return false;
  }
}
