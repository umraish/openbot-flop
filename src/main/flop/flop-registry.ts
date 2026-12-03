import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { FLOP_PORT_MAX, FLOP_PORT_MIN } from "./flop-ports";

export interface FlopWalletRecord {
  address: string;
  port: number;
  providerId: string;
  useForAgent: boolean;
  desiredRunning: boolean;
  pendingNonce: string | null;
  previousProvider: string | null;
  previousModel: string | null;
  importedFrom: string | null;
}

export interface FlopRegistryLoad {
  records: Map<string, FlopWalletRecord>;
  broken: boolean;
}

function isPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= FLOP_PORT_MIN && value <= FLOP_PORT_MAX;
}

function isRecord(value: unknown): value is FlopWalletRecord {
  if (!isDynamicRecord(value)) return false;
  return (
    isString(value.address) &&
    isPort(value.port) &&
    isString(value.providerId) &&
    typeof value.useForAgent === "boolean" &&
    typeof value.desiredRunning === "boolean" &&
    (value.pendingNonce === null || isString(value.pendingNonce)) &&
    (value.previousProvider === null || isString(value.previousProvider)) &&
    (value.previousModel === null || isString(value.previousModel)) &&
    (value.importedFrom === null || isString(value.importedFrom))
  );
}

export function parseFlopRegistry(text: string): FlopRegistryLoad | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value) || value.version !== 1 || !isDynamicRecord(value.wallets)) return null;
  const records = new Map<string, FlopWalletRecord>();
  for (const [agentId, wallet] of Object.entries(value.wallets)) {
    if (!isRecord(wallet)) return null;
    records.set(agentId, {
      address: wallet.address,
      port: wallet.port,
      providerId: wallet.providerId,
      useForAgent: wallet.useForAgent,
      desiredRunning: wallet.desiredRunning,
      pendingNonce: wallet.pendingNonce,
      previousProvider: wallet.previousProvider,
      previousModel: wallet.previousModel,
      importedFrom: wallet.importedFrom,
    });
  }
  return { records, broken: false };
}

export function serializeFlopRegistry(records: ReadonlyMap<string, FlopWalletRecord>): string {
  const wallets: Record<string, FlopWalletRecord> = {};
  for (const [agentId, record] of records) wallets[agentId] = record;
  return `${JSON.stringify({ version: 1, wallets }, null, 2)}\n`;
}

async function writePrivate(path: string, data: Buffer | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
}

export async function loadFlopRegistry(path: string): Promise<FlopRegistryLoad> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { records: new Map(), broken: false };
    }
    return { records: new Map(), broken: true };
  }
  return parseFlopRegistry(text) ?? { records: new Map(), broken: true };
}

export async function saveFlopRegistry(path: string, records: ReadonlyMap<string, FlopWalletRecord>): Promise<void> {
  await writePrivate(path, serializeFlopRegistry(records));
}

export async function writeFlopSecretFile(path: string, data: Buffer): Promise<void> {
  await writePrivate(path, data);
}
