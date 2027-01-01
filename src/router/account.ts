import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runCommand } from "../utils/command";
import type { RouterAccount } from "./monitor";

const KEYCHAIN_SERVICE = "RadioScope router";

/** Everything needed to reach the router except the password, which is in the Keychain. */
export class AccountStore {
  private loaded?: { mtimeMs: number; account: RouterAccount };

  constructor(private readonly file = process.env.ROUTER_FILE || path.join(process.cwd(), "data", "router.json")) {}

  /** Returns the same object until the file changes, so callers can tell when it has. */
  load(): RouterAccount | undefined {
    try {
      const { mtimeMs } = fs.statSync(this.file);
      if (this.loaded?.mtimeMs !== mtimeMs) {
        const account = JSON.parse(fs.readFileSync(this.file, "utf8")) as RouterAccount;
        if (!account.host || !account.port || !account.username || !account.fingerprint) return undefined;
        this.loaded = { mtimeMs, account };
      }
      return this.loaded?.account;
    } catch {
      this.loaded = undefined;
      return undefined;
    }
  }

  save(account: RouterAccount): void {
    fs.writeFileSync(this.file, JSON.stringify(account, null, 2), { mode: 0o600 });
  }

  remove(): void {
    fs.rmSync(this.file, { force: true });
  }
}

export async function readPassword(account: RouterAccount): Promise<string> {
  try {
    const output = await runCommand("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account.username, "-w"]);
    return output.replace(/\n$/, "");
  } catch {
    throw new Error("The router password is not available in the Keychain. Run ./perimeter-defense router-login.");
  }
}

/** Lets macOS ask for the password, so it never passes through this program's arguments. */
export function promptAndStorePassword(username: string): boolean {
  const args = ["add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", username, "-w"];
  return spawnSync("security", args, { stdio: "inherit" }).status === 0;
}

export function deletePassword(username: string): void {
  spawnSync("security", ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", username], { stdio: "ignore" });
}
