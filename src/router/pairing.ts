import { createHash, randomBytes, randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const COOKIE = "radioscope_router";
const CODE_LENGTH = 8;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no characters that look alike
const CODE_LIFETIME_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const COOKIE_LIFETIME_SECONDS = 365 * 24 * 60 * 60;

type State = { code?: { hash: string; expiresAt: number; attempts: number }; devices: string[] };

const hash = (value: string): string => createHash("sha256").update(value).digest("hex");

/**
 * Other devices that may see the router's statistics. A short one-time code, shown on this
 * computer, is exchanged for a long random cookie. Only hashes are stored.
 */
export class PairedDevices {
  constructor(private readonly file = process.env.PAIRING_FILE || path.join(process.cwd(), "data", "paired.json")) {}

  createCode(now: number): string {
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    this.save({ ...this.load(), code: { hash: hash(code), expiresAt: now + CODE_LIFETIME_MS, attempts: 0 } });
    return code;
  }

  /** Exchanges a valid code for a device token. */
  redeem(code: string, now: number): string | undefined {
    const state = this.load();
    const pending = state.code;
    if (!pending) return undefined;
    if (now > pending.expiresAt || hash(code.toUpperCase()) !== pending.hash) {
      pending.attempts++;
      const usable = now <= pending.expiresAt && pending.attempts < MAX_ATTEMPTS;
      this.save({ ...state, code: usable ? pending : undefined });
      return undefined;
    }
    const token = randomBytes(32).toString("base64url");
    this.save({ devices: [...state.devices, hash(token)] });
    return token;
  }

  isPaired(cookieHeader: string | undefined): boolean {
    const token = cookieHeader
      ?.split(";")
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    return Boolean(token) && this.load().devices.includes(hash(token!));
  }

  removeAll(): void {
    fs.rmSync(this.file, { force: true });
  }

  static cookie(token: string): string {
    return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_LIFETIME_SECONDS}`;
  }

  private load(): State {
    try {
      const state = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<State>;
      return { code: state.code, devices: Array.isArray(state.devices) ? state.devices : [] };
    } catch {
      return { devices: [] };
    }
  }

  private save(state: State): void {
    fs.writeFileSync(this.file, JSON.stringify(state, null, 2), { mode: 0o600 });
  }
}
