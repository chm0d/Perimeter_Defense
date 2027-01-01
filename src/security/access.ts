import os from "node:os";
import { isAllowedOrigin } from "../utils/origin";

function ownAddresses(): string[] {
  return Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).map((a) => a.address));
}

/** Whether our own page, opened by address, made the request. */
function isOwnPage(origin: string | undefined, host: string | undefined): boolean {
  // A domain name here would mean another site has pointed its name at us
  const directHost = /^(localhost|\d+\.\d+\.\d+\.\d+)(:\d+)?$/.test(host ?? "");
  return directHost && isAllowedOrigin(origin, host);
}

/**
 * Whether a request was made on this computer. The dashboard has no login, so managing
 * alerts relies on this: an intruder must not clear the alert about themselves.
 */
export function isLocalRequest(
  remoteAddress: string | undefined,
  origin: string | undefined,
  host: string | undefined,
  own: string[] = ownAddresses(),
): boolean {
  const remote = remoteAddress?.replace(/^::ffff:/, "") ?? "";
  return own.includes(remote) && isOwnPage(origin, host);
}

/** Router statistics are for this computer and for devices paired with it. */
export function canViewRouter(
  remoteAddress: string | undefined,
  origin: string | undefined,
  host: string | undefined,
  paired: boolean,
  own: string[] = ownAddresses(),
): boolean {
  return isLocalRequest(remoteAddress, origin, host, own) || (paired && isOwnPage(origin, host));
}
