import { describe, expect, test } from "bun:test";

import { candidatePackages } from "../bin/resolve.mjs";
import { getTargetName, targetpackageName, targets } from "../scripts/bunup-builds";

const SUPPORTED = [
  ["win32", "x64"],
  ["linux", "x64"],
  ["linux", "arm64"],
  ["darwin", "x64"],
  ["darwin", "arm64"],
] as const;

describe("platform build targets", () => {
  test("every build target is reachable by the resolver", () => {
    for (const target of targets) {
      const name = getTargetName(target);
      expect(name.startsWith(`${targetpackageName}-`)).toBe(true);
      expect(candidatePackages(target.os, target.arch)).toContain(name);
    }
  });

  test("the resolver never asks for a package that is not built", () => {
    const built = new Set(targets.map(getTargetName));

    for (const [platform, arch] of SUPPORTED) {
      for (const candidate of candidatePackages(platform, arch)) {
        expect(built.has(candidate)).toBe(true);
      }
    }
  });

  test("target names are unique", () => {
    const names = targets.map(getTargetName);
    expect(new Set(names).size).toBe(names.length);
  });
});
