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
  kind: "router-changed" | "weaker-wifi" | "unfamiliar-ap" | "new-device";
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
