import dgram from "node:dgram";
import { setTimeout as sleep } from "node:timers/promises";
import { type DeviceIdentity, type DnsRecord, SERVICE_QUERIES, decodeRecords, encodeQuery, identifyDevices, reverseName } from "./mdns";
import { localSubnets, subnetHosts } from "./subnet";

const DISCARD_PORT = 9;
const MDNS_PORT = 5353;
const MDNS_GROUP = "224.0.0.251";
const BATCH_SIZE = 32;
const BATCH_GAP_MS = 25;
const REPLY_WAIT_MS = 2500;
const IDENTITY_TTL_MS = 30 * 60 * 1000;

const identities = new Map<string, DeviceIdentity & { seenAt: number }>();

/** What devices have called themselves recently, by IP address. */
export function knownIdentities(now = Date.now()): Map<string, DeviceIdentity> {
  for (const [ip, identity] of identities) {
    if (now - identity.seenAt > IDENTITY_TTL_MS) identities.delete(ip);
  }
  return identities;
}

/** Opens a UDP socket on one interface, and always closes it again. */
async function withSocket(address: string, use: (socket: dgram.Socket) => Promise<void>): Promise<void> {
  const socket = dgram.createSocket("udp4");
  // Unreachable hosts are expected; they must not crash the server
  socket.on("error", () => {});
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, address, () => {
        socket.off("error", reject);
        resolve();
      });
    });
    await use(socket);
  } finally {
    socket.close();
  }
}

/**
 * Sends one empty packet to every address. The system must resolve each address first, so
 * every device that is present lands in the ARP table, even if it ignores the packet.
 */
async function sweep(address: string, hosts: string[]): Promise<void> {
  await withSocket(address, async (socket) => {
    for (let i = 0; i < hosts.length; i += BATCH_SIZE) {
      for (const host of hosts.slice(i, i + BATCH_SIZE)) {
        socket.send(Buffer.alloc(0), DISCARD_PORT, host, () => {});
      }
      await sleep(BATCH_GAP_MS);
    }
  });
}

async function askNames(address: string, hosts: string[]): Promise<void> {
  const records: DnsRecord[] = [];
  await withSocket(address, async (socket) => {
    socket.on("message", (message) => records.push(...decodeRecords(message)));
    socket.setMulticastInterface(address);
    const questions = [...SERVICE_QUERIES, ...hosts.map(reverseName)];
    for (let i = 0; i < questions.length; i += BATCH_SIZE) {
      socket.send(encodeQuery(questions.slice(i, i + BATCH_SIZE)), MDNS_PORT, MDNS_GROUP, () => {});
      await sleep(BATCH_GAP_MS);
    }
    await sleep(REPLY_WAIT_MS);
  });
  const seenAt = Date.now();
  for (const [ip, identity] of identifyDevices(records)) {
    const previous = identities.get(ip);
    // Replies get lost, so keep services from earlier rounds
    const services = [...new Set([...(previous?.services ?? []), ...identity.services])];
    const name = identity.services.length > 0 || !previous?.name ? identity.name : previous.name;
    identities.set(ip, { name, services, seenAt });
  }
}

/** Finds and names the devices on this computer's own private networks. */
export async function discoverDevices(): Promise<void> {
  await Promise.all(
    localSubnets().map(async ({ address, netmask }) => {
      const hosts = subnetHosts(address, netmask);
      await sweep(address, hosts);
      await askNames(address, hosts);
    }),
  );
}
