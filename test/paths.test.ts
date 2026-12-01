import { describe, expect, test } from "bun:test";
import {
  getDataDirCandidates,
  getDbCandidates,
  type PathEnv,
} from "../src/storage/paths";

const base: PathEnv = {
  platform: "linux",
  homedir: "/home/me",
  env: {},
};

describe("data directory candidates", () => {
  test("linux uses XDG_DATA_HOME first", () => {
    expect(
      getDataDirCandidates({ ...base, env: { XDG_DATA_HOME: "/data" } })
    ).toEqual(["/data/opencode", "/home/me/.local/share/opencode"]);
  });

  test("linux falls back to ~/.local/share", () => {
    expect(getDataDirCandidates(base)).toEqual([
      "/home/me/.local/share/opencode",
    ]);
  });

  test("windows uses win32 separators and LOCALAPPDATA/APPDATA fallbacks", () => {
    expect(
      getDataDirCandidates({
        platform: "win32",
        homedir: "C:\\Users\\me",
        env: {
          XDG_DATA_HOME: "D:\\data",
          LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
          APPDATA: "C:\\Users\\me\\AppData\\Roaming",
        },
      })
    ).toEqual([
      "D:\\data\\opencode",
      "C:\\Users\\me\\.local\\share\\opencode",
      "C:\\Users\\me\\AppData\\Local\\opencode",
      "C:\\Users\\me\\AppData\\Roaming\\opencode",
    ]);
  });

  test("macOS includes Application Support", () => {
    expect(
      getDataDirCandidates({ platform: "darwin", homedir: "/Users/me", env: {} })
    ).toEqual([
      "/Users/me/.local/share/opencode",
      "/Users/me/Library/Application Support/opencode",
    ]);
  });

  test("missing home and env still yields no invented paths", () => {
    expect(
      getDataDirCandidates({ platform: "linux", homedir: "", env: {} })
    ).toEqual([]);
  });

  test("deduplicates XDG pointing at the default location", () => {
    expect(
      getDataDirCandidates({
        ...base,
        env: { XDG_DATA_HOME: "/home/me/.local/share" },
      })
    ).toEqual(["/home/me/.local/share/opencode"]);
  });

  test("keeps case-distinct paths on case-sensitive platforms", () => {
    expect(
      getDataDirCandidates({
        ...base,
        env: { XDG_DATA_HOME: "/HOME/me/.local/share" },
      })
    ).toEqual([
      "/HOME/me/.local/share/opencode",
      "/home/me/.local/share/opencode",
    ]);
  });
});

describe("database candidates", () => {
  test("prioritizes opencode.db, then next, then channel databases", () => {
    expect(
      getDbCandidates("/data/opencode", ["opencode-beta.db", "opencode.db", "totally.db", "opencode-next.db", "opencode-dev.db"], base)
    ).toEqual([
      "/data/opencode/opencode.db",
      "/data/opencode/opencode-next.db",
      "/data/opencode/opencode-beta.db",
      "/data/opencode/opencode-dev.db",
    ]);
  });

  test("OPENCODE_DB relative override comes first and is resolved", () => {
    expect(
      getDbCandidates(
        "/data/opencode",
        ["opencode.db"],
        { ...base, env: { OPENCODE_DB: "custom.db" } }
      )
    ).toEqual(["/data/opencode/custom.db", "/data/opencode/opencode.db"]);
  });

  test("OPENCODE_DB absolute override is kept, :memory: is ignored", () => {
    expect(
      getDbCandidates("/data/opencode", [], {
        ...base,
        env: { OPENCODE_DB: "/tmp/other.db" },
      })
    ).toEqual(["/tmp/other.db"]);

    expect(
      getDbCandidates("/data/opencode", ["opencode.db"], {
        ...base,
        env: { OPENCODE_DB: ":memory:" },
      })
    ).toEqual(["/data/opencode/opencode.db"]);
  });
});
