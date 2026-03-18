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

export interface SnapshotPayload {
  type: "snapshot";
  generatedAt: number;
  devices: TrackedDevice[];
  stats: DashboardStats;
  scanners: ScannerState[];
}

export interface DeltaPayload {
  type: "delta";
  generatedAt: number;
  updates: TrackedDevice[];
  removedKeys: string[];
  stats: DashboardStats;
  scanners: ScannerState[];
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
