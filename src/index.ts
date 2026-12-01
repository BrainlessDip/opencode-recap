#!/usr/bin/env bun

import * as p from "@clack/prompts";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { calculateStatsWithData } from "./stats";
import { analyzeDeep } from "./analytics/analytics";
import { renderDeepReport } from "./analytics/render";
import { generateImage } from "./image/generator";
import { displayInTerminal, getTerminalName } from "./terminal/display";
import { copyImageToClipboard } from "./clipboard";
import { isWrappedAvailable } from "./utils/dates";
import { formatNumber } from "./utils/format";
import { buildSummaryLines } from "./summary";
import { createProgress, supportsUnicode } from "./progress";
import type { CollectedData, OpenCodeStats, StorageDiagnostics } from "./types";
import pkg from "../package.json";

const VERSION = pkg.version;

function printHelp() {
  console.log(`
oc-recap v${VERSION}

Your OpenCode year, decoded.

USAGE:
  oc-recap [OPTIONS]

OPTIONS:
  --year <YYYY>    Generate a recap for a specific year (default: current year)
  --more           Deep analysis: developer DNA, schedule, models, tools,
                   projects, sessions and insights
  --debug          Show storage discovery details
  --help, -h       Show this help message
  --version, -v    Show version number

EXAMPLES:
  oc-recap              # Generate this year's recap
  oc-recap --year 2025  # Generate the 2025 recap
  oc-recap --more       # Add the deep analytics report
`);
}

async function main() {
  // Parse command line arguments
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      year: { type: "string", short: "y" },
      more: { type: "boolean" },
      debug: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  if (values.version) {
    console.log(`oc-recap v${VERSION}`);
    process.exit(0);
  }

  p.intro("OC Recap");

  const requestedYear = values.year ? parseInt(values.year, 10) : new Date().getFullYear();

  const availability = isWrappedAvailable(requestedYear);
  if (!availability.available) {
    if (Array.isArray(availability.message)) {
      availability.message.forEach((line) => p.log.warn(line));
    } else {
      p.log.warn(availability.message || "Recap not available yet.");
    }
    p.cancel();
    process.exit(0);
  }

  const progress = createProgress();
  const startedAt = Date.now();

  let stats: OpenCodeStats;
  let collected: CollectedData;
  try {
    ({ stats, collected } = await calculateStatsWithData(
      requestedYear,
      undefined,
      progress.report,
      { includeTools: values.more === true }
    ));
  } catch (error) {
    progress.clear();
    p.cancel(formatUnexpectedError(error, values.debug));
    process.exit(1);
  }

  progress.clear();

  if (values.debug) {
    p.note(formatDiagnostics(stats.diagnostics), "Storage diagnostics");
  }

  if (stats.totalPrompts === 0 && stats.totalSteps === 0) {
    p.cancel(storageProblemMessage(stats.diagnostics, requestedYear, values.debug === true));
    process.exit(exitCodeFor(stats.diagnostics));
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  progress.succeed(`Analysis completed in ${elapsed}s`);

  // Display summary
  p.note(buildSummaryLines(stats).join("\n"), `Your ${requestedYear} in OpenCode`);

  if (values.more) {
    try {
      const report = analyzeDeep(requestedYear, stats, collected, {
        onStage: (current, total, label) =>
          progress.report({
            stage: "deep",
            label: `Analyzing ${label.toLowerCase()}`,
            current,
            total,
          }),
      });
      console.log(
        `\n${renderDeepReport(report, {
          columns: process.stdout.columns,
          unicode: supportsUnicode(),
        })}`
      );
    } catch (error) {
      progress.clear();
      p.cancel(`Deep analysis failed: ${error}`);
      process.exit(1);
    }
  }

  // Generate image
  progress.report({ stage: "report", label: "Preparing your Wrapped report..." });

  let image: { fullSize: Buffer; displaySize: Buffer };
  try {
    image = await generateImage(stats);
  } catch (error) {
    progress.clear();
    p.cancel(`Error generating image: ${error}`);
    process.exit(1);
  }

  progress.succeed("Image generated!");

  const displayed = await displayInTerminal(image.displaySize);
  if (!displayed) {
    p.log.info(`Terminal (${getTerminalName()}) doesn't support inline images`);
  }

  const filename = `oc-recap-${requestedYear}.png`;
  const { success, error } = await copyImageToClipboard(image.fullSize, filename);

  if (success) {
    p.log.success("Automatically copied image to clipboard!");
  } else {
    p.log.warn(`Clipboard unavailable: ${error}`);
    p.log.info("You can save the image to disk instead.");
  }

  const defaultPath = join(homedir(), filename);

  const shouldSave = await p.confirm({
    message: `Save image to ~/${filename}?`,
    initialValue: true,
  });

  if (p.isCancel(shouldSave)) {
    p.outro("Cancelled");
    process.exit(0);
  }

  if (shouldSave) {
    try {
      await Bun.write(defaultPath, image.fullSize);
      p.log.success(`Saved to ${defaultPath}`);
    } catch (error) {
      p.log.error(`Failed to save: ${error}`);
    }
  }

  const shouldShare = await p.confirm({
    message: "Share on X (Twitter)? Don't forget to attach your image!",
    initialValue: true,
  });

  if (!p.isCancel(shouldShare) && shouldShare) {
    const tweetUrl = generateTweetUrl(stats);
    const opened = await openUrl(tweetUrl);
    if (opened) {
      p.log.success("Opened X in your browser.");
    } else {
      p.log.warn("Couldn't open browser. Copy this URL:");
      p.log.info(tweetUrl);
    }
  }

  p.outro("Share your recap!");
  process.exit(0);
}

function generateTweetUrl(stats: OpenCodeStats): string {
  const text = [
    `my ${stats.year} opencode recap:`,
    ``,
    `${formatNumber(stats.totalSessions)} sessions`,
    `${formatNumber(stats.totalSteps)} steps`,
    `${formatNumber(stats.totalTokens)} tokens`,
    `${stats.maxStreak} day streak`,
    ``,
    `get yours: npx oc-recap`,
  ].join("\n");

  const url = new URL("https://x.com/intent/tweet");
  url.searchParams.set("text", text);
  return url.toString();
}

async function openUrl(url: string): Promise<boolean> {
  const platform = process.platform;
  let command: string;
  let args: string[];

  if (platform === "darwin") {
    command = "open";
    args = [url];
  } else if (platform === "win32") {
    // `start` is a cmd builtin; the empty string is the window title.
    command = "cmd";
    args = ["/c", "start", "", url];
  } else {
    command = "xdg-open";
    args = [url];
  }

  try {
    const proc = Bun.spawn([command, ...args], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await proc.exited;
    return proc.exitCode === 0;
  } catch {
    return false;
  }
}

function formatCheckedPaths(diagnostics: StorageDiagnostics): string {
  if (diagnostics.checked.length === 0) return "  (no candidate paths)";
  const symbol: Record<string, string> = {
    found: "+",
    missing: "-",
    unreadable: "!",
    invalid: "x",
    skipped: ".",
  };
  return diagnostics.checked
    .map((entry) => {
      const detail = entry.detail ? ` (${entry.detail})` : "";
      return `  ${symbol[entry.status] ?? "-"} ${entry.path}${detail}`;
    })
    .join("\n");
}

function formatDiagnostics(diagnostics: StorageDiagnostics): string {
  const lines = [
    `OS:            ${process.platform} ${process.arch}`,
    `Format:        ${diagnostics.formats.length ? diagnostics.formats.join(", ") : "not detected"}`,
    `Schema:        ${diagnostics.schemaVersion ?? "unknown"}`,
    `OpenCode:      ${diagnostics.opencodeVersion ?? "unknown"}`,
    `Data dir:      ${diagnostics.dataDir ?? "not found"}`,
    `Database:      ${diagnostics.database ?? "none"}`,
    `Legacy files:  ${diagnostics.legacyStorage ?? "none"}`,
    `Sessions:      ${diagnostics.counts.sessions}`,
    `Messages:      ${diagnostics.counts.messages} (${diagnostics.counts.userMessages} user, ${diagnostics.counts.assistantMessages} assistant)`,
    `Projects:      ${diagnostics.counts.projects}`,
    `Ignored events:${diagnostics.counts.ignoredEvents}`,
    `Tokens from:   ${diagnostics.aggregation}`,
  ];
  if (diagnostics.reason) lines.push(`Reason:        ${diagnostics.reason}`);
  if (diagnostics.notes.length) {
    lines.push("", "Notes:", ...diagnostics.notes.map((note) => `  - ${note}`));
  }
  lines.push("", "Checked:", formatCheckedPaths(diagnostics));
  return lines.join("\n");
}

function storageProblemMessage(
  diagnostics: StorageDiagnostics,
  year: number,
  debug: boolean
): string {
  if (diagnostics.reason === "override-invalid") {
    const rejected = diagnostics.checked.find((entry) => entry.status === "invalid");
    return [
      "OPENCODE_DB is set but does not point at a readable OpenCode database.",
      "",
      `Path:   ${rejected?.path ?? "(unresolved)"}`,
      rejected?.detail ? `Reason: ${rejected.detail}` : "",
      "",
      "Fix the path or unset OPENCODE_DB. Discovery of other locations is skipped while it is set.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (!diagnostics.found) {
    const lines = [
      "Unable to locate OpenCode session storage.",
      "",
      "Checked:",
      formatCheckedPaths(diagnostics),
      "",
      "Possible causes:",
      "- OpenCode is not installed.",
      "- No sessions have been created yet.",
      "- The installation uses an unsupported storage format.",
      "- The current user does not have permission to access the data.",
    ];
    if (diagnostics.notes.length) {
      lines.push("", "Details:", ...diagnostics.notes.map((note) => `- ${note}`));
    }
    if (!debug) lines.push("", "Run with --debug for full discovery details.");
    return lines.join("\n");
  }

  if (diagnostics.counts.sessions === 0) {
    return [
      `Found OpenCode storage at ${diagnostics.dataDir}, but it contains no sessions.`,
      "",
      "OpenCode may not have been used yet on this machine.",
      debug ? "" : "Run with --debug for discovery details.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return `No OpenCode activity found for ${year}.\n\nStorage: ${diagnostics.dataDir}\nSessions on disk: ${diagnostics.counts.sessions}`;
}

function exitCodeFor(diagnostics: StorageDiagnostics): number {
  return diagnostics.reason === "unreadable" ||
    diagnostics.reason === "unsupported-format" ||
    diagnostics.reason === "override-invalid"
    ? 1
    : 0;
}

function formatUnexpectedError(error: unknown, debug: boolean | undefined): string {
  const message = error instanceof Error ? error.message : String(error);
  if (debug && error instanceof Error && error.stack) {
    return `Failed to collect stats:\n\n${error.stack}`;
  }
  return `Failed to collect stats: ${message}\n\nRun with --debug for details.`;
}

main().catch((error) => {
  console.error("Unexpected error:", error);
  process.exit(1);
});
