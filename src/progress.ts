// One-line progress for the analysis pipeline. No timers, no invented
// percentages: an update only carries work that actually happened.

export type ProgressStage = "discover" | "read" | "normalize" | "stats" | "deep" | "report";

export interface ProgressUpdate {
  stage: ProgressStage;
  label: string;
  detail?: string;
  current?: number;
  total?: number;
}

export type ProgressReporter = (update: ProgressUpdate) => void;

export interface Progress {
  report: ProgressReporter;
  succeed(text: string): void;
  clear(): void;
}

/** Exact counts here: a progress line should not round away what it measured. */
const countFormatter = new Intl.NumberFormat("en-US");

export function formatCount(value: number): string {
  return countFormatter.format(value);
}

export function supportsUnicode(): boolean {
  if (process.env.OC_RECAP_ASCII === "1") return false;
  if (process.platform !== "win32") return true;
  // Plain conhost may not have the block glyphs; Windows Terminal, VS Code and
  // ConEmu do.
  return Boolean(
    process.env.WT_SESSION || process.env.TERM_PROGRAM || process.env.ConEmuTask
  );
}

export function createProgress(out: NodeJS.WriteStream = process.stdout): Progress {
  const animate = Boolean(out.isTTY) && process.env.TERM !== "dumb";
  const unicode = supportsUnicode();
  const spinner = unicode ? ["◒", "◐", "◓", "◑"] : ["|", "/", "-", "\\"];
  const FRAME_MS = 180;
  let tick = 0;
  let lastFrameAt = 0;
  let drawn = 0;

  const clearLine = () => {
    if (!animate || drawn === 0) return;
    out.write(`\r${" ".repeat(drawn)}\r`);
    drawn = 0;
  };

  const draw = (text: string) => {
    if (!animate) return;
    const columns = out.columns ?? 80;
    const limit = Math.max(20, columns - 1);
    const line =
      text.length > limit ? `${text.slice(0, limit - 3)}...` : text;
    out.write(`\r${line}${" ".repeat(Math.max(0, drawn - line.length))}`);
    drawn = line.length;
  };

  const report: ProgressReporter = (update) => {
    if (!animate) return;

    const detail = update.detail ? ` · ${update.detail}` : "";

    if (update.current !== undefined && update.total !== undefined && update.total > 0) {
      // Hold at 99% until succeed(): the last row is not the finished report.
      const percent = Math.min(99, Math.floor((update.current / update.total) * 100));
      const columns = out.columns ?? 80;
      const width = Math.max(8, Math.min(20, columns - 52));
      const filled = Math.min(width - 1, Math.round((percent / 100) * width));
      const bar =
        (unicode ? "█" : "#").repeat(filled) +
        (unicode ? "░" : "-").repeat(width - filled);
      draw(
        `[${bar}] ${String(percent).padStart(3)}%  ${update.label}${detail} · ` +
          `${countFormatter.format(update.current)} / ${countFormatter.format(update.total)}`
      );
      return;
    }

    const now = Date.now();
    if (now - lastFrameAt >= FRAME_MS) {
      lastFrameAt = now;
      tick++;
    }
    const frame = spinner[tick % spinner.length];
    draw(`${frame}  ${update.label}${detail}`);
  };

  const succeed = (text: string) => {
    clearLine();
    if (!animate) return;
    out.write(`\n${unicode ? "✓" : "+"} ${text}\n`);
  };

  return { report, succeed, clear: clearLine };
}
