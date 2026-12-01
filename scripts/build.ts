#!/usr/bin/env bun

import { $ } from "bun";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { build } from "bunup";

import pkg from "../package.json";
import { builds, getTargetName, targetpackageName, targets } from "./bunup-builds";

export const buildTargets = async (version: string) => {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const dir = path.resolve(__dirname, "..");

  process.chdir(dir);
  await $`rm -rf dist`;

  const binaries: Record<string, string> = {};

  for (let i = 0; i < targets.length; i++) {
    const item = targets[i];
    const name = getTargetName(item);
    binaries[name] = version;

    console.log(`\n📦 Building ${name}...`);
    await build(builds[i] as any);

    await Bun.file(`dist/${name}/package.json`).write(
      JSON.stringify(
        {
          name,
          version: version,
          description: pkg.description,
          license: pkg.license,
          os: [item.os],
          cpu: [item.arch],
          libc: item.os !== "linux" ? undefined : [item.abi ?? "glibc"],
          repository: pkg.repository,
        },
        null,
        2
      )
    );

    const binaryExt = item.os === "win32" ? ".exe" : "";
    const binaryPath = path.join(dir, "dist", name, "bin", `${targetpackageName}${binaryExt}`);
    if (!fs.existsSync(binaryPath)) {
      throw new Error(`Build produced no binary for ${name} (expected ${binaryPath})`);
    }

    console.log(`✅ ${name}`);
  }

  return binaries;
};

// Allow running directly
if (import.meta.main) {
  const version = process.argv[2] || pkg.version;
  console.log(`\n🎁 Building oc-recap v${version}\n`);
  await buildTargets(version);
  console.log("\n✅ Build complete\n");
}
