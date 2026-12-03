export const FLOP_PORT_MIN = 32_110;
export const FLOP_PORT_MAX = 32_999;

export function allocateFlopPort(used: ReadonlySet<number>, preferred?: number): number | null {
  if (
    preferred !== undefined &&
    Number.isInteger(preferred) &&
    preferred >= FLOP_PORT_MIN &&
    preferred <= FLOP_PORT_MAX &&
    !used.has(preferred)
  ) {
    return preferred;
  }
  for (let port = FLOP_PORT_MIN; port <= FLOP_PORT_MAX; port += 1) {
    if (!used.has(port)) return port;
  }
  return null;
}

export function flopBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}/v1`;
}
