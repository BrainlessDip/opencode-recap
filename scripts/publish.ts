#!/usr/bin/env bun

import { $ } from "bun";
import path from "path";
import fs from "fs";

import pkg from "../package.json";
import { targetpackageName } from "./bunup-builds";
import { buildTargets } from "./build";

const dir = path.resolve(import.meta.dir, "..");
$.cwd(dir);

const args = Bun.argv.slice(2);
const dryRun = args.includes("--dry-run");
const versionArg = args.find((arg) => !arg.startsWith("--"));
// Append a prerelease suffix during dry runs to avoid "already published" errors
const version = dryRun && versionArg ? `${versionArg}-dry-run.${Date.now()}` : versionArg;

if (!version) {
  console.error("Usage: bun run scripts/publish.ts <version> [--dry-run]");
  process.exit(1);
}

// semantic-release derives the next version from git tags. If the tag for the
// already published version is missing, it restarts at 1.0.0 and would move
// the "latest" dist-tag backwards.
const baseVersion = (value: string) => value.split("-")[0].split(".").map(Number);
const compareVersions = (a: string, b: string) => {
  const [left, right] = [baseVersion(a), baseVersion(b)];
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
};

if (compareVersions(version, pkg.version) < 0) {
  console.error(
    `Refusing to publish ${version}: it is lower than package.json ${pkg.version}.\n` +
      `Tag the released version first (git tag -a v${pkg.version} -m "Release ${pkg.version}" && git push origin v${pkg.version}).`,
  );
  process.exit(1);
}

console.log(`\n🚀 Publishing ${pkg.name} v${version}${dryRun ? " (DRY RUN)" : ""}\n`);
console.log("─".repeat(50));

if (dryRun) {
  console.log("⚠️  Dry run mode: no packages will be published to npm\n");
}

// Build all platforms
// The compiled binary embeds package.json, so the manifest must carry the
// version being published before the build runs.
const packageJsonPath = path.join(dir, "package.json");
const originalManifest = fs.readFileSync(packageJsonPath, "utf8");
const needsVersionSync = pkg.version !== version;

if (needsVersionSync) {
  fs.writeFileSync(packageJsonPath, `${JSON.stringify({ ...pkg, version }, null, 2)}\n`);
}

let binaries: Record<string, string>;
try {
  binaries = await buildTargets(version);
} finally {
  if (dryRun && needsVersionSync) {
    fs.writeFileSync(packageJsonPath, originalManifest);
  }
}

// Smoke test on current platform
const currentPlatform = process.platform === "win32" ? "windows" : process.platform;
const currentArch = process.arch;
const currentPackage = `${targetpackageName}-${currentPlatform}-${currentArch}`;
const binaryExt = process.platform === "win32" ? ".exe" : "";
const binaryPath = `./dist/${currentPackage}/bin/${targetpackageName}${binaryExt}`;

if (fs.existsSync(binaryPath)) {
  console.log(`\n🧪 Running smoke test: ${binaryPath} --version`);
  try {
    await $`${binaryPath} --version`;
    console.log("   ✅ Smoke test passed");
  } catch (error) {
    console.error("   ❌ Smoke test failed:", error);
    process.exit(1);
  }
} else {
  console.log(`\n⚠️  Skipping smoke test (no binary for current platform: ${currentPackage})`);
}

// Prepare main package
console.log("\n📁 Preparing main package...");

const mainPackageDir = path.join(dir, "dist", targetpackageName);
fs.mkdirSync(path.join(mainPackageDir, "bin"), { recursive: true });
fs.cpSync(path.join(dir, "bin"), path.join(mainPackageDir, "bin"), { recursive: true });
fs.copyFileSync(path.join(dir, "scripts", "postinstall.mjs"), path.join(mainPackageDir, "postinstall.mjs"));
fs.copyFileSync(path.join(dir, "README.md"), path.join(mainPackageDir, "README.md"));
fs.copyFileSync(path.join(dir, "LICENSE"), path.join(mainPackageDir, "LICENSE"));
fs.mkdirSync(path.join(mainPackageDir, "assets", "images"), { recursive: true });
fs.copyFileSync(
  path.join(dir, "assets", "images", "demo-recap.png"),
  path.join(mainPackageDir, "assets", "images", "demo-recap.png")
);

await Bun.file(`./dist/${targetpackageName}/package.json`).write(
  JSON.stringify(
    {
      name: pkg.name,
      version,
      description: pkg.description,
      type: "module",
      bin: { [targetpackageName]: `bin/${targetpackageName}` },
      scripts: { postinstall: "node ./postinstall.mjs" },
      optionalDependencies: binaries,
      repository: pkg.repository,
      homepage: pkg.homepage,
      bugs: pkg.bugs,
      keywords: pkg.keywords,
      author: pkg.author,
      license: pkg.license,
      // engines: pkg.engines,
    },
    null,
    2
  )
);

console.log("✅ Main package prepared");

// Publish platform packages
console.log("\n📤 Publishing platform packages...");

for (const [name] of Object.entries(binaries)) {
  const targetPath = path.join(dir, "dist", name);

  if (process.platform !== "win32") {
    await $`chmod -R 755 .`.cwd(targetPath);
  }

  if (dryRun) {
    await $`npm publish --access public --dry-run --tag dry-run`.cwd(targetPath);
    console.log(`✅ Would publish ${name}`);
  } else {
    await $`npm publish --access public`.cwd(targetPath);
    console.log(`✅ Published ${name}`);
  }
}

// Publish main package
console.log("\n📤 Publishing main package...");

const mainPackagePath = path.join(dir, "dist", targetpackageName);
if (dryRun) {
  await $`npm publish --access public --dry-run --tag dry-run`.cwd(mainPackagePath);
  console.log(`✅ Would publish ${pkg.name}`);
} else {
  await $`npm publish --access public`.cwd(mainPackagePath);
  console.log(`✅ Published ${pkg.name}`);
}

// Summary
console.log(`\n${"─".repeat(50)}`);
console.log(`\n✅ ${dryRun ? "Dry run" : "Publish"} complete!\n`);
console.log(`Version: ${version}`);
console.log(`Packages: ${Object.keys(binaries).length + 1}`);
