// Distance estimates from signal strength. These are rough: walls, bodies and
// antenna orientation can easily change the result by a factor of two or more.

const PATH_LOSS_EXPONENT = 2.7;
const BLUETOOTH_DBM_AT_1M = -59; // typical for a device transmitting at 0 dBm
const WIFI_DBM_AT_1M = { "2.4GHz": -40, "5GHz": -47, "6GHz": -49 };

export const RADAR_MAX_METERS = 12;

function referenceDbm(device) {
  if (device.protocol === "bluetooth") {
    return BLUETOOTH_DBM_AT_1M + (device.metadata?.txPower ?? 0);
  }
  return WIFI_DBM_AT_1M[device.band] ?? WIFI_DBM_AT_1M["2.4GHz"];
}

export function estimateDistance(device) {
  const rssi = device.rssiAvg ?? device.rssi;
  if (typeof rssi !== "number") return null;
  return Math.pow(10, (referenceDbm(device) - rssi) / (10 * PATH_LOSS_EXPONENT));
}

/** Position from the radar's centre (0) to its outer ring (1). Most devices are near, so they get more room. */
export function radarFraction(meters) {
  return Math.sqrt(Math.min(meters, RADAR_MAX_METERS) / RADAR_MAX_METERS);
}
