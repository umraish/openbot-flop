import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { CustomProviderModel, FlopAgentState, FlopEndpointState } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Schema } from "effect";
import { formatFlopBalance } from "./flop-balance";
import {
  flopBalanceArgs,
  flopFaucetArgs,
  flopGenerateArgs,
  flopPasswordEnv,
  flopProxyArgs,
  flopToolEnv,
} from "./flop-command";
import { legacyPasswordFailure, readLegacyFlopPassword } from "./flop-dpapi";
import { decideFaucetClaim, nextFaucetNonce } from "./flop-faucet";
import { flopNameSlug, flopProviderId, flopProviderName, readKeystoreAddress } from "./flop-keystore";
import { flopChosenModel, flopModelList } from "./flop-models";
import {
  type FlopPasswordCipher,
  forgetFlopPassword,
  generateFlopPassword,
  openFlopPassword,
  publicFlopText,
  rememberFlopPassword,
  sealFlopPassword,
} from "./flop-password";
import { allocateFlopPort, FLOP_PORT_MAX, FLOP_PORT_MIN, flopBaseUrl } from "./flop-ports";
import { type FlopWalletRecord, loadFlopRegistry, saveFlopRegistry, writeFlopSecretFile } from "./flop-registry";
import type { FlopProxyHandle, FlopRunner } from "./flop-runner";

export class FlopFailure extends Schema.TaggedError<FlopFailure>()("FlopFailure", {
  cause: Schema.Defect(),
}) {}

export interface FlopAgentRef {
  id: string;
  name: string;
  provider: string;
  model: string;
}

export interface FlopProviderUpsert {
  id: string;
  name: string;
  baseUrl: string;
  models: CustomProviderModel[];
}

export interface FlopServiceOptions {
  root: string;
  legacyRoot: string;
  platform: NodeJS.Platform;
  cipher: FlopPasswordCipher;
  runner: FlopRunner;
  agents: {
    list: () => readonly FlopAgentRef[];
    update: (agentId: string, provider: string, model: string) => Promise<void>;
  };
  providers: {
    upsert: (input: FlopProviderUpsert) => Promise<void>;
  };
  notify: (state: FlopAgentState) => void;
  readLegacyPassword?: (directory: string) => Promise<string>;
  health?: (port: number) => Promise<boolean>;
  models?: (port: number) => Promise<string[] | null>;
  probePort?: (port: number) => Promise<boolean>;
  now?: () => number;
}

interface Runtime {
  endpoint: FlopEndpointState;
  endpointError: string | null;
  balance: string | null;
  balanceError: string | null;
  faucetMessage: string | null;
  setupError: string | null;
  modelIds: string[];
  generation: number;
  failures: number;
  restart: ReturnType<typeof setTimeout> | null;
  proxy: FlopProxyHandle | null;
}

const EMPTY_RUNTIME = (): Runtime => ({
  endpoint: "stopped",
  endpointError: null,
  balance: null,
  balanceError: null,
  faucetMessage: null,
  setupError: null,
  modelIds: [],
  generation: 0,
  failures: 0,
  restart: null,
  proxy: null,
});

function agentDirectoryName(agentId: string): string {
  return /^[A-Za-z0-9_-]{1,80}$/u.test(agentId)
    ? agentId
    : createHash("sha256").update(agentId).digest("hex").slice(0, 32);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function defaultHealth(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function defaultModels(port: number): Promise<string[] | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(2_000) });
    if (!response.ok) return null;
    const body = await response.json();
    if (!isDynamicRecord(body) || !Array.isArray(body.data)) return null;
    return body.data.flatMap((item) => (isDynamicRecord(item) && isString(item.id) ? [item.id] : []));
  } catch {
    return null;
  }
}

async function defaultProbe(port: number): Promise<boolean> {
  const { createServer } = await import("node:net");
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

function faucetText(outcome: ReturnType<typeof decideFaucetClaim>["outcome"], detail: string): string {
  if (outcome === "paid") return sourceText("error.provider.flopFaucetPaid");
  if (outcome === "pending") return sourceText("error.provider.flopFaucetPending");
  if (outcome === "busy") return sourceText("error.provider.flopFaucetBusy");
  if (outcome === "daily-cap") return sourceText("error.provider.flopFaucetDaily");
  if (outcome === "wallet-cap") return sourceText("error.provider.flopFaucetWallet");
  if (outcome === "starting") return sourceText("error.provider.flopFaucetStarting");
  if (outcome === "low-balance") return sourceText("error.provider.flopFaucetLow");
  if (outcome === "closed") return sourceText("error.provider.flopFaucetClosed");
  return sourceText("error.provider.flopFaucetFailed", { detail: detail || "No further detail." });
}

export class FlopService {
  readonly #options: FlopServiceOptions;
  readonly #records = new Map<string, FlopWalletRecord>();
  readonly #runtime = new Map<string, Runtime>();
  readonly #locks = new Map<string, Promise<unknown>>();
  #loaded = false;
  #broken = false;
  #closed = false;
  #syncTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: FlopServiceOptions) {
    this.#options = options;
  }

  load(): Effect.Effect<void, FlopFailure> {
    return this.#effect(() => this.#load());
  }

  syncAll(): Effect.Effect<void, FlopFailure> {
    return this.#effect(() => this.#syncAll());
  }

  stopAll(): Effect.Effect<void, FlopFailure> {
    return this.#effect(() => this.#stopAll());
  }

  status(agentId: string): FlopAgentState {
    return this.#snapshot(agentId);
  }

  setup(agentId: string): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, (agent) => this.#ensure(agent, true)));
  }

  importDirectory(agentId: string, directory: string): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, (agent) => this.#importDirectory(agent, directory)));
  }

  refreshBalance(agentId: string): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, () => this.#balance(agentId)));
  }

  claimFaucet(agentId: string): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, () => this.#claim(agentId)));
  }

  start(agentId: string): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, () => this.#start(agentId, true)));
  }

  stop(agentId: string): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, () => this.#halt(agentId, true)));
  }

  setUse(agentId: string, enabled: boolean): Effect.Effect<FlopAgentState, FlopFailure> {
    return this.#effect(() => this.#withAgent(agentId, (agent) => this.#setUse(agent, enabled)));
  }

  requestSync(): void {
    if (this.#closed || this.#syncTimer) return;
    this.#syncTimer = setTimeout(() => {
      this.#syncTimer = null;
      void this.#syncAll();
    }, 400);
  }

  #effect<T>(run: () => Promise<T>): Effect.Effect<T, FlopFailure> {
    return Effect.tryPromise({
      try: run,
      catch: (cause) => new FlopFailure({ cause }),
    });
  }

  async #load(): Promise<void> {
    if (this.#loaded) return;
    const loaded = await loadFlopRegistry(this.#registryPath());
    this.#records.clear();
    for (const [agentId, record] of loaded.records) this.#records.set(agentId, record);
    this.#broken = loaded.broken;
    this.#loaded = true;
  }

  async #syncAll(): Promise<void> {
    if (this.#closed) return;
    await this.#load();
    const agents = this.#options.agents.list();
    const live = new Set(agents.map((agent) => agent.id));
    for (const agent of agents) {
      await this.#lock(agent.id, () => this.#ensure(agent, true));
    }
    for (const agentId of [...this.#runtime.keys()]) {
      if (!live.has(agentId)) await this.#lock(agentId, () => this.#halt(agentId, false));
    }
  }

  async #stopAll(): Promise<void> {
    this.#closed = true;
    if (this.#syncTimer) clearTimeout(this.#syncTimer);
    this.#syncTimer = null;
    await Promise.all([...this.#runtime.keys()].map((agentId) => this.#halt(agentId, false)));
  }

  async #withAgent(agentId: string, run: (agent: FlopAgentRef) => Promise<void>): Promise<FlopAgentState> {
    await this.#load();
    const agent = this.#options.agents.list().find((item) => item.id === agentId);
    if (!agent) {
      this.#runtimeOf(agentId).setupError = sourceText("error.provider.flopAgentMissing");
      return this.#publish(agentId);
    }
    await this.#lock(agentId, () => run(agent));
    return this.#snapshot(agentId);
  }

  #lock<T>(agentId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.#locks.get(agentId) ?? Promise.resolve();
    const next = previous.then(run, run);
    this.#locks.set(
      agentId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  async #ensure(agent: FlopAgentRef, launch: boolean): Promise<void> {
    if (this.#broken) {
      this.#runtimeOf(agent.id).setupError = sourceText("error.provider.flopRegistry");
      this.#publish(agent.id);
      return;
    }
    let record = this.#records.get(agent.id) ?? (await this.#recover(agent));
    if (!record) {
      const imported = await this.#autoImport(agent);
      if (imported === "failed") return;
      record = imported ?? (await this.#generate(agent));
    }
    if (!record) return;
    if (launch && record.desiredRunning) await this.#launch(agent.id);
    else this.#publish(agent.id);
  }

  async #recover(agent: FlopAgentRef): Promise<FlopWalletRecord | null> {
    const walletPath = this.#walletPath(agent.id);
    if (!(await pathExists(walletPath))) return null;
    const address = readKeystoreAddress(await readFile(walletPath, "utf8"));
    if (!address) {
      this.#runtimeOf(agent.id).setupError = sourceText("error.provider.flopWalletUnreadable");
      this.#publish(agent.id);
      return null;
    }
    if (!(await pathExists(this.#passwordPath(agent.id)))) {
      this.#runtimeOf(agent.id).setupError = sourceText("error.provider.flopPasswordMissing");
      this.#publish(agent.id);
      return null;
    }
    const providerId = flopProviderId(agent.id);
    const port = await this.#takePort(agent.id, undefined);
    if (!providerId || port === null) {
      this.#runtimeOf(agent.id).setupError = sourceText("error.provider.flopPortsFull");
      this.#publish(agent.id);
      return null;
    }
    const record: FlopWalletRecord = {
      address,
      port,
      providerId,
      useForAgent: false,
      desiredRunning: true,
      pendingNonce: null,
      previousProvider: null,
      previousModel: null,
      importedFrom: null,
    };
    this.#records.set(agent.id, record);
    await this.#save();
    return record;
  }

  async #autoImport(agent: FlopAgentRef): Promise<FlopWalletRecord | "failed" | null> {
    const slug = flopNameSlug(agent.name);
    if (!slug) return null;
    const directory = join(this.#options.legacyRoot, slug);
    if (!(await pathExists(join(directory, "wallet.json")))) return null;
    if ([...this.#records.values()].some((record) => record.importedFrom === directory)) {
      return null;
    }
    try {
      return await this.#copyWallet(agent, directory, directory);
    } catch (error) {
      this.#runtimeOf(agent.id).setupError = legacyPasswordFailure(error);
      this.#publish(agent.id);
      return "failed";
    }
  }

  async #importDirectory(agent: FlopAgentRef, directory: string): Promise<void> {
    if (this.#broken) {
      this.#runtimeOf(agent.id).setupError = sourceText("error.provider.flopRegistry");
      this.#publish(agent.id);
      return;
    }
    try {
      const record = await this.#copyWallet(agent, directory, directory);
      if (record.desiredRunning) await this.#launch(agent.id);
      else this.#publish(agent.id);
    } catch (error) {
      this.#runtimeOf(agent.id).setupError = legacyPasswordFailure(error);
      this.#publish(agent.id);
    }
  }

  async #copyWallet(agent: FlopAgentRef, directory: string, importedFrom: string): Promise<FlopWalletRecord> {
    const source = join(directory, "wallet.json");
    if (!(await pathExists(source))) throw new Error(sourceText("error.provider.flopImportMissing"));
    const info = await stat(source);
    if (!info.isFile() || info.size > 1_000_000) throw new Error(sourceText("error.provider.flopWalletUnreadable"));
    const address = readKeystoreAddress(await readFile(source, "utf8"));
    if (!address) throw new Error(sourceText("error.provider.flopWalletUnreadable"));
    const owner = [...this.#records.entries()].find(([, record]) => record.importedFrom === importedFrom);
    if (owner && owner[0] !== agent.id) throw new Error(sourceText("error.provider.flopImportUsed"));
    const current = this.#records.get(agent.id);
    if (current && current.address !== address) throw new Error(sourceText("error.provider.flopImportDifferent"));
    const password = await this.#readLegacy(directory);
    rememberFlopPassword(agent.id, password);
    await mkdir(this.#agentDir(agent.id), { recursive: true, mode: 0o700 });
    await writeFlopSecretFile(this.#walletPath(agent.id), await readFile(source));
    await writeFlopSecretFile(this.#passwordPath(agent.id), sealFlopPassword(this.#options.cipher, password));
    const providerId = current?.providerId ?? flopProviderId(agent.id);
    const port = await this.#takePort(agent.id, current?.port);
    if (!providerId || port === null) throw new Error(sourceText("error.provider.flopPortsFull"));
    const record: FlopWalletRecord = {
      address,
      port,
      providerId,
      useForAgent: current?.useForAgent ?? false,
      desiredRunning: current?.desiredRunning ?? true,
      pendingNonce: current?.pendingNonce ?? null,
      previousProvider: current?.previousProvider ?? null,
      previousModel: current?.previousModel ?? null,
      importedFrom,
    };
    this.#records.set(agent.id, record);
    this.#runtimeOf(agent.id).setupError = null;
    await this.#save();
    return record;
  }

  async #readLegacy(directory: string): Promise<string> {
    const read =
      this.#options.readLegacyPassword ?? ((folder: string) => readLegacyFlopPassword(folder, this.#options.platform));
    return read(directory);
  }

  async #generate(agent: FlopAgentRef): Promise<FlopWalletRecord | null> {
    const runtime = this.#runtimeOf(agent.id);
    if (!this.#options.cipher.canPersist()) {
      runtime.setupError = sourceText("error.provider.flopNoSecureStorage");
      this.#publish(agent.id);
      return null;
    }
    const providerId = flopProviderId(agent.id);
    const port = await this.#takePort(agent.id, undefined);
    if (!providerId || port === null) {
      runtime.setupError = sourceText("error.provider.flopPortsFull");
      this.#publish(agent.id);
      return null;
    }
    const password = generateFlopPassword(randomBytes);
    rememberFlopPassword(agent.id, password);
    const walletPath = this.#walletPath(agent.id);
    const passwordPath = this.#passwordPath(agent.id);
    try {
      await mkdir(this.#agentDir(agent.id), { recursive: true, mode: 0o700 });
      await writeFlopSecretFile(passwordPath, sealFlopPassword(this.#options.cipher, password));
      const result = await this.#options.runner.run(
        flopGenerateArgs(walletPath, flopNameSlug(agent.name) || "flop-agent"),
        flopPasswordEnv(password),
        120_000,
      );
      const address = readKeystoreAddress(await readFile(walletPath, "utf8").catch(() => ""));
      if (result.code !== 0 || !address) {
        await rm(walletPath, { force: true });
        await rm(passwordPath, { force: true });
        forgetFlopPassword(agent.id);
        runtime.setupError = sourceText("error.provider.flopWalletFailed", {
          detail: publicFlopText(result.stderr || result.stdout, [password]) || "The wallet command failed.",
        });
        this.#publish(agent.id);
        return null;
      }
      const record: FlopWalletRecord = {
        address,
        port,
        providerId,
        useForAgent: false,
        desiredRunning: true,
        pendingNonce: null,
        previousProvider: null,
        previousModel: null,
        importedFrom: null,
      };
      this.#records.set(agent.id, record);
      runtime.setupError = null;
      await this.#save();
      return record;
    } catch (error) {
      await rm(walletPath, { force: true });
      await rm(passwordPath, { force: true });
      forgetFlopPassword(agent.id);
      runtime.setupError = sourceText("error.provider.flopWalletFailed", {
        detail: publicFlopText(error instanceof Error ? error.message : "", [password]) || "The wallet command failed.",
      });
      this.#publish(agent.id);
      return null;
    }
  }

  async #balance(agentId: string): Promise<void> {
    const record = this.#records.get(agentId);
    const runtime = this.#runtimeOf(agentId);
    if (!record) {
      runtime.balanceError = sourceText("error.provider.flopAgentMissing");
      this.#publish(agentId);
      return;
    }
    let result: Awaited<ReturnType<FlopRunner["run"]>>;
    try {
      result = await this.#options.runner.run(flopBalanceArgs(record.address), flopToolEnv(), 40_000);
    } catch (error) {
      runtime.balanceError = sourceText("error.provider.flopBalanceFailed", {
        detail: publicFlopText(error instanceof Error ? error.message : "", []) || "The balance command failed.",
      });
      this.#publish(agentId);
      return;
    }
    const parsed = readJson(result.stdout);
    const amount =
      result.code === 0 && parsed
        ? formatFlopBalance(stringField(parsed, "free") ?? "", stringField(parsed, "reserved") ?? "0")
        : null;
    if (!amount) {
      runtime.balanceError = sourceText("error.provider.flopBalanceFailed", {
        detail: publicFlopText(result.stderr || result.stdout, []) || "The balance command failed.",
      });
    } else {
      runtime.balance = amount;
      runtime.balanceError = null;
    }
    this.#publish(agentId);
  }

  async #claim(agentId: string): Promise<void> {
    const record = this.#records.get(agentId);
    const runtime = this.#runtimeOf(agentId);
    if (!record) {
      runtime.faucetMessage = sourceText("error.provider.flopAgentMissing");
      this.#publish(agentId);
      return;
    }
    const now = this.#options.now?.() ?? Date.now();
    const nonce = record.pendingNonce ?? String(now);
    record.pendingNonce = nonce;
    await this.#save();
    let password = "";
    try {
      password = await this.#password(agentId);
    } catch (error) {
      runtime.faucetMessage = sourceText("error.provider.flopFaucetFailed", {
        detail:
          publicFlopText(error instanceof Error ? error.message : "", []) || "The wallet password cannot be read.",
      });
      this.#publish(agentId);
      return;
    }
    let result: Awaited<ReturnType<FlopRunner["run"]>>;
    try {
      result = await this.#options.runner.run(
        flopFaucetArgs(this.#walletPath(agentId), nonce),
        flopPasswordEnv(password),
        120_000,
      );
    } catch (error) {
      runtime.faucetMessage = sourceText("error.provider.flopFaucetFailed", {
        detail: publicFlopText(error instanceof Error ? error.message : "", [password]) || "The faucet command failed.",
      });
      this.#publish(agentId);
      return;
    }
    const decision = decideFaucetClaim(result.stdout, result.stderr, result.code, nonce);
    if (decision.action === "clear") record.pendingNonce = null;
    else if (decision.action === "advance" || decision.action === "fresh") {
      record.pendingNonce = nextFaucetNonce(decision.nonce ?? nonce, now);
    } else record.pendingNonce = decision.nonce ?? nonce;
    await this.#save();
    runtime.faucetMessage = faucetText(decision.outcome, publicFlopText(decision.detail, [password]));
    this.#publish(agentId);
  }

  async #start(agentId: string, resetFailures: boolean): Promise<void> {
    const record = this.#records.get(agentId);
    if (!record) {
      this.#runtimeOf(agentId).setupError = sourceText("error.provider.flopAgentMissing");
      this.#publish(agentId);
      return;
    }
    record.desiredRunning = true;
    if (resetFailures) this.#runtimeOf(agentId).failures = 0;
    await this.#save();
    await this.#launch(agentId);
  }

  async #halt(agentId: string, persist: boolean): Promise<void> {
    const runtime = this.#runtimeOf(agentId);
    runtime.generation += 1;
    if (runtime.restart) clearTimeout(runtime.restart);
    runtime.restart = null;
    runtime.proxy?.kill();
    runtime.proxy = null;
    const record = this.#records.get(agentId);
    if (persist && record) {
      record.desiredRunning = false;
      await this.#save();
    }
    runtime.endpoint = "stopped";
    runtime.endpointError = null;
    this.#publish(agentId);
  }

  async #launch(agentId: string): Promise<void> {
    const record = this.#records.get(agentId);
    const runtime = this.#runtimeOf(agentId);
    if (!record?.desiredRunning || this.#closed) return;
    if (runtime.proxy && (runtime.endpoint === "running" || runtime.endpoint === "starting")) return;
    runtime.proxy?.kill();
    runtime.proxy = null;
    runtime.generation += 1;
    const generation = runtime.generation;
    runtime.endpoint = "starting";
    runtime.endpointError = null;
    this.#publish(agentId);
    let password = "";
    try {
      password = await this.#password(agentId);
      const port = await this.#takePort(agentId, record.port);
      if (port === null) throw new Error(sourceText("error.provider.flopPortsFull"));
      if (port !== record.port) {
        record.port = port;
        await this.#save();
        if (record.useForAgent) await this.#publishProvider(agentId, record);
      }
      const handle = this.#options.runner.proxy(
        flopProxyArgs(this.#walletPath(agentId), port),
        flopPasswordEnv(password),
      );
      runtime.proxy = handle;
      handle.setStderr((line) => this.#noteLine(agentId, line, password));
      const healthy = await this.#waitHealthy(agentId, port, handle, generation);
      if (runtime.generation !== generation) return;
      if (!healthy) {
        runtime.endpoint = "error";
        runtime.endpointError ??= sourceText("error.provider.flopEndpointSilent");
        this.#publish(agentId);
        this.#scheduleRestart(agentId, generation);
        return;
      }
      runtime.endpoint = "running";
      runtime.endpointError = null;
      runtime.failures = 0;
      const ids = await (this.#options.models ?? defaultModels)(port);
      if (ids && ids.length > 0) runtime.modelIds = ids;
      if (record.useForAgent) await this.#publishProvider(agentId, record);
      this.#publish(agentId);
      void handle.exited.then((code) => {
        if (runtime.generation !== generation) return;
        runtime.proxy = null;
        runtime.endpoint = "error";
        runtime.endpointError ??= sourceText("error.provider.flopEndpointFailed", {
          detail: code === null ? "The process stopped." : `The process stopped with code ${code}.`,
        });
        this.#publish(agentId);
        this.#scheduleRestart(agentId, generation);
      });
    } catch (error) {
      if (runtime.generation !== generation) return;
      runtime.endpoint = "error";
      runtime.endpointError = sourceText("error.provider.flopEndpointFailed", {
        detail:
          publicFlopText(error instanceof Error ? error.message : "", password ? [password] : []) ||
          "The endpoint did not start.",
      });
      this.#publish(agentId);
    }
  }

  async #waitHealthy(agentId: string, port: number, handle: FlopProxyHandle, generation: number): Promise<boolean> {
    let exited = false;
    void handle.exited.then(() => {
      exited = true;
    });
    const health = this.#options.health ?? defaultHealth;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const runtime = this.#runtime.get(agentId);
      if (!runtime || runtime.generation !== generation || exited) return false;
      if (await health(port)) return true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
  }

  #scheduleRestart(agentId: string, generation: number): void {
    const runtime = this.#runtime.get(agentId);
    const record = this.#records.get(agentId);
    if (!runtime || !record || runtime.generation !== generation || !record.desiredRunning || this.#closed) return;
    runtime.failures += 1;
    if (runtime.failures > 5) return;
    const wait = Math.min(30_000, 1_000 * 2 ** (runtime.failures - 1));
    runtime.restart = setTimeout(() => {
      runtime.restart = null;
      if (runtime.generation === generation) void this.#launch(agentId);
    }, wait);
  }

  #noteLine(agentId: string, line: string, password: string): void {
    const runtime = this.#runtime.get(agentId);
    if (!runtime) return;
    const detail = publicFlopText(line, [password]);
    if (/htlc appraisal/iu.test(line)) {
      runtime.endpointError = sourceText("error.provider.flopAppraisal", { detail });
      this.#publish(agentId);
      return;
    }
    if (/error|refused|failed|could not|node\.js/iu.test(line)) {
      runtime.endpointError = sourceText("error.provider.flopEndpointFailed", { detail });
      this.#publish(agentId);
    }
  }

  async #setUse(agent: FlopAgentRef, enabled: boolean): Promise<void> {
    await this.#ensure(agent, true);
    const record = this.#records.get(agent.id);
    const runtime = this.#runtimeOf(agent.id);
    if (!record) return;
    try {
      if (enabled) {
        const model = flopChosenModel(record.providerId, flopModelList(record.providerId, runtime.modelIds));
        if (!model)
          throw new Error(sourceText("error.provider.flopSwitchFailed", { detail: "No model is available." }));
        if (!agent.model.startsWith(`${record.providerId}/`)) {
          record.previousProvider = agent.provider;
          record.previousModel = agent.model;
        }
        await this.#publishProvider(agent.id, record);
        await this.#options.agents.update(agent.id, "opencode", model);
        record.useForAgent = true;
      } else if (record.previousProvider && record.previousModel && agent.model.startsWith(`${record.providerId}/`)) {
        await this.#options.agents.update(agent.id, record.previousProvider, record.previousModel);
        record.useForAgent = false;
      } else record.useForAgent = false;
      runtime.setupError = null;
      await this.#save();
    } catch (error) {
      runtime.setupError = sourceText("error.provider.flopSwitchFailed", {
        detail: publicFlopText(error instanceof Error ? error.message : "", []) || "The provider did not change.",
      });
    }
    this.#publish(agent.id);
  }

  async #publishProvider(agentId: string, record: FlopWalletRecord): Promise<void> {
    const agent = this.#options.agents.list().find((item) => item.id === agentId);
    const models = flopModelList(record.providerId, this.#runtimeOf(agentId).modelIds);
    await this.#options.providers.upsert({
      id: record.providerId,
      name: flopProviderName(agent?.name ?? "agent"),
      baseUrl: flopBaseUrl(record.port),
      models,
    });
  }

  async #password(agentId: string): Promise<string> {
    const sealed = await readFile(this.#passwordPath(agentId));
    const password = openFlopPassword(this.#options.cipher, sealed);
    rememberFlopPassword(agentId, password);
    return password;
  }

  async #takePort(agentId: string, preferred: number | undefined): Promise<number | null> {
    const used = new Set<number>();
    for (const [id, record] of this.#records) if (id !== agentId) used.add(record.port);
    let candidate = allocateFlopPort(used, preferred);
    const probe = this.#options.probePort ?? defaultProbe;
    while (candidate !== null) {
      if (await probe(candidate)) return candidate;
      used.add(candidate);
      candidate = allocateFlopPort(used, undefined);
    }
    return null;
  }

  async #save(): Promise<void> {
    if (this.#broken) return;
    await saveFlopRegistry(this.#registryPath(), this.#records);
  }

  #runtimeOf(agentId: string): Runtime {
    const current = this.#runtime.get(agentId);
    if (current) return current;
    const created = EMPTY_RUNTIME();
    this.#runtime.set(agentId, created);
    return created;
  }

  #snapshot(agentId: string): FlopAgentState {
    const record = this.#records.get(agentId);
    const runtime = this.#runtime.get(agentId);
    return {
      agentId,
      address: record?.address ?? null,
      balance: runtime?.balance ?? null,
      balanceError: runtime?.balanceError ?? null,
      endpoint: runtime?.endpoint ?? "stopped",
      endpointError: runtime?.endpointError ?? null,
      baseUrl: record ? flopBaseUrl(record.port) : null,
      useForAgent: record?.useForAgent ?? false,
      faucetMessage: runtime?.faucetMessage ?? null,
      setupError: this.#broken ? sourceText("error.provider.flopRegistry") : (runtime?.setupError ?? null),
    };
  }

  #publish(agentId: string): FlopAgentState {
    const state = this.#snapshot(agentId);
    this.#options.notify(state);
    return state;
  }

  #registryPath(): string {
    return join(this.#options.root, "registry.json");
  }

  #agentDir(agentId: string): string {
    return join(this.#options.root, "agents", agentDirectoryName(agentId));
  }

  #walletPath(agentId: string): string {
    return join(this.#agentDir(agentId), "wallet.json");
  }

  #passwordPath(agentId: string): string {
    return join(this.#agentDir(agentId), "password.bin");
  }
}

function readJson(text: string): DynamicRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return isDynamicRecord(value) ? value : null;
}

function stringField(record: DynamicRecord, key: string): string | null {
  const value = record[key];
  return isString(value) ? value : null;
}

export function flopPortInRange(port: number): boolean {
  return port >= FLOP_PORT_MIN && port <= FLOP_PORT_MAX;
}
