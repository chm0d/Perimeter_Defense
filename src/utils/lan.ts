import os from "node:os";

type Interfaces = Record<string, { address: string; family: string; internal: boolean }[] | undefined>;

/** The addresses the dashboard can be opened at, given the host it listens on. */
export function dashboardUrls(
  host: string,
  port: number,
  interfaces: Interfaces = os.networkInterfaces(),
): string[] {
  if (host === "127.0.0.1") return [`http://localhost:${port}`];
  if (host !== "0.0.0.0") return [`http://${host}:${port}`];
  const lan = Object.values(interfaces)
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === "IPv4" && !address.internal)
    .map((address) => address.address);
  return ["localhost", ...lan].map((name) => `http://${name}:${port}`);
}
