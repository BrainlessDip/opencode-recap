#!/usr/bin/env bun

import { $ } from "bun";
import path from "path";
import fs from "fs";

import pkg from "../package.json";
import { getTargetName, targetpackageName, targets } from "./bunup-builds";
import { buildTargets } from "./build";

const dir = path.resolve(import.meta.dir, "..");
$.cwd(dir);

const args = Bun.argv.slice(2);
const dryRun = args.includes("--dry-run");
const versionArg = args.find((arg) => !arg.startsWith("--"))?.replace(/^v/, "");
// Default to the manifest version so tag-driven CI runs need no argument.
const releaseVersion = versionArg ?? pkg.version;
// Append a prerelease suffix during dry runs to avoid "already published" errors
const version = dryRun ? `${releaseVersion}-dry-run.${Date.now()}` : releaseVersion;

if (!version) {
  console.error("Usage: bun run scripts/publish.ts [version] [--dry-run]");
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
const platformPackages = Object.fromEntries(
  targets.map((target) => [getTargetName(target), version])
);

if (needsVersionSync) {
  fs.writeFileSync(
    packageJsonPath,
    `${JSON.stringify({ ...pkg, version, optionalDependencies: platformPackages }, null, 2)}\n`
  );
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

const isPublished = async (name: string, v: string) => {
  const result = await $`npm view ${`${name}@${v}`} version`.quiet().nothrow();
  return result.exitCode === 0;
};

const otp = process.env.NPM_OTP;
// Publish from the repo root so npm reads the repo .npmrc (and its token env
// var) instead of falling back to the user-level config. Passing the package
// folder as an argument keeps the package's own manifest and files.
const publishPackage = async (packagePath: string) => {
  const target = `./${path.relative(dir, packagePath).replaceAll("\\", "/")}`;
  if (dryRun) {
    await $`npm publish ${target} --access public --dry-run --tag dry-run`.cwd(
      dir
    );
  } else if (otp) {
    await $`npm publish ${target} --access public ${`--otp=${otp}`}`.cwd(dir);
  } else {
    await $`npm publish ${target} --access public`.cwd(dir);
  }
};

// Publish platform packages. Concurrently when a one-time password is set:
// every package then authenticates inside the same OTP window.
console.log("\n📤 Publishing platform packages...");

let published = 0;

const platformResults = await Promise.allSettled(
  Object.keys(binaries).map(async (name) => {
    const targetPath = path.join(dir, "dist", name);

    if (process.platform !== "win32") {
      await $`chmod -R 755 .`.cwd(targetPath);
    }

    if (!dryRun && (await isPublished(name, version))) {
      console.log(`⏭️  ${name}@${version} is already published, skipping`);
      return;
    }

    await publishPackage(targetPath);
    return name;
  })
);

for (const result of platformResults) {
  if (result.status === "fulfilled" && result.value) {
    console.log(`✅ Published ${result.value}`);
    published++;
  } else if (result.status === "rejected") {
    console.error(`❌ ${result.reason}`);
  }
}

if (platformResults.some((result) => result.status === "rejected")) {
  process.exit(1);
}

// Publish main package
console.log("\n📤 Publishing main package...");

const mainPackagePath = path.join(dir, "dist", targetpackageName);
if (!dryRun && (await isPublished(pkg.name, version))) {
  console.log(`⏭️  ${pkg.name}@${version} is already published, skipping`);
} else {
  if (process.platform !== "win32") {
    await $`chmod 755 bin/oc-recap`.cwd(mainPackagePath);
  }
  await publishPackage(mainPackagePath);
  console.log(`✅ ${dryRun ? "Would publish" : "Published"} ${pkg.name}`);
  published++;
}

// Summary
console.log(`\n${"─".repeat(50)}`);
console.log(`\n✅ ${dryRun ? "Dry run" : "Publish"} complete!\n`);
console.log(`Version: ${version}`);
console.log(`Packages: ${published}`);
