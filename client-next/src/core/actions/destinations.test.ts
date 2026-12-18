import { describe, expect, it } from 'vitest';
import type { AppNode } from '../api/nodes';
import { destinationProblem } from './destinations';

const node = (id: string, parentId: string, path: string[], over: Partial<AppNode> = {}): AppNode => ({
  id, name: id, title: '', description: '', isFolder: true, isFile: false, mimeType: null, sizeInBytes: null,
  createdAt: null, createdBy: '', createdById: '', modifiedAt: null, modifiedBy: '', modifiedById: '', versionLabel: null, isLocked: false, lockOwner: null,
  lockOwnerName: null, lockType: null, checkedOut: false, workingCopy: false, workingCopyOwner: null, workingCopyOwnerName: null, nodeType: 'cm:content', aspectNames: [], properties: {},
  allowableOperations: ['create', 'update', 'delete'], parentId,
  pathElements: path.map((p) => ({ id: p, name: p })), ...over,
});

// lib > a > a1 > a2; lib > b (read only); doc d in a.
const a = node('a', 'lib', ['lib']);
const a1 = node('a1', 'a', ['lib', 'a']);
const a2 = node('a2', 'a1', ['lib', 'a', 'a1']);
const b = node('b', 'lib', ['lib'], { allowableOperations: [] });
const lib = node('lib', 'site', ['Company Home', 'Sites', 'site'], { name: 'documentLibrary' });
const d = node('d', 'a', ['lib', 'a'], { isFolder: false, isFile: true, allowableOperations: ['update', 'delete'] });

describe('destinationProblem', () => {
  it('a move never goes into the moved folder or below it, nor to where the items are', () => {
    expect(destinationProblem(a1, [a1], 'move', 'u')).toBe('itself');
    expect(destinationProblem(a2, [a1], 'move', 'u')).toBe('inside');
    expect(destinationProblem(a, [a1], 'move', 'u')).toBe('current');
    expect(destinationProblem(lib, [a1], 'move', 'u')).toBeNull();
  });
  it('without a path on the target (folder lists), the ancestors the picker expanded decide', () => {
    const bare = (n: AppNode) => ({ ...n, pathElements: [] });
    expect(destinationProblem(bare(a2), [a1], 'move', 'u', ['lib', 'a', 'a1'])).toBe('inside');
    expect(destinationProblem(bare(a2), [a], 'move', 'u', ['lib', 'a', 'a1'])).toBe('inside');
    expect(destinationProblem(bare(a2), [a1], 'copy', 'u', ['lib', 'a', 'a1'])).toBeNull();
  });
  it('a copy may go below the copied folder (the repository allows it), not into the folder the items are in', () => {
    expect(destinationProblem(a2, [a1], 'copy', 'u')).toBeNull();
    expect(destinationProblem(a1, [a1], 'copy', 'u')).toBeNull();
    expect(destinationProblem(a, [a1], 'copy', 'u')).toBe('current');
  });
  it('needs create on the destination; the site library counts', () => {
    expect(destinationProblem(b, [d], 'copy', 'u')).toBe('noPermission');
    expect(destinationProblem(b, [d], 'move', 'u')).toBe('noPermission');
    expect(destinationProblem(lib, [d], 'copy', 'u')).toBeNull();
    expect(destinationProblem(node('x', 'lib', ['lib'], { isLocked: true, lockType: 'WRITE_LOCK', lockOwner: 'v' }), [d], 'copy', 'u')).toBe('noPermission');
  });
  it('a batch: any item decides', () => {
    expect(destinationProblem(a2, [d, a1], 'move', 'u')).toBe('inside');
    expect(destinationProblem(a1, [d, b], 'move', 'u')).toBeNull();
    expect(destinationProblem(lib, [d, b], 'move', 'u')).toBe('current');
  });
});
