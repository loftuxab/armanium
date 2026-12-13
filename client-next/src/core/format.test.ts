import { describe, expect, it } from 'vitest';
import { fileChip, formatDateTime, formatDay, formatNumber, formatRelative, formatSize } from './format';

describe('formatSize', () => {
  it('scales to the largest fitting unit', () => {
    expect(formatSize(0, 'en')).toBe('0 B');
    expect(formatSize(1023, 'en')).toBe('1,023 B');
    expect(formatSize(1024, 'en')).toBe('1 KB');
    expect(formatSize(1536, 'en')).toBe('1.5 KB');
    expect(formatSize(5 * 1024 * 1024, 'en')).toBe('5 MB');
    expect(formatSize(3 * 1024 ** 3, 'en')).toBe('3 GB');
  });
  it('uses the decimal separator of the language', () => {
    expect(formatSize(1536, 'sv')).toBe('1,5 KB');
    expect(formatSize(1536, 'pt-BR')).toBe('1,5 KB');
  });
  it('returns an empty string for missing or invalid sizes', () => {
    expect(formatSize(null, 'en')).toBe('');
    expect(formatSize(-1, 'en')).toBe('');
    expect(formatSize(NaN, 'en')).toBe('');
  });
});

describe('formatDateTime', () => {
  const iso = '2024-03-05T14:07:00.000+0000';
  it('formats in the UI language', () => {
    expect(formatDateTime(iso, 'en', 'UTC')).toMatch(/Mar 5, 2024.*2:07\s?PM/);
    expect(formatDateTime(iso, 'sv', 'UTC')).toMatch(/5 mars 2024.*14:07/);
    expect(formatDateTime(iso, 'pt-BR', 'UTC')).toMatch(/5 de mar\.? de 2024.*14:07/);
  });
  it('returns an empty string for missing or invalid dates', () => {
    expect(formatDateTime(null, 'en')).toBe('');
    expect(formatDateTime('not a date', 'en')).toBe('');
  });
});

describe('fileChip', () => {
  it.each([
    ['application/pdf', 'pdf', 'PDF'],
    ['application/msword', 'word', 'DOC'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word', 'DOC'],
    ['application/vnd.ms-excel', 'excel', 'XLS'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'excel', 'XLS'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'powerpoint', 'PPT'],
    ['image/png', 'image', 'IMG'],
  ])('%s is %s', (mime, kind, label) => {
    expect(fileChip(mime, 'file')).toEqual({ kind, label });
  });
  it('falls back to the file extension for other types', () => {
    expect(fileChip('text/plain', 'notes.txt')).toEqual({ kind: 'generic', label: 'TXT' });
    expect(fileChip(null, 'archive.tar.gz')).toEqual({ kind: 'generic', label: 'GZ' });
    expect(fileChip(null, 'README')).toEqual({ kind: 'generic', label: 'FILE' });
    expect(fileChip('application/x-foo', 'a.verylong')).toEqual({ kind: 'generic', label: 'VERY' });
  });
  it('takes the words for an image and a file without extension from the caller', () => {
    const words = { image: 'BILD', file: 'FIL' };
    expect(fileChip('image/png', 'photo.png', words)).toEqual({ kind: 'image', label: 'BILD' });
    expect(fileChip(null, 'README', words)).toEqual({ kind: 'generic', label: 'FIL' });
    expect(fileChip('application/pdf', 'a.pdf', words)).toEqual({ kind: 'pdf', label: 'PDF' });
  });
});

describe('formatNumber and formatDay', () => {
  it('follow the UI language', () => {
    expect(formatNumber(12345, 'en')).toBe('12,345');
    expect(formatNumber(12345, 'sv')).toBe('12\u00a0345');
    expect(formatNumber(12345, 'pt-BR')).toBe('12.345');
    expect(formatDay('2024-01-31', 'en')).toBe('Jan 31, 2024');
    expect(formatDay('2024-01-31', 'sv')).toBe('31 jan. 2024');
    expect(formatDay('2024-01-31', 'pt-BR')).toBe('31 de jan. de 2024');
  });
});

describe('formatRelative', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  it('says how long ago in the UI language', () => {
    expect(formatRelative('2026-12-13T11:55:00Z', 'en', now)).toBe('5 minutes ago');
    expect(formatRelative('2026-12-10T12:00:00Z', 'en', now)).toBe('3 days ago');
    expect(formatRelative('2026-12-12T12:00:00Z', 'pt-BR', now)).toBe('ontem');
    expect(formatRelative(null, 'en', now)).toBe('');
    expect(formatRelative('not a date', 'en', now)).toBe('');
  });
});
