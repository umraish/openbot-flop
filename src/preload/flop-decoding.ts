import { type FlopAgentState, isFlopAgentState } from "@openbot/contracts/ipc";

export function decodeFlopAgentState(value: unknown): FlopAgentState {
  if (!isFlopAgentState(value)) throw new Error("Invalid Flop wallet status.");
  return {
    agentId: value.agentId,
    address: value.address,
    balance: value.balance,
    balanceError: value.balanceError,
    endpoint: value.endpoint,
    endpointError: value.endpointError,
    baseUrl: value.baseUrl,
    useForAgent: value.useForAgent,
    faucetMessage: value.faucetMessage,
    setupError: value.setupError,
  };
}
