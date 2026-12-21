import type { CustomExtensions } from '../core/extensions';

// The sample's own text keys: from here on `t('samplePublishTitle', { name })` and `label: 'samplePublishAction'` type-check.
// Prefixed with `sample`, so a later core key cannot have the same name.
declare module '../core/extensions' {
  interface CustomMessages {
    samplePublishAction: string;
    samplePublishTitle: string;
    samplePublishBody: string;
    samplePublishDone: string;
    sampleSharedNav: string;
    sampleNavTitle: string;
    sampleSharedTitle: string;
    sampleSharedEmpty: string;
    sampleColFolder: string;
    sampleColSharedWith: string;
    sampleAuditAction: string;
    sampleAuditTitle: string;
    sampleAuditBack: string;
    sampleAuditEmpty: string;
    sampleColWhen: string;
    sampleColWho: string;
    sampleColWhat: string;
    sampleSharedBanner: string;
    sampleSharedBannerOne: string;
    sampleEventsTab: string;
    sampleEventsEmpty: string;
    sampleEventBy: string;
  }
}

// Own texts and one override of a core text (`loginSubtitle`, English only), per language.
// samplePublishBody is left out of pt-BR on purpose: Portuguese then shows the English text (the fallback).
export const messages: CustomExtensions['messages'] = {
  en: {
    loginSubtitle: 'Sign in to the sample archive',
    samplePublishAction: 'Publish',
    samplePublishTitle: 'Publish “{name}”',
    samplePublishBody: 'The sample product makes “{name}” public on its site.',
    samplePublishDone: '“{name}” was published.',
    sampleSharedNav: 'Sample: shared folders',
    sampleNavTitle: 'Sample product',
    sampleSharedTitle: 'Shared folders',
    sampleSharedEmpty: 'No folders are shared.',
    sampleColFolder: 'Folder',
    sampleColSharedWith: 'Shared with',
    sampleAuditAction: 'Audit log',
    sampleAuditTitle: 'Audit log of “{name}”',
    sampleAuditBack: 'Back to “{name}”',
    sampleAuditEmpty: 'Nothing has been logged for this folder.',
    sampleColWhen: 'When',
    sampleColWho: 'Who',
    sampleColWhat: 'What',
    sampleSharedBanner: 'Shared with {count} outside users: {names}',
    sampleSharedBannerOne: 'Shared with 1 outside user: {names}',
    sampleEventsTab: 'Sample: events',
    sampleEventsEmpty: 'No events for this item.',
    sampleEventBy: '{event} by {user}',
  },
  sv: {
    samplePublishAction: 'Publicera',
    samplePublishTitle: 'Publicera ”{name}”',
    samplePublishBody: 'Exempelprodukten gör ”{name}” offentlig på sin webbplats.',
    samplePublishDone: '”{name}” publicerades.',
    sampleSharedNav: 'Exempel: delade mappar',
    sampleNavTitle: 'Exempelprodukt',
    sampleSharedTitle: 'Delade mappar',
    sampleSharedEmpty: 'Inga mappar är delade.',
    sampleColFolder: 'Mapp',
    sampleColSharedWith: 'Delad med',
    sampleAuditAction: 'Granskningslogg',
    sampleAuditTitle: 'Granskningslogg för ”{name}”',
    sampleAuditBack: 'Tillbaka till ”{name}”',
    sampleAuditEmpty: 'Inget har loggats för den här mappen.',
    sampleColWhen: 'När',
    sampleColWho: 'Vem',
    sampleColWhat: 'Vad',
    sampleSharedBanner: 'Delad med {count} externa användare: {names}',
    sampleSharedBannerOne: 'Delad med 1 extern användare: {names}',
    sampleEventsTab: 'Exempel: händelser',
    sampleEventsEmpty: 'Inga händelser för det här objektet.',
    sampleEventBy: '{event} av {user}',
  },
  'pt-BR': {
    samplePublishAction: 'Publicar',
    samplePublishTitle: 'Publicar “{name}”',
    samplePublishDone: '“{name}” foi publicado.',
    sampleSharedNav: 'Exemplo: pastas compartilhadas',
    sampleNavTitle: 'Produto de exemplo',
    sampleSharedTitle: 'Pastas compartilhadas',
    sampleSharedEmpty: 'Nenhuma pasta está compartilhada.',
    sampleColFolder: 'Pasta',
    sampleColSharedWith: 'Compartilhada com',
    sampleAuditAction: 'Log de auditoria',
    sampleAuditTitle: 'Log de auditoria de “{name}”',
    sampleAuditBack: 'Voltar para “{name}”',
    sampleAuditEmpty: 'Nada foi registrado para esta pasta.',
    sampleColWhen: 'Quando',
    sampleColWho: 'Quem',
    sampleColWhat: 'O quê',
    sampleSharedBanner: 'Compartilhada com {count} usuários externos: {names}',
    sampleSharedBannerOne: 'Compartilhada com 1 usuário externo: {names}',
    sampleEventsTab: 'Exemplo: eventos',
    sampleEventsEmpty: 'Nenhum evento para este item.',
    sampleEventBy: '{event} por {user}',
  },
};
