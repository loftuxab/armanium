import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, Input, Label, TextField } from 'react-aria-components';
import { DEFAULT_SEARCH, MAX_TEXT, type SearchParams } from '../api/search';
import { localText } from '../browse/listings';
import { useLanguage, useT } from '../i18n';
import { isoDay, searchUrl } from '../search/searchUrl';
import type { SearchEdit } from '../search/common';
import { compactFormValues, hasFormValues, type SearchFormValues } from './compile';
import { CORE_SEARCH_FORMS, DEFAULT_CONTENT_SEARCH_FORM, type SearchFormField, type SearchFormProfile } from './config';
import { getSearchForm, getSearchForms } from './registry';

function emptyValues(profile: SearchFormProfile): SearchFormValues {
  const values: SearchFormValues = {};
  for (const field of profile.fields) {
    values[field.id] = field.widget === 'dateRange' ? { from: null, to: null } : '';
  }
  return values;
}

function valuesFromParams(profile: SearchFormProfile, params: SearchParams): SearchFormValues {
  const base = emptyValues(profile);
  if (params.formId !== profile.id) return base;
  return { ...base, ...params.form };
}

/** The values another form keeps when the user switches to it: those of the fields both have. */
function carryValues(to: SearchFormProfile, values: SearchFormValues): SearchFormValues {
  const next = emptyValues(to);
  for (const field of to.fields) {
    if (values[field.id] !== undefined) next[field.id] = values[field.id];
  }
  return next;
}

// Core's forms only: a configured form has other fields than these texts describe.
const KIND_LEAD = { documents: 'advancedSearchLead', folders: 'advancedSearchLeadFolders' } as const;

/** The search with the form, its values and words (`q`): its kind of hits and its filters, the scope and facets kept. */
const withForm = (profile: SearchFormProfile, values: SearchFormValues, text: string): SearchEdit => (p) =>
  ({ ...p, text: text.trim(), type: profile.kind, formId: profile.id, form: compactFormValues(values) });

/** The search without its form: all types again, the words, scope and facets kept. */
export const withoutForm: SearchEdit = (p) => ({ ...p, type: DEFAULT_SEARCH.type, formId: null, form: {} });

function Chevron({ points }: { points: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

function TextFieldRow({
  field,
  value,
  onChange,
}: {
  field: SearchFormField;
  value: string;
  onChange: (v: string) => void;
}) {
  const { language } = useLanguage();
  const label = localText(field.label, language, field.property);
  return (
    <TextField className="field" value={value} onChange={onChange}>
      <Label>{label}</Label>
      <Input />
    </TextField>
  );
}

function SelectRow({
  field,
  value,
  onChange,
}: {
  field: SearchFormField;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const id = useId();
  const label = localText(field.label, language, field.property);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('advancedSearchAny')}</option>
        {field.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {localText(option.label, language, option.value)}
          </option>
        ))}
      </select>
    </div>
  );
}

function DateRangeRow({
  field,
  value,
  onChange,
}: {
  field: SearchFormField;
  value: { from: string | null; to: string | null };
  onChange: (v: { from: string | null; to: string | null }) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const fromId = useId();
  const toId = useId();
  const label = localText(field.label, language, field.property);
  return (
    <fieldset className="field-set advanced-search-range">
      <legend>{label}</legend>
      <div className="advanced-search-range-fields">
        <div className="field">
          <label htmlFor={fromId}>{t('advancedSearchFrom')}</label>
          <input
            id={fromId}
            type="date"
            value={value.from ?? ''}
            onChange={(e) => onChange({ ...value, from: isoDay(e.target.value || null) })}
          />
        </div>
        <div className="field">
          <label htmlFor={toId}>{t('advancedSearchTo')}</label>
          <input
            id={toId}
            type="date"
            value={value.to ?? ''}
            onChange={(e) => onChange({ ...value, to: isoDay(e.target.value || null) })}
          />
        </div>
      </div>
    </fieldset>
  );
}

/**
 * The advanced search form, a collapsible section at the top of the search page. A form search is a search
 * like any other (`form=` and `sf.<field>=` in the URL, see searchUrl.ts): the words, scope, facets, sort and
 * views of the page apply to it.
 */
export function SearchFormPanel({ params, update, onSearch, open, onOpenChange }: {
  params: SearchParams;
  update: (edit: SearchEdit) => void;
  /** Search in the form; the page may close the form for it. */
  onSearch: (edit: SearchEdit) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const forms = getSearchForms();
  const kindId = useId();
  // The form in the URL; without one, the form the user picked (documents at first).
  const [pickedId, setPickedId] = useState(params.formId ?? DEFAULT_CONTENT_SEARCH_FORM.id);
  const profile = (params.formId && getSearchForm(params.formId)) || getSearchForm(pickedId) || DEFAULT_CONTENT_SEARCH_FORM;
  const [values, setValues] = useState<SearchFormValues>(() => valuesFromParams(profile, params));
  // The words, the same `q` as the header's field.
  const [text, setText] = useState(params.text);
  const title = t('advancedSearchTitle');
  const bodyId = useId();

  // A new search in the URL (Back included) resets the form to it; picking another form does not.
  const formKey = searchUrl({ ...DEFAULT_SEARCH, text: params.text, formId: params.formId, form: params.form }).toString();
  useEffect(() => {
    if (params.formId) setPickedId(params.formId);
    setValues(valuesFromParams(profile, params));
    setText(params.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey]);

  // Hide and show swap the toggle button; focus stays on it.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (moveFocus.current) toggleRef.current?.focus();
    moveFocus.current = false;
  }, [open]);
  const setOpen = (next: boolean) => {
    moveFocus.current = true;
    onOpenChange(next);
  };

  const setField = (id: string, value: SearchFormValues[string]) => setValues((prev) => ({ ...prev, [id]: value }));

  // Another kind changes the form at once; a form search shown follows it, with the values the forms share.
  const switchForm = (id: string) => {
    const next = getSearchForm(id);
    if (!next || next === profile) return;
    const carried = carryValues(next, values);
    setPickedId(next.id);
    if (params.formId) update(withForm(next, carried, text));
    else setValues(carried);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(withForm(profile, values, text));
  };

  // The form's own fields; the words stay as the header shows them.
  const clear = () => {
    setValues(emptyValues(profile));
    setText(params.text);
    update(withoutForm);
  };

  if (!open) {
    return (
      <div className="advanced-search-rail">
        <Button ref={toggleRef} className="btn" aria-expanded={false} aria-controls={bodyId} onPress={() => setOpen(true)}>
          {t('advancedSearchLink')}
        </Button>
      </div>
    );
  }

  const textFields = profile.fields.filter((f) => f.widget === 'text' || f.widget === 'select');
  const rangeFields = profile.fields.filter((f) => f.widget === 'dateRange');
  return (
    <section className="advanced-search-panel" aria-labelledby={`${bodyId}-title`}>
      <div className="advanced-search-panel-header">
        <h2 id={`${bodyId}-title`}>{localText(profile.title, language, title)}</h2>
        <Button
          ref={toggleRef}
          className="icon-btn"
          aria-label={t('hidePanel', { name: title })}
          aria-expanded={true}
          aria-controls={bodyId}
          onPress={() => setOpen(false)}
        >
          <Chevron points="6 9 12 15 18 9" />
        </Button>
      </div>
      <div id={bodyId}>
        {/* A list, not tabs: an installation may add many forms. */}
        {forms.length > 1 && (
          <div className="field advanced-search-kind">
            <label htmlFor={kindId}>{t('advancedSearchKind')}</label>
            <select id={kindId} value={profile.id} onChange={(e) => switchForm(e.target.value)}>
              {forms.map((form) => (
                <option key={form.id} value={form.id}>{localText(form.label, language, form.id)}</option>
              ))}
            </select>
          </div>
        )}
        {(profile.lead || CORE_SEARCH_FORMS.includes(profile)) && (
          <p className="muted advanced-search-lead">
            {profile.lead ? localText(profile.lead, language) : t(KIND_LEAD[profile.kind])}
          </p>
        )}
        <form className="advanced-search-form prop-form" onSubmit={submit}>
          <div className="advanced-search-fields">
            <TextField className="field" value={text} onChange={setText}>
              <Label>{t('advancedSearchText')}</Label>
              <Input maxLength={MAX_TEXT} />
            </TextField>
            {textFields.map((field) => {
              const Row = field.widget === 'select' ? SelectRow : TextFieldRow;
              return (
                <Row
                  key={field.id}
                  field={field}
                  value={typeof values[field.id] === 'string' ? (values[field.id] as string) : ''}
                  onChange={(v) => setField(field.id, v)}
                />
              );
            })}
          </div>
          <div className="advanced-search-ranges">
            {rangeFields.map((field) => (
              <DateRangeRow
                key={field.id}
                field={field}
                value={(values[field.id] as { from: string | null; to: string | null }) ?? { from: null, to: null }}
                onChange={(v) => setField(field.id, v)}
              />
            ))}
          </div>
          <div className="advanced-search-actions">
            <Button type="submit" className="btn btn-primary" isDisabled={!text.trim() && !hasFormValues(values)}>
              {t('searchButton')}
            </Button>
            <Button type="button" className="btn" onPress={clear}>
              {t('advancedSearchClear')}
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
