import { describe, expect, it } from "vitest";
import {
  packageCacheDirs,
  packageManagerFor,
  projectPackageCaches,
  toolchainsFor,
} from "@ai-hero/sandcastle";

// What a project needs from the host: the toolchains its manifests name, and
// where each tool's package cache lives.

describe("toolchainsFor", () => {
  it("finds node from package.json", () => {
    expect(toolchainsFor(["package.json"])).toStrictEqual(["node"]);
  });

  it("finds python from pyproject.toml, requirements.txt or Pipfile", () => {
    expect(toolchainsFor(["pyproject.toml"])).toStrictEqual(["python"]);
    expect(toolchainsFor(["requirements.txt"])).toStrictEqual(["python"]);
    expect(toolchainsFor(["Pipfile"])).toStrictEqual(["python"]);
  });

  it("finds rust from Cargo.toml", () => {
    expect(toolchainsFor(["Cargo.toml"])).toStrictEqual(["rust"]);
  });

  it("finds go from go.mod", () => {
    expect(toolchainsFor(["go.mod"])).toStrictEqual(["go"]);
  });

  it("finds java from pom.xml or a gradle build", () => {
    expect(toolchainsFor(["pom.xml"])).toStrictEqual(["java"]);
    expect(toolchainsFor(["build.gradle"])).toStrictEqual(["java"]);
    expect(toolchainsFor(["build.gradle.kts"])).toStrictEqual(["java"]);
  });

  it("finds every toolchain a project uses", () => {
    expect(
      toolchainsFor(["package.json", "Cargo.toml", "go.mod"]),
    ).toStrictEqual(["node", "rust", "go"]);
  });

  it("finds nothing in a project with no manifests", () => {
    expect(toolchainsFor([])).toStrictEqual([]);
  });
});

describe("packageManagerFor", () => {
  it("prefers the packageManager field over the lockfile", () => {
    expect(
      packageManagerFor({
        packageManagerField: "pnpm@9.1.0",
        lockfiles: ["yarn.lock"],
      }),
    ).toBe("pnpm");
  });

  it("reads the packageManager field without a version", () => {
    expect(packageManagerFor({ packageManagerField: "bun" })).toBe("bun");
  });

  it("ignores a packageManager field it doesn't know", () => {
    expect(
      packageManagerFor({
        packageManagerField: "deno@2.0.0",
        lockfiles: ["pnpm-lock.yaml"],
      }),
    ).toBe("pnpm");
  });

  it("falls back to the lockfile", () => {
    expect(packageManagerFor({ lockfiles: ["pnpm-lock.yaml"] })).toBe("pnpm");
    expect(packageManagerFor({ lockfiles: ["yarn.lock"] })).toBe("yarn");
    expect(packageManagerFor({ lockfiles: ["bun.lockb"] })).toBe("bun");
    expect(packageManagerFor({ lockfiles: ["package-lock.json"] })).toBe("npm");
  });

  it("falls back to npm when the project says nothing", () => {
    expect(packageManagerFor({})).toBe("npm");
  });
});

describe("packageCacheDirs", () => {
  const linux = { home: "/home/dev", platform: "linux" } as const;
  const mac = { home: "/Users/dev", platform: "darwin" } as const;

  it("puts the npm, bun and cargo caches in the home dir", () => {
    expect(packageCacheDirs("npm", linux)).toStrictEqual(["/home/dev/.npm"]);
    expect(packageCacheDirs("bun", linux)).toStrictEqual([
      "/home/dev/.bun/install/cache",
    ]);
    expect(packageCacheDirs("cargo", linux)).toStrictEqual([
      "/home/dev/.cargo",
    ]);
  });

  it("puts the pnpm store in the platform's data dir", () => {
    expect(packageCacheDirs("pnpm", linux)).toStrictEqual([
      "/home/dev/.local/share/pnpm/store",
    ]);
    expect(packageCacheDirs("pnpm", mac)).toStrictEqual([
      "/Users/dev/Library/pnpm/store",
    ]);
  });

  it("gives yarn a classic cache and a Berry cache", () => {
    expect(packageCacheDirs("yarn", linux)).toStrictEqual([
      "/home/dev/.cache/yarn",
      "/home/dev/.yarn/berry/cache",
    ]);
    expect(packageCacheDirs("yarn", mac)).toStrictEqual([
      "/Users/dev/Library/Caches/Yarn",
      "/Users/dev/.yarn/berry/cache",
    ]);
  });

  it("puts the pip and uv caches in the platform's cache dir", () => {
    expect(packageCacheDirs("pip", linux)).toStrictEqual([
      "/home/dev/.cache/pip",
    ]);
    expect(packageCacheDirs("pip", mac)).toStrictEqual([
      "/Users/dev/Library/Caches/pip",
    ]);
    expect(packageCacheDirs("uv", linux)).toStrictEqual([
      "/home/dev/.cache/uv",
    ]);
  });

  it("puts the go, gradle and maven caches in the home dir", () => {
    expect(packageCacheDirs("go", linux)).toStrictEqual([
      "/home/dev/go/pkg/mod",
    ]);
    expect(packageCacheDirs("gradle", linux)).toStrictEqual([
      "/home/dev/.gradle",
    ]);
    expect(packageCacheDirs("maven", linux)).toStrictEqual([
      "/home/dev/.m2/repository",
    ]);
  });
});

describe("projectPackageCaches", () => {
  it("names the JavaScript package manager's cache and each toolchain's", () => {
    expect(projectPackageCaches(["node", "rust"], "pnpm")).toStrictEqual([
      "pnpm",
      "cargo",
    ]);
    expect(projectPackageCaches(["python"], "npm")).toStrictEqual([
      "npm",
      "pip",
      "uv",
    ]);
  });
});
