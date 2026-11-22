import { describe, expect, it } from "vitest";
import {
  packageCacheMounts,
  projectDockerfileToolchains,
} from "@ai-hero/sandcastle";

// The image-based side of the package caches: where a host cache lands in a
// container, and what the scaffolded image installs and pre-bakes.

describe("packageCacheMounts", () => {
  it("mounts a home cache at the container home", () => {
    expect(
      packageCacheMounts(
        [{ hostPath: "/home/dev/.npm", relativePath: ".npm" }],
        "/home/agent",
      ),
    ).toStrictEqual([
      { hostPath: "/home/dev/.npm", sandboxPath: "/home/agent/.npm" },
    ]);
  });

  it("mounts a nested home cache at the container home", () => {
    expect(
      packageCacheMounts(
        [
          {
            hostPath: "/home/dev/.local/share/pnpm/store",
            relativePath: ".local/share/pnpm/store",
          },
        ],
        "/home/agent",
      ),
    ).toStrictEqual([
      {
        hostPath: "/home/dev/.local/share/pnpm/store",
        sandboxPath: "/home/agent/.local/share/pnpm/store",
      },
    ]);
  });

  it("mounts a cache outside the home at its own path", () => {
    expect(
      packageCacheMounts(
        [{ hostPath: "/opt/cache", relativePath: undefined }],
        "/home/agent",
      ),
    ).toStrictEqual([{ hostPath: "/opt/cache", sandboxPath: "/opt/cache" }]);
  });
});

describe("projectDockerfileToolchains", () => {
  it("installs nothing for a project with no manifests", () => {
    const sections = projectDockerfileToolchains({
      toolchains: [],
      packageManager: "npm",
      files: [],
    });

    expect(sections.root).toBe("");
    expect(sections.agent).toBe("");
  });

  it("installs the system packages a toolchain needs", () => {
    const sections = projectDockerfileToolchains({
      toolchains: ["python", "go"],
      packageManager: "npm",
      files: [],
    });

    expect(sections.root).toContain("python3");
    expect(sections.root).toContain("golang-go");
  });

  it("pre-bakes the node dependencies from the manifests", () => {
    const sections = projectDockerfileToolchains({
      toolchains: ["node"],
      packageManager: "npm",
      files: ["package.json", "package-lock.json"],
    });

    expect(sections.agent).toContain(
      "COPY --chown=agent:agent package.json package-lock.json ./",
    );
    expect(sections.agent).toContain("RUN npm ci");
  });

  it("pre-bakes the dependencies the package manager's lockfile names", () => {
    const sections = projectDockerfileToolchains({
      toolchains: ["node"],
      packageManager: "pnpm",
      files: ["package.json", "pnpm-lock.yaml"],
    });

    expect(sections.agent).toContain("corepack enable");
    expect(sections.agent).toContain(
      "COPY --chown=agent:agent package.json pnpm-lock.yaml ./",
    );
    expect(sections.agent).toContain("RUN pnpm install --frozen-lockfile");
  });

  it("pre-bakes the python, rust and go dependencies", () => {
    const sections = projectDockerfileToolchains({
      toolchains: ["python", "rust", "go"],
      packageManager: "npm",
      files: ["requirements.txt", "Cargo.toml", "go.mod"],
    });

    expect(sections.agent).toContain("python3 -m venv /home/agent/.venv");
    expect(sections.agent).toContain(
      "RUN pip install --no-cache-dir -r requirements.txt",
    );
    expect(sections.agent).toContain("sh.rustup.rs");
    expect(sections.agent).toContain("RUN cargo fetch");
    expect(sections.agent).toContain("RUN go mod download");
  });

  it("leaves out a pre-bake step whose manifest the project lacks", () => {
    const sections = projectDockerfileToolchains({
      toolchains: ["rust"],
      packageManager: "npm",
      files: [],
    });

    expect(sections.agent).not.toContain("cargo fetch");
  });
});
