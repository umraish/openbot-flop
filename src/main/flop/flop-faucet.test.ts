import { describe, expect, it } from "vitest";
import { decideFaucetClaim, nextFaucetNonce } from "./flop-faucet";

const nonce = "1700000000000";

describe("Flop faucet nonce", () => {
  it("keeps the nonce when the shared daily cap refuses the claim", () => {
    const decision = decideFaucetClaim(
      "",
      JSON.stringify({ code: "RATE_LIMITED", reason: "daily_cap", nonce, retryable: true, message: "cap full" }),
      1,
      nonce,
    );
    expect(decision.action).toBe("keep");
    expect(decision.outcome).toBe("daily-cap");
    expect(decision.nonce).toBe(nonce);
  });

  it("keeps the nonce when the faucet is busy starting or out of funds", () => {
    const starting = decideFaucetClaim(
      "",
      JSON.stringify({ code: "FAUCET_UNAVAILABLE", message: "The Testnet faucet is starting", nonce }),
      1,
      nonce,
    );
    const low = decideFaucetClaim("", JSON.stringify({ reason: "low_balance", nonce, message: "refill" }), 1, nonce);
    expect(starting.action).toBe("keep");
    expect(starting.outcome).toBe("starting");
    expect(low.outcome).toBe("low-balance");
    expect(low.action).toBe("keep");
  });

  it("moves to the next nonce when the faucet was busy and consumed the claim", () => {
    const decision = decideFaucetClaim(
      "",
      JSON.stringify({ code: "FAUCET_REFUSED", reason: "faucet_busy", nonce, message: "busy" }),
      1,
      nonce,
    );
    expect(decision.action).toBe("advance");
    expect(nextFaucetNonce(decision.nonce ?? nonce, 99)).toBe("1700000000001");
  });

  it("clears the nonce only after a finalized payment", () => {
    const pending = decideFaucetClaim(
      JSON.stringify({ finalized: false, nonce, transfer: "unconfirmed" }),
      "",
      0,
      nonce,
    );
    const paid = decideFaucetClaim(JSON.stringify({ finalized: true, nonce }), "", 0, nonce);
    expect(pending.action).toBe("keep");
    expect(paid.action).toBe("clear");
    expect(paid.outcome).toBe("paid");
  });
});
