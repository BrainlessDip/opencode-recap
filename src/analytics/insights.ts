import type { OpenCodeStats } from "../types";
import type { DeepReport } from "./types";
import { formatCost, formatNumber } from "../utils/format";

interface Candidate {
  rank: number;
  text: string;
}

/**
 * Deterministic templates, strongest first, capped at four. A fact already
 * covered by a DNA trait is not repeated.
 */
export function buildInsights(report: DeepReport, stats: OpenCodeStats): string[] {
  const traits = new Set(report.dna.map((trait) => trait.name));
  const candidates: Candidate[] = [];
  const add = (rank: number, text: string | null) => {
    if (text) candidates.push({ rank, text });
  };

  add(
    10,
    report.tools && report.tools.successRate !== null && report.tools.successCount + report.tools.errorCount >= 10
      ? `${formatPercent(report.tools.successRate)} of tool calls succeeded across ${formatNumber(
          report.tools.totalCalls
        )} calls.`
      : null
  );
  add(
    20,
    stats.cachedInputPercent > 0
      ? `${stats.cachedInputPercent.toFixed(1)}% of input tokens were served from cache.`
      : null
  );
  add(
    30,
    report.sessions.medianMinutes !== null
      ? `The median session ran ${formatMinutes(report.sessions.medianMinutes)}.`
      : null
  );
  add(
    40,
    report.sessions.longestMinutes !== null
      ? `Your longest observed session spanned ${formatMinutes(report.sessions.longestMinutes)}.`
      : null
  );
  add(
    50,
    report.schedule.peakWindow
      ? `Output peaked between ${formatHour(report.schedule.peakWindow.start)} and ${formatHour(
          report.schedule.peakWindow.end
        )}.`
      : null
  );
  add(
    60,
    report.activity.monthlyGrowth
      ? `${report.activity.monthlyGrowth.month} activity moved ${signed(
          report.activity.monthlyGrowth.percent
        )} against the previous month.`
      : null
  );
  add(
    70,
    report.projects.firstSeenThisYear > 0
      ? `${report.projects.firstSeenThisYear} project${
          report.projects.firstSeenThisYear === 1 ? "" : "s"
        } first appeared this year.`
      : null
  );
  add(
    80,
    report.tokens.averagePerSession > 0
      ? `A session averaged ${formatNumber(report.tokens.averagePerSession)} tokens.`
      : null
  );
  add(
    90,
    report.tokens.priciestModel
      ? `${report.tokens.priciestModel.name} recorded the highest cost at ${formatCost(
          report.tokens.priciestModel.cost
        )}.`
      : null
  );
  add(100, stats.maxStreak >= 2 ? `The longest streak reached ${stats.maxStreak} days.` : null);

  if (traits.has("Multi-Project")) {
    remove(candidates, (candidate) => candidate.rank === 70);
  }

  return candidates
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 4)
    .map((candidate) => candidate.text);
}

function remove(list: Candidate[], predicate: (candidate: Candidate) => boolean): void {
  for (let index = list.length - 1; index >= 0; index--) {
    if (predicate(list[index]!)) list.splice(index, 1);
  }
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function formatMinutes(minutes: number): string {
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${Math.round(minutes)} minutes`;
  const hours = minutes / 60;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)} hours`;
}

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${Math.round(value)}%`;
}
