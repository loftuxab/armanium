import type { Language } from './i18n/languages';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** Binary units (1 KB = 1024 B), decimal separator by UI language: "1.5 MB" / "1,5 MB". */
export function formatSize(bytes: number | null, language: Language): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
  return `${number} ${UNITS[unit]}`;
}

/** Date and time for the UI language, in the viewer's time zone unless `timeZone` is given. */
export function formatDateTime(iso: string | null, language: Language, timeZone?: string): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date);
}

export const formatNumber = (n: number, language: Language): string => new Intl.NumberFormat(language).format(n);

/** A `YYYY-MM-DD` day as the UI language writes it ("Jan 31, 2024" / "31 jan. 2024"). */
export function formatDay(day: string, language: Language): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

export type FileKind = 'pdf' | 'word' | 'excel' | 'powerpoint' | 'image' | 'generic';

const BY_MIME: [RegExp, FileKind][] = [
  [/^application\/pdf$/, 'pdf'],
  [/^application\/(msword|vnd\.openxmlformats-officedocument\.wordprocessingml|vnd\.ms-word|vnd\.oasis\.opendocument\.text)/, 'word'],
  [/^application\/(vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml|vnd\.oasis\.opendocument\.spreadsheet)/, 'excel'],
  [/^application\/(vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.presentationml|vnd\.oasis\.opendocument\.presentation)/, 'powerpoint'],
  [/^image\//, 'image'],
];

/**
 * File-type chip: `kind` picks the CSS class (`chip-<kind>`), `label` is the text on it. Format names stay as they are;
 * `words` (from the dictionaries) name an image and a file without extension.
 */
export function fileChip(mimeType: string | null, name: string, words = { image: 'IMG', file: 'FILE' }): { kind: FileKind; label: string } {
  const kind = BY_MIME.find(([re]) => re.test(mimeType ?? ''))?.[1] ?? 'generic';
  if (kind !== 'generic') return { kind, label: { pdf: 'PDF', word: 'DOC', excel: 'XLS', powerpoint: 'PPT', image: words.image }[kind] };
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).slice(0, 4).toUpperCase() : '';
  return { kind, label: ext || words.file };
}

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['second', 60], ['minute', 60], ['hour', 24], ['day', 7], ['week', 4.35], ['month', 12], ['year', Infinity],
];

/** How long ago, for the UI language ("5 minutes ago", "för 2 timmar sedan", "há 3 dias"); '' without a date. */
export function formatRelative(iso: string | null, language: Language, now = new Date()): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  let value = (date.getTime() - now.getTime()) / 1000;
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [unit, size] of RELATIVE_STEPS) {
    if (Math.abs(value) < size) return format.format(Math.round(value), unit);
    value /= size;
  }
  return '';
}
