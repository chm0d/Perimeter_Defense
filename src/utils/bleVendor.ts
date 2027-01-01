// Common Bluetooth SIG company identifiers, as advertised in BLE manufacturer data.
// Chip makers can appear here in place of the product's brand.
const COMPANIES = new Map<number, string>([
  [0x0002, "Intel Corp."],
  [0x0006, "Microsoft"],
  [0x004c, "Apple, Inc."],
  [0x0057, "Harman International Industries, Inc."],
  [0x0059, "Nordic Semiconductor ASA"],
  [0x006b, "Polar Electro OY"],
  [0x0075, "Samsung Electronics Co. Ltd."],
  [0x0087, "Garmin International, Inc."],
  [0x009e, "Bose Corporation"],
  [0x00e0, "Google"],
  [0x0103, "Bang & Olufsen A/S"],
  [0x012d, "Sony Corporation"],
  [0x0171, "Amazon.com Services LLC"],
  [0x01da, "Logitech International SA"],
  [0x027d, "HUAWEI Technologies Co., Ltd."],
  [0x02e5, "Espressif Systems (Shanghai) Co., Ltd."],
  [0x038f, "Xiaomi Inc."],
]);

export function vendorFromCompanyId(id: number): string | undefined {
  return COMPANIES.get(id);
}
