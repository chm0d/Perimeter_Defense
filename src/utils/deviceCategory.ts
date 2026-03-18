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
  "cisco", "ubiquiti", "aruba", "netgear", "tp-link", "linksys", "mikrotik",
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
const WIFI_ROUTER_VENDORS = ["asus", "huawei", "zte"];
const BT_COMPUTER_VENDORS = ["asus", "razer"];

export function inferCategoryFromVendor(
  vendor?: string,
  protocol?: Protocol,
): DeviceCategory {
  if (!vendor) return "Unknown";
  const v = vendor.toLowerCase();

  // Check specific multi-word rules first
  for (const rule of SPECIFIC_RULES) {
    if (rule.keywords.some((kw) => v.includes(kw))) return rule.category;
  }

  // Protocol-aware disambiguation
  if (protocol === "wifi" && WIFI_ROUTER_VENDORS.some((kw) => v.includes(kw))) {
    return "Router/AP";
  }
  if (protocol === "bluetooth" && BT_COMPUTER_VENDORS.some((kw) => v.includes(kw))) {
    return "Computer";
  }

  // General keyword matching (order matters — more specific categories first)
  for (const rule of GENERAL_RULES) {
    if (rule.keywords.some((kw) => v.includes(kw))) return rule.category;
  }

  return "Unknown";
}
