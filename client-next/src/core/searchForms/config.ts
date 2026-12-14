import type { ListingColumn } from '../config/config';
import type { LocalText } from '../forms/formsConfig';

/** How a filled field becomes an AFTS clause. */
export type SearchFormOp = 'contains' | 'range' | 'in';

/** Built-in widgets for the MVP search form. */
export type SearchFormWidget = 'text' | 'dateRange' | 'select';

/**
 * One choice of a `select` field. `value` is what the URL keeps (`sf.<field>=<value>`);
 * `terms` are the exact property values it matches (any of them), e.g. both Word mimetypes.
 */
export interface SearchFormOption {
  value: string;
  label: LocalText;
  terms: string[];
}

export interface SearchFormField {
  /** Stable id used in the URL (`sf.<id>`). */
  id: string;
  /** Prefixed property, e.g. `cm:name`. */
  property: string;
  op: SearchFormOp;
  widget: SearchFormWidget;
  label: LocalText;
  /** Choices of a `select` field (op `in`); a value not listed here is ignored. */
  options?: SearchFormOption[];
}

/**
 * A named search form. `appliesTo` restricts hits with TYPE (and later ASPECT) filters,
 * mirroring Properties groups that target types/aspects.
 */
export interface SearchFormProfile {
  id: string;
  title: LocalText;
  /** The form's name in the "Search for" picker of the advanced search. */
  label: LocalText;
  /** Text above the fields; default: the built-in text for its kind. */
  lead?: LocalText;
  /** What the form finds: the advanced search offers one form per kind and lists hits as that kind. */
  kind: 'documents' | 'folders';
  appliesTo: string[];
  fields: SearchFormField[];
  /**
   * The columns of the table view of this form's hits, as in `listings.columns` of app.config.json.
   * Absent: the `listings.columns` that apply to the hits.
   */
  columns?: ListingColumn[];
}

const mime = (value: string, label: LocalText, ...terms: string[]): SearchFormOption => ({ value, label, terms });

/** Common file formats for the mimetype field; each matches every mimetype the format is stored with. */
export const MIMETYPE_OPTIONS: SearchFormOption[] = [
  mime('pdf', { en: 'PDF', sv: 'PDF', 'pt-BR': 'PDF' }, 'application/pdf'),
  mime('word', { en: 'Word document', sv: 'Word-dokument', 'pt-BR': 'Documento do Word' },
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  mime('excel', { en: 'Excel spreadsheet', sv: 'Excel-kalkylblad', 'pt-BR': 'Planilha do Excel' },
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  mime('powerpoint', { en: 'PowerPoint presentation', sv: 'PowerPoint-presentation', 'pt-BR': 'Apresentação do PowerPoint' },
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'),
  mime('odt', { en: 'OpenDocument text', sv: 'OpenDocument-text', 'pt-BR': 'Texto OpenDocument' },
    'application/vnd.oasis.opendocument.text'),
  mime('ods', { en: 'OpenDocument spreadsheet', sv: 'OpenDocument-kalkylblad', 'pt-BR': 'Planilha OpenDocument' },
    'application/vnd.oasis.opendocument.spreadsheet'),
  mime('odp', { en: 'OpenDocument presentation', sv: 'OpenDocument-presentation', 'pt-BR': 'Apresentação OpenDocument' },
    'application/vnd.oasis.opendocument.presentation'),
  mime('text', { en: 'Plain text', sv: 'Oformaterad text', 'pt-BR': 'Texto simples' }, 'text/plain'),
  mime('csv', { en: 'CSV', sv: 'CSV', 'pt-BR': 'CSV' }, 'text/csv'),
  mime('html', { en: 'HTML', sv: 'HTML', 'pt-BR': 'HTML' }, 'text/html'),
  mime('xml', { en: 'XML', sv: 'XML', 'pt-BR': 'XML' }, 'text/xml', 'application/xml'),
  mime('jpeg', { en: 'JPEG image', sv: 'JPEG-bild', 'pt-BR': 'Imagem JPEG' }, 'image/jpeg'),
  mime('png', { en: 'PNG image', sv: 'PNG-bild', 'pt-BR': 'Imagem PNG' }, 'image/png'),
  mime('gif', { en: 'GIF image', sv: 'GIF-bild', 'pt-BR': 'Imagem GIF' }, 'image/gif'),
  mime('tiff', { en: 'TIFF image', sv: 'TIFF-bild', 'pt-BR': 'Imagem TIFF' }, 'image/tiff'),
  mime('email', { en: 'Email message', sv: 'E-postmeddelande', 'pt-BR': 'Mensagem de e-mail' },
    'message/rfc822', 'application/vnd.ms-outlook'),
  mime('zip', { en: 'ZIP archive', sv: 'ZIP-arkiv', 'pt-BR': 'Arquivo ZIP' }, 'application/zip'),
  mime('mp4', { en: 'MP4 video', sv: 'MP4-video', 'pt-BR': 'Vídeo MP4' }, 'video/mp4'),
  mime('mp3', { en: 'MP3 audio', sv: 'MP3-ljud', 'pt-BR': 'Áudio MP3' }, 'audio/mpeg'),
];

/** Fields both default forms share; switching between the forms keeps their values. */
const NAME_TITLE_DESCRIPTION: SearchFormField[] = [
  {
    id: 'name',
    property: 'cm:name',
    op: 'contains',
    widget: 'text',
    label: { en: 'Name', sv: 'Namn', 'pt-BR': 'Nome' },
  },
  {
    id: 'title',
    property: 'cm:title',
    op: 'contains',
    widget: 'text',
    label: { en: 'Title', sv: 'Titel', 'pt-BR': 'Título' },
  },
  {
    id: 'description',
    property: 'cm:description',
    op: 'contains',
    widget: 'text',
    label: { en: 'Description', sv: 'Beskrivning', 'pt-BR': 'Descrição' },
  },
];

/** Default advanced search shipped in core: locate `cm:content` by common metadata. */
export const DEFAULT_CONTENT_SEARCH_FORM: SearchFormProfile = {
  id: 'content',
  title: {
    en: 'Advanced search',
    sv: 'Avancerad sökning',
    'pt-BR': 'Busca avançada',
  },
  label: { en: 'Documents', sv: 'Dokument', 'pt-BR': 'Documentos' },
  kind: 'documents',
  appliesTo: ['cm:content'],
  fields: [
    ...NAME_TITLE_DESCRIPTION,
    {
      id: 'mimetype',
      property: 'cm:content.mimetype',
      op: 'in',
      widget: 'select',
      label: { en: 'File type', sv: 'Filtyp', 'pt-BR': 'Tipo de arquivo' },
      options: MIMETYPE_OPTIONS,
    },
    {
      id: 'created',
      property: 'cm:created',
      op: 'range',
      widget: 'dateRange',
      label: { en: 'Created', sv: 'Skapad', 'pt-BR': 'Criação' },
    },
    {
      id: 'modified',
      property: 'cm:modified',
      op: 'range',
      widget: 'dateRange',
      label: { en: 'Modified', sv: 'Ändrad', 'pt-BR': 'Modificação' },
    },
  ],
};

/** Default advanced search for folders: `cm:folder` by name, title and description. */
export const DEFAULT_FOLDER_SEARCH_FORM: SearchFormProfile = {
  id: 'folder',
  title: {
    en: 'Advanced search',
    sv: 'Avancerad sökning',
    'pt-BR': 'Busca avançada',
  },
  label: { en: 'Folders', sv: 'Mappar', 'pt-BR': 'Pastas' },
  kind: 'folders',
  appliesTo: ['cm:folder'],
  fields: [...NAME_TITLE_DESCRIPTION],
};

/** The forms core ships; `searchForms` in src/custom adds more after them (see registry.ts). */
export const CORE_SEARCH_FORMS: SearchFormProfile[] = [DEFAULT_CONTENT_SEARCH_FORM, DEFAULT_FOLDER_SEARCH_FORM];
