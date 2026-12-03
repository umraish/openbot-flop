import { redactText } from "@openbot/logging";
import { describe, expect, it } from "vitest";
import {
  type FlopPasswordCipher,
  forgetFlopPassword,
  generateFlopPassword,
  openFlopPassword,
  publicFlopText,
  rememberFlopPassword,
  sealFlopPassword,
} from "./flop-password";

const cipher: FlopPasswordCipher = {
  canPersist: () => true,
  encrypt: (value) => Buffer.from(`v1:${value}`, "utf8"),
  decrypt: (value) => {
    const text = value.toString("utf8");
    if (!text.startsWith("v1:")) throw new Error("The sealed password cannot be read.");
    return text.slice(3);
  },
};

describe("Flop wallet passwords", () => {
  it("creates a different password for each call", () => {
    const first = generateFlopPassword();
    const second = generateFlopPassword();
    expect(first === second).toBe(false);
    expect(first.length > 16).toBe(true);
  });

  it("seals a password and opens the same value", () => {
    const password = generateFlopPassword();
    const opened = openFlopPassword(cipher, sealFlopPassword(cipher, password));
    expect(opened === password).toBe(true);
  });

  it("does not put the password in a decrypt error", () => {
    const password = generateFlopPassword();
    let message = "";
    try {
      openFlopPassword(cipher, Buffer.from(`bad:${password}`, "utf8"));
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message.includes(password)).toBe(false);
    expect(message.length > 0).toBe(true);
  });

  it("hides the password in text and in logs", () => {
    const password = generateFlopPassword();
    expect(publicFlopText(`failed ${password} now`, [password]).includes(password)).toBe(false);
    rememberFlopPassword("agent-test", password);
    expect(redactText(`env ${password}`).includes(password)).toBe(false);
    forgetFlopPassword("agent-test");
  });
});
