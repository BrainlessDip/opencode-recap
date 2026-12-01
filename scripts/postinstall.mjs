#!/usr/bin/env node

/**
 * Postinstall for oc-recap.
 *
 * The platform binary arrives through an optional dependency. This script only
 * makes sure it is executable and runnable, and reports which one was picked.
 * It never rewrites the CLI shim, so `oc-recap` still works when optional
 * dependencies are missing and the shim has to explain why.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { binaryName, candidatePackages } from "./bin/resolve.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const VERSION_CHECK_TIMEOUT_MS = 5000;

function findBinary(packageName) {
  const binName = binaryName(os.platform());
  const binaryPath = path.join("bin", binName);

  try {
    const packageDir = path.dirname(require.resolve(`${packageName}/package.json`));
    const resolved = path.join(packageDir, binaryPath);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // Not resolvable from here; try the flat node_modules layout below.
  }

  const fallback = path.join(__dirname, "..", packageName, binaryPath);
  return fs.existsSync(fallback) ? fallback : null;
}

function checkBinary(binaryPath) {
  if (os.platform() !== "win32") {
    // Tarballs packed on Windows lose the executable bit.
    try {
      fs.chmodSync(binaryPath, 0o755);
    } catch {
      // Best effort; spawn below reports the real problem.
    }
  }

  const result = spawnSync(binaryPath, ["--version"], {
    stdio: "pipe",
    timeout: VERSION_CHECK_TIMEOUT_MS,
  });

  if (result.error) {
    return result.error.message;
  }
  if (result.signal) {
    return `terminated with ${result.signal}`;
  }
  if (typeof result.status === "number" && result.status !== 0) {
    return `exited with ${result.status}`;
  }
  return null;
}

function main() {
  const packages = candidatePackages(os.platform(), os.arch());

  if (packages.length === 0) {
    console.error(`oc-recap: unsupported platform ${os.platform()}-${os.arch()}.`);
    console.error("Download a binary manually from https://github.com/BrainlessDip/opencode-recap/releases");
    return;
  }

  const failures = [];

  for (const packageName of packages) {
    const binaryPath = findBinary(packageName);
    if (!binaryPath) {
      continue;
    }

    const failure = checkBinary(binaryPath);
    if (failure) {
      failures.push(`${packageName}: ${failure}`);
      continue;
    }

    console.log(`oc-recap: using ${packageName}`);
    return;
  }

  // Do not fail the install: unsupported platforms and --omit=optional installs
  // are legitimate. The CLI reports a hard, actionable error when it runs.
  console.error(`oc-recap: no working binary for ${os.platform()}-${os.arch()}.`);
  for (const failure of failures) {
    console.error(`  ${failure}`);
  }
  console.error('Run "npx -y oc-recap@latest" or reinstall with --include=optional.');
  console.error("Binaries: https://github.com/BrainlessDip/opencode-recap/releases");
}

main();
