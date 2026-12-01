import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  binaryName,
  candidatePackages,
  findBinaries,
  missingBinaryMessage,
} from "../bin/resolve.mjs";

const tempRoots: string[] = [];

function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-recap-resolve-"));
  tempRoots.push(dir);
  return dir;
}

function installPackage(root: string, name: string, { version = "2.0.0", bin = "oc-recap" } = {}) {
  const packageDir = path.join(root, "node_modules", name);
  fs.mkdirSync(path.join(packageDir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(packageDir, "package.json"), JSON.stringify({ name, version }));
  fs.writeFileSync(path.join(packageDir, "bin", bin), "");
  return packageDir;
}

function startDirFor(root: string) {
  const dir = path.join(root, "node_modules", "oc-recap", "bin");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("candidatePackages", () => {
  test("windows x64 prefers the optimized build and falls back to baseline", () => {
    expect(candidatePackages("win32", "x64")).toEqual([
      "oc-recap-windows-x64",
      "oc-recap-windows-x64-baseline",
    ]);
  });

  test("linux x64 tries glibc, baseline, then musl variants", () => {
    expect(candidatePackages("linux", "x64")).toEqual([
      "oc-recap-linux-x64",
      "oc-recap-linux-x64-baseline",
      "oc-recap-linux-x64-musl",
      "oc-recap-linux-x64-baseline-musl",
    ]);
  });

  test("linux arm64 has no baseline build", () => {
    expect(candidatePackages("linux", "arm64")).toEqual([
      "oc-recap-linux-arm64",
      "oc-recap-linux-arm64-musl",
    ]);
  });

  test("macOS arm64 has a single build", () => {
    expect(candidatePackages("darwin", "arm64")).toEqual(["oc-recap-darwin-arm64"]);
  });

  test("macOS x64 falls back to baseline", () => {
    expect(candidatePackages("darwin", "x64")).toEqual([
      "oc-recap-darwin-x64",
      "oc-recap-darwin-x64-baseline",
    ]);
  });

  test("unsupported platforms resolve to nothing", () => {
    expect(candidatePackages("freebsd", "x64")).toEqual([]);
    expect(candidatePackages("win32", "ia32")).toEqual([]);
    expect(candidatePackages("aix", "ppc64")).toEqual([]);
  });
});

describe("binaryName", () => {
  test("windows uses an exe, everything else a plain binary", () => {
    expect(binaryName("win32")).toBe("oc-recap.exe");
    expect(binaryName("linux")).toBe("oc-recap");
    expect(binaryName("darwin")).toBe("oc-recap");
  });
});

describe("findBinaries", () => {
  test("returns candidates in preference order", () => {
    const root = makeRoot();
    installPackage(root, "oc-recap-windows-x64", { bin: "oc-recap.exe" });
    installPackage(root, "oc-recap-windows-x64-baseline", { bin: "oc-recap.exe" });

    const found = findBinaries({
      startDir: startDirFor(root),
      packages: candidatePackages("win32", "x64"),
      version: "2.0.0",
      binaryName: "oc-recap.exe",
    });

    expect(found.map((item) => item.packageName)).toEqual([
      "oc-recap-windows-x64",
      "oc-recap-windows-x64-baseline",
    ]);
    expect(found[0].binaryPath).toBe(
      path.join(root, "node_modules", "oc-recap-windows-x64", "bin", "oc-recap.exe")
    );
  });

  test("skips packages from another version", () => {
    const root = makeRoot();
    installPackage(root, "oc-recap-linux-x64", { version: "1.9.0" });

    expect(
      findBinaries({
        startDir: startDirFor(root),
        packages: candidatePackages("linux", "x64"),
        version: "2.0.0",
      })
    ).toEqual([]);
  });

  test("skips packages without the binary file", () => {
    const root = makeRoot();
    const packageDir = installPackage(root, "oc-recap-darwin-arm64");
    fs.rmSync(path.join(packageDir, "bin"), { recursive: true });

    expect(
      findBinaries({
        startDir: startDirFor(root),
        packages: candidatePackages("darwin", "arm64"),
        version: "2.0.0",
      })
    ).toEqual([]);
  });

  test("finds hoisted packages in a parent node_modules", () => {
    const root = makeRoot();
    installPackage(root, "oc-recap-linux-x64");

    const nested = path.join(root, "node_modules", "oc-recap", "bin");
    fs.mkdirSync(nested, { recursive: true });

    const found = findBinaries({
      startDir: nested,
      packages: candidatePackages("linux", "x64"),
      version: "2.0.0",
    });

    expect(found).toHaveLength(1);
    expect(found[0].packageName).toBe("oc-recap-linux-x64");
  });
});

describe("missingBinaryMessage", () => {
  test("names the platform, the expected packages and the fix", () => {
    const message = missingBinaryMessage({
      platform: "win32",
      arch: "x64",
      version: "2.0.1",
      packages: candidatePackages("win32", "x64"),
    });

    expect(message).toContain("win32-x64");
    expect(message).toContain("oc-recap-windows-x64");
    expect(message).toContain("npm install oc-recap@latest --include=optional");
  });

  test("says when the platform is unsupported", () => {
    const message = missingBinaryMessage({
      platform: "freebsd",
      arch: "x64",
      version: "2.0.1",
      packages: [],
    });

    expect(message).toContain("not a supported platform");
  });
});

describe("CLI shim", () => {
  const repoRoot = path.resolve(import.meta.dir, "..");

  test("exits non-zero with an actionable message when no platform package is installed", () => {
    const root = makeRoot();
    const packageDir = path.join(root, "node_modules", "oc-recap");
    fs.mkdirSync(path.join(packageDir, "bin"), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, "bin", "oc-recap"), path.join(packageDir, "bin", "oc-recap"));
    fs.copyFileSync(path.join(repoRoot, "bin", "resolve.mjs"), path.join(packageDir, "bin", "resolve.mjs"));
    fs.writeFileSync(
      path.join(packageDir, "package.json"),
      JSON.stringify({ name: "oc-recap", version: "2.0.1", type: "module" })
    );

    const result = spawnSync(process.execPath, [path.join(packageDir, "bin", "oc-recap")], {
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("could not find its native binary");
    expect(result.stderr).toContain("--include=optional");
  });
});
