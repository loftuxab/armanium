import { describe, expect, it } from 'vitest';
import type { SessionUser } from './api/auth';
import type { AppNode } from './api/nodes';
import type { ForkPanelTab } from './extensions';
import type { Translate } from './i18n';
import { acceptPanelTabs, CORE_TAB_IDS, resolvePanelTabs } from './panelTabs';

const Content = () => null;
const tab = (id: string, over: Partial<ForkPanelTab> = {}): ForkPanelTab => ({ id, label: () => id.toUpperCase(), isAvailable: () => true, component: Content, ...over });

describe('acceptPanelTabs', () => {
  it('keeps tabs with ids of their own, in their order', () => {
    const tabs = [tab('acme-events'), tab('acme-reviews')];
    const warnings: string[] = [];
    expect(acceptPanelTabs(tabs, (m) => warnings.push(m))).toEqual(tabs);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['', 'the id is empty'],
    ...CORE_TAB_IDS.map((id) => [id, 'the id is a core tab\'s']),
  ])('refuses "%s" with one warning naming it and the reason', (id, reason) => {
    const warnings: string[] = [];
    expect(acceptPanelTabs([tab(id), tab('acme-events')], (m) => warnings.push(m)).map((t) => t.id)).toEqual(['acme-events']);
    expect(warnings).toEqual([`panelTabs: ignoring tab "${id}" (${reason})`]);
  });

  it('refuses a second tab with the same id, keeping the first', () => {
    const first = tab('acme-events');
    const warnings: string[] = [];
    expect(acceptPanelTabs([first, tab('acme-events'), tab('acme-events')], (m) => warnings.push(m))).toEqual([first]);
    expect(warnings).toEqual(['panelTabs: ignoring tab "acme-events" (the id is taken)', 'panelTabs: ignoring tab "acme-events" (the id is taken)']);
  });
});

describe('resolvePanelTabs', () => {
  const user: SessionUser = { id: 'ann', displayName: 'Ann Author', email: 'ann@example.com', isAdmin: false };
  const folder = { id: 'f1', isFolder: true, isFile: false } as AppNode;
  const doc = { id: 'd1', isFolder: false, isFile: true } as AppNode;
  const t = ((key: string) => `t:${key}`) as Translate;

  it('gives the tabs isAvailable accepts for the node and user, with their labels', () => {
    const seen: [string, string][] = [];
    const tabs = [
      tab('acme-folders', { label: 'tabProperties', isAvailable: (node, u) => (seen.push([node.id, u.id]), node.isFolder) }),
      tab('acme-all'),
    ];
    expect(resolvePanelTabs(tabs, folder, user, t).map(({ id, label }) => [id, label])).toEqual([['acme-folders', 't:tabProperties'], ['acme-all', 'ACME-ALL']]);
    expect(resolvePanelTabs(tabs, doc, user, t).map(({ id }) => id)).toEqual(['acme-all']);
    expect(seen).toEqual([['f1', 'ann'], ['d1', 'ann']]);
  });

  it('gives none without a signed-in user, without asking isAvailable', () => {
    expect(resolvePanelTabs([tab('acme-x', { isAvailable: () => { throw new Error('asked'); } })], doc, null, t)).toEqual([]);
  });

  it('hides a tab whose isAvailable throws and shows the id for a label that throws, one warning per id', () => {
    const warnings: string[] = [];
    const tabs = [
      tab('acme-broken', { isAvailable: () => { throw new Error('boom'); } }),
      tab('acme-unlabelled', { label: () => { throw new Error('no text'); } }),
      tab('acme-fine'),
    ];
    for (let i = 0; i < 3; i++) {
      expect(resolvePanelTabs(tabs, doc, user, t, (m) => warnings.push(m)).map(({ id, label }) => [id, label])).toEqual([
        ['acme-unlabelled', 'acme-unlabelled'],
        ['acme-fine', 'ACME-FINE'],
      ]);
    }
    expect(warnings).toEqual([
      'panelTabs: tab "acme-broken": isAvailable failed, the tab is hidden (Error: boom)',
      'panelTabs: tab "acme-unlabelled": its label failed, the id is shown (Error: no text)',
    ]);
  });
});
