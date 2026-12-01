// Minimal filesystem surface used by storage discovery. Injectable so tests
// can simulate permission errors and missing directories on any platform.

import { readdir, stat } from "node:fs/promises";

export interface StorageIo {
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean }>;
}

export const defaultStorageIo: StorageIo = {
  readdir: (path) => readdir(path),
  stat: (path) => stat(path),
};

export function errorCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
