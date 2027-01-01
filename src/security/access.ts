import os from "node:os";
import { isAllowedOrigin } from "../utils/origin";

function ownAddresses(): string[] {
  return Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).map((a) => a.address));
}

/**
 * The dashboard has no login, so only this computer may mark alerts as trusted. Otherwise
 * an intruder on the network could clear the alert about themselves.
 */
export function canManageAlerts(
  remoteAddress: string | undefined,
  origin: string | undefined,
  host: string | undefined,
  own: string[] = ownAddresses(),
): boolean {
  const remote = remoteAddress?.replace(/^::ffff:/, "") ?? "";
  // A domain name here would mean another site has pointed its name at us
  const directHost = /^(localhost|\d+\.\d+\.\d+\.\d+)(:\d+)?$/.test(host ?? "");
  return own.includes(remote) && directHost && isAllowedOrigin(origin, host);
}
