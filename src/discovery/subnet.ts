import os from "node:os";

export type LocalSubnet = { name: string; address: string; netmask: string; mac: string };
type Interfaces = Record<
  string,
  { address: string; netmask: string; mac: string; internal: boolean; family: string }[] | undefined
>;

const MAX_ADDRESSES = 1024; // a /22
const NO_MAC = "00:00:00:00:00:00";

const toNumber = (ip: string): number => ip.split(".").reduce((total, octet) => total * 256 + Number(octet), 0);
const toIp = (value: number): string => [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");

function isPrivate(ip: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

/** Private IPv4 networks on physical interfaces. VPN tunnels have no MAC and are left alone. */
export function localSubnets(interfaces: Interfaces = os.networkInterfaces()): LocalSubnet[] {
  return Object.entries(interfaces).flatMap(([name, addresses]) =>
    (addresses ?? [])
      .filter((a) => a.family === "IPv4" && !a.internal && a.mac !== NO_MAC && isPrivate(a.address))
      .map(({ address, netmask, mac }) => ({ name, address, netmask, mac })),
  );
}

/** Every other host address in the subnet, or in our own /24 if the subnet is very large. */
export function subnetHosts(address: string, netmask: string): string[] {
  const own = toNumber(address);
  let size = 2 ** 32 - toNumber(netmask);
  if (size > MAX_ADDRESSES) size = 256;
  const network = own - (own % size);
  const hosts: string[] = [];
  for (let host = network + 1; host < network + size - 1; host++) {
    if (host !== own) hosts.push(toIp(host));
  }
  return hosts;
}
