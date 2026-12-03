import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

export type FaucetNonceAction = "keep" | "advance" | "fresh" | "clear";

export type FaucetOutcome =
  | "paid"
  | "pending"
  | "busy"
  | "daily-cap"
  | "wallet-cap"
  | "starting"
  | "low-balance"
  | "closed"
  | "failed";

export interface FaucetDecision {
  action: FaucetNonceAction;
  outcome: FaucetOutcome;
  nonce: string | null;
  detail: string;
}

function asRecord(text: string): DynamicRecord | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  return isDynamicRecord(value) ? value : null;
}

function textOf(record: DynamicRecord | null, key: string): string {
  const value = record?.[key];
  return isString(value) ? value : "";
}

export function nextFaucetNonce(nonce: string, now: number): string {
  if (/^\d+$/u.test(nonce)) {
    const next = (BigInt(nonce) + 1n).toString();
    if (next.length <= 19) return next;
  }
  const stamp = String(now);
  return stamp === nonce ? String(now + 1) : stamp;
}

export function decideFaucetClaim(stdout: string, stderr: string, code: number | null, nonce: string): FaucetDecision {
  const body = asRecord(code === 0 ? stdout : `${stderr}\n${stdout}`) ?? asRecord(stdout);
  const detail = textOf(body, "message") || (code === 0 ? "" : stderr || stdout);
  const reported = textOf(body, "nonce") || nonce;
  const reason = textOf(body, "reason");
  const errorCode = textOf(body, "code");
  if (code === 0 && body?.finalized === true) {
    return { action: "clear", outcome: "paid", nonce: reported, detail };
  }
  if (code === 0) return { action: "keep", outcome: "pending", nonce: reported, detail };
  if (reason === "faucet_busy") return { action: "advance", outcome: "busy", nonce: reported, detail };
  if (reason === "transfer_failed" || reason === "transfer_preparation_failed" || reason === "nonce_reused") {
    return { action: "fresh", outcome: "failed", nonce: reported, detail };
  }
  if (reason === "agent_daily_cap") return { action: "keep", outcome: "wallet-cap", nonce: reported, detail };
  if (reason === "daily_cap" || errorCode === "RATE_LIMITED" || reason === "daily_cap_reached") {
    return { action: "keep", outcome: "daily-cap", nonce: reported, detail };
  }
  if (reason === "low_balance" || textOf(body, "status") === "low_balance") {
    return { action: "keep", outcome: "low-balance", nonce: reported, detail };
  }
  if (errorCode === "FAUCET_UNAVAILABLE" || /warming|starting/iu.test(detail)) {
    return { action: "keep", outcome: "starting", nonce: reported, detail };
  }
  if (errorCode === "FAUCET_NOT_OPEN" || errorCode === "FAUCET_OUTCOME_UNKNOWN") {
    return {
      action: "keep",
      outcome: errorCode === "FAUCET_OUTCOME_UNKNOWN" ? "pending" : "closed",
      nonce: reported,
      detail,
    };
  }
  return { action: "keep", outcome: "failed", nonce: reported, detail };
}
