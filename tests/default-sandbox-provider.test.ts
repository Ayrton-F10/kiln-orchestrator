import { defaultSandboxProvider } from "@ai-hero/sandcastle";
import { describe, expect, it } from "vitest";

// The provider a host defaults to: its own native one, or Docker where the
// host has none. `init`, `sandcastle orchestrate` and `kiln doctor` all read
// it from here.

describe("defaultSandboxProvider", () => {
  it("is Bubblewrap on Linux", () => {
    expect(defaultSandboxProvider("linux")).toBe("bwrap");
  });

  it("is Seatbelt on macOS", () => {
    expect(defaultSandboxProvider("darwin")).toBe("seatbelt");
  });

  it("is Docker where the host has no native provider", () => {
    expect(defaultSandboxProvider("win32")).toBe("docker");
  });

  it("is the host's own provider by default", () => {
    expect(defaultSandboxProvider()).toBe(
      defaultSandboxProvider(process.platform),
    );
  });
});
