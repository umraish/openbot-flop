import {
  type CustomProviderModel,
  composedCustomModelId,
  isAgentModel,
  isCustomProviderModelEfforts,
} from "@openbot/contracts/ipc";

export const FLOP_DEFAULT_MODEL_IDS = ["llama-3-70b-instruct", "llama-3-8b-instruct", "deepseek-v3"] as const;

const EMPTY_EFFORTS: CustomProviderModel["reasoningEfforts"] = [];

export function flopModelList(providerId: string, ids: readonly string[]): CustomProviderModel[] {
  const seen = new Set<string>();
  const models: CustomProviderModel[] = [];
  for (const id of [...ids, ...FLOP_DEFAULT_MODEL_IDS]) {
    if (seen.has(id)) continue;
    if (!isAgentModel(composedCustomModelId(providerId, id))) continue;
    if (!isCustomProviderModelEfforts(EMPTY_EFFORTS)) continue;
    seen.add(id);
    models.push({
      id,
      name: id,
      contextWindow: 32_768,
      maxOutput: 4_096,
      reasoningEfforts: [],
    });
    if (models.length === 32) break;
  }
  return models;
}

export function flopChosenModel(providerId: string, models: readonly CustomProviderModel[]): string | null {
  const chosen = models.find((model) => model.id === "llama-3-70b-instruct") ?? models[0];
  return chosen ? composedCustomModelId(providerId, chosen.id) : null;
}
