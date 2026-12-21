import type { ReactNode } from 'react';
import type { AppNode } from '../api/nodes';
import { getConfig, type IndicatorIcon, type IndicatorValue, type IndicatorView, type ListingView } from '../config/config';
import { useLanguage, useT } from '../i18n';
import type { Messages } from '../i18n/en';
import type { RuleState } from '../rules/rules';
import { CheckIcon, ClockIcon, CrossIcon, DotIcon, FlagIcon, InfoIcon, LockIcon, RuleIcon, StarIcon, WarningIcon } from './icons';
import { indicatorsFor, localText, propertyLines } from './listings';

const ICONS: Record<IndicatorIcon, () => ReactNode> = {
  check: CheckIcon, cross: CrossIcon, clock: ClockIcon, warning: WarningIcon, info: InfoIcon,
  star: () => <StarIcon filled />, flag: FlagIcon, lock: LockIcon, dot: DotIcon,
};

/** An icon in the tone's colour with the label as its text, or the label as a chip; the shape or the text carries the meaning. */
export function Indicator({ value }: { value: IndicatorValue }) {
  const { language } = useLanguage();
  const label = localText(value.label, language);
  // The title shows the whole label when the chip is cut to fit.
  if (!value.icon) return <span className={`indicator-chip tone-${value.tone}`} title={label}>{label}</span>;
  return (
    <span className={`indicator tone-${value.tone}`} title={label}>
      {ICONS[value.icon]()}
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

const RULE_LABEL: Record<RuleState, keyof Messages> = { own: 'ruleIndicatorOwn', inherited: 'ruleIndicatorInherited', both: 'ruleIndicatorBoth' };

/** A folder's rules: an icon with the state as its text and tooltip. */
function RuleIndicator({ state }: { state: RuleState }) {
  const t = useT();
  const label = t(RULE_LABEL[state]);
  return (
    <span className="indicator tone-neutral" title={label}>
      <RuleIcon own={state !== 'inherited'} inherited={state !== 'own'} />
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/** The configured status indicators of a node in a view, and a folder's `rules`, side by side; nothing when it has none. */
export function NodeIndicators({ node, view, rules = null }: { node: AppNode; view: IndicatorView; rules?: RuleState | null }) {
  const found = indicatorsFor(getConfig().listings.indicators, view, node);
  if (found.length === 0 && !rules) return null;
  return (
    <span className="indicators">
      {rules && <RuleIndicator state={rules} />}
      {/* Config order; stateless, so the index is key enough. */}
      {found.map((value, i) => <Indicator key={i} value={value} />)}
    </span>
  );
}

/** The configured property columns of a view as "Label: value" lines, for the cards and the compact list. */
export function PropertyLines({ node, view }: { node: AppNode; view: ListingView }) {
  const t = useT();
  const { language } = useLanguage();
  return propertyLines(getConfig().listings.columns, view, node, language, { yes: t('formYes'), no: t('formNo') })
    .map((l) => <span key={l.property} className="doc-sub">{l.label}: {l.value}</span>);
}
