import type { FlopAgentState } from "@openbot/contracts/ipc";

function empty(agentId: string): FlopAgentState {
  return {
    agentId,
    address: null,
    balance: null,
    balanceError: null,
    endpoint: "stopped",
    endpointError: null,
    baseUrl: null,
    useForAgent: false,
    faucetMessage: null,
    setupError: null,
  };
}

export function createMockFlop() {
  return {
    status: async (agentId: string) => empty(agentId),
    setup: async (agentId: string) => empty(agentId),
    importWallet: async (agentId: string) => empty(agentId),
    refreshBalance: async (agentId: string) => empty(agentId),
    claimFaucet: async (agentId: string) => empty(agentId),
    start: async (agentId: string) => empty(agentId),
    stop: async (agentId: string) => empty(agentId),
    setUse: async (input: { agentId: string; enabled: boolean }) => ({
      ...empty(input.agentId),
      useForAgent: input.enabled,
    }),
    onChanged: (_listener: (state: FlopAgentState) => void) => () => undefined,
  };
}
