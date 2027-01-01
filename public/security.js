// The Security tab, and the alert cards it shares with the page about a device.
import { $, el, redraw } from "./dom.js";
import { deviceLink } from "./model.js";

const SEVERITY_LABELS = { high: "High", medium: "Medium", notice: "Notice" };

async function trust(alert, button, message) {
  button.disabled = true;
  try {
    const response = await fetch("/api/security/trust", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: alert.id }),
    });
    if (response.ok) return; // the live feed removes it from the list
    message.textContent = (await response.json()).error;
  } catch {
    message.textContent = "Could not reach the dashboard. Try again.";
  }
  button.disabled = false;
}

export function alertCard(alert, deviceKey) {
  const message = el("p", "security-message");
  const button = el("button", "button", alert.kind === "new-device" ? "I know this device" : "This is expected");
  button.type = "button";
  button.addEventListener("click", () => trust(alert, button, message));
  const actions = el("div", "security-actions", button);
  if (deviceKey) {
    const details = el("a", "button", "View device");
    details.href = deviceLink(deviceKey);
    actions.prepend(details);
  }
  return el(
    "article",
    `security-alert ${alert.severity}`,
    el("span", "severity", SEVERITY_LABELS[alert.severity]),
    el(
      "div",
      "security-body",
      el("h3", "security-title", alert.title),
      el("p", "security-detail", alert.detail),
      el("p", "security-time", `First seen ${new Date(alert.firstSeen).toLocaleString()}`),
      message,
    ),
    actions,
  );
}

export function drawSecurity({ alerts = [], learningUntil } = {}, devices) {
  const time = new Date(learningUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const learning = learningUntil ? `Learning what is normal until ${time}; new devices are accepted until then. ` : "";
  $("securitySummary").textContent = learning + (alerts.length ? "Check each item, and mark the ones you recognise." : "Nothing suspicious found.");
  const cards = alerts.map((alert) => {
    const key = alert.kind === "new-device" ? `network:${alert.id.replace("new-device ", "")}` : undefined;
    return { alert, key: devices.has(key) ? key : undefined };
  });
  // Cards are redrawn only when something visible changed, so buttons stay clickable
  redraw($("securityList"), cards.map(({ alert, key }) => [alert.id, alert.title, alert.detail, key]), () => cards.map(({ alert, key }) => alertCard(alert, key)));
}
