// Customer extension entry. Customer forks edit only this folder (and their config
// files), so merging upstream updates to src/core/ never conflicts.
// documentActions: actions on documents and folders, appended after the core ones. Each has
// `href(node)`, `run(node)` or a `dialog` component, `placements` ('create' menu, 'row' ⋯ menu,
// 'panel' quick actions, 'versions' in the Versions tab; default panel) and optionally `requires` ('create' | 'update' | 'delete'),
// see DocumentAction in core/documentActions.ts. Example:
//   documentActions: [{ id: 'audit', label: (t, n) => `Audit ${n.name}`, placements: ['row', 'panel'],
//     requires: 'update', isAvailable: (n) => n.isFile, run: (n) => console.log(n.id) }],
// An action that a repository call decides on gets a `useAvailable` hook: see src/extension-samples/useSamplePublishAvailable.ts.
// routes: pages of your own under a first segment of your own (`acme/…`); navItems: links to them in the left panel
// (a section headed `navTitle`, default "More") and the command palette. See "Pages" and "Navigation entries" in docs/FORK-GUIDE.md and src/extension-samples/.
// folderBanners: components shown above the listing of the folder browsed (one that renders nothing takes no space);
// panelTabs: tabs of the details panel after core's, for the nodes a synchronous `isAvailable(node, user)` accepts.
// See "Folder banners" and "Details panel tabs" in docs/FORK-GUIDE.md, and src/extension-samples/SampleSharedBanner.tsx
// and SampleEventsTab.tsx.
// messages: overrides of core texts and your own keys (declared in CustomMessages): see src/extension-samples/messages.ts.
// searchForms: advanced search forms for your own types, offered after the core Documents and Folders
// forms, see SearchFormProfile in core/searchForms/config.ts and docs/FORK-GUIDE.md. Example:
//   searchForms: [{ id: 'case', title: { en: 'Find cases' }, label: { en: 'Cases' }, kind: 'folders',
//     appliesTo: ['acme:caseFolder'], fields: [{ id: 'name', property: 'cm:name', op: 'contains', widget: 'text', label: { en: 'Name' } }] }],
import type { CustomExtensions } from '../core/extensions';

export const custom: CustomExtensions = { messages: {} };
