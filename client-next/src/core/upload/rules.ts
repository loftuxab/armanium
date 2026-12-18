import type { AppConfig } from '../config/config';

export type UploadRules = AppConfig['upload'];

/** Why a file is not uploaded at all: its name is not allowed, or it is larger than `maxSizeMb`. */
export type UploadRefusal = { reason: 'name' } | { reason: 'size'; maxSizeMb: number };

export const MEGABYTE = 1024 * 1024;

/** Case-insensitive: an entry starting with "." matches names ending in it (".exe"), any other the whole name ("thumbs.db"). */
export function isExcludedName(name: string, exclude: string[]): boolean {
  const lower = name.toLowerCase();
  return exclude.some((e) => {
    const entry = e.toLowerCase();
    return entry.startsWith('.') ? lower.endsWith(entry) : lower === entry;
  });
}

/** The reason a file is refused, or undefined; `checkName` is off for a new version, which keeps the document's name. */
export function uploadRefusal(file: { name: string; size: number }, { exclude, maxSizeMb }: UploadRules, checkName = true): UploadRefusal | undefined {
  if (checkName && isExcludedName(file.name, exclude)) return { reason: 'name' };
  if (maxSizeMb !== null && file.size > maxSizeMb * MEGABYTE) return { reason: 'size', maxSizeMb };
  return undefined;
}
