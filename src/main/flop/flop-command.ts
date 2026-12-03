export const FLOP_CLI_VERSION = "0.10.8";
export const FLOP_PACKAGE = "@flop-labs/cli";
export const FLOP_PASSWORD_ENV = "OPENBOT_FLOP_KEY_PASSWORD";
export const FLOP_NETWORK = "testnet";
export const FLOP_HOST = "127.0.0.1";
export const FLOP_PAYLOAD_GATEWAY = "https://gateway.testnet.flop.network";

const TOOL_ENV_KEYS = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
] as const;

export function flopToolEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of TOOL_ENV_KEYS) {
    const value = source[key];
    if (value) env[key] = value;
  }
  return env;
}

export function flopPasswordEnv(password: string, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...flopToolEnv(source), [FLOP_PASSWORD_ENV]: password };
}

export function flopGenerateArgs(walletPath: string, name: string): string[] {
  return [
    "--offline",
    "--json",
    "keys",
    "generate",
    "--type",
    "sr25519",
    "--name",
    name,
    "--out",
    walletPath,
    "--password-env",
    FLOP_PASSWORD_ENV,
  ];
}

export function flopBalanceArgs(address: string): string[] {
  return ["--offline", "--json", "--network", FLOP_NETWORK, "balance", address];
}

export function flopFaucetArgs(walletPath: string, nonce: string): string[] {
  return [
    "--offline",
    "--json",
    "--network",
    FLOP_NETWORK,
    "--keystore",
    walletPath,
    "--password-env",
    FLOP_PASSWORD_ENV,
    "faucet",
    "request",
    "--nonce",
    nonce,
  ];
}

export function flopProxyArgs(walletPath: string, port: number): string[] {
  return [
    "--offline",
    "--network",
    FLOP_NETWORK,
    "--keystore",
    walletPath,
    "--password-env",
    FLOP_PASSWORD_ENV,
    "proxy",
    "--host",
    FLOP_HOST,
    "--port",
    String(port),
    "--payload-gateway",
    FLOP_PAYLOAD_GATEWAY,
  ];
}
