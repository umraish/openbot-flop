import type { FlopUseInput } from "@openbot/contracts/ipc";
import { isBoolean, isString } from "@openbot/contracts/runtime-values";
import { isObject, requireString } from "./validation";

export function parseFlopAgentId(value: unknown): string {
  const agentId = requireString(value, "Agent");
  if (!isString(agentId) || agentId !== agentId.trim()) throw new Error("The agent id is not valid.");
  return agentId;
}

export function parseFlopUse(value: unknown): FlopUseInput {
  if (!isObject(value) || !isBoolean(value.enabled)) throw new Error("The Flop choice is not valid.");
  return { agentId: parseFlopAgentId(value.agentId), enabled: value.enabled };
}
