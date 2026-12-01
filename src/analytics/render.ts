import type { DeepReport } from "./types";
import { formatCost, formatNumber } from "../utils/format";

export interface RenderOptions {
  columns?: number;
  unicode?: boolean;
}

/** Terminal report for `--more`. Plain text, no ANSI, wrapped to the width. */
export function renderDeepReport(report: DeepReport, options: RenderOptions = {}): string {
  const columns = Math.max(40, options.columns ?? process.stdout.columns ?? 80);
  const unicode = options.unicode ?? true;
  const lines: string[] = [];
  const heading = (title: string) => {
    if (lines.length) lines.push("");
    lines.push(title.toUpperCase());
  };
  const fact = (label: string, value: string) => lines.push(`  ${label}: ${value}`);

  heading("Developer DNA");
  if (report.dna.length === 0) {
    lines.push("  Not enough signal for a clear trait this year.");
  } else {
    for (const trait of report.dna) lines.push(`  ${trait.name} — ${trait.reason}`);
  }

  const activity = report.activity;
  heading("Activity");
  fact("Active days", `${formatNumber(activity.activeDays)} · consistency ${activity.consistency.toFixed(2)}`);
  fact("Busiest weekday", `${activity.busyWeekday.name} (${formatNumber(activity.busyWeekday.count)} steps)`);
  fact("Quietest weekday", `${activity.quietWeekday.name} (${formatNumber(activity.quietWeekday.count)} steps)`);
  if (activity.busyMonth) fact("Busiest month", `${activity.busyMonth.name} (${formatNumber(activity.busyMonth.count)} steps)`);
  if (activity.quietMonth) fact("Quietest month", `${activity.quietMonth.name} (${formatNumber(activity.quietMonth.count)} steps)`);
  if (activity.monthlyGrowth) {
    fact("Latest change", `${activity.monthlyGrowth.month} ${signed(activity.monthlyGrowth.percent)} vs previous month`);
  }

  const schedule = report.schedule;
  heading("Schedule");
  if (schedule.peakWindow) {
    fact(
      "Peak hours",
      `${hour(schedule.peakWindow.start)}–${hour(schedule.peakWindow.end)} (${formatNumber(schedule.peakWindow.count)} steps)`
    );
  }
  if (schedule.sample > 0) lines.push(`  ${sparkline(schedule.hourly, unicode)}  0h → 23h`);
  const topWindows = [...schedule.windows].sort((a, b) => b.count - a.count).slice(0, 3);
  for (const window of topWindows) {
    lines.push(`  ${window.name}: ${percent(window.share)}`);
  }
  if (schedule.weekdayShare !== null && schedule.weekendShare !== null) {
    fact("Weekday / weekend", `${percent(schedule.weekdayShare)} / ${percent(schedule.weekendShare)}`);
  }

  const models = report.models;
  heading("Models");
  if (models.favorite) {
    fact("Favorite", `${models.favorite.name} (${formatNumber(models.favorite.steps)} steps, ${percent(models.favorite.share)})`);
  }
  if (models.priciest) fact("Highest recorded cost", `${models.priciest.name} (${formatCost(models.priciest.cost)})`);
  if (models.tokenHeaviest) {
    fact("Most tokens per step", `${models.tokenHeaviest.name} (${formatNumber(models.tokenHeaviest.tokensPerStep)})`);
  }
  if (models.topProvider) fact("Top provider", `${models.topProvider.name} (${formatNumber(models.topProvider.steps)} steps)`);
  fact("Variety", `${models.distinctModels} models, ${models.distinctProviders} providers, ${models.switches} switches`);
  fact("Concentration", models.concentration.toFixed(2));

  if (report.tools) {
    const tools = report.tools;
    heading("Tools");
    fact("Calls", `${formatNumber(tools.totalCalls)} across ${tools.distinctTools} tools`);
    fact(
      "Status",
      `${formatNumber(tools.successCount)} ok · ${formatNumber(tools.errorCount)} error · ${formatNumber(tools.unknownCount)} unknown`
    );
    if (tools.successRate !== null) fact("Success rate", percent(tools.successRate));
    for (const tool of tools.top) {
      lines.push(`  ${tool.name}: ${formatNumber(tool.count)}`);
    }
    if (tools.combinations[0]) {
      fact("Common pair", `${tools.combinations[0].pair} (${tools.combinations[0].sessions} sessions)`);
    }
    if (tools.reliable) fact("Most reliable", `${tools.reliable.name} (${percent(tools.reliable.rate)} of ${tools.reliable.calls})`);
    if (tools.unreliable && tools.unreliable.name !== tools.reliable?.name) {
      fact("Least reliable", `${tools.unreliable.name} (${percent(tools.unreliable.rate)} of ${tools.unreliable.calls})`);
    }
  }

  const tokens = report.tokens;
  heading("Tokens & Cost");
  fact("Total tokens", formatNumber(tokens.totalTokens));
  fact("Input / output", `${formatNumber(tokens.input)} / ${formatNumber(tokens.output)}`);
  fact("Reasoning", formatNumber(tokens.reasoning));
  fact("Cache read / write", `${formatNumber(tokens.cacheRead)} / ${formatNumber(tokens.cacheWrite)}`);
  fact("Cached input", `${tokens.cachedInputPercent.toFixed(1)}%`);
  fact("Per session", formatNumber(tokens.averagePerSession));
  fact("Per step", formatNumber(tokens.averagePerStep));
  if (tokens.largestSession) fact("Largest session", `${formatNumber(tokens.largestSession.tokens)} tokens`);

  const projects = report.projects;
  heading("Projects");
  fact("Active projects", `${projects.meaningful}`);
  fact("Multi-month", `${projects.multiMonth}`);
  fact("Project switches", `${projects.switches}`);
  fact("First seen this year", `${projects.firstSeenThisYear}`);

  const sessions = report.sessions;
  heading("Sessions");
  fact("Sessions", `${formatNumber(sessions.total)} (${sessions.measured} measured for duration)`);
  if (sessions.medianMinutes !== null) fact("Median duration", minutes(sessions.medianMinutes));
  if (sessions.longestMinutes !== null) fact("Longest duration", minutes(sessions.longestMinutes));
  lines.push(`  ${sessions.categories.map((category) => `${category.label}: ${category.count}`).join(" · ")}`);
  if (sessions.perActiveDay !== null) fact("Per active day", sessions.perActiveDay.toFixed(2));
  if (sessions.perActiveWeek !== null) fact("Per active week", sessions.perActiveWeek.toFixed(2));

  heading("Year in Numbers");
  for (const number of report.numbers) {
    lines.push(`  ${number.name}: ${formatNumber(number.count)}`);
  }

  if (report.insights.length) {
    heading("Insights");
    for (const insight of report.insights) lines.push(`  - ${insight}`);
  }

  return lines.map((line) => wrap(line, columns)).join("\n");
}

function wrap(line: string, width: number): string {
  if (line.length <= width) return line;
  const indent = line.match(/^\s*/)?.[0] ?? "";
  const words = line.trim().split(/\s+/);
  const out: string[] = [];
  let current = indent;
  for (const word of words) {
    const separator = current.trim().length ? " " : "";
    if (current.length + separator.length + word.length > width && current.trim().length) {
      out.push(current);
      current = `${indent}  ${word}`;
    } else {
      current += separator + word;
    }
  }
  out.push(current);
  return out.join("\n");
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${Math.round(value)}%`;
}

function hour(value: number): string {
  return `${String(value).padStart(2, "0")}:00`;
}

function minutes(value: number): string {
  if (value < 1) return "under a minute";
  if (value < 60) return `${Math.round(value)}m`;
  const hours = value / 60;
  // A resumed session can span days; days read more honestly than "1039h".
  if (hours >= 72) return `${Math.round(hours / 24)} days`;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)}h`;
}

function sparkline(values: number[], unicode: boolean): string {
  const blocks = unicode ? "▁▂▃▄▅▆▇█" : " .:-=+*#";
  const max = Math.max(...values, 1);
  return values
    .map((value) => blocks[Math.min(blocks.length - 1, Math.round((value / max) * (blocks.length - 1)))])
    .join("");
}
