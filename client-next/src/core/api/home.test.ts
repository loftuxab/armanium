import { describe, expect, it } from 'vitest';
import type { Activity } from '@alfresco/js-api';
import { buildRecentRequest, mapActivity, RECENT_PAGE_SIZE } from './home';
import { BASE_FILTERS } from './search';

const activity = (over: Partial<Activity>): Activity => ({
  id: 7, postPersonId: 'ann', feedPersonId: 'admin', activityType: 'org.alfresco.documentlibrary.file-added', ...over,
}) as Activity;

describe('buildRecentRequest', () => {
  it('asks for the user’s documents of the last 30 days in the sites and the roots, newest first', () => {
    const r = buildRecentRequest('ann', ['shared-id', 'home-id'], 10, new Date(2026, 11, 31, 15, 0));
    expect(r.query).toEqual({ query: 'TYPE:"cm:content"', language: 'afts' });
    expect(r.paging).toEqual({ skipCount: 10, maxItems: RECENT_PAGE_SIZE });
    expect(r.sort).toEqual([{ type: 'FIELD', field: 'cm:modified', ascending: false }]);
    const fq = r.filterQueries!.map((f) => f.query);
    expect(fq[0]).toBe(
      'PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"' +
      ' OR ANCESTOR:"workspace://SpacesStore/shared-id" OR ANCESTOR:"workspace://SpacesStore/home-id"',
    );
    expect(fq.slice(1, 3)).toEqual(BASE_FILTERS);
    expect(fq).toContain('cm:creator:"ann" OR cm:modifier:"ann"');
    expect(fq).toContain('-ASPECT:"cm:workingcopy"');
    expect(fq).toContain(`cm:modified:["${new Date(2026, 11, 1).toISOString()}" TO MAX]`);
  });

  it('searches the sites only when no root is resolved', () => {
    expect(buildRecentRequest('ann', []).filterQueries![0].query).toBe('PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*"');
  });
});

describe('mapActivity', () => {
  it('maps a document activity, with the node id taken from a node reference', () => {
    const a = mapActivity(activity({
      siteId: 'marketing', postedAt: '2026-12-10T08:00:00.000+0000' as unknown as Date,
      activitySummary: { firstName: 'Ann', lastName: 'Andersson', title: 'plan.docx', objectId: 'workspace://SpacesStore/abc-1' },
    }));
    expect(a).toMatchObject({
      id: '7', kind: 'fileAdded', siteId: 'marketing', postedAt: '2026-12-10T08:00:00.000Z', personName: 'Ann Andersson',
      title: 'plan.docx', nodeId: 'abc-1', isFolder: false,
    });
  });

  it('links folders to the browse page and gives deleted items no link', () => {
    const folder = mapActivity(activity({ activityType: 'org.alfresco.documentlibrary.folder-added', activitySummary: { title: 'Q1', objectId: 'f-1' } }));
    expect(folder).toMatchObject({ kind: 'folderAdded', nodeId: 'f-1', isFolder: true });
    const gone = mapActivity(activity({ activityType: 'org.alfresco.documentlibrary.file-deleted', activitySummary: { title: 'old.txt', objectId: 'x' } }));
    expect(gone).toMatchObject({ kind: 'fileDeleted', nodeId: null, title: 'old.txt' });
  });

  it('reads members, roles and counts, and falls back to the person id and to `other`', () => {
    const role = mapActivity(activity({
      activityType: 'org.alfresco.site.user-role-changed',
      activitySummary: { memberFirstName: 'Bo', memberLastName: 'Berg', role: 'SiteCollaborator' },
    }));
    expect(role).toMatchObject({ kind: 'userRoleChanged', memberName: 'Bo Berg', role: 'SiteCollaborator', personName: 'ann' });
    const many = mapActivity(activity({ activityType: 'org.alfresco.documentlibrary.files-added', activitySummary: { fileCount: '4' } }));
    expect(many).toMatchObject({ kind: 'filesAdded', count: 4, nodeId: null });
    expect(mapActivity(activity({ activityType: 'org.alfresco.wiki.page-created' }))).toMatchObject({ kind: 'other', postedAt: null });
  });
});
