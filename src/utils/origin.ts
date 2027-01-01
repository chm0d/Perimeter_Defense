/**
 * Browsers let any website open a WebSocket to localhost, so only accept
 * connections from our own page. Non-browser clients send no Origin header.
 */
export function isAllowedOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
