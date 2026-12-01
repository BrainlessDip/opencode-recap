<div align="center">

# OC Recap

**Your OpenCode year, decoded.**

A developer-focused CLI that turns your local [OpenCode](https://opencode.ai) activity into a detailed, personalized year-in-review.

[![npm](https://img.shields.io/npm/v/oc-recap?label=npm)](https://www.npmjs.com/package/oc-recap)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/Bun-%23000000.svg?logo=bun&logoColor=white)](https://bun.sh)

<img src="./assets/images/demo-recap.png" alt="OC Recap example card" width="600" />

</div>

---

## What it does

OC Recap reads the session storage your OpenCode installation already keeps on disk, aggregates it the same way OpenCode's own statistics command does, and renders a shareable recap card. Nothing leaves your machine.

It works on macOS, Linux, and Windows, and it detects where OpenCode stored its data instead of asking you.

## Quick start

Run it without installing anything:

```bash
npx oc-recap
```

## Installation

```bash
npm install -g oc-recap   # or bun / yarn / pnpm
```

Then run it anywhere:

```bash
oc-recap
```

## Usage

```text
$ oc-recap --help

oc-recap v2.0.2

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
```

| Option          | Description                                |
| --------------- | ------------------------------------------ |
| `--year, -y`    | Generate a recap for a specific year       |
| `--more`        | Print the deep analytics report            |
| `--debug`       | Show storage discovery diagnostics         |
| `--help, -h`    | Show the help message                      |
| `--version, -v` | Show the version number                    |

After a run, the terminal shows a summary like this:

```text
Your 2025 in OpenCode
Sessions:      412
Subagents:     96
Prompts:       3,184
Steps:         11,907
Total Tokens:  184.2M
Input:         121.8M
Output:        9.4M
Reasoning:     2.1M
Cache Read:    48.6M
Cache Write:   2.3M
Cached Input:  29.9%
Projects:      23
Active Days:   184
Streak:        21 days
Cost:          $142.08
Most Active:   Oct 14, 2025
```

The exact numbers come from your own storage; the card is also saved as a PNG so you can share it.

## Features

- Sessions, subagents, prompts, steps, tokens, projects, and streaks
- GitHub-style activity heatmap
- Top models and providers breakdown
- Cost recorded in your own messages, never estimated
- Shareable PNG card
- Inline image display in supported terminals
- Automatic clipboard copy
- Optional share link for X (Twitter)

## Terminal support

The card renders inline in terminals that implement an inline-image protocol:

| Terminal                                   | Protocol       | Support              |
| ------------------------------------------ | -------------- | -------------------- |
| [Ghostty](https://ghostty.org)             | Kitty Graphics | Full                 |
| [Kitty](https://sw.kovidgoyal.net/kitty/)  | Kitty Graphics | Full                 |
| [WezTerm](https://wezfurlong.org/wezterm/) | Kitty + iTerm2 | Full                 |
| [iTerm2](https://iterm2.com)               | iTerm2 Inline  | Full                 |
| [Konsole](https://konsole.kde.org)         | Kitty Graphics | Full                 |
| Other terminals                            | —              | Image saved to a file |

## Output

Each run produces:

1. **Terminal summary** — a quick stats overview.
2. **PNG card** — saved as `oc-recap-<year>.png` when you confirm the prompt.
3. **Clipboard copy** — the image is copied automatically when the platform allows it.

## Supported OpenCode versions

OC Recap reads both major storage generations:

- **OpenCode v2** — SQLite database (`session_v2`, `session_message` tables).
- **OpenCode v1** — SQLite legacy tables (`session`, `message`) and/or the JSON tree under `storage/session`, `storage/message`, and `storage/project`.

The readers are verified against the published OpenCode source (`v1.19.x` and `v2.x`) and against real local databases. See [docs/compatibility.md](docs/compatibility.md) for the exact table and column expectations.

Upgraded installations often contain both formats. JSON stores and databases are merged and deduplicated by ID. Inside a database, the legacy `session` / `message` tables are read only when the v2 tables are absent, because current OpenCode releases ignore them after an upgrade.

## Data sources

Everything is read locally. No network calls are made to collect statistics, and nothing is uploaded.

### Automatic discovery

OpenCode uses an XDG-style data directory on every operating system. OC Recap probes, in order:

1. `$XDG_DATA_HOME/opencode`
2. `~/.local/share/opencode`
3. Windows: `%APPDATA%\opencode`, then `%LOCALAPPDATA%\opencode`
4. macOS: `~/Library/Application Support/opencode`

Each candidate is validated against a recognized storage format before it is used, so unrelated or empty directories are ignored. Missing and unreadable paths are reported instead of silently producing zero sessions.

Database files are discovered inside a data directory in this order:

1. `$OPENCODE_DB` (absolute, or relative to the data directory)
2. `opencode.db`
3. `opencode-next.db`
4. `opencode-<channel>.db` (for example `opencode-beta.db`)

Set `OPENCODE_DB` for a non-standard database location:

```bash
OPENCODE_DB=/path/to/custom.db oc-recap
```

`OPENCODE_DB` is authoritative. If it is set and does not point at a readable OpenCode database, the command fails with the path and the reason instead of falling back to another location; unset it to restore automatic discovery.

### Where the numbers come from

The totals follow OpenCode's own statistics command (v2.4.3). Only `user` and `assistant` messages are counted; v2 event rows (`system`, `synthetic`, `idle`, agent/model switches, compaction) are not messages. Prompts are root-session user messages; steps are assistant messages, including subagents. Tokens are the five recorded fields (input, output, reasoning, cache read, cache write). Cost is the cost recorded on those messages plus compaction usage events — never estimated from model prices. Messages copied into a fork before the fork existed are ignored.

The database is opened read-only and only `SELECT` queries run. No migration, vacuum, journal change, or write is issued against your data.

## Deep analysis (`--more`)

`--more` adds a second, longer report after the summary and before the image:

- **Developer DNA** — names the traits your data actually supports, or says nothing when the sample is too small.
- **Activity** — active days, weekday and month spread, consistency, and month-over-month change.
- **Schedule** — a 24-hour histogram, named time windows, peak three hours, and weekday/weekend split.
- **Models** — favorite, most expensive by recorded cost, tokens per step, provider, variety, switches, and concentration.
- **Tools** — call totals, status split, success rate, top tools, common pairs, and reliability for tools with at least 10 known-status calls.
- **Tokens & Cost** — the verified totals, cached input, averages, and the largest session.
- **Projects** — counts and switching only. No paths or project names are printed.
- **Sessions** — observed durations from first to last message, duration categories, and sessions per active day/week.
- **Year in Numbers** and up to four **Insights**.

Tool parts are read only with `--more`; a normal run issues exactly the queries it did before. The report is plain text, wraps to the terminal width, and never invents timestamps, costs, or durations. Thresholds and formulas are documented in [docs/analytics.md](docs/analytics.md).

## Debug mode

Run with `--debug` to print the operating system, detected storage format and schema version, the OpenCode version recorded on sessions, the selected data directory and database, every path checked with its status, user/assistant message counts, and any warnings. Message contents are never printed.

```text
Storage diagnostics
OS:            win32 x64
Format:        sqlite-v2
Schema:        12
OpenCode:      2.4.3
Data dir:      C:\Users\you\AppData\Local\opencode
Database:      C:\Users\you\AppData\Local\opencode\opencode.db
Legacy files:  none
Sessions:      412
Messages:      15,091 (3,184 user, 11,907 assistant)
Projects:      23
Ignored events:2,406
Tokens from:   messages
```

## Troubleshooting

### "Unable to locate OpenCode session storage"

The command lists every path it checked. Common causes:

- OpenCode is not installed, or has never been run.
- Sessions live under a custom `XDG_DATA_HOME`; make sure it is set in the same shell.
- The installation uses a database filename that is not discovered; point at it with `OPENCODE_DB`.
- The current user cannot read the OpenCode data directory.

Run `oc-recap --debug` for the full discovery report.

### "OPENCODE_DB is set but does not point at a readable OpenCode database"

The environment variable overrides automatic discovery, so a stale or misspelled value stops the command. The message prints the resolved path and whether it was missing, unreadable, or had an unexpected schema. Fix the path, or unset `OPENCODE_DB` to let discovery run again.

### Windows

Paths are resolved with the platform's rules and the current user's home directory. The tool does not assume Unix-only locations and does not require `HOME` to be set on Windows.

### "could not find its native binary"

The CLI itself is a small launcher; the executable comes from a platform package such as `oc-recap-windows-x64` or `oc-recap-linux-x64`. If npm skipped optional dependencies (`--omit=optional`, an `.npmrc` with `omit=optional`, or a failed download), reinstall with them enabled:

```bash
npm install oc-recap@latest --include=optional
```

Running through `npx -y oc-recap@latest` also bypasses a stale global install. `oc-recap --debug` is not needed for this error — the message prints the exact platform package it looked for.

### No activity for a year

Storage was found but the requested year has no sessions. Try another year with `--year`, or run `--debug` to confirm which data directory was read.

## Development

```bash
bun install       # install dependencies
bun run dev       # run with hot reload
bun test          # storage, path, and statistics tests
bun run typecheck # TypeScript type checking
bun run build     # type check plus production build for all targets
```

Tests use isolated temporary fixtures and never read, modify, or delete your real OpenCode data.

### Releasing

The repository root is `private: true` and must never be published. Releases go through `scripts/publish.ts`, which builds every platform package, publishes those first, and then publishes the generated `oc-recap` package whose `optionalDependencies` pin the exact same version:

```bash
bun run publish:npm 2.0.1          # real publish
bun run publish:npm 2.0.1 --dry-run
```

[Semantic-release](https://semantic-release.gitbook.io) runs the same script for versions derived from [conventional commits](https://www.conventionalcommits.org) on `main`. It needs an `NPM_TOKEN` repository secret with publish rights on the `oc-recap` scope.

After publishing, verify the graph before announcing it:

```bash
npm view oc-recap@<version> optionalDependencies
npx -y oc-recap@<version> --version
```

### Tech stack

- **Runtime**: [Bun](https://bun.sh)
- **Image generation**: [Satori](https://github.com/vercel/satori) + [Resvg](https://github.com/nicolo-ribaudo/resvg-js)
- **CLI UI**: [@clack/prompts](https://github.com/natemoo-re/clack)
- **Font**: IBM Plex Mono

## Contributing

Contributions are welcome. Open an issue or submit a pull request; keep commits in conventional-commit format so releases stay automated.

## Acknowledgements

OC Recap originated as a fork of [opencode-wrapped](https://github.com/moddi3/opencode-wrapped) by [moddi3](https://github.com/moddi3).

We acknowledge and appreciate the original author's work. OC Recap builds on that foundation with additional development, compatibility work across OpenCode v1 and v2 storage, analytics, and its own project identity.

The original author does not endorse this fork.

## License

MIT — see [LICENSE](LICENSE). The original copyright notice is preserved.

---

<div align="center">

Made for the [OpenCode](https://opencode.ai) community

</div>
