import { describe, expect, it } from 'vitest';
import { isExcludedName, MEGABYTE, uploadRefusal } from './rules';

describe('upload rules', () => {
  it('matches an extension at the end of the name and any other entry as the whole name, in any letter case', () => {
    const exclude = ['.ini', '.EXE', 'thumbs.db', '.DS_Store'];
    for (const name of ['desktop.ini', 'SETUP.exe', 'a.b.Exe', 'Thumbs.DB', '.ds_store', '.DS_Store']) expect(isExcludedName(name, exclude)).toBe(true);
    for (const name of ['ini', 'x.ini.txt', 'exe', 'my thumbs.db', 'thumbs.db.bak', 'notes.txt']) expect(isExcludedName(name, exclude)).toBe(false);
  });

  it('matches only a name ending in an entry with a dot: "ini" is a whole name', () => {
    expect(isExcludedName('x.ini', ['ini'])).toBe(false);
    expect(isExcludedName('ini', ['ini'])).toBe(true);
    expect(isExcludedName('x.ini', [])).toBe(false);
  });

  it('refuses a file larger than the limit, not one of exactly the limit', () => {
    const rules = { exclude: [], maxSizeMb: 2 };
    expect(uploadRefusal({ name: 'a', size: 2 * MEGABYTE }, rules)).toBeUndefined();
    expect(uploadRefusal({ name: 'a', size: 2 * MEGABYTE + 1 }, rules)).toEqual({ reason: 'size', maxSizeMb: 2 });
    expect(uploadRefusal({ name: 'a', size: 10 ** 12 }, { exclude: [], maxSizeMb: null })).toBeUndefined();
  });

  it('checks the name only when asked: a new version keeps the document name', () => {
    const rules = { exclude: ['.exe'], maxSizeMb: 1 };
    expect(uploadRefusal({ name: 'a.exe', size: 1 }, rules)).toEqual({ reason: 'name' });
    expect(uploadRefusal({ name: 'a.exe', size: 1 }, rules, false)).toBeUndefined();
    expect(uploadRefusal({ name: 'a.exe', size: MEGABYTE + 1 }, rules, false)).toEqual({ reason: 'size', maxSizeMb: 1 });
  });
});
