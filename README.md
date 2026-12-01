<div align="center">

# oc-wrapped

**Your year in code, beautifully visualized.**

Generate a personalized "Spotify Wrapped"-style summary of your [OpenCode](https://opencode.ai) usage.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/Bun-%23000000.svg?logo=bun&logoColor=white)](https://bun.sh)

<img src="./assets/images/demo-wrapped.png" alt="OpenCode Wrapped Example" width="600" />

</div>

---

## Installation

### Quick Start

Run directly without installing:

```bash
npx oc-wrapped # or bunx, or yarn/pnpm dlx
```

### Global Install

```bash
npm install -g oc-wrapped # or bun/yarn/pnpm
```

Then run anywhere:

```bash
oc-wrapped
```

## Usage Options

| Option          | Description                          |
| --------------- | ------------------------------------ |
| `--year, -y`    | Generate wrapped for a specific year |
| `--debug`       | Show storage discovery diagnostics   |
| `--help, -h`    | Show help message                    |
| `--version, -v` | Show version number                  |

## Features

- Sessions, prompts, steps, tokens, projects, and streaks
- GitHub-style activity heatmap
- Top models and providers breakdown
- Recorded cost from your own messages
- Shareable PNG image
- Inline image display (Ghostty, Kitty, iTerm2, WezTerm, Konsole)
- Auto-copy to clipboard

## Terminal Support

The wrapped image displays natively in terminals that support inline images:

| Terminal                                   | Protocol       | Status                      |
| ------------------------------------------ | -------------- | --------------------------- |
| [Ghostty](https://ghostty.org)             | Kitty Graphics | ✅ Full support             |
| [Kitty](https://sw.kovidgoyal.net/kitty/)  | Kitty Graphics | ✅ Full support             |
| [WezTerm](https://wezfurlong.org/wezterm/) | Kitty + iTerm2 | ✅ Full support             |
| [iTerm2](https://iterm2.com)               | iTerm2 Inline  | ✅ Full support             |
| [Konsole](https://konsole.kde.org)         | Kitty Graphics | ✅ Full support             |
| Other terminals                            | —              | ⚠️ Image saved to file only |

## Output

The tool generates:

1. **Terminal Summary** — Quick stats overview in your terminal
2. **PNG Image** — A beautiful, shareable wrapped card saved to your home directory
3. **Clipboard** — Automatically copies the image to your clipboard

## Data Sources

OpenCode Wrapped reads data from your local OpenCode installation. Nothing is sent anywhere; everything is processed locally.

It supports both major OpenCode storage generations:

- **OpenCode v2** — SQLite database (`session_v2`, `session_message` tables)
- **OpenCode v1** — SQLite legacy tables (`session`, `message`) and/or the JSON tree under `storage/session`, `storage/message`, and `storage/project`

Upgraded installations often contain both formats. JSON stores and databases are merged and deduplicated by ID. Inside a database, the legacy `session`/`message` tables are read only when the v2 tables are absent, because the current OpenCode release ignores them after an upgrade.

### Automatic discovery

OpenCode uses an XDG-style data directory on every operating system. The tool probes, in order:

1. `$XDG_DATA_HOME/opencode`
2. `~/.local/share/opencode`
3. Windows only: `%APPDATA%\opencode`, then `%LOCALAPPDATA%\opencode`
4. macOS only: `~/Library/Application Support/opencode`

Each candidate is checked for a valid storage format before it is used, so unrelated or empty directories are ignored. Missing and unreadable paths are reported instead of silently producing zero sessions. See [docs/compatibility.md](docs/compatibility.md) for the exact table and column expectations.

Database files are discovered inside a data directory in this order:

1. `$OPENCODE_DB` (absolute, or relative to the data directory)
2. `opencode.db`
3. `opencode-next.db`
4. `opencode-<channel>.db` (for example `opencode-beta.db`)

Set `OPENCODE_DB` when you use a non-standard database location:

```bash
OPENCODE_DB=/path/to/custom.db oc-wrapped
```

`OPENCODE_DB` is authoritative. If it is set and does not point at a readable OpenCode database, the command fails with the path and the reason instead of falling back to another location; unset it to restore automatic discovery.

### Where the numbers come from

The totals follow OpenCode's own statistics command (v2.4.3). Only `user` and `assistant` messages are counted; v2 event rows (`system`, `synthetic`, `idle`, agent/model switches, compaction) are not messages. Prompts are root-session user messages; steps are assistant messages, including subagents. Tokens are the five recorded fields (input, output, reasoning, cache read, cache write). Cost is the cost recorded on those messages plus compaction usage events — never estimated from model prices. Messages copied into a fork before the fork existed are ignored.

### Diagnostics

Run with `--debug` to print the operating system, detected storage format and schema version, the OpenCode version recorded on sessions, the selected data directory and database, every path checked with its status, user/assistant message counts, and any warnings. Message contents are never printed.

## Troubleshooting

### "Unable to locate OpenCode session storage"

The command lists every path it checked. Common causes:

- OpenCode is not installed, or has never been run.
- Sessions live under a custom `XDG_DATA_HOME`; make sure it is set in the same shell.
- The installation uses a database filename that is not discovered; point at it with `OPENCODE_DB`.
- The current user cannot read the OpenCode data directory.

Run `oc-wrapped --debug` for the full discovery report.

### "OPENCODE_DB is set but does not point at a readable OpenCode database"

The environment variable overrides automatic discovery, so a stale or misspelled value stops the command. The message prints the resolved path and whether it was missing, unreadable, or had an unexpected schema. Fix the path, or unset `OPENCODE_DB` to let discovery run again.

### Windows

Paths are resolved with the platform's path rules and the current user's home directory. The tool does not assume Unix-only locations and does not require `HOME` to be set on Windows.

### No activity for a year

Storage was found but the requested year has no sessions. Try another year with `--year`, or run `--debug` to confirm which data directory was read.

## Testing

Tests use isolated temporary fixtures and never read, modify, or delete your real OpenCode data.

```bash
bun test          # storage, path, and statistics tests
bun run typecheck # TypeScript type checking
bun run build     # type check + production build
```


## Building

### Development

```bash
# Run in development mode with hot reload
bun run dev
```

### Production Build

```bash
# Build for all platforms
bun run build
```

### Releasing

Releases are automated via [semantic-release](https://semantic-release.gitbook.io). Merging PRs with [conventional commits](https://www.conventionalcommits.org) to `main` triggers a release.

## Tech Stack

- **Runtime**: [Bun](https://bun.sh)
- **Image Generation**: [Satori](https://github.com/vercel/satori) + [Resvg](https://github.com/nicolo-ribaudo/resvg-js)
- **CLI UI**: [@clack/prompts](https://github.com/natemoo-re/clack)
- **Font**: IBM Plex Mono

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License - see [LICENSE](LICENSE) for details.

---

<div align="center">

Made with ❤️ for the [OpenCode](https://opencode.ai) community

</div>
