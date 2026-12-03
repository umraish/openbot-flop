import { describe, expect, it } from "vitest";
import {
  FLOP_HOST,
  FLOP_PASSWORD_ENV,
  FLOP_PAYLOAD_GATEWAY,
  flopFaucetArgs,
  flopGenerateArgs,
  flopPasswordEnv,
  flopProxyArgs,
  flopToolEnv,
} from "./flop-command";

describe("Flop command lines", () => {
  it("passes the password only in the child environment", () => {
    const password = "wallet-password-that-must-stay-out-of-argv";
    const source = { PATH: "/usr/bin", AWS_SECRET_ACCESS_KEY: "parent-secret", FLOP_KEY_PASSWORD: "manual-password" };
    const args = [
      ...flopGenerateArgs("/wallets/a.json", "coach"),
      ...flopFaucetArgs("/wallets/a.json", "1700000000000"),
      ...flopProxyArgs("/wallets/a.json", 32_110),
    ];
    const env = flopPasswordEnv(password, source);
    expect(args.some((arg) => arg.includes(password))).toBe(false);
    expect(args.includes(FLOP_PASSWORD_ENV)).toBe(true);
    expect(args.includes(FLOP_HOST)).toBe(true);
    expect(args.includes(FLOP_PAYLOAD_GATEWAY)).toBe(true);
    expect(args.includes("--show-secret")).toBe(false);
    expect(env[FLOP_PASSWORD_ENV] === password).toBe(true);
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.FLOP_KEY_PASSWORD).toBeUndefined();
    expect(flopToolEnv(source).PATH).toBe("/usr/bin");
  });
});
