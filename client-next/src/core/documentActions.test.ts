import { describe, expect, it, vi } from 'vitest';
import type { AppNode } from './api/nodes';
import { coreDocumentActions, getDocumentActions, getSelectionActions, type ActionPlacement, type DocumentAction } from './documentActions';

const doc = (over: Partial<AppNode> = {}): AppNode => ({
  id: 'd', name: 'a.txt', title: '', description: '', isFolder: false, isFile: true, mimeType: 'text/plain', sizeInBytes: 1,
  createdAt: null, createdBy: '', createdById: '', modifiedAt: null, modifiedBy: '', modifiedById: '', versionLabel: '1.0', isLocked: false, lockOwner: null,
  lockOwnerName: null, lockType: null, checkedOut: false, workingCopy: false, workingCopyOwner: null, workingCopyOwnerName: null, nodeType: 'cm:content', aspectNames: [], properties: {},
  allowableOperations: ['update', 'delete'], parentId: 'f',
  pathElements: [{ id: 'f', name: 'Folder' }], ...over,
});
// Core's actions only: the ones src/custom registers do not count here.
const ids = (node: AppNode, placement: ActionPlacement, user: string | null = 'ann') =>
  getDocumentActions(node, placement, user).filter((a) => coreDocumentActions.includes(a)).map((a) => a.id);
const lockedBy = (owner: string, lockType = 'WRITE_LOCK') => ({ isLocked: true, lockOwner: owner, lockOwnerName: owner, lockType });

describe('version actions', () => {
  // checkOut: offered on every unlocked document the user may change (M3b, see checkoutRules.test.ts).
  it('offers Upload new version in the row menu, the quick actions and the Versions tab with update permission', () => {
    expect(ids(doc(), 'row')).toEqual(['view', 'download', 'checkOut', 'newVersion', 'delete']);
    expect(ids(doc(), 'panel')).toEqual(['view', 'download', 'checkOut', 'newVersion', 'delete']);
    expect(ids(doc(), 'versions')).toEqual(['newVersion']);
    expect(ids(doc({ allowableOperations: ['delete'] }), 'versions')).toEqual([]);
  });
  it('offers nothing that changes to a reader', () => {
    expect(ids(doc({ allowableOperations: [] }), 'row')).toEqual(['view', 'download']);
    expect(ids(doc({ allowableOperations: [] }), 'versions')).toEqual([]);
  });
  // unlock: the lock owner may always unlock a lock-only document (M3b).
  it('under the own write lock offers everything; locked by another user or read-only, nothing that changes', () => {
    expect(ids(doc(lockedBy('ann')), 'row')).toEqual(['view', 'download', 'unlock', 'newVersion', 'delete']);
    expect(ids(doc(lockedBy('ann')), 'versions')).toEqual(['newVersion']);
    for (const placement of ['row', 'panel'] as const) {
      expect(ids(doc(lockedBy('bob')), placement)).toEqual(['view', 'download']);
      expect(ids(doc(lockedBy('ann', 'READ_ONLY_LOCK')), placement)).toEqual(['view', 'download', 'unlock']);
    }
    expect(ids(doc(lockedBy('bob')), 'versions')).toEqual([]);
  });
  it('never offers a new version of a folder', () => {
    expect(ids(doc({ isFolder: true, isFile: false, allowableOperations: ['create', 'update', 'delete'] }), 'row')).toEqual(['downloadZip', 'delete']);
  });
});

describe('selection bar', () => {
  const folder = (over: Partial<AppNode> = {}) => doc({ id: 'f1', name: 'F', isFolder: true, isFile: false, mimeType: null, allowableOperations: ['create', 'update', 'delete'], ...over });
  const bar = (nodes: AppNode[], mayFile = true) => getSelectionActions(nodes, { id: 'ann', mayFile }, coreDocumentActions);
  const offered = (nodes: AppNode[], mayFile = true) => bar(nodes, mayFile).offered.map((a) => a.id);

  it('offers copy, move and delete when every checked item allows them', () => {
    expect(offered([doc(), doc({ id: 'd2' }), folder()])).toEqual(['downloadSelection', 'copy', 'move', 'delete']);
    expect(bar([doc(), folder()]).unavailable).toEqual([]);
  });
  it('leaves out move and delete when one item is locked by someone else, and says for how many', () => {
    const result = bar([doc(), doc({ id: 'd2', ...lockedBy('bob') }), doc({ id: 'd3', allowableOperations: [] })]);
    expect(result.offered.map((a) => a.id)).toEqual(['downloadSelection', 'copy']);
    expect(result.unavailable.map((u) => [u.action.id, u.blocked])).toEqual([['move', 2], ['delete', 2]]);
  });
  it('the own write lock does not block', () => {
    expect(offered([doc(lockedBy('ann')), doc()])).toEqual(['downloadSelection', 'copy', 'move', 'delete']);
  });
  it('without a site to add to there is no copy or move, and nothing to explain about them', () => {
    const result = bar([doc({ allowableOperations: [] })], false);
    // A reader may still download.
    expect(result.offered.map((a) => a.id)).toEqual(['downloadSelection']);
    expect(result.unavailable.map((u) => u.action.id)).toEqual(['delete']);
  });
  it('nothing for an empty selection', () => {
    expect(bar([])).toEqual({ offered: [], unavailable: [] });
  });
  it('copy and move are in the row menu only for users who may add items somewhere', () => {
    const row = (node: AppNode) => getDocumentActions(node, 'row', { id: 'ann', mayFile: true }, new Set(), coreDocumentActions).map((a) => a.id);
    expect(row(doc())).toEqual(['view', 'download', 'checkOut', 'newVersion', 'copy', 'move', 'delete']);
    expect(row(doc({ allowableOperations: [] }))).toEqual(['view', 'download', 'copy']);
  });
  it('customer actions can join the bar', () => {
    const custom = { id: 'audit', label: 'actionView' as const, placements: ['selection' as const], requires: 'update' as const, isAvailable: () => true, run: () => {} };
    expect(getSelectionActions([doc(), doc({ id: 'd2', allowableOperations: [] })], { id: 'ann' }, [custom]).unavailable.map((u) => u.blocked)).toEqual([1]);
    expect(getSelectionActions([doc()], { id: 'ann' }, [custom]).offered.map((a) => a.id)).toEqual(['audit']);
  });
});

describe('registry order', () => {
  it('is the order of the row menu and the panel\'s More menu: related actions together', () => {
    const order = (placement: ActionPlacement) => coreDocumentActions.filter((a) => (a.placements ?? ['panel']).includes(placement)).map((a) => a.id);
    expect(order('row')).toEqual(['view', 'download', 'downloadZip', 'downloadAs', 'editOnline', 'checkOut', 'checkIn', 'cancelCheckOut', 'unlock', 'newVersion', 'convert', 'copy', 'move', 'manageAspects', 'delete']);
    expect(order('panel')).toEqual(order('row'));
    expect(order('create')).toEqual(['newFolder', 'create-docx', 'create-xlsx', 'create-pptx', 'create-pdf']);
    expect(order('selection')).toEqual(['downloadSelection', 'copy', 'move', 'delete']);
  });
});

describe('an action with useAvailable', () => {
  const publish: DocumentAction = { id: 'publish', label: 'actionView', placements: ['row', 'selection'], requires: 'update', isAvailable: () => true, useAvailable: () => true, run: () => {} };
  const ids = (node: AppNode, available?: ReadonlySet<string>) => getDocumentActions(node, 'row', 'ann', available, [publish]).map((a) => a.id);

  it('is offered only when its hook said true (its id in the set), and still needs the other checks', () => {
    expect(ids(doc(), new Set(['publish']))).toEqual(['publish']);
    expect(ids(doc(), new Set(['other']))).toEqual([]);
    expect(ids(doc({ allowableOperations: [] }), new Set(['publish']))).toEqual([]);
  });
  it('is not offered by a caller that does not ask the hooks', () => {
    expect(ids(doc())).toEqual([]);
  });
  it('is never offered in the selection bar, with one console warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getSelectionActions([doc()], { id: 'ann' }, [publish])).toEqual({ offered: [], unavailable: [] });
    expect(getSelectionActions([doc(), doc({ id: 'd2' })], { id: 'ann' }, [publish])).toEqual({ offered: [], unavailable: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('"publish"');
    warn.mockRestore();
  });
});
