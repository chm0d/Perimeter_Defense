import { runCommand } from "../utils/command";

export function parseDefaultGateway(output: string): string | undefined {
  return /(?:gateway:|default via)\s+(\d+\.\d+\.\d+\.\d+)/.exec(output)?.[1];
}

/** The router's IP address, or undefined when offline or routed through a VPN. */
export async function defaultGateway(): Promise<string | undefined> {
  const [command, args] =
    process.platform === "darwin" ? ["route", ["-n", "get", "default"]] as const : ["ip", ["route", "show", "default"]] as const;
  try {
    return parseDefaultGateway(await runCommand(command, [...args], 3000));
  } catch {
    return undefined;
  }
}
