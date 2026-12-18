import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Checkbox } from 'react-aria-components';
import type { AppNode } from '../api/nodes';
import { getConfig } from '../config/config';
import { RowActions } from '../actions/ActionMenu';
import { formatDateTime } from '../format';
import { useLanguage, useT } from '../i18n';
import type { Messages } from '../i18n/en';
import { DescriptionTooltip } from './DescriptionTooltip';
import { CheckBox } from './DocumentTable';
import { FolderIcon } from './icons';
import { NodeIndicators } from './Indicator';
import { ruleState } from '../rules/rules';
import { columnsFor, formatValue, hasIndicators, localText } from './listings';
import { UserLink } from '../people/UserLink';

interface Cell {
  language: ReturnType<typeof useLanguage>['language'];
  selectedId: string | null;
}

/** The columns between the icon and the actions: one entry each. */
const COLUMNS: { id: string; header: keyof Messages; cell: (f: AppNode, c: Cell) => ReactNode }[] = [
  {
    id: 'name',
    header: 'colName',
    cell: (f, { selectedId }) => (
      <DescriptionTooltip description={f.description}>
        <Link className="folder-link" to={`/browse/${f.id}`} data-node-id={f.id} aria-current={f.id === selectedId || undefined}>
          <span className="doc-name-text">{f.name}</span>
          {f.title && <span className="doc-sub">{f.title}</span>}
        </Link>
      </DescriptionTooltip>
    ),
  },
  {
    id: 'modified',
    header: 'colModified',
    cell: (f, { language }) => (
      <span className="doc-stack">
        <span>{formatDateTime(f.modifiedAt, language)}</span>
        <span className="doc-sub"><UserLink id={f.modifiedById} name={f.modifiedBy} /></span>
      </span>
    ),
  },
];

/** The folders of the browse page as a table (the "list" folder view); looks as the document table. */
export function FolderTable({ folders, selectedId, checked, onCheck, inheritsRules }: {
  folders: AppNode[];
  /** The listed folders inherit an enabled rule (see `useSiblingsInheritRules`). */
  inheritsRules: boolean;
  /** The current item (`?sel=`). */
  selectedId: string | null;
  checked: Set<string>;
  onCheck: (id: string, on: boolean) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const { listings } = getConfig();
  const columns = columnsFor(listings.columns, 'list', folders);
  const indicatorCol = hasIndicators(listings.indicators, 'list', folders) || folders.some((f) => ruleState(f, inheritsRules));
  const words = { yes: t('formYes'), no: t('formNo') };
  return (
    <div className="table-wrap">
      <table className="doc-table folder-table" aria-label={t('foldersHeading')}>
        <thead>
          <tr>
            <th scope="col" className="check-col"><span className="visually-hidden">{t('colSelect')}</span></th>
            <th scope="col"><span className="visually-hidden">{t('colType')}</span></th>
            {indicatorCol && <th scope="col" className="indicator-col"><span className="visually-hidden">{t('colStatus')}</span></th>}
            {COLUMNS.map((c) => <th key={c.id} scope="col">{t(c.header)}</th>)}
            {columns.map((c) => <th key={c.property} scope="col">{localText(c.label, language, c.property)}</th>)}
            <th scope="col" className="actions-col"><span className="visually-hidden">{t('colActions')}</span></th>
          </tr>
        </thead>
        <tbody>
          {folders.map((f) => (
            <tr key={f.id} className="folder-row" data-current={f.id === selectedId || undefined} data-selected={checked.has(f.id) || undefined}>
              <td>
                <Checkbox className="check" aria-label={t('selectItem', { name: f.name })} isSelected={checked.has(f.id)} onChange={(on) => onCheck(f.id, on)}>
                  <CheckBox />
                </Checkbox>
              </td>
              <td><span className="folder-icon"><FolderIcon /></span></td>
              {indicatorCol && <td><NodeIndicators node={f} view="list" rules={ruleState(f, inheritsRules)} /></td>}
              {COLUMNS.map((c) => <td key={c.id}>{c.cell(f, { language, selectedId })}</td>)}
              {columns.map((c) => <td key={c.property}>{formatValue(c, f, language, words)}</td>)}
              <td><RowActions node={f} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
