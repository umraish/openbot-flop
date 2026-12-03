import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { FLOP_CLI_VERSION, FLOP_PACKAGE, flopToolEnv } from "./flop-command";
import { publicFlopText } from "./flop-password";

export interface FlopCommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface FlopProxyHandle {
  readonly pid: number | undefined;
  readonly exited: Promise<number | null>;
  kill(): void;
  setStderr(listener: (line: string) => void): void;
}

export interface FlopRunner {
  prepare(): Promise<void>;
  run(args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<FlopCommandResult>;
  proxy(args: readonly string[], env: NodeJS.ProcessEnv): FlopProxyHandle;
}

const OUTPUT_LIMIT = 64_000;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function nodeBinary(): string {
  return process.env.OPENBOT_FLOP_NODE || (process.platform === "win32" ? "node.exe" : "node");
}

function capture(stream: NodeJS.ReadableStream | null, limit: number): { text: () => string } {
  if (!stream) return { text: () => "" };
  let text = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    if (text.length < limit) text += chunk.slice(0, limit - text.length);
  });
  return { text: () => text };
}

export function createNodeFlopRunner(root: string): FlopRunner {
  let entry: string | null = process.env.OPENBOT_FLOP_CLI ?? null;
  let preparing: Promise<void> | null = null;

  async function install(): Promise<string> {
    if (entry && (await exists(entry))) return entry;
    const directory = join(root, "runtime");
    const script = join(directory, "node_modules", FLOP_PACKAGE, "dist", "cli.js");
    const marker = join(directory, "version");
    if ((await exists(script)) && (await readFile(marker, "utf8").catch(() => "")) === FLOP_CLI_VERSION) {
      entry = script;
      return script;
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(
      join(directory, "package.json"),
      `${JSON.stringify({ private: true, dependencies: { [FLOP_PACKAGE]: FLOP_CLI_VERSION } }, null, 2)}\n`,
      { mode: 0o600 },
    );
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    const installed = await new Promise<FlopCommandResult>((resolve) => {
      const child = spawn(npm, ["install", "--omit=dev", "--no-audit", "--no-fund"], {
        cwd: directory,
        env: flopToolEnv(),
        shell: process.platform === "win32",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stdout = capture(child.stdout, OUTPUT_LIMIT);
      const stderr = capture(child.stderr, OUTPUT_LIMIT);
      child.on("error", () => resolve({ code: 1, stdout: "", stderr: "" }));
      child.on("close", (code) => resolve({ code, stdout: stdout.text(), stderr: stderr.text() }));
    });
    if (installed.code !== 0 || !(await exists(script))) {
      const detail = publicFlopText(installed.stderr || installed.stdout, []) || "npm install failed";
      throw new Error(sourceText("error.provider.flopCliFailed", { detail }));
    }
    await writeFile(marker, FLOP_CLI_VERSION, { mode: 0o600 });
    entry = script;
    return script;
  }

  function prepare(): Promise<void> {
    preparing ??= install()
      .then(() => undefined)
      .catch((error: unknown) => {
        preparing = null;
        throw error;
      });
    return preparing;
  }

  function spawnCli(args: readonly string[], env: NodeJS.ProcessEnv): ReturnType<typeof spawn> {
    if (!entry) throw new Error(sourceText("error.provider.flopNodeMissing"));
    return spawn(nodeBinary(), [entry, ...args], {
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  return {
    prepare,
    run(args, env, timeoutMs) {
      return prepare().then(
        () =>
          new Promise((resolve) => {
            let child: ReturnType<typeof spawn>;
            try {
              child = spawnCli(args, env);
            } catch (error) {
              resolve({
                code: 1,
                stdout: "",
                stderr: error instanceof Error ? error.message : "",
              });
              return;
            }
            const stdout = capture(child.stdout, OUTPUT_LIMIT);
            const stderr = capture(child.stderr, OUTPUT_LIMIT);
            const timer = setTimeout(() => child.kill(), timeoutMs);
            child.on("error", (error) => {
              clearTimeout(timer);
              const missing = "code" in error && error.code === "ENOENT";
              resolve({
                code: 1,
                stdout: "",
                stderr: missing ? sourceText("error.provider.flopNodeMissing") : error.name,
              });
            });
            child.on("close", (code) => {
              clearTimeout(timer);
              resolve({ code, stdout: stdout.text(), stderr: stderr.text() });
            });
          }),
      );
    },
    proxy(args, env) {
      let listener: (line: string) => void = () => undefined;
      let pending = "";
      let child: ReturnType<typeof spawn> | null = null;
      let resolveExit: (code: number | null) => void = () => undefined;
      const exited = new Promise<number | null>((resolve) => {
        resolveExit = resolve;
      });
      void prepare()
        .then(() => {
          child = spawnCli(args, env);
          child.stdout?.on("data", () => undefined);
          child.stderr?.setEncoding("utf8");
          child.stderr?.on("data", (chunk: string) => {
            pending += chunk;
            const lines = pending.split(/\r?\n/u);
            pending = lines.pop() ?? "";
            for (const line of lines) if (line.trim()) listener(line);
          });
          child.on("error", () => resolveExit(1));
          child.on("close", (code) => {
            if (pending.trim()) listener(pending);
            resolveExit(code);
          });
        })
        .catch((error: unknown) => {
          listener(error instanceof Error ? error.message : "The Flop tools did not start.");
          resolveExit(1);
        });
      return {
        pid: undefined,
        exited,
        kill() {
          child?.kill();
        },
        setStderr(next) {
          listener = next;
        },
      };
    },
  };
}
