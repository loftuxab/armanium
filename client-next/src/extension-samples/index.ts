// Sample extensions: fork code for the extension points of docs/FORK-GUIDE.md, written as a fork's src/custom/ would
// be. Each file works unchanged when copied into src/custom/. `npm run dev:samples`, `npm test` and `npm run e2e`
// run the client with this `custom` in place of src/custom/index.ts (Vite mode `samples`); it is never in dist/.
// Sample ids start with `sample-`: scripts/check-dist.mjs fails a build that holds one.
import type { CustomExtensions } from '../core/extensions';
import { AuditPage } from './AuditPage';
import { InfoDialog } from './InfoDialog';
import { messages } from './messages';
import { PublishDialog } from './PublishDialog';
import { SampleEventsTab } from './SampleEventsTab';
import { SampleSharedBanner } from './SampleSharedBanner';
import { SharedFoldersPage } from './SharedFoldersPage';
import { useSamplePublishAvailable } from './useSamplePublishAvailable';

export const custom: CustomExtensions = {
  // Own texts and an override of a core text: messages.ts.
  messages,
  documentActions: [
    // The guide's link and function. With the last one, every placement a fork can use has an action that is always
    // offered, so the project `samples` of `npm test` catches a core test that assumes src/custom registers nothing.
    {
      id: 'sample-open-in-registry',
      label: (_t, node) => `Open ${node.name} in the registry`,
      placements: ['row', 'panel'],
      isAvailable: (node) => node.isFile,
      href: (node) => `https://registry.example.com/documents/${node.id}`,
    },
    {
      id: 'sample-log-node',
      label: (_t, node) => `Log ${node.name}`,
      placements: ['row'],
      requires: 'update',
      isAvailable: () => true,
      run: (node) => console.log(node.id),
    },
    {
      id: 'sample-log-anywhere',
      label: (_t, node) => `Log ${node.name}`,
      placements: ['row', 'panel', 'create', 'versions', 'selection'],
      isAvailable: () => true,
      run: (node) => console.log(node.id),
    },
    // A dialog, imported statically (issue 18: this import closed a cycle through core/i18n).
    { id: 'sample-info', label: (_t, node) => `Info: ${node.name}`, placements: ['panel'], isAvailable: () => true, dialog: InfoDialog },
    // Offered by the answer of two repository calls (useAvailable), asked once per session and once per folder.
    // Its label and its dialog's texts are the sample's own message keys.
    {
      id: 'sample-publish',
      label: 'samplePublishAction',
      placements: ['row', 'panel'],
      requires: 'update',
      isAvailable: (node) => node.isFile,
      useAvailable: useSamplePublishAvailable,
      dialog: PublishDialog,
    },
    // A link to a page of the fork's own (routes below): the folder's audit log, an address that can be sent on.
    {
      id: 'sample-audit',
      label: 'sampleAuditAction',
      placements: ['row', 'panel'],
      isAvailable: (node) => node.isFolder,
      href: (node) => `/sample/audit/${encodeURIComponent(node.id)}`,
    },
  ],
  // Pages, all under the fork's own first segment `sample`: one about a node (from the action above), one that lists
  // things across the repository (from the nav item below).
  routes: [
    { path: 'sample/shared', component: SharedFoldersPage },
    { path: 'sample/audit/:nodeId', component: AuditPage },
  ],
  // In the left panel after core's entries (also in the phone's menu) and among the command palette's places.
  navItems: [{ id: 'sample-shared', label: 'sampleSharedNav', to: '/sample/shared' }],
  // The heading of the left panel's section of those links (default "More").
  navTitle: 'sampleNavTitle',
  // Above the listing of every folder browsed; renders nothing for a folder that is not shared.
  folderBanners: [SampleSharedBanner],
  // After core's tabs in the details panel. isAvailable is a plain, synchronous function: what a repository call would
  // decide is left to the tab itself (it says when there is nothing to show). Here: every folder, and the documents
  // with the stock aspect cm:titled, standing in for an aspect of the product's own.
  panelTabs: [
    {
      id: 'sample-events',
      label: 'sampleEventsTab',
      isAvailable: (node) => node.isFolder || node.aspectNames.includes('cm:titled'),
      component: SampleEventsTab,
    },
  ],
};
