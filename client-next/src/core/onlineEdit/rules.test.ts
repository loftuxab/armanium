import { describe, expect, it, vi } from 'vitest';
import type { AppNode } from '../api/nodes';
import { coreDocumentActions, getDocumentActions } from '../documentActions';
import { CREATE_MIME, convertedName, downloadAsFormats, downloadAsLabel, downloadAsTargets, IMAGE_FORMATS, convertTargets, convertWays, editableExtensions, editorConfigFor, extensionOf, isCreateType, mayEditOnline, newDocumentPath, type DocEditorConfig } from './rules';

const doc = (over: Partial<AppNode> = {}): AppNode => ({
  id: 'd', name: 'a.docx', title: '', description: '', isFolder: false, isFile: true, mimeType: null, sizeInBytes: 1,
  createdAt: null, createdBy: '', createdById: '', modifiedAt: null, modifiedBy: '', modifiedById: '', versionLabel: '1.0', isLocked: false, lockOwner: null,
  lockOwnerName: null, lockType: null, checkedOut: false, workingCopy: false, workingCopyOwner: null, workingCopyOwnerName: null, nodeType: 'cm:content', aspectNames: [], properties: {},
  allowableOperations: ['update', 'delete'], parentId: 'f', pathElements: [{ id: 'f', name: 'Folder' }], ...over,
});

// The settings as the plugin answers (8.4.0), cut down.
const SETTINGS = {
  editableFormats: { rtf: false, csv: true, txt: true, odt: false },
  supportedFormats: [
    { name: 'doc', actions: ['view', 'auto-convert'] },
    { name: 'docx', actions: ['view', 'edit', 'review', 'comment'] },
    { name: 'XLSX', actions: ['view', 'edit'] },
    { name: 'txt', actions: ['view', 'lossy-edit'] },
    { name: 'csv', actions: ['view', 'lossy-edit'] },
    { name: 'rtf', actions: ['view', 'lossy-edit'] },
    { name: 'odt', actions: ['view', 'lossy-edit'] },
    { name: 'png', actions: [] },
  ],
};
const FORMATS = editableExtensions(SETTINGS);
const EDITING = { isLocked: true, lockOwner: 'carl', lockType: 'READ_ONLY_LOCK', aspectNames: ['cm:lockable', 'od:editingInOnlyofficeDocs'] };

describe('editable formats', () => {
  it('are those with the edit action, and the lossy ones the plugin settings switch on', () => {
    expect([...FORMATS].sort()).toEqual(['csv', 'docx', 'txt', 'xlsx']);
  });
  it('are none without settings', () => {
    expect(editableExtensions({}).size).toBe(0);
  });
  it('are told by the last extension, in any letter case', () => {
    expect(extensionOf('Report.v2.DOCX')).toBe('docx');
    expect(extensionOf('README')).toBe('');
    expect(mayEditOnline(doc({ name: 'Report.v2.DOCX' }), FORMATS)).toBe(true);
    expect(mayEditOnline(doc({ name: 'docx' }), FORMATS)).toBe(false);
  });
});

describe('Edit online', () => {
  it('is offered for an editable file the user may update, and not for another format or a folder', () => {
    expect(mayEditOnline(doc(), FORMATS)).toBe(true);
    expect(mayEditOnline(doc({ name: 'a.doc' }), FORMATS)).toBe(false);
    expect(mayEditOnline(doc({ name: 'a.rtf' }), FORMATS)).toBe(false);
    expect(mayEditOnline(doc({ isFile: false, isFolder: true, name: 'a.docx' }), FORMATS)).toBe(false);
  });
  it('needs update permission, and the settings (off, not read yet, or no plugin: none)', () => {
    expect(mayEditOnline(doc({ allowableOperations: ['delete'] }), FORMATS)).toBe(false);
    expect(mayEditOnline(doc(), null)).toBe(false);
    expect(mayEditOnline(doc(), undefined)).toBe(false);
  });
  it('is offered while the document is open in the editor (co-editing), also to others, but not for any other lock', () => {
    expect(mayEditOnline(doc(EDITING), FORMATS)).toBe(true);
    expect(mayEditOnline(doc({ isLocked: true, lockOwner: 'ann', lockType: 'WRITE_LOCK' }), FORMATS)).toBe(false);
    expect(mayEditOnline(doc({ isLocked: true, lockOwner: 'ann', lockType: 'READ_ONLY_LOCK', checkedOut: true }), FORMATS)).toBe(false);
    expect(mayEditOnline(doc({ name: 'a (Working Copy).docx', workingCopy: true }), FORMATS)).toBe(false);
  });
  it('is a normal node once the editor lock has expired', () => {
    expect(mayEditOnline(doc({ ...EDITING, isLocked: false }), FORMATS)).toBe(true);
  });
  it('is a row and panel action that opens a new tab, and is left out without the formats', () => {
    for (const placement of ['row', 'panel'] as const) {
      const offered = getDocumentActions(doc(), placement, { id: 'ann', editableFormats: FORMATS }).find((a) => a.id === 'editOnline');
      expect(offered && 'href' in offered && [offered.href(doc()), offered.newTab]).toEqual(['/edit/d', true]);
      expect(getDocumentActions(doc(), placement, { id: 'ann' }).map((a) => a.id)).not.toContain('editOnline');
    }
    expect(getDocumentActions(doc(), 'versions', { id: 'ann', editableFormats: FORMATS }).map((a) => a.id)).not.toContain('editOnline');
  });
  it('never offers Unlock beside it on a document open in the editor', () => {
    const ids = getDocumentActions(doc({ ...EDITING, lockOwner: 'ann' }), 'row', { id: 'ann', isAdmin: true, editableFormats: FORMATS }, new Set(), coreDocumentActions).map((a) => a.id);
    expect(ids).toEqual(['view', 'download', 'editOnline']); // copy needs a destination (mayFile), not given here
  });
});

// The settings as the plugin lists the formats for conversion (8.4.0), cut down.
const CONVERTIBLE = {
  supportedFormats: [
    { name: 'odt', type: 'WORD', actions: ['view', 'lossy-edit'], convert: ['docx', 'pdf'] },
    { name: 'DOC', type: 'WORD', actions: ['view', 'auto-convert'], convert: ['docx'] },
    { name: 'docx', type: 'WORD', actions: ['view', 'edit'], convert: ['docx', 'pdf'] },
    { name: 'ods', type: 'CELL', actions: ['view'], convert: ['xlsx'] },
    { name: 'odp', type: 'SLIDE', actions: ['view'], convert: ['pptx'] },
    { name: 'pdf', type: 'PDF', actions: ['view', 'edit'], convert: ['docx'] },
    { name: 'ott', type: 'WORD', actions: ['view'], convert: ['pdf'] },
    { name: 'xls', type: 'CELL', actions: ['view'] },
    { name: 'png', actions: [] },
  ],
};
const TARGETS = convertTargets(CONVERTIBLE);

describe('convert targets', () => {
  it('follow the format\'s type, and only when its convert list names that target', () => {
    expect([...TARGETS]).toEqual([['odt', 'docx'], ['doc', 'docx'], ['ods', 'xlsx'], ['odp', 'pptx']]);
  });
  it('are none for a target format itself, a PDF, an unknown type or without settings', () => {
    expect(TARGETS.has('docx')).toBe(false);
    expect(TARGETS.has('pdf')).toBe(false);
    expect(TARGETS.has('ott')).toBe(false);
    expect(convertTargets({}).size).toBe(0);
  });
  it('give the new name: the last extension is replaced, a name without one is not converted', () => {
    expect(convertedName('a.b.ODT', 'docx')).toBe('a.b.docx');
    expect(convertedName('Budget 2024.ods', 'xlsx')).toBe('Budget 2024.xlsx');
    expect(convertedName('README', 'docx')).toBeNull();
    expect(convertedName('.odt', 'docx')).toBeNull();
    expect(convertWays(doc({ name: 'README' }), new Map([['', 'docx']]))).toBeNull();
  });
});

describe('Convert format', () => {
  const odt = (over: Partial<AppNode> = {}) => doc({ name: 'report.odt', ...over });
  it('offers both ways to a user who may update the file and add to its folder, the target by type', () => {
    expect(convertWays(odt(), TARGETS, true)).toEqual({ target: 'docx', version: true, document: true });
    expect(convertWays(odt({ name: 'Sheet.ODS' }), TARGETS, true)).toMatchObject({ target: 'xlsx' });
    expect(convertWays(odt({ name: 'slides.odp' }), TARGETS, true)).toMatchObject({ target: 'pptx' });
  });
  it('offers one way when the user may do only one, and none when neither', () => {
    expect(convertWays(odt({ allowableOperations: ['delete'] }), TARGETS, true)).toEqual({ target: 'docx', version: false, document: true });
    expect(convertWays(odt(), TARGETS, false)).toEqual({ target: 'docx', version: true, document: false });
    expect(convertWays(odt({ allowableOperations: [] }), TARGETS, false)).toBeNull();
  });
  it('does not offer the new document while the folder\'s permissions are not known: unknown is not allowed', () => {
    expect(convertWays(odt({ allowableOperations: [] }), TARGETS, undefined)).toBeNull();
    expect(convertWays(odt(), TARGETS, undefined)).toEqual({ target: 'docx', version: true, document: false });
    expect(convertWays(odt({ allowableOperations: [], parentId: null }), TARGETS, true)).toBeNull();
  });
  it('is not offered for a format that is not converted, a folder, or while the settings are unknown', () => {
    expect(convertWays(doc({ name: 'a.docx' }), TARGETS, true)).toBeNull();
    expect(convertWays(doc({ name: 'a.xls' }), TARGETS, true)).toBeNull();
    expect(convertWays(odt({ isFile: false, isFolder: true }), TARGETS, true)).toBeNull();
    expect(convertWays(odt(), null, true)).toBeNull();
    expect(convertWays(odt(), undefined, true)).toBeNull();
  });
  it('is not offered for a file locked in any way, a checked-out original or a working copy', () => {
    expect(convertWays(odt({ isLocked: true, lockOwner: 'ann', lockType: 'WRITE_LOCK' }), TARGETS, true)).toBeNull();
    expect(convertWays(odt({ isLocked: true, lockOwner: 'carl', lockType: 'READ_ONLY_LOCK', checkedOut: true }), TARGETS, true)).toBeNull();
    expect(convertWays(odt({ ...EDITING }), TARGETS, true)).toBeNull();
    expect(convertWays(odt({ name: 'report (Working Copy).odt', workingCopy: true }), TARGETS, true)).toBeNull();
    // The editor's lock ran out: a normal file with the plugin's aspect left over.
    expect(convertWays(odt({ ...EDITING, isLocked: false }), TARGETS, true)).not.toBeNull();
  });
  it('is a row and panel action, offered with the plugin\'s formats and the folder\'s permission', () => {
    for (const placement of ['row', 'panel'] as const) {
      const ids = (user: object) => getDocumentActions(odt(), placement, { id: 'ann', ...user }).map((a) => a.id);
      expect(ids({ convertFormats: TARGETS, parentCanCreate: true })).toContain('convert');
      expect(ids({ convertFormats: TARGETS })).toContain('convert'); // update is enough, the folder is not known
      expect(ids({})).not.toContain('convert');
      expect(ids({ convertFormats: TARGETS, parentCanCreate: false })).toContain('convert'); // update is enough
    }
    expect(getDocumentActions(odt({ allowableOperations: [] }), 'row', { id: 'ann', convertFormats: TARGETS, parentCanCreate: false }).map((a) => a.id)).not.toContain('convert');
    expect(getDocumentActions(odt(), 'versions', { id: 'ann', convertFormats: TARGETS }).map((a) => a.id)).not.toContain('convert');
  });
});

describe('Download as', () => {
  const settings = { supportedFormats: [
    { name: 'docx', actions: ['view', 'edit'], convert: ['pdf', 'pdfa', 'png'] },
    { name: 'ODT', actions: ['view'], convert: ['pdf'] },
    { name: 'xls', actions: ['view'], convert: [] },
    { name: 'djvu', actions: ['view'] },
  ] };
  const targets = downloadAsTargets(settings);
  it('lists the target formats of each format that has any, by extension in lower case', () => {
    expect([...targets]).toEqual([['docx', ['pdf', 'pdfa', 'png']], ['odt', ['pdf']]]);
    expect(downloadAsTargets({}).size).toBe(0);
  });
  it('is for a file of such a format, whatever the user may do with it', () => {
    expect(downloadAsFormats(doc({ allowableOperations: [] }), targets)).toEqual(['pdf', 'pdfa', 'png']);
    expect(downloadAsFormats(doc({ name: 'a.ODT' }), targets)).toEqual(['pdf']);
    expect(downloadAsFormats(doc({ name: 'a.xls' }), targets)).toBeUndefined();
    expect(downloadAsFormats(doc({ name: 'a.djvu' }), targets)).toBeUndefined();
    expect(downloadAsFormats(doc({ name: 'a.docx', isFile: false, isFolder: true }), targets)).toBeUndefined();
    expect(downloadAsFormats(doc(), null)).toBeUndefined();
  });
  it('is a row and panel action for a reader too, only with the plugin\'s formats', () => {
    for (const placement of ['row', 'panel'] as const) {
      const ids = (user: object, node = doc({ allowableOperations: [] })) => getDocumentActions(node, placement, { id: 'rita', ...user }).map((a) => a.id);
      expect(ids({ downloadAsFormats: targets })).toContain('downloadAs');
      expect(ids({})).not.toContain('downloadAs');
      expect(ids({ downloadAsFormats: targets }, doc({ name: 'a.xls' }))).not.toContain('downloadAs');
    }
    expect(getDocumentActions(doc(), 'versions', { id: 'ann', downloadAsFormats: targets }).map((a) => a.id)).not.toContain('downloadAs');
  });
  it('shows formats in upper case, pdfa as PDF/A, and knows the image formats', () => {
    expect(['pdf', 'pdfa', 'docx', 'jpg'].map(downloadAsLabel)).toEqual(['PDF', 'PDF/A', 'DOCX', 'JPG']);
    expect(IMAGE_FORMATS).toEqual(['bmp', 'gif', 'jpg', 'png']);
  });
});

describe('Create options', () => {
  const folder = doc({ id: 'f1', name: 'Folder', isFolder: true, isFile: false, allowableOperations: ['create', 'update', 'delete'] });
  // Core's actions only: the ones src/custom registers do not count here.
  const created = (node: AppNode, user: object) => getDocumentActions(node, 'create', { id: 'ann', ...user }, new Set(), coreDocumentActions).map((a) => a.id);
  it('offer New folder first, then the documents the plugin edits, in a folder the user may add to', () => {
    expect(created(folder, { editableFormats: new Set(['docx', 'xlsx', 'pptx', 'pdf']) })).toEqual(['newFolder', 'create-docx', 'create-xlsx', 'create-pptx', 'create-pdf']);
    expect(created(folder, { editableFormats: new Set(['docx', 'pptx']) })).toEqual(['newFolder', 'create-docx', 'create-pptx']);
  });
  it('are not offered with online editing off or the plugin missing, nor without create permission', () => {
    expect(created(folder, {})).toEqual(['newFolder']);
    expect(created(folder, { editableFormats: null })).toEqual(['newFolder']);
    expect(created({ ...folder, allowableOperations: ['update'] }, { editableFormats: new Set(['docx']) })).toEqual([]);
  });
  it('open the page that creates, in a new tab, naming the folder and the type', () => {
    const action = getDocumentActions(folder, 'create', { id: 'ann', editableFormats: new Set(['xlsx']) }).find((a) => a.id === 'create-xlsx');
    expect(action && 'href' in action && [action.href(folder), action.newTab]).toEqual(['/edit/new?parent=f1&type=xlsx', true]);
    expect(newDocumentPath('a b', 'pdf')).toBe('/edit/new?parent=a%20b&type=pdf');
  });
  it('know their types and mimetypes', () => {
    expect(['docx', 'xlsx', 'pptx', 'pdf'].every(isCreateType)).toBe(true);
    for (const bad of [null, '', 'odt', 'constructor', 'DOCX']) expect(isCreateType(bad)).toBe(false);
    expect(CREATE_MIME.pdf).toBe('application/pdf');
  });
});

describe('editorConfigFor', () => {
  // What `prepare` sends (cut down): the Share addresses are what this client must not pass on.
  const sent: DocEditorConfig = {
    documentType: 'word', type: 'desktop', token: 'signed', document: { title: 'a.docx' },
    editorConfig: {
      mode: 'edit', lang: 'en', callbackUrl: 'http://alfresco/callback', createUrl: 'http://share/create', templates: [],
      customization: { goback: { url: 'http://share/back' }, feedback: false, help: true },
    },
  } as DocEditorConfig;
  const choices = { lang: 'sv', mobile: false, closeText: 'Stäng', onClose: vi.fn() };

  it('sets the language and the Close button, and removes what points to Share', () => {
    const config = editorConfigFor(sent, choices);
    expect(config.editorConfig).toEqual({
      mode: 'edit', lang: 'sv', callbackUrl: 'http://alfresco/callback',
      customization: { feedback: false, help: true, close: { visible: true, text: 'Stäng' } },
    });
    expect(config).toMatchObject({ documentType: 'word', type: 'desktop', token: 'signed' });
    expect(config.events?.onRequestClose).toBe(choices.onClose);
  });
  it('asks for the mobile editor on a phone', () => {
    expect(editorConfigFor(sent, { ...choices, mobile: true }).type).toBe('mobile');
  });
  it('leaves the plugin\'s answer as it was, and copes with a view-mode answer', () => {
    editorConfigFor(sent, choices);
    expect(sent.editorConfig).toMatchObject({ lang: 'en', createUrl: 'http://share/create', customization: { goback: { url: 'http://share/back' } } });
    expect(editorConfigFor({ document: {} }, choices).editorConfig).toEqual({ lang: 'sv', customization: { close: { visible: true, text: 'Stäng' } } });
  });
});
