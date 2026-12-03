import { isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { isBoolean, isDynamicRecord, isString } from "./runtime-values";

export const FLOP_ENDPOINT_STATES = ["stopped", "starting", "running", "error"] as const;
export type FlopEndpointState = (typeof FLOP_ENDPOINT_STATES)[number];

export const FLOP_TEXT_LIMITS = {
  address: 64,
  balance: 64,
  baseUrl: 128,
  message: 500,
} as const;

export interface FlopAgentState {
  agentId: string;
  address: string | null;
  balance: string | null;
  balanceError: string | null;
  endpoint: FlopEndpointState;
  endpointError: string | null;
  baseUrl: string | null;
  useForAgent: boolean;
  faucetMessage: string | null;
  setupError: string | null;
}

export interface FlopUseInput {
  agentId: string;
  enabled: boolean;
}

export function isFlopEndpointState(value: unknown): value is FlopEndpointState {
  return isString(value) && FLOP_ENDPOINT_STATES.some((state) => state === value);
}

export function isFlopLoopbackBaseUrl(value: unknown): value is string {
  if (!isBoundedString(value, FLOP_TEXT_LIMITS.baseUrl)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    url.port !== "" &&
    url.pathname === "/v1" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === ""
  );
}

export function isFlopAgentState(value: unknown): value is FlopAgentState {
  if (!isDynamicRecord(value)) return false;
  return (
    isIdentifier(value.agentId) &&
    isNullableBoundedString(value.address, FLOP_TEXT_LIMITS.address) &&
    isNullableBoundedString(value.balance, FLOP_TEXT_LIMITS.balance) &&
    isNullableBoundedString(value.balanceError, FLOP_TEXT_LIMITS.message) &&
    isFlopEndpointState(value.endpoint) &&
    isNullableBoundedString(value.endpointError, FLOP_TEXT_LIMITS.message) &&
    (value.baseUrl === null || isFlopLoopbackBaseUrl(value.baseUrl)) &&
    isBoolean(value.useForAgent) &&
    isNullableBoundedString(value.faucetMessage, FLOP_TEXT_LIMITS.message) &&
    isNullableBoundedString(value.setupError, FLOP_TEXT_LIMITS.message)
  );
}
