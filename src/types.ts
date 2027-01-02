export type Protocol = "wifi" | "bluetooth" | "network";
export type DeviceStatus = "active" | "stale" | "lost";

export interface ScanResult {
  protocol: Protocol;
  id: string;
  name: string;
  mac?: string;
  rssi?: number;
  channel?: string;
  frequencyMhz?: number;
  band?: string;
  security?: string;
  vendor?: string;
  deviceType?: string;
  connectable?: boolean;
  source?: string;
  metadata?: Record<string, string | number | boolean | null>;
  seenAt: number;
}

export interface TrackedDevice extends ScanResult {
  key: string;
  firstSeen: number;
  lastSeen: number;
  seenCount: number;
  status: DeviceStatus;
  rssiAvg?: number;
  updatedAt: number;
}

export interface ScannerState {
  protocol: Protocol;
  source: string;
  healthy: boolean;
  lastScanAt?: number;
  lastError?: string;
  lastCount: number;
}

export interface SecurityAlert {
  id: string;
  kind: "router-changed" | "router-setting" | "weaker-wifi" | "unfamiliar-ap" | "new-device";
  severity: "high" | "medium" | "notice";
  title: string;
  detail: string;
  firstSeen: number;
  lastSeen: number;
}

export interface SecurityStatus {
  /** Set while the monitor is still learning what is normal on this network. */
  learningUntil?: number;
  alerts: SecurityAlert[];
}

export interface SnapshotPayload {
  type: "snapshot";
  generatedAt: number;
  devices: TrackedDevice[];
  stats: DashboardStats;
  scanners: ScannerState[];
  security: SecurityStatus;
}

export interface DeltaPayload {
  type: "delta";
  generatedAt: number;
  updates: TrackedDevice[];
  removedKeys: string[];
  stats: DashboardStats;
  scanners: ScannerState[];
  security: SecurityStatus;
}

export interface DashboardStats {
  totalSeen: number;
  activeCount: number;
  wifiActiveCount: number;
  bluetoothActiveCount: number;
  strongestWifiRssi?: number;
  strongestBluetoothRssi?: number;
  newLast5Min: number;
}

export interface RouterNode {
  mac: string;
  name: string;
  model: string;
  ip: string;
  online: boolean;
  firmware: string;
  updateAvailable: boolean;
  radios: { label: string; bssid: string }[];
  /** Signal of its wireless link to the main router. */
  uplinkRssi?: number;
}

export interface RouterClient {
  mac: string;
  name: string;
  ip: string;
  connection: string;
  rssi?: number;
  /** Link speeds as seen by the client. */
  downMbps?: number;
  upMbps?: number;
  /** The mesh unit it is connected to. */
  node?: string;
  guest: boolean;
}

export interface RouterNetwork {
  ssid: string;
  band: string;
  security: string;
  guest: boolean;
}

export interface RouterStatus {
  generatedAt: number;
  model: string;
  firmware: string;
  uptimeSeconds?: number;
  cpuPercent?: number;
  memoryPercent?: number;
  internet: { connected?: boolean; receivedBytes?: number; sentBytes?: number; downBps?: number; upBps?: number };
  networks: RouterNetwork[];
  nodes: RouterNode[];
  clients: RouterClient[];
  /** Parts the router did not provide in a form we understand. */
  unavailable: string[];
}

export interface RouterPort {
  name: string;
  /** Undefined if the router reported something we do not know. */
  connected?: boolean;
  mbps?: number;
}

export interface RouterRisk {
  id: string;
  severity: SecurityAlert["severity"];
  title: string;
  detail: string;
}

export interface RouterSetting {
  id: string;
  label: string;
  value: string;
  known: boolean;
  risks: RouterRisk[];
}

export interface Transferred {
  downBytes: number;
  upBytes: number;
}

/** Figures that change slowly or are costly for the router to collect. */
export interface RouterDetails {
  generatedAt: number;
  temperatureC?: number;
  ports: RouterPort[];
  settings: RouterSetting[];
  /** Devices that often had to rejoin the main router's Wi-Fi in the last 24 hours. */
  reconnecting: { mac: string; name: string; count: number; lastAt: string }[];
  /** The last 24 hours, collected by the router's Traffic Analyzer if that is on. */
  usage: {
    enabled?: boolean;
    total?: Transferred;
    devices: ({ mac: string; name: string } & Transferred)[];
    apps: ({ name: string } & Transferred)[];
  };
  unavailable: string[];
}

export interface FirewallProtection {
  id: string;
  label: string;
  value: string;
}

/** Something the router blocked, with how often it did. */
export interface FirewallThreat {
  /** The latest time, in the router's own clock. */
  at: string;
  kind: string;
  mac?: string;
  /** Name of the device that asked for it, or its address if unknown. */
  device: string;
  target: string;
  count: number;
}

export interface FirewallConnection {
  mac?: string;
  device: string;
  target: string;
  port?: number;
  protocol: string;
  answered: boolean;
  count: number;
}

export interface FirewallPort {
  port: string;
  protocol: string;
  openedBy: string;
  mac?: string;
  device: string;
  localPort: string;
}

export interface RouterFirewall {
  generatedAt: number;
  protections: FirewallProtection[];
  /** Undefined lists were not provided, which is not the same as empty. */
  threats?: FirewallThreat[];
  /** When the router started recording threats. */
  threatsSince?: number;
  connections?: FirewallConnection[];
  openPorts?: FirewallPort[];
  unavailable: string[];
}

/** A reply belongs to a connection that has already ended; it is not someone trying to get in. */
export type PacketKind = "attempt" | "ping" | "reply" | "other";

export interface LoggedPacket {
  /** In the router's own clock, without the year. */
  at: string;
  dropped: boolean;
  kind: PacketKind;
  protocol: string;
  port?: number;
  from: string;
  fromMac?: string;
  to: string;
  toMac?: string;
}

/** What the firewall did with individual packets, as far back as the router's log goes. */
export interface RouterPackets {
  generatedAt: number;
  /** Which packets the router logs: none, drop, accept or both. */
  logging?: string;
  since?: string;
  dropped: number;
  allowed: number;
  /** Dropped packets from the internet that tried to start something. */
  attempts: number;
  sources: { address: string; count: number; ports: number; lastAt: string }[];
  ports: { protocol: string; port?: number; count: number; sources: number }[];
  latest: LoggedPacket[];
  unavailable: string[];
}
