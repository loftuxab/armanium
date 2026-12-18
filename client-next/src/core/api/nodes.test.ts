import type { Node } from '@alfresco/js-api';
import { describe, expect, it } from 'vitest';
import { mapNode, nextAspects } from './nodes';

const file = {
  id: 'n1',
  name: 'report.pdf',
  nodeType: 'cm:content',
  isFolder: false,
  isFile: true,
  isLocked: true,
  isFavorite: true,
  createdAt: new Date('2024-01-02T03:04:05.000Z'),
  createdByUser: { id: 'ann', displayName: 'Ann Author' },
  modifiedAt: '2024-02-03T00:00:00.000+0000',
  modifiedByUser: { id: 'bob', displayName: 'Bob Editor' },
  content: { mimeType: 'application/pdf', sizeInBytes: 2048 },
  aspectNames: ['cm:versionable'],
  properties: {
    'cm:title': 'Annual report', 'cm:description': 'Draft', 'cm:versionLabel': '1.2',
    'cm:lockOwner': { id: 'carl', displayName: 'Carl Creator' }, 'cm:lockType': 'WRITE_LOCK',
  },
  allowableOperations: ['update', 'delete'],
  parentId: 'b',
  path: { elements: [{ id: 'a', name: 'Company Home' }, { id: 'b', name: 'Sites', nodeType: 'st:sites' }] },
} as unknown as Node;

describe('mapNode', () => {
  it('maps a file with all fields', () => {
    expect(mapNode(file)).toEqual({
      id: 'n1',
      name: 'report.pdf',
      title: 'Annual report',
      description: 'Draft',
      isFolder: false,
      isFile: true,
      mimeType: 'application/pdf',
      sizeInBytes: 2048,
      createdAt: '2024-01-02T03:04:05.000Z',
      createdBy: 'Ann Author',
      createdById: 'ann',
      modifiedAt: '2024-02-03T00:00:00.000+0000',
      modifiedBy: 'Bob Editor',
      modifiedById: 'bob',
      versionLabel: '1.2',
      isLocked: true,
      lockOwner: 'carl',
      lockOwnerName: 'Carl Creator',
      lockType: 'WRITE_LOCK',
      checkedOut: false,
      workingCopy: false,
      workingCopyOwner: null,
      workingCopyOwnerName: null,
      allowableOperations: ['update', 'delete'],
      parentId: 'b',
      isFavorite: true,
      pathElements: [{ id: 'a', name: 'Company Home' }, { id: 'b', name: 'Sites' }],
      nodeType: 'cm:content',
      aspectNames: ['cm:versionable'],
      properties: file.properties,
    });
  });

  it('uses safe defaults for a bare folder and omits isFavorite when not requested', () => {
    const folder = mapNode({ id: 'f', name: 'Docs', nodeType: 'cm:folder', isFolder: true, isFile: false } as Node);
    expect(folder).toMatchObject({
      title: '',
      description: '',
      mimeType: null,
      sizeInBytes: null,
      createdAt: null,
      createdBy: '',
      versionLabel: null,
      isLocked: false,
      pathElements: [],
    });
    expect('isFavorite' in folder).toBe(false);
  });

  it('tells a checked-out original and a working copy by their aspects, not by the name', () => {
    expect(mapNode({ ...file, aspectNames: ['cm:versionable', 'cm:checkedOut', 'cm:lockable'] } as unknown as Node)).toMatchObject({ checkedOut: true, workingCopy: false });
    const copy = mapNode({
      ...file, name: 'report.pdf', isLocked: false, aspectNames: ['cm:workingcopy', 'cm:lockable'],
      properties: { 'cm:workingCopyOwner': { id: 'carl', displayName: 'Carl Creator' } },
    } as unknown as Node);
    expect(copy).toMatchObject({ checkedOut: false, workingCopy: true, workingCopyOwner: 'carl', workingCopyOwnerName: 'Carl Creator', isLocked: false });
    expect(mapNode({ ...file, name: 'a (Working Copy).pdf', aspectNames: [] } as unknown as Node).workingCopy).toBe(false);
  });

  it('falls back to the user id when there is no display name', () => {
    const n = mapNode({ ...file, createdByUser: { id: 'ann' } } as unknown as Node);
    expect(n.createdBy).toBe('ann');
  });
});

describe('nextAspects', () => {
  it('keeps every aspect it was not asked to change, removes and adds once', () => {
    const current = ['cm:auditable', 'cm:titled', 'loftux:dates', 'other:fromSomeoneElse'];
    expect(nextAspects(current, ['cm:dublincore', 'cm:titled'], ['loftux:dates', 'loftux:notThere'])).toEqual([
      'cm:auditable', 'cm:titled', 'other:fromSomeoneElse', 'cm:dublincore',
    ]);
  });
});
