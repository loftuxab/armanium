import { parseConfig } from '../core/config/config';
import { parseFormsConfig } from '../core/forms/formsConfig';
import { APP_FILE, type ConfigFile, type Finding } from './references';

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

/** The client reads the files with `Response.json()`, which skips a byte order mark. */
export function parseJson(text: string): Parsed {
  try {
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, '')) };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

/** The warnings the client would write to the console for this file. */
export function clientWarnings(file: ConfigFile, value: unknown): Finding[] {
  const found: Finding[] = [];
  const collect = (path: string, message: string) => found.push({ file, path, message });
  if (file === APP_FILE) parseConfig(value, collect);
  else parseFormsConfig(value, collect);
  return found;
}
