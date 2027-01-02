// Sets up or removes the router connection. Run through ./perimeter-defense router-login.
import { createInterface } from "node:readline/promises";
import { config } from "../config";
import { defaultGateway } from "../security/gateway";
import { AccountStore, deletePassword, promptAndStorePassword, readPassword } from "./account";
import { readFingerprint } from "./connection";
import { RouterMonitor } from "./monitor";
import { PairedDevices } from "./pairing";
import { dashboardUrls } from "../utils/lan";

const HTTPS_PORTS = [8443, 443];

async function findRouter(host: string): Promise<{ port: number; fingerprint: string }> {
  for (const port of HTTPS_PORTS) {
    try {
      return { port, fingerprint: await readFingerprint(host, port) };
    } catch {
      // Try the next port
    }
  }
  throw new Error(`No HTTPS admin page found at ${host}. In the router, set Administration > System > Local Access Config to HTTPS or BOTH.`);
}

async function login(store: AccountStore): Promise<void> {
  if (process.platform !== "darwin") throw new Error("This needs the macOS Keychain, so it only works on a Mac.");
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal window, because it asks for a password.");

  const host = process.env.ROUTER_HOST || (await defaultGateway());
  if (!host) throw new Error("Could not find your router. Set its address with ROUTER_HOST=192.168.1.1.");
  const { port, fingerprint } = await findRouter(host);

  console.log(`Router: https://${host}:${port}`);
  console.log(`Certificate fingerprint: ${fingerprint}\n`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const username = (await prompt.question("Router username [admin]: ")).trim() || "admin";
  prompt.close();

  console.log("Enter the router password twice. It is not shown, and is kept in your Mac's Keychain.");
  if (!promptAndStorePassword(username)) throw new Error("The password was not saved.");

  const account = { host, port, username, fingerprint };
  const monitor = new RouterMonitor({ account: () => account, password: readPassword, cacheMs: 0 });
  try {
    const status = await monitor.status();
    store.save(account);
    console.log(`\nConnected to ${status.model}: ${status.clients.length} devices, ${status.nodes.length} mesh units.`);
    if (status.unavailable.length > 0) console.log(`Not provided by this firmware: ${status.unavailable.join(", ")}.`);
    console.log("Open the Router tab on this Mac to see it.");
  } catch (error) {
    deletePassword(username);
    throw error;
  } finally {
    await monitor.signOut();
  }
}

function forget(store: AccountStore): void {
  const account = store.load();
  if (account) deletePassword(account.username);
  store.remove();
  console.log("The router connection and its saved password were removed.");
}

function share(): void {
  const urls = dashboardUrls("0.0.0.0", config.port).slice(1);
  if (urls.length === 0) throw new Error("This computer is not connected to a network.");
  const code = new PairedDevices().createCode(Date.now());
  console.log("Open this link once, on the device that should see the Router tab:\n");
  for (const url of urls) console.log(`  ${url}/pair/${code}`);
  console.log("\nIt works for one device and expires in 10 minutes.");
}

function unshare(): void {
  new PairedDevices().removeAll();
  console.log("Only this computer can see the Router tab now.");
}

const store = new AccountStore();
const commands: Record<string, () => void | Promise<void>> = {
  login: () => login(store),
  forget: () => forget(store),
  share,
  unshare,
};
Promise.resolve()
  .then(() => commands[process.argv[2] ?? ""]?.())
  .catch((error: unknown) => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
