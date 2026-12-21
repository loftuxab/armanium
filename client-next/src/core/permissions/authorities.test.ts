import { describe, expect, it } from 'vitest';
import type { NodePermissions } from '../api/nodes';
import type { Dictionary, Translate } from '../i18n';
import { en } from '../i18n/en';
import { sv } from '../i18n/sv';
import { bareId, fixedName, hasLocalRole, isKeptManagerEntry, parseSiteGroup, roleLabel, sortRows } from './authorities';

// A fork's own keys are message keys too, so a key may be missing from `dict`: it is then shown as is.
const fill = (dict: Dictionary): Translate => (key, vars) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) => vars?.[name] ?? m);
const t = fill(en);
const allowed = (authorityId: string, name: string) => ({ authorityId, name, accessStatus: 'ALLOWED' });

describe('parseSiteGroup', () => {
  it('takes the role from the end, so site ids may hold hyphens and underscores', () => {
    expect(parseSiteGroup('GROUP_site_alfa_SiteCollaborator')).toEqual({ siteId: 'alfa', role: 'SiteCollaborator' });
    expect(parseSiteGroup('GROUP_site_north-wing_archive_SiteManager')).toEqual({ siteId: 'north-wing_archive', role: 'SiteManager' });
    expect(parseSiteGroup('GROUP_site_my_site')).toEqual({ siteId: 'my_site', role: null });
    expect(parseSiteGroup('GROUP_site_a-b')).toEqual({ siteId: 'a-b', role: null });
  });

  it('is null for other authorities', () => {
    expect(parseSiteGroup('GROUP_EVERYONE')).toBeNull();
    expect(parseSiteGroup('GROUP_audit-board')).toBeNull();
    expect(parseSiteGroup('site_user')).toBeNull();
    expect(parseSiteGroup('GROUP_site_')).toBeNull();
  });
});

describe('fixedName', () => {
  const site = { id: 'alfa', title: 'Alfa Project' };
  it('names Everyone in the UI language', () => {
    expect(fixedName('GROUP_EVERYONE', null, t)).toBe('Everyone');
    expect(fixedName('GROUP_EVERYONE', null, fill(sv))).toBe('Alla');
  });

  it("uses the site title in the node's own site, else the id with a capital", () => {
    expect(fixedName('GROUP_site_alfa_SiteCollaborator', site, t)).toBe('Alfa Project Site Collaborator');
    expect(fixedName('GROUP_site_alfa_SiteCollaborator', null, t)).toBe('Alfa Site Collaborator');
    expect(fixedName('GROUP_site_beta-two_SiteManager', site, t)).toBe('Beta-two Site Manager');
    expect(fixedName('GROUP_site_alfa', site, t)).toBe('Alfa Project all members');
    expect(fixedName('GROUP_site_alfa_SiteConsumer', site, fill(sv))).toBe('Alfa Project: Läsare i samarbetsytan');
  });

  it('is null for users and other groups (their names come from the repository)', () => {
    expect(fixedName('GROUP_audit-board', site, t)).toBeNull();
    expect(fixedName('ann', site, t)).toBeNull();
  });
});

it('roleLabel translates the known roles and shows others as they are', () => {
  expect(roleLabel('Consumer', t)).toBe('Consumer');
  expect(roleLabel('SiteManager', fill(sv))).toBe('Ansvarig för samarbetsytan');
  expect(roleLabel('ReadPermissions', t)).toBe('ReadPermissions');
});

it('bareId drops the group prefix only', () => {
  expect(bareId('GROUP_audit-board')).toBe('audit-board');
  expect(bareId('ann')).toBe('ann');
});

describe('sortRows', () => {
  const names: Record<string, string> = { ann: 'Ann Author', zed: 'Zed', 'GROUP_x': 'Ärende' };
  it('sorts by display name in the UI language, then by role label; two roles give two rows', () => {
    const rows = sortRows(
      [allowed('zed', 'Consumer'), allowed('GROUP_x', 'Editor'), allowed('ann', 'Editor'), allowed('ann', 'Collaborator')],
      (id) => names[id], t, 'sv',
    );
    expect(rows.map((r) => `${r.displayName}/${r.name}`)).toEqual(['Ann Author/Collaborator', 'Ann Author/Editor', 'Zed/Consumer', 'Ärende/Editor']);
    expect(rows.map((r) => r.isGroup)).toEqual([false, false, false, true]);
  });
});

describe('the entry the repository keeps', () => {
  const perms = (inherit: boolean): NodePermissions => ({
    isInheritanceEnabled: inherit, inherited: [], settable: ['Consumer'], locallySet: [allowed('GROUP_site_a_b_SiteManager', 'SiteManager')],
  });
  it('is the site manager group while inheritance is off, in that site', () => {
    const e = allowed('GROUP_site_a_b_SiteManager', 'SiteManager');
    expect(isKeptManagerEntry(e, perms(false), 'a_b')).toBe(true);
    expect(isKeptManagerEntry(e, perms(true), 'a_b')).toBe(false);
    expect(isKeptManagerEntry(e, perms(false), 'a')).toBe(false);
    expect(isKeptManagerEntry(e, perms(false), null)).toBe(false);
    expect(isKeptManagerEntry({ ...e, name: 'Consumer' }, perms(false), 'a_b')).toBe(false);
  });

  it('hasLocalRole counts a local role whether allowed or denied', () => {
    const p = { ...perms(true), locallySet: [allowed('ann', 'Editor'), { authorityId: 'bob', name: 'Editor', accessStatus: 'DENIED' }] };
    expect(hasLocalRole(p, 'ann', 'Editor')).toBe(true);
    expect(hasLocalRole(p, 'ann', 'Consumer')).toBe(false);
    expect(hasLocalRole(p, 'bob', 'Editor')).toBe(true);
    expect(hasLocalRole(p, 'bob', 'Consumer')).toBe(false);
  });
});
