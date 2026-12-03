import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { FLOP_PASSWORD_ENV } from "./flop-command";
import type { FlopPasswordCipher } from "./flop-password";
import { openFlopPassword } from "./flop-password";
import { FLOP_PORT_MAX, FLOP_PORT_MIN } from "./flop-ports";
import type { FlopCommandResult, FlopProxyHandle, FlopRunner } from "./flop-runner";
import { type FlopAgentRef, type FlopProviderUpsert, FlopService } from "./flop-service";

const cipher: FlopPasswordCipher = {
  canPersist: () => true,
  encrypt: (value) => Buffer.from(`v1:${value}`, "utf8"),
  decrypt: (value) => {
    const text = value.toString("utf8");
    if (!text.startsWith("v1:")) throw new Error("The sealed password cannot be read.");
    return text.slice(3);
  },
};

interface Call {
  args: string[];
  envPassword: string | undefined;
}

function addressFor(index: number): string {
  return `5${String(index).padStart(47, "A")}`;
}

function walletJson(address: string): string {
  return JSON.stringify({
    address,
    encoded: "abcdef0123456789",
    encoding: { content: ["pkcs8", "sr25519"], type: ["scrypt", "xsalsa20-poly1305"], version: "3" },
  });
}

function fakeRunner(calls: Call[]): FlopRunner {
  let wallets = 0;
  return {
    prepare: async () => undefined,
    run: async (args, env) => {
      const list = [...args];
      calls.push({ args: list, envPassword: env[FLOP_PASSWORD_ENV] });
      if (list.includes("generate")) {
        wallets += 1;
        const out = list[list.indexOf("--out") + 1] ?? "";
        await writeFile(out, walletJson(addressFor(wallets)));
        return { code: 0, stdout: JSON.stringify({ address: addressFor(wallets) }), stderr: "" };
      }
      if (list.includes("balance")) {
        return {
          code: 0,
          stdout: JSON.stringify({ free: "1500000000000000000", reserved: "0", total: "1500000000000000000" }),
          stderr: "",
        };
      }
      if (list.includes("request")) {
        const nonce = list[list.indexOf("--nonce") + 1] ?? "";
        const result: FlopCommandResult = {
          code: 1,
          stdout: "",
          stderr: JSON.stringify({ code: "RATE_LIMITED", reason: "daily_cap", nonce, retryable: true, message: "cap" }),
        };
        return result;
      }
      return { code: 0, stdout: "", stderr: "" };
    },
    proxy: () => {
      let resolveExit: (code: number | null) => void = () => undefined;
      const exited = new Promise<number | null>((resolve) => {
        resolveExit = resolve;
      });
      const handle: FlopProxyHandle = {
        pid: 1,
        exited,
        kill: () => resolveExit(0),
        setStderr: () => undefined,
      };
      return handle;
    },
  };
}

describe("Flop wallets for agents", () => {
  let root = "";
  const directories: string[] = [];

  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  async function temp(): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "openbot-flop-"));
    directories.push(directory);
    return directory;
  }

  it("gives each agent its own password, keystore, and port", async () => {
    root = await temp();
    const calls: Call[] = [];
    const pilot: FlopAgentRef = {
      id: "agent-11111111-1111-1111-1111-111111111111",
      name: "Google Propilot",
      provider: "claude",
      model: "claude",
    };
    const coach: FlopAgentRef = {
      id: "agent-22222222-2222-2222-2222-222222222222",
      name: "Learning Coach",
      provider: "claude",
      model: "claude",
    };
    const agents = [pilot, coach];
    const service = new FlopService({
      root,
      legacyRoot: join(root, "missing-legacy"),
      platform: "linux",
      cipher,
      runner: fakeRunner(calls),
      agents: { list: () => agents, update: async () => undefined },
      providers: { upsert: async () => undefined },
      notify: () => undefined,
      health: async () => true,
      probePort: async () => true,
      models: async () => ["llama-3-70b-instruct"],
    });
    const first = await Effect.runPromise(service.setup(pilot.id));
    const second = await Effect.runPromise(service.setup(coach.id));
    const passwords = await Promise.all(
      agents.map(async (agent) =>
        openFlopPassword(cipher, await readFile(join(root, "agents", agent.id, "password.bin"))),
      ),
    );
    const registry = await readFile(join(root, "registry.json"), "utf8");
    const [firstPassword, secondPassword] = passwords;
    if (!firstPassword || !secondPassword) throw new Error("A wallet password was not saved.");
    expect(first.address === second.address).toBe(false);
    expect(firstPassword === secondPassword).toBe(false);
    expect(first.baseUrl === second.baseUrl).toBe(false);
    expect(first.endpoint).toBe("running");
    expect(second.endpoint).toBe("running");
    for (const password of passwords) {
      expect(registry.includes(password)).toBe(false);
      expect(calls.some((call) => call.args.some((arg) => arg.includes(password)))).toBe(false);
      expect(calls.some((call) => call.envPassword === password)).toBe(true);
    }
    const ports = [first, second].map((state) => Number(new URL(state.baseUrl ?? "").port));
    expect(ports.every((port) => port >= FLOP_PORT_MIN && port <= FLOP_PORT_MAX)).toBe(true);
  });

  it("imports a wallet without generating a new key and reuses the faucet nonce", async () => {
    root = await temp();
    const legacy = join(root, "legacy");
    await mkdir(legacy, { recursive: true });
    const importedPassword = "imported-wallet-password-0123456789";
    await writeFile(join(legacy, "wallet.json"), walletJson(addressFor(9)));
    const calls: Call[] = [];
    const importedAgent: FlopAgentRef = {
      id: "agent-33333333-3333-3333-3333-333333333333",
      name: "Imported",
      provider: "claude",
      model: "claude-sonnet",
    };
    const savedProviders: FlopProviderUpsert[] = [];
    const service = new FlopService({
      root,
      legacyRoot: join(root, "unused"),
      platform: "linux",
      cipher,
      runner: fakeRunner(calls),
      now: () => 1_700_000_000_000,
      agents: {
        list: () => [importedAgent],
        update: async (_agentId, provider, model) => {
          importedAgent.provider = provider;
          importedAgent.model = model;
        },
      },
      providers: {
        upsert: async (input) => {
          savedProviders.push(input);
        },
      },
      notify: () => undefined,
      health: async () => true,
      probePort: async () => true,
      readLegacyPassword: async () => importedPassword,
    });
    const imported = await Effect.runPromise(service.importDirectory(importedAgent.id, legacy));
    const sealed = openFlopPassword(cipher, await readFile(join(root, "agents", importedAgent.id, "password.bin")));
    expect(calls.some((call) => call.args.includes("generate"))).toBe(false);
    expect(imported.address).toBe(addressFor(9));
    expect(sealed === importedPassword).toBe(true);
    const firstClaim = await Effect.runPromise(service.claimFaucet(importedAgent.id));
    const secondClaim = await Effect.runPromise(service.claimFaucet(importedAgent.id));
    const nonces = calls
      .filter((call) => call.args.includes("request"))
      .map((call) => call.args[call.args.indexOf("--nonce") + 1]);
    expect(nonces).toEqual(["1700000000000", "1700000000000"]);
    expect(firstClaim.faucetMessage?.includes(importedPassword)).toBe(false);
    expect(secondClaim.faucetMessage?.includes("24")).toBe(true);
    await Effect.runPromise(service.setUse(importedAgent.id, true));
    const savedProvider = savedProviders[0];
    if (!savedProvider) throw new Error("The Flop provider was not saved.");
    expect(importedAgent.provider).toBe("opencode");
    expect(savedProvider.baseUrl.startsWith("http://127.0.0.1:")).toBe(true);
    expect(JSON.stringify(savedProvider).includes(importedPassword)).toBe(false);
    await Effect.runPromise(service.setUse(importedAgent.id, false));
    expect(importedAgent.provider).toBe("claude");
    expect(importedAgent.model).toBe("claude-sonnet");
    const balance = await Effect.runPromise(service.refreshBalance(importedAgent.id));
    expect(balance.balance).toBe("1.5");
  });
});
