import { BrowserWindow, dialog } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { FlopService } from "../flop/flop-service";
import { eventPayloadHandler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { parseFlopAgentId, parseFlopUse } from "./flop-inputs";

export interface FlopIpcDependencies {
  flop: FlopService;
  translate: (key: "agentSettings.flop.import") => string;
}

export function flopIpcHandlers({ flop, translate }: FlopIpcDependencies): Pick<IpcGroupHandlers, "flop"> {
  return {
    flop: {
      status: payloadHandler(parseFlopAgentId, (agentId) => flop.status(agentId)),
      setup: payloadHandler(parseFlopAgentId, (agentId) => runCauseEffect(flop.setup(agentId))),
      importWallet: eventPayloadHandler(parseFlopAgentId, async (event, agentId) => {
        const parent = BrowserWindow.fromWebContents(event.sender);
        const dialogOptions = {
          title: translate("agentSettings.flop.import"),
          properties: ["openDirectory" as const],
        };
        const picked = parent
          ? await dialog.showOpenDialog(parent, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions);
        const directory = picked.filePaths[0];
        if (picked.canceled || !directory) return flop.status(agentId);
        return runCauseEffect(flop.importDirectory(agentId, directory));
      }),
      refreshBalance: payloadHandler(parseFlopAgentId, (agentId) => runCauseEffect(flop.refreshBalance(agentId))),
      claimFaucet: payloadHandler(parseFlopAgentId, (agentId) => runCauseEffect(flop.claimFaucet(agentId))),
      start: payloadHandler(parseFlopAgentId, (agentId) => runCauseEffect(flop.start(agentId))),
      stop: payloadHandler(parseFlopAgentId, (agentId) => runCauseEffect(flop.stop(agentId))),
      setUse: payloadHandler(parseFlopUse, ({ agentId, enabled }) => runCauseEffect(flop.setUse(agentId, enabled))),
    },
  };
}
