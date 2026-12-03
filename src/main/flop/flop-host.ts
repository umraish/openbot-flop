import { homedir } from "node:os";
import { join } from "node:path";
import { isAgentProvider } from "@openbot/contracts/agent-providers";
import type { CustomProviderModel } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import type { AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { CustomProviderChanges } from "../custom-provider-changes";
import type { CustomProviderStore } from "../custom-provider-store";
import type { FlopPasswordCipher } from "./flop-password";
import { createNodeFlopRunner } from "./flop-runner";
import { type FlopProviderUpsert, FlopService } from "./flop-service";

export async function createFlopHost(options: {
  userDataPath: string;
  cipher: FlopPasswordCipher;
  agents: AgentService;
  providers: CustomProviderChanges;
  customProviders: CustomProviderStore;
  notify: (state: ReturnType<FlopService["status"]>) => void;
}): Promise<FlopService> {
  const root = join(options.userDataPath, "flop");
  const flop = new FlopService({
    root,
    legacyRoot: join(homedir(), ".flop", "agents"),
    platform: process.platform,
    cipher: options.cipher,
    runner: createNodeFlopRunner(root),
    notify: options.notify,
    agents: {
      list: () =>
        options.agents.listAgents().map((agent) => ({
          id: agent.id,
          name: agent.name,
          provider: agent.provider,
          model: agent.model,
        })),
      update: async (agentId, provider, model) => {
        if (!isAgentProvider(provider)) {
          throw new Error(sourceText("error.provider.flopSwitchFailed", { detail: "The provider is not available." }));
        }
        await runCauseEffect(options.agents.updateAgent({ agentId, provider, model }));
      },
    },
    providers: {
      upsert: (input) => upsertFlopProvider(options.customProviders, options.providers, input),
    },
  });
  await runCauseEffect(flop.load());
  options.agents.on("event", (event) => {
    if (event.type === "agents-changed") flop.requestSync();
  });
  flop.requestSync();
  return flop;
}

async function upsertFlopProvider(
  store: CustomProviderStore,
  providers: CustomProviderChanges,
  input: FlopProviderUpsert,
): Promise<void> {
  const models: CustomProviderModel[] = input.models.map((model) => ({ ...model }));
  const current = store.list().find((provider) => provider.id === input.id);
  if (!current) {
    await runCauseEffect(
      providers.save({
        id: input.id,
        name: input.name,
        baseUrl: input.baseUrl,
        apiKey: null,
        headers: [],
        models,
        harness: "opencode",
      }),
    );
    return;
  }
  const sameModels =
    current.models.length === models.length && current.models.every((model, index) => model.id === models[index]?.id);
  if (current.baseUrl === input.baseUrl && current.name === input.name && sameModels) return;
  await runCauseEffect(
    providers.update({
      id: input.id,
      name: input.name,
      baseUrl: input.baseUrl,
      models,
      harness: "opencode",
    }),
  );
}
