import http from "node:http";
import tls from "node:tls";

const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export class CertificateChangedError extends Error {}

/**
 * Routers use self-signed certificates, so instead of a certificate authority we rely on
 * the fingerprint recorded when the user set up the connection.
 */
function connect(host: string, port: number): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => resolve(socket));
    socket.once("error", reject);
    socket.once("timeout", () => socket.destroy(new Error(`The router at ${host}:${port} did not respond.`)));
  });
}

export async function readFingerprint(host: string, port: number): Promise<string> {
  const socket = await connect(host, port);
  const { fingerprint256 } = socket.getPeerCertificate();
  socket.destroy();
  return fingerprint256;
}

export type Endpoint = { host: string; port: number; fingerprint: string };

/** Sends a request only after confirming that the certificate is the recorded one. */
export async function request(
  { host, port, fingerprint }: Endpoint,
  options: { method: "GET" | "POST"; path: string; headers?: Record<string, string>; body?: string },
): Promise<string> {
  const socket = await connect(host, port);
  if (socket.getPeerCertificate().fingerprint256 !== fingerprint) {
    socket.destroy();
    throw new CertificateChangedError(
      "The router's certificate has changed, so the password was not sent. If you updated or reset the router, run ./perimeter-defense router-login again. Otherwise another device may be posing as your router.",
    );
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host,
        port,
        method: options.method,
        path: options.path,
        createConnection: () => socket,
        headers: { Connection: "close", ...options.headers, "Content-Length": Buffer.byteLength(options.body ?? "") },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) req.destroy(new Error("The router sent too much data."));
          else chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(options.body);
  });
}
