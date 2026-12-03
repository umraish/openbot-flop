import { describe, expect, it } from "vitest";
import { allocateFlopPort, FLOP_PORT_MAX, FLOP_PORT_MIN } from "./flop-ports";

describe("Flop port allocation", () => {
  it("keeps a free preferred port", () => {
    expect(allocateFlopPort(new Set(), 32_111)).toBe(32_111);
  });

  it("skips ports that another agent already has", () => {
    const first = allocateFlopPort(new Set());
    const second = allocateFlopPort(new Set([first ?? 0]));
    expect(first).toBe(FLOP_PORT_MIN);
    expect(second).toBe(FLOP_PORT_MIN + 1);
    expect(first === second).toBe(false);
  });

  it("rejects a preferred port outside the local range", () => {
    expect(allocateFlopPort(new Set(), 80)).toBe(FLOP_PORT_MIN);
    expect(allocateFlopPort(new Set(), FLOP_PORT_MAX + 1)).toBe(FLOP_PORT_MIN);
  });

  it("returns null when every local port is in use", () => {
    const used = new Set<number>();
    for (let port = FLOP_PORT_MIN; port <= FLOP_PORT_MAX; port += 1) used.add(port);
    expect(allocateFlopPort(used)).toBeNull();
    expect(allocateFlopPort(used, FLOP_PORT_MIN)).toBeNull();
  });
});
