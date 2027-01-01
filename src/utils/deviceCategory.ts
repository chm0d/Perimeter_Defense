import type { Protocol } from "../types";

export type DeviceCategory =
  | "Router/AP"
  | "Phone/Tablet"
  | "Computer"
  | "Audio"
  | "Peripheral"
  | "Wearable"
  | "IoT"
  | "Unknown";

type Rule = { keywords: string[]; category: DeviceCategory };

const SPECIFIC_RULES: Rule[] = [
  { keywords: ["sony mobile"], category: "Phone/Tablet" },
  { keywords: ["lg electronics"], category: "Phone/Tablet" },
  { keywords: ["bang & olufsen", "bang olufsen"], category: "Audio" },
];

const ROUTER_KEYWORDS = [
  "cisco", "ubiquiti", "aruba", "netgear", "tp-link", "linksys", "mikrotik", "mikrotikls", "routerboard",
  "ruckus", "juniper", "meraki", "zyxel", "d-link", "fortinet", "sonicwall",
  "compal", "sercomm", "arcadyan", "sagemcom", "technicolor", "arris", "calix",
  "draytek", "buffalo", "actiontec", "zhone", "cambium",
];

const PHONE_KEYWORDS = [
  "apple", "samsung", "huawei", "xiaomi", "oneplus", "oppo", "vivo", "google",
  "motorola", "nokia", "zte", "honor", "realme", "infinix", "tecno", "htc",
  "nothing", "fairphone",
];

const COMPUTER_KEYWORDS = [
  "dell", "hewlett", "lenovo", "intel", "acer", "microsoft", "toshiba",
  "msi", "gigabyte", "asrock", "supermicro", "compaq", "fujitsu",
];

const AUDIO_KEYWORDS = [
  "sony", "bose", "harman", "jbl", "sennheiser", "beats", "sonos", "jabra",
  "plantronics", "skullcandy", "marshall", "audio-technica", "shure",
];

const PERIPHERAL_KEYWORDS = [
  "logitech", "corsair", "steelseries", "belkin", "brother", "canon", "epson",
  "lexmark", "xerox", "zebra", "hp inc", "kensington", "wacom",
];

const WEARABLE_KEYWORDS = [
  "fitbit", "garmin", "polar", "suunto", "whoop", "oura", "amazfit",
];

const IOT_KEYWORDS = [
  "nest", "ring", "ecobee", "philips", "signify", "ikea", "tuya", "espressif",
  "amazon", "wyze", "arlo", "august", "honeywell", "schneider", "siemens",
  "sonoff", "shelly", "wemo",
];

const GENERAL_RULES: { keywords: string[]; category: DeviceCategory }[] = [
  { keywords: WEARABLE_KEYWORDS, category: "Wearable" },
  { keywords: PERIPHERAL_KEYWORDS, category: "Peripheral" },
  { keywords: AUDIO_KEYWORDS, category: "Audio" },
  { keywords: IOT_KEYWORDS, category: "IoT" },
  { keywords: PHONE_KEYWORDS, category: "Phone/Tablet" },
  { keywords: COMPUTER_KEYWORDS, category: "Computer" },
  { keywords: ROUTER_KEYWORDS, category: "Router/AP" },
];

// Vendors that should map differently based on protocol
const WIFI_ROUTER_VENDORS = ["asus", "asustek", "huawei", "zte"];
const BT_AMBIGUOUS_VENDORS = ["apple"];
const BT_COMPUTER_VENDORS = ["asus", "asustek", "razer"];

const patterns = new Map<string[], RegExp>();

/** Whole-word match, so "ring" does not match "Engineering". */
function matchesAny(vendor: string, keywords: string[]): boolean {
  let pattern = patterns.get(keywords);
  if (!pattern) {
    // Keywords contain no regex special characters
    pattern = new RegExp(`(?<![a-z0-9])(?:${keywords.join("|")})(?![a-z0-9])`);
    patterns.set(keywords, pattern);
  }
  return pattern.test(vendor);
}

export function inferCategoryFromVendor(
  vendor?: string,
  protocol?: Protocol,
): DeviceCategory {
  if (!vendor) return "Unknown";
  const v = vendor.toLowerCase();

  // Check specific multi-word rules first
  for (const rule of SPECIFIC_RULES) {
    if (matchesAny(v, rule.keywords)) return rule.category;
  }

  // Protocol-aware disambiguation
  if (protocol === "wifi" && matchesAny(v, WIFI_ROUTER_VENDORS)) {
    return "Router/AP";
  }
  if (protocol === "bluetooth" && matchesAny(v, BT_COMPUTER_VENDORS)) {
    return "Computer";
  }

  // Apple's Bluetooth devices range from AirPods to Macs, so the vendor alone says nothing
  if (protocol === "bluetooth" && matchesAny(v, BT_AMBIGUOUS_VENDORS)) return "Unknown";

  // General keyword matching (order matters — more specific categories first)
  for (const rule of GENERAL_RULES) {
    if (matchesAny(v, rule.keywords)) return rule.category;
  }

  return "Unknown";
}
