import type { FlopAgentState, FlopEndpointState } from "@openbot/contracts/ipc";
import { Button, SettingsSection, SwitchField, Text } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";

function endpointLabel(
  state: FlopEndpointState,
  t: (
    key:
      | "agentSettings.flop.endpointStopped"
      | "agentSettings.flop.endpointStarting"
      | "agentSettings.flop.endpointRunning"
      | "agentSettings.flop.endpointError",
  ) => string,
): string {
  if (state === "running") return t("agentSettings.flop.endpointRunning");
  if (state === "starting") return t("agentSettings.flop.endpointStarting");
  if (state === "error") return t("agentSettings.flop.endpointError");
  return t("agentSettings.flop.endpointStopped");
}

export function FlopAgentPanel(props: { agentId: string }) {
  const { t, errorMessage } = useText();
  const [state, setState] = createSignal<FlopAgentState | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  let statusRequest = 0;
  createEffect(
    () => props.agentId,
    (agentId) => {
      const request = ++statusRequest;
      setState(null);
      setLoadError(null);
      void window.openbot.flop
        .status(agentId)
        .then((next) => {
          if (request === statusRequest) setState(next);
        })
        .catch((error: unknown) => {
          if (request === statusRequest) setLoadError(errorMessage(error, t("agentSettings.flop.loadFailed")));
        });
    },
  );

  const stopEvents = window.openbot.flop.onChanged((next) => {
    if (next.agentId === props.agentId) setState(next);
  });
  onCleanup(() => {
    stopEvents();
    if (copiedTimer) clearTimeout(copiedTimer);
  });

  async function run(name: string, action: () => Promise<FlopAgentState>) {
    setPending(name);
    setLoadError(null);
    try {
      setState(await action());
    } catch (error) {
      setLoadError(errorMessage(error, t("agentSettings.flop.loadFailed")));
    } finally {
      setPending(null);
    }
  }

  function copyAddress() {
    const address = state()?.address;
    if (!address) return;
    void navigator.clipboard.writeText(address).then(() => {
      setCopied(true);
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(false), 1500);
    });
  }

  const endpoint = () => state()?.endpoint ?? "stopped";

  return (
    <SettingsSection title={t("agentSettings.flop.title")} description={t("agentSettings.flop.description")}>
      <div class="flop-agent-panel">
        <Text as="p" tone="muted" variant="caption">
          {t("agentSettings.flop.help")}
        </Text>
        <Text as="p" tone="muted" variant="caption">
          {t("agentSettings.flop.appraisal")}
        </Text>
        <Show when={loadError()}>
          <Text as="p" role="alert">
            {loadError()}
          </Text>
        </Show>
        <Show when={state()?.setupError}>
          <Text as="p" role="alert">
            {state()?.setupError}
          </Text>
        </Show>
        <Show when={state()?.address} fallback={<Text as="p">{t("agentSettings.flop.noAddress")}</Text>}>
          <div class="flop-agent-address">
            <Text as="p">{t("agentSettings.flop.address")}</Text>
            <Text as="p">{state()?.address}</Text>
            <Button variant="outline" size="sm" onClick={copyAddress}>
              {copied() ? t("agentSettings.flop.copied") : t("agentSettings.flop.copy")}
            </Button>
          </div>
          <Text as="p">
            {state()?.balance
              ? t("agentSettings.flop.balanceUnit", { amount: state()?.balance ?? "" })
              : t("agentSettings.flop.balance")}
          </Text>
          <Show when={state()?.balanceError}>
            <Text as="p" role="alert">
              {state()?.balanceError}
            </Text>
          </Show>
          <Text as="p">
            {t("agentSettings.flop.endpoint")}: {endpointLabel(endpoint(), t)}
            <Show when={state()?.baseUrl}> {state()?.baseUrl}</Show>
          </Text>
          <Show when={state()?.endpointError}>
            <Text as="p" role="alert">
              {state()?.endpointError}
            </Text>
          </Show>
          <Show when={state()?.faucetMessage}>
            <Text as="p">{state()?.faucetMessage}</Text>
          </Show>
          <Text as="p" tone="muted" variant="caption">
            {t("agentSettings.flop.claimHelp")}
          </Text>
          <SwitchField
            checked={state()?.useForAgent === true}
            disabled={pending() !== null}
            label={t("agentSettings.flop.use")}
            description={t("agentSettings.flop.useDescription")}
            onChange={(enabled) =>
              void run("use", () => window.openbot.flop.setUse({ agentId: props.agentId, enabled }))
            }
          />
        </Show>
        <div class="flop-agent-actions">
          <Show when={!state()?.address}>
            <Button
              loading={pending() === "setup"}
              onClick={() => void run("setup", () => window.openbot.flop.setup(props.agentId))}
            >
              {t("agentSettings.flop.setup")}
            </Button>
          </Show>
          <Button
            variant="outline"
            loading={pending() === "import"}
            onClick={() => void run("import", () => window.openbot.flop.importWallet(props.agentId))}
          >
            {t("agentSettings.flop.import")}
          </Button>
          <Show when={state()?.address}>
            <Button
              variant="outline"
              loading={pending() === "balance"}
              onClick={() => void run("balance", () => window.openbot.flop.refreshBalance(props.agentId))}
            >
              {t("agentSettings.flop.refresh")}
            </Button>
            <Button
              variant="outline"
              loading={pending() === "claim"}
              onClick={() => void run("claim", () => window.openbot.flop.claimFaucet(props.agentId))}
            >
              {t("agentSettings.flop.claim")}
            </Button>
            <Show
              when={endpoint() === "running" || endpoint() === "starting"}
              fallback={
                <Button
                  variant="outline"
                  loading={pending() === "start"}
                  onClick={() => void run("start", () => window.openbot.flop.start(props.agentId))}
                >
                  {t("agentSettings.flop.start")}
                </Button>
              }
            >
              <Button
                variant="outline"
                loading={pending() === "stop"}
                onClick={() => void run("stop", () => window.openbot.flop.stop(props.agentId))}
              >
                {t("agentSettings.flop.stop")}
              </Button>
            </Show>
          </Show>
        </div>
      </div>
    </SettingsSection>
  );
}
