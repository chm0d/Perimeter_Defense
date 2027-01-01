import fs from "node:fs";
import type { RouterSetting, ScanResult, SecurityAlert, SecurityStatus } from "../types";
import { lookupVendorByMac } from "../utils/vendor";

type KnownNetwork = { security: number; bssids: string[] };

/** What is normal here. Alerts carry the change that trusting them makes to this. */
type State = {
  learningUntil?: number;
  devices: string[];
  /** "ip mac" pairs, so that several networks can use the same router IP. */
  routers: string[];
  networks: Record<string, KnownNetwork>;
  /** Risky router settings that were accepted. */
  settings: string[];
  alerts: StoredAlert[];
};

type Trust =
  | { device: string }
  | { router: string }
  | { setting: string }
  | { ssid: string; bssid: string; security: number };

type StoredAlert = SecurityAlert & { trust: Trust };
type Finding = Omit<StoredAlert, "firstSeen" | "lastSeen">;

const SEVERITY_ORDER = { high: 0, medium: 1, notice: 2 };
const SECURED = 2;
/** Keeps a flood of made-up devices from growing the list without limit. */
const MAX_NOTICES = 200;

function emptyState(): State {
  return { devices: [], routers: [], networks: {}, settings: [], alerts: [] };
}

/** Higher is stronger. WPA2 and WPA3 count as equal: many routers offer both. */
function securityLevel(security: string | undefined): number | undefined {
  if (!security) return undefined;
  if (/WPA[23]/i.test(security)) return 3;
  if (/WPA/i.test(security)) return SECURED;
  if (/WEP/i.test(security)) return 1;
  return /^(open|none)$/i.test(security) ? 0 : undefined;
}

/** Radios of one router differ in the first and last parts of their address only. */
function hardwareFamily(bssid: string): string {
  return bssid.split(":").slice(1, 3).join(":");
}

export class SecurityMonitor {
  private readonly learningMs: number;
  private readonly file?: string;
  private state: State;

  constructor(options: { learningMs: number; file?: string }) {
    this.learningMs = options.learningMs;
    this.file = options.file;
    this.state = this.load();
  }

  /** Compares the devices on the network with what is known. Returns whether alerts changed. */
  observeNetwork(devices: ScanResult[], gatewayIp: string | undefined, now: number): boolean {
    const present = devices.filter((device) => device.mac && !device.metadata?.self);
    const router = present.find((device) => gatewayIp && device.metadata?.ip === gatewayIp);
    const others = present.filter((device) => device !== router);
    // Too little to judge by, for example while connecting
    if (!router && others.length === 0) return false;

    return this.update(() => {
      const routerKey = router && `${gatewayIp} ${router.mac}`;
      const known = new Set(this.state.devices);
      const routerTrusted = routerKey !== undefined && this.state.routers.includes(routerKey);
      const mostlyKnown = others.length > 0 && others.filter((d) => known.has(d.mac!)).length * 2 >= others.length;

      if (!routerTrusted && !mostlyKnown) {
        // First run, or this computer has moved to a different network
        if (!router) return;
        this.state.learningUntil = now + this.learningMs;
        this.state.routers.push(routerKey!);
      } else if (router && !routerTrusted) {
        const owner = others.find((device) => device.mac === router.mac);
        this.raise(
          {
            id: `router-changed ${routerKey}`,
            kind: "router-changed",
            severity: "high",
            title: `Your router's hardware address changed (${gatewayIp})`,
            detail:
              `It is now ${router.mac}${owner ? `, which belongs to ${owner.name} (${owner.metadata?.ip})` : ""}. ` +
              "Another device may be intercepting your traffic. If you just replaced or reset your router, this is expected.",
            trust: { router: routerKey! },
          },
          now,
        );
      }

      const learning = this.isLearning(now);
      for (const device of present) {
        if (known.has(device.mac!)) continue;
        if (learning) {
          this.state.devices.push(device.mac!);
          known.add(device.mac!);
        } else {
          this.raise(this.newDevice(device), now);
        }
      }
    });
  }

  /** Looks for access points imitating a known network. Returns whether alerts changed. */
  observeWifi(networks: ScanResult[], now: number): boolean {
    return this.update(() => {
      this.state.learningUntil ??= now + this.learningMs;
      for (const { name: ssid, mac: bssid, security } of networks) {
        const level = securityLevel(security);
        // Networks without a visible name get a generated one
        if (!bssid || level === undefined || !ssid || ssid === "<hidden>" || ssid.startsWith("Network (ch")) continue;

        const known = Object.hasOwn(this.state.networks, ssid) ? this.state.networks[ssid] : undefined;
        if (!known) {
          this.state.networks[ssid] = { security: level, bssids: [bssid] };
          continue;
        }
        if (this.isLearning(now)) {
          this.learnNetwork(ssid, bssid, level);
          continue;
        }

        const vendor = lookupVendorByMac(bssid) ?? "unknown maker";
        const familiar = known.bssids.some((other) => hardwareFamily(other) === hardwareFamily(bssid));
        const trust = { ssid, bssid, security: level };
        if (level < known.security) {
          this.raise(
            {
              id: `weaker-wifi ${bssid} ${ssid}`,
              kind: "weaker-wifi",
              severity: "high",
              title: `"${ssid}" is being broadcast with weaker security`,
              detail: `Access point ${bssid} (${vendor}) uses ${security}, less than this network normally has. It may be a fake hotspot: do not join it or enter your password.`,
              trust,
            },
            now,
          );
        } else if (!familiar && known.security >= SECURED) {
          this.raise(
            {
              id: `unfamiliar-ap ${bssid} ${ssid}`,
              kind: "unfamiliar-ap",
              severity: "medium",
              title: `Unfamiliar access point using the name "${ssid}"`,
              detail: `${bssid} (${vendor}) does not match the hardware seen before for this network. Expected if you or the owner added an extender or a new router.`,
              trust,
            },
            now,
          );
        } else if (!known.bssids.includes(bssid)) {
          known.bssids.push(bssid);
        }
      }
    });
  }

  /** Flags risky settings of a router, and forgets them once they are switched off. */
  observeRouter(router: string, settings: RouterSetting[], now: number): boolean {
    return this.update(() => {
      for (const { id, risks, known } of settings) {
        if (!known) continue;
        const prefix = `${router} ${id} `;
        const current = new Set(risks.map((risk) => prefix + risk.id));
        const isGone = (key: string) => key.startsWith(prefix) && !current.has(key);
        this.state.settings = this.state.settings.filter((key) => !isGone(key));
        this.state.alerts = this.state.alerts.filter(({ trust }) => !("setting" in trust && isGone(trust.setting)));
        for (const { id: riskId, ...risk } of risks) {
          const key = prefix + riskId;
          if (this.state.settings.includes(key)) continue;
          this.raise({ id: `router-setting ${key}`, kind: "router-setting", ...risk, trust: { setting: key } }, now);
        }
      }
    });
  }

  /** Accepts what an alert is about as normal, and removes it. */
  trust(id: string): boolean {
    const alert = this.state.alerts.find((candidate) => candidate.id === id);
    if (!alert) return false;
    this.update(() => {
      const { trust } = alert;
      if ("device" in trust) this.state.devices.push(trust.device);
      else if ("router" in trust) this.state.routers.push(trust.router);
      else if ("setting" in trust) this.state.settings.push(trust.setting);
      else this.learnNetwork(trust.ssid, trust.bssid, trust.security);
      this.state.alerts = this.state.alerts.filter((other) => other !== alert);
    });
    return true;
  }

  /** Router settings are left out for viewers who may not see the router. */
  status(now: number, show = { router: true }): SecurityStatus {
    return {
      learningUntil: this.isLearning(now) ? this.state.learningUntil : undefined,
      alerts: this.state.alerts
        .filter((alert) => show.router || alert.kind !== "router-setting")
        .map(({ trust: _internal, ...alert }) => alert)
        .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.firstSeen - a.firstSeen),
    };
  }

  private isLearning(now: number): boolean {
    return this.state.learningUntil === undefined || now < this.state.learningUntil;
  }

  private newDevice(device: ScanResult): Finding {
    const mac = device.mac!;
    const maker = device.metadata?.privateMac
      ? "It uses a private address, as phones and laptops do; those can change, so this may be a device you know."
      : `Maker: ${lookupVendorByMac(mac) ?? "unknown"}`;
    return {
      id: `new-device ${mac}`,
      kind: "new-device",
      severity: "notice",
      title: `New device on your network: ${device.name}`,
      detail: `${device.metadata?.ip}, ${mac}. ${maker}`,
      trust: { device: mac },
    };
  }

  private learnNetwork(ssid: string, bssid: string, security: number): void {
    const known = this.state.networks[ssid];
    known.security = Math.min(known.security, security);
    if (!known.bssids.includes(bssid)) known.bssids.push(bssid);
  }

  private raise(finding: Finding, now: number): void {
    const existing = this.state.alerts.find((alert) => alert.id === finding.id);
    if (existing) {
      Object.assign(existing, finding, { lastSeen: now });
    } else if (finding.severity !== "notice" || this.state.alerts.filter((a) => a.severity === "notice").length < MAX_NOTICES) {
      this.state.alerts.push({ ...finding, firstSeen: now, lastSeen: now });
      console.warn(`Security ${finding.severity}: ${JSON.stringify(finding.title)}`);
    }
  }

  /** Applies a change, saving if anything lasting changed. Returns whether alerts changed. */
  private update(change: () => void): boolean {
    // lastSeen changes on every scan, which is not worth a write
    const lasting = () => JSON.stringify(this.state, (key, value) => (key === "lastSeen" ? undefined : value));
    const alertsBefore = JSON.stringify(this.state.alerts);
    const before = lasting();
    change();
    if (lasting() !== before) this.save();
    return JSON.stringify(this.state.alerts) !== alertsBefore;
  }

  private load(): State {
    if (!this.file || !fs.existsSync(this.file)) return emptyState();
    try {
      return { ...emptyState(), ...(JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<State>) };
    } catch (error) {
      console.error(`Could not read ${this.file}, so known devices will be learned again:`, error);
      return emptyState();
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      const temporary = `${this.file}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(this.state, null, 2), { mode: 0o600 });
      fs.renameSync(temporary, this.file);
    } catch (error) {
      console.error(`Could not save ${this.file}:`, error);
    }
  }
}
