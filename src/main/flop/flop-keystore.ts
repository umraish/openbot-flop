import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

const SS58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{46,50}$/u;

export function readKeystoreAddress(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value)) return null;
  if (!isString(value.address) || !SS58_ADDRESS.test(value.address)) return null;
  if (!isString(value.encoded) || value.encoded.length < 8) return null;
  if (!isDynamicRecord(value.encoding)) return null;
  return value.address;
}

export function flopProviderId(agentId: string): string | null {
  const body = agentId.toLowerCase().replace(/[^a-z0-9_-]/gu, "");
  if (body.length === 0) return null;
  const id = `flop-${body}`.slice(0, 128);
  return /^[a-z0-9][a-z0-9_-]*$/u.test(id) ? id : null;
}

export function flopNameSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 64);
}

export function flopProviderName(agentName: string): string {
  const room = 80 - "Flop ()".length;
  const name = agentName.trim().slice(0, room);
  return `Flop (${name})`;
}
