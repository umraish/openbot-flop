import { randomBytes } from "node:crypto";
import { replaceSecretValueGroup } from "@openbot/logging";

export const FLOP_PASSWORD_BYTES = 32;

export interface FlopPasswordCipher {
  canPersist: () => boolean;
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
}

export function generateFlopPassword(bytes: (size: number) => Buffer = randomBytes): string {
  return bytes(FLOP_PASSWORD_BYTES).toString("base64url");
}

export function sealFlopPassword(cipher: FlopPasswordCipher, password: string): Buffer {
  return cipher.encrypt(password);
}

export function openFlopPassword(cipher: FlopPasswordCipher, sealed: Buffer): string {
  return cipher.decrypt(sealed);
}

export function rememberFlopPassword(agentId: string, password: string): void {
  replaceSecretValueGroup(`flop-wallet:${agentId}`, [{ values: [password] }]);
}

export function forgetFlopPassword(agentId: string): void {
  replaceSecretValueGroup(`flop-wallet:${agentId}`, []);
}

export function publicFlopText(text: string, secrets: readonly string[], max = 300): string {
  let clean = text.replace(/\s+/gu, " ").trim();
  for (const secret of secrets) {
    if (secret.length < 8) continue;
    clean = clean.split(secret).join("[redacted]");
  }
  return clean.slice(0, max);
}
