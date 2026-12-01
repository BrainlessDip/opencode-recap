// Cross-platform resolution of OpenCode data directories.
//
// OpenCode uses XDG-style paths on every platform:
//   data = (XDG_DATA_HOME ?? homedir()/.local/share) / opencode
// Verified against the shipped OpenCode v2 binary. APPDATA / LOCALAPPDATA are
// only probed as last-resort alternates; a candidate is accepted only if it
// actually contains OpenCode storage (see detect.ts).

import { posix, win32 } from "node:path";
import { homedir } from "node:os";

export interface PathEnv {
  platform: NodeJS.Platform;
  homedir: string;
  env: Record<string, string | undefined>;
}

export function resolvePathEnv(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): PathEnv {
  return { platform, homedir: home, env };
}

function pathApi(platform: NodeJS.Platform) {
  return platform === "win32" ? win32 : posix;
}

function unique(paths: string[], platform: NodeJS.Platform): string[] {
  const caseInsensitive = platform === "win32" || platform === "darwin";
  const seen = new Set<string>();
  const result: string[] = [];
  for (const path of paths) {
    if (!path) continue;
    const trimmed = path.replace(/[\\/]+$/, "");
    const key = caseInsensitive ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function getDataDirCandidates(input: PathEnv): string[] {
  const p = pathApi(input.platform);
  const home = input.homedir;
  const candidates: string[] = [];

  if (input.env.XDG_DATA_HOME) {
    candidates.push(p.join(input.env.XDG_DATA_HOME, "opencode"));
  }

  if (home) {
    candidates.push(p.join(home, ".local", "share", "opencode"));
  }

  if (input.platform === "win32") {
    if (input.env.APPDATA) {
      candidates.push(p.join(input.env.APPDATA, "opencode"));
    }
    if (input.env.LOCALAPPDATA) {
      candidates.push(p.join(input.env.LOCALAPPDATA, "opencode"));
    }
  } else if (input.platform === "darwin" && home) {
    candidates.push(p.join(home, "Library", "Application Support", "opencode"));
  }

  return unique(candidates, input.platform);
}

const DB_PRIORITY = ["opencode.db", "opencode-next.db"];

/**
 * Database files to try for a data directory. Honors OPENCODE_DB as an
 * explicit override and also discovers channel-named databases
 * (opencode-dev.db, opencode-beta.db, ...).
 */
export function getDbCandidates(
  dataDir: string,
  entries: string[],
  input: PathEnv
): string[] {
  const p = pathApi(input.platform);
  const candidates: string[] = [];
  const override = input.env.OPENCODE_DB;

  if (override && override !== ":memory:") {
    candidates.push(p.isAbsolute(override) ? p.normalize(override) : p.join(dataDir, override));
  }

  for (const name of DB_PRIORITY) {
    const entry = entries.find((candidate) => candidate.toLowerCase() === name);
    if (entry) candidates.push(p.join(dataDir, entry));
  }

  const channelDbs = entries
    .filter((entry) => /^opencode-.*\.db$/i.test(entry))
    .sort((a, b) => a.localeCompare(b));
  for (const name of channelDbs) {
    candidates.push(p.join(dataDir, name));
  }

  return unique(candidates, input.platform);
}
