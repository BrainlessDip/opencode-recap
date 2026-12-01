#!/usr/bin/env node

/**
 * Platform binary resolution shared by the CLI shim and the postinstall script.
 * Kept dependency-free and plain JavaScript because it ships inside the npm package.
 */

import fs from "node:fs";
import path from "node:path";

const PLATFORM_TAGS = {
  darwin: "darwin",
  linux: "linux",
  win32: "windows",
};

const BINARY_NAMES = {
  win32: "oc-recap.exe",
};

/**
 * @param {string} platform - process.platform
 * @param {string} arch - process.arch
 * @returns {string | null} npm package suffix, e.g. "windows-x64"
 */
export function platformTag(platform, arch) {
  const tag = PLATFORM_TAGS[platform];
  if (!tag || (arch !== "x64" && arch !== "arm64")) {
    return null;
  }
  return `${tag}-${arch}`;
}

/**
 * @param {string} platform - process.platform
 * @returns {string}
 */
export function binaryName(platform) {
  return BINARY_NAMES[platform] ?? "oc-recap";
}

/**
 * Platform package names to try, best first. Every combination npm can install
 * is listed, so a glibc binary on Alpine (or a baseline CPU) falls through to
 * the next candidate instead of failing.
 *
 * @param {string} platform - process.platform
 * @param {string} arch - process.arch
 * @returns {string[]}
 */
export function candidatePackages(platform, arch) {
  const tag = platformTag(platform, arch);
  if (!tag) {
    return [];
  }

  const base = `oc-recap-${tag}`;

  if (platform === "linux") {
    if (arch === "x64") {
      return [base, `${base}-baseline`, `${base}-musl`, `${base}-baseline-musl`];
    }
    return [base, `${base}-musl`];
  }

  if ((platform === "win32" || platform === "darwin") && arch === "x64") {
    return [base, `${base}-baseline`];
  }

  return [base];
}

/**
 * @param {string} manifestPath
 * @param {string} version
 * @returns {boolean}
 */
function versionMatches(manifestPath, version) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return manifest.version === version;
  } catch {
    // An unreadable manifest should not hide a package that may work.
    return true;
  }
}

/**
 * Walk up from `startDir` looking for installed platform packages, nearest
 * node_modules first. Returns every usable candidate at the closest level, in
 * preference order.
 *
 * @param {{ startDir: string, packages: string[], version?: string | null, binaryName?: string }} options
 * @returns {{ packageName: string, binaryPath: string }[]}
 */
export function findBinaries({ startDir, packages, version, binaryName: binName = "oc-recap" }) {
  const found = [];
  let current = startDir;

  for (;;) {
    const modulesDir = path.join(current, "node_modules");

    for (const packageName of packages) {
      const packageDir = path.join(modulesDir, packageName);
      const manifestPath = path.join(packageDir, "package.json");

      if (!fs.existsSync(manifestPath)) {
        continue;
      }
      if (version && !versionMatches(manifestPath, version)) {
        continue;
      }

      const binaryPath = path.join(packageDir, "bin", binName);
      if (fs.existsSync(binaryPath)) {
        found.push({ packageName, binaryPath });
      }
    }

    if (found.length > 0) {
      return found;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return found;
    }
    current = parent;
  }
}

/**
 * @param {{ platform: string, arch: string, version: string, packages: string[] }} options
 * @returns {string}
 */
export function missingBinaryMessage({ platform, arch, version, packages }) {
  const target = `${platform}-${arch}`;
  const lines = [`oc-recap v${version} could not find its native binary for ${target}.`];

  if (packages.length === 0) {
    lines.push(`${target} is not a supported platform.`);
  } else {
    lines.push(`Looked for ${packages.map((name) => `"${name}"`).join(", ")} in node_modules.`);
    lines.push("Optional dependencies may have been skipped (--omit=optional) or failed to download.");
  }

  lines.push("Try: npm install oc-recap@latest --include=optional");
  lines.push("Or:  npx -y oc-recap@latest");

  return lines.join("\n");
}
