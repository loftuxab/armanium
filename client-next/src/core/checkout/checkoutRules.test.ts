import { describe, expect, it } from 'vitest';
import type { AppNode } from '../api/nodes';
import { mayComment } from '../comments/commentRules';
import { coreDocumentActions, getDocumentActions, getSelectionActions, type ActionPlacement, type ActionUser } from '../documentActions';
import { checkoutState, mayCancelCheckOut, mayCheckIn, mayCheckOut, mayDeleteWorkingCopy, mayUnlock } from './checkoutRules';

const doc = (over: Partial<AppNode> = {}): AppNode => ({
  id: 'd', name: 'a.txt', title: '', description: '', isFolder: false, isFile: true, mimeType: 'text/plain', sizeInBytes: 1,
  createdAt: null, createdBy: '', createdById: '', modifiedAt: null, modifiedBy: '', modifiedById: '', versionLabel: '1.0', isLocked: false, lockOwner: null,
  lockOwnerName: null, lockType: null, checkedOut: false, workingCopy: false, workingCopyOwner: null, workingCopyOwnerName: null, nodeType: 'cm:content', aspectNames: [], properties: {},
  allowableOperations: ['update', 'delete'], parentId: 'f', pathElements: [{ id: 'f', name: 'Folder' }], ...over,
});

// The states, each set up as the repository (ACS 26.1) reports it; `ann` holds the lock or working copy.
const STATES = {
  none: doc(),
  writeLock: doc({ isLocked: true, lockOwner: 'ann', lockType: 'WRITE_LOCK' }),
  readOnlyLock: doc({ isLocked: true, lockOwner: 'ann', lockType: 'READ_ONLY_LOCK' }),
  checkedOut: doc({ isLocked: true, lockOwner: 'ann', lockType: 'READ_ONLY_LOCK', checkedOut: true }),
  workingCopy: doc({ id: 'wc', name: 'a (Working Copy).txt', workingCopy: true, workingCopyOwner: 'ann' }),
  // Open in the OnlyOffice editor: a read-only lock the plugin holds (probed on plugin 8.4.0), with its aspect.
  editingOnline: doc({ isLocked: true, lockOwner: 'ann', lockType: 'READ_ONLY_LOCK', aspectNames: ['cm:lockable', 'od:editingInOnlyofficeDocs'] }),
  // After the editor's lock expired the plugin's aspect can stay, with isLocked false: a normal node.
  expiredEditing: doc({ isLocked: false, lockOwner: 'ann', lockType: 'READ_ONLY_LOCK', aspectNames: ['cm:lockable', 'od:editingInOnlyofficeDocs'] }),
  // An expired lock keeps the aspect and its properties, with isLocked false.
  expiredLock: doc({ isLocked: false, lockOwner: 'ann', lockType: 'WRITE_LOCK' }),
};
// What each user gets on these nodes, as ACS 26.1 reports it (probed in a site): the one holding the
// lock or working copy and another collaborator have update and delete; a site manager (or the node's
// owner) also updatePermissions, on the original and on the working copy; the administrator as a manager.
const MANAGER_OPS = ['update', 'delete', 'updatePermissions'];
const USERS: Record<string, ActionUser & { ops?: string[] }> = {
  owner: { id: 'ann' },
  other: { id: 'bob' },
  manager: { id: 'mia', ops: MANAGER_OPS },
  admin: { id: 'root', isAdmin: true },
};
const ids = (node: AppNode, { ops, ...user }: ActionUser & { ops?: string[] }, placement: ActionPlacement = 'row') => {
  const seen = ops ? { ...node, allowableOperations: ops } : node;
  // The other half, as the linked-node lookup reads it for this user: the working copy of a checked-out
  // original, the original of a working copy (null would be a working copy whose original was deleted).
  const linked = node.checkedOut ? { ...STATES.workingCopy, ...(ops && { allowableOperations: ops }) } : node.workingCopy ? STATES.checkedOut : null;
  // Core's actions only: the ones src/custom registers do not count here.
  return getDocumentActions(seen, placement, { ...user, mayFile: true, linked }).filter((a) => coreDocumentActions.includes(a)).map((a) => a.id);
};

describe('checkout rules', () => {
  it('tells the states by isLocked and the aspects', () => {
    expect(Object.fromEntries(Object.entries(STATES).map(([k, n]) => [k, checkoutState(n)]))).toEqual({
      none: 'none', writeLock: 'locked', readOnlyLock: 'locked', editingOnline: 'editingOnline', expiredEditing: 'none',
      checkedOut: 'checkedOut', workingCopy: 'workingCopy', expiredLock: 'none',
    });
  });

  // state × user → the row menu (copy and move: the user has somewhere to put them).
  const TABLE: [keyof typeof STATES, keyof typeof USERS, string[]][] = [
    ['none', 'owner', ['view', 'download', 'checkOut', 'newVersion', 'copy', 'move', 'delete']],
    ['none', 'other', ['view', 'download', 'checkOut', 'newVersion', 'copy', 'move', 'delete']],
    ['expiredLock', 'other', ['view', 'download', 'checkOut', 'newVersion', 'copy', 'move', 'delete']],
    // Lock only: the owner keeps what the write lock allows and gets Unlock; an administrator only Unlock.
    ['writeLock', 'owner', ['view', 'download', 'unlock', 'newVersion', 'copy', 'move', 'delete']],
    ['writeLock', 'other', ['view', 'download', 'copy']],
    ['writeLock', 'manager', ['view', 'download', 'unlock', 'copy']],
    ['writeLock', 'admin', ['view', 'download', 'unlock', 'copy']],
    // A read-only lock set by another client: only Unlock, even for its owner.
    ['readOnlyLock', 'owner', ['view', 'download', 'unlock', 'copy']],
    ['readOnlyLock', 'other', ['view', 'download', 'copy']],
    // Open in the online editor: the plugin releases the lock itself, so nobody gets Unlock; otherwise like any locked node.
    ['editingOnline', 'owner', ['view', 'download', 'copy']],
    ['editingOnline', 'other', ['view', 'download', 'copy']],
    ['editingOnline', 'manager', ['view', 'download', 'copy']],
    ['editingOnline', 'admin', ['view', 'download', 'copy']],
    ['expiredEditing', 'other', ['view', 'download', 'checkOut', 'newVersion', 'copy', 'move', 'delete']],
    // Checked-out original: no new version, rename, move, delete, lock or unlock; cancel for owner and administrator.
    ['checkedOut', 'owner', ['view', 'download', 'cancelCheckOut', 'copy']],
    ['checkedOut', 'other', ['view', 'download', 'copy']],
    ['checkedOut', 'manager', ['view', 'download', 'cancelCheckOut', 'copy']],
    ['checkedOut', 'admin', ['view', 'download', 'cancelCheckOut', 'copy']],
    // Working copy: View, Download, and Check in and Cancel for owner and administrator; never copy.
    ['workingCopy', 'owner', ['view', 'download', 'checkIn', 'cancelCheckOut']],
    ['workingCopy', 'other', ['view', 'download']],
    ['workingCopy', 'manager', ['view', 'download', 'checkIn', 'cancelCheckOut']],
    ['workingCopy', 'admin', ['view', 'download', 'checkIn', 'cancelCheckOut']],
  ];
  it.each(TABLE)('%s, %s user', (state, user, expected) => {
    expect(ids(STATES[state], USERS[user])).toEqual(expected);
    expect(ids(STATES[state], USERS[user], 'panel')).toEqual(expected);
  });

  it('never offers check-out without update permission, or on a folder', () => {
    expect(mayCheckOut(doc({ allowableOperations: ['delete'] }), USERS.owner)).toBe(false);
    expect(mayCheckOut(doc({ isFolder: true, isFile: false }), USERS.owner)).toBe(false);
    // A checked-out original whose lock reads as expired is still checked out: no second check-out.
    expect(mayCheckOut(doc({ checkedOut: true }), USERS.owner)).toBe(false);
  });

  it('never unlocks a lock the online editor holds, not even for the administrator', () => {
    for (const user of Object.values(USERS)) expect(mayUnlock(STATES.editingOnline, user)).toBe(false);
    expect(mayCheckOut(STATES.editingOnline, USERS.owner)).toBe(false);
    expect(mayComment(STATES.editingOnline, 'ann')).toBe(false);
  });

  it('unlock, check in and cancel need the owner or an administrator, not a permission', () => {
    const reader = (n: AppNode) => ({ ...n, allowableOperations: [] });
    expect(mayUnlock(reader(STATES.writeLock), USERS.owner)).toBe(true);
    expect(mayCheckIn(reader(STATES.workingCopy), USERS.owner)).toBe(true);
    expect(mayCancelCheckOut(reader(STATES.checkedOut), USERS.admin)).toBe(true);
    expect(mayUnlock(STATES.checkedOut, USERS.owner)).toBe(false);
    expect(mayUnlock(STATES.writeLock, { id: null })).toBe(false);
    expect(mayCheckIn(STATES.checkedOut, USERS.owner)).toBe(false);
  });

  it('on a checked-out original, updatePermissions on the original is not enough: the working copy decides', () => {
    // The node's owner who did not check it out: updatePermissions on the original, nothing on the working copy (403).
    const original = { ...STATES.checkedOut, allowableOperations: MANAGER_OPS };
    expect(mayCancelCheckOut(original, { id: 'bob', linked: { allowableOperations: ['update'] } })).toBe(false);
    expect(mayCancelCheckOut(original, { id: 'bob' })).toBe(false);
    expect(mayCancelCheckOut(STATES.checkedOut, { id: 'bob', linked: { allowableOperations: MANAGER_OPS } })).toBe(true);
    // The lock owner needs no permission at all (ACS 26.1: a collaborator unlocks its own lock).
    expect(mayUnlock({ ...STATES.writeLock, allowableOperations: ['update'] }, USERS.owner)).toBe(true);
  });

  it('offers Check in in the Versions tab of a working copy, and no new version on it or on the original', () => {
    expect(ids(STATES.workingCopy, USERS.owner, 'versions')).toEqual(['checkIn']);
    expect(ids(STATES.checkedOut, USERS.owner, 'versions')).toEqual([]);
    expect(ids(STATES.writeLock, USERS.owner, 'versions')).toEqual(['newVersion']);
  });

  it('no comments are added to a working copy or a checked-out original (both 409 for everyone)', () => {
    expect(mayComment(STATES.workingCopy, 'ann')).toBe(false);
    expect(mayComment(STATES.checkedOut, 'ann')).toBe(false);
    expect(mayComment(STATES.writeLock, 'ann')).toBe(true);
    expect(mayComment(STATES.writeLock, 'bob')).toBe(false);
  });

  it('Delete working copy is never offered from the lookup, even when it finds no original (an unreadable one is left out too)', () => {
    for (const user of Object.values(USERS)) {
      for (const placement of ['row', 'panel', 'versions', 'selection'] as ActionPlacement[]) {
        const offered = getDocumentActions({ ...STATES.workingCopy, allowableOperations: MANAGER_OPS }, placement, { ...user, mayFile: true, linked: null });
        expect(offered.map((a) => a.id)).not.toContain('deleteWorkingCopy');
      }
    }
  });

  it('after a check-in or cancel failed with no original found: Delete working copy for who has delete on it', () => {
    expect(mayDeleteWorkingCopy(STATES.workingCopy)).toBe(true);
    expect(mayDeleteWorkingCopy({ ...STATES.workingCopy, allowableOperations: ['update'] })).toBe(false);
    expect(mayDeleteWorkingCopy({ ...STATES.checkedOut, allowableOperations: MANAGER_OPS })).toBe(false);
    expect(mayDeleteWorkingCopy(STATES.none)).toBe(false);
  });

  it('a working copy among the checked items makes copy, move and delete not possible for it', () => {
    const result = getSelectionActions([STATES.none, STATES.workingCopy], { id: 'ann', mayFile: true }, coreDocumentActions);
    expect(result.offered.map((a) => a.id)).toEqual(['downloadSelection']);
    expect(result.unavailable.map((u) => [u.action.id, u.blocked])).toEqual([['copy', 1], ['move', 1], ['delete', 1]]);
  });
});
