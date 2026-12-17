import { REPOSITORY } from './repository';
import { apiLanguage, ticketFetch } from './client';

// Folder rules through the repository's web scripts: Community has no v1 `rule-sets` endpoint (404). Checked on ACS
// Community 26.1: answers are JSON wrapped in `data`, except a single rule; a key with nothing in it is left out.

const NODE = `${REPOSITORY}/s/api/node/workspace/SpacesStore`;

/** A folder with rules of its own, or linked to another folder's rules. */
export const RULES_ASPECT = 'rule:rules';
/** A folder that inherits no rules (nor do its subfolders through it). */
export const IGNORE_INHERITED_ASPECT = 'rule:ignoreInheritedRules';

/** `inbound`: items are created or enter the folder; `update`: items are updated; `outbound`: items are deleted or leave. */
export type RuleType = 'inbound' | 'update' | 'outbound';

export interface RuleSummary {
  id: string;
  title: string;
  description: string;
  ruleType: string[];
  disabled: boolean;
  /** The folder the rule is set on (another folder for an inherited or linked rule). */
  owner: { id: string; name: string };
}

export interface RuleSet {
  /** The folder's own rules, or those of the folder it is linked to. */
  rules: RuleSummary[];
  inherited: RuleSummary[];
  /** The id of the folder whose rules this folder uses; null when it has its own. */
  linkedTo: string | null;
}

/** A condition (`inverted`: it must not hold) or an action of a rule, by its definition's name. */
export interface RuleStep {
  name: string;
  inverted: boolean;
  params: Record<string, unknown>;
}

export interface RuleDetail extends RuleSummary {
  applyToChildren: boolean;
  runInBackground: boolean;
  conditions: RuleStep[];
  actions: RuleStep[];
  /** The rule as the repository answered it: an edit starts from it and sends back what it does not change. */
  raw: Record<string, unknown>;
}

export interface ParamDefinition {
  name: string;
  label: string | null;
  /** `d:text`, `d:boolean`, `d:qname`, `d:noderef`, `d:any`, … */
  type: string;
  multiValued: boolean;
  mandatory: boolean;
  /** The name of the list its values come from (`ac-aspects`, …; see `getRuleConstraints`). */
  constraint: string | null;
}

/** An action or condition definition; labels follow Accept-Language and may be missing. */
export interface StepDefinition {
  name: string;
  label: string | null;
  params: ParamDefinition[];
}

/** The values a parameter may take, by constraint name. */
export type RuleConstraints = Map<string, { value: string; label: string }[]>;

export interface RuleDefinitions {
  actions: Map<string, StepDefinition>;
  conditions: Map<string, StepDefinition>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const label = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
/** The answer inside `data`, or the answer itself (a single rule is not wrapped). */
const unwrap = (answer: unknown): unknown => ('data' in obj(answer) ? obj(answer).data : answer);
/** The node id at the end of a nodeRef or of a rule-set path (`/api/node/workspace/SpacesStore/<id>/ruleset`). */
const idIn = (ref: string) => ref.replace(/\/ruleset$/, '').split('/').pop() ?? '';

export function parseRuleSummary(raw: unknown): RuleSummary {
  const r = obj(raw);
  const owner = obj(r.owningNode);
  return {
    id: text(r.id),
    title: text(r.title),
    description: text(r.description),
    ruleType: list(r.ruleType).filter((x): x is string => typeof x === 'string'),
    disabled: r.disabled === true,
    owner: { id: idIn(text(owner.nodeRef)), name: text(owner.name) },
  };
}

export function parseRuleSet(answer: unknown): RuleSet {
  const d = obj(unwrap(answer));
  return {
    rules: list(d.rules).map(parseRuleSummary),
    inherited: list(d.inheritedRules).map(parseRuleSummary),
    linkedTo: typeof d.linkedToRuleSet === 'string' && d.linkedToRuleSet ? idIn(d.linkedToRuleSet) : null,
  };
}

const parseStep = (raw: unknown, nameKey: string): RuleStep => {
  const s = obj(raw);
  return { name: text(s[nameKey]), inverted: s.invertCondition === true, params: obj(s.parameterValues) };
};

export function parseRuleDetail(answer: unknown): RuleDetail {
  const r = obj(unwrap(answer));
  const action = obj(r.action);
  return {
    ...parseRuleSummary(r),
    applyToChildren: r.applyToChildren === true,
    runInBackground: r.executeAsynchronously === true,
    conditions: list(action.conditions).map((c) => parseStep(c, 'conditionDefinitionName')),
    actions: list(action.actions).map((a) => parseStep(a, 'actionDefinitionName')),
    raw: r,
  };
}

export function parseDefinitions(answer: unknown): Map<string, StepDefinition> {
  return new Map(list(unwrap(answer)).map((raw) => {
    const d = obj(raw);
    const params = list(d.parameterDefinitions).map((raw): ParamDefinition => {
      const p = obj(raw);
      return {
        name: text(p.name), label: label(p.displayLabel), type: text(p.type), multiValued: p.isMultiValued === true,
        mandatory: p.isMandatory === true, constraint: label(p.constraint),
      };
    });
    return [text(d.name), { name: text(d.name), label: label(d.displayLabel), params }];
  }));
}

export function parseConstraints(answer: unknown): RuleConstraints {
  return new Map(list(unwrap(answer)).map((raw) => {
    const c = obj(raw);
    const values = list(c.values).map((v) => ({ value: text(obj(v).value), label: label(obj(v).displayLabel) ?? text(obj(v).value) }));
    return [text(c.name), values.filter((v) => v.value)];
  }));
}

/** Errors as `ticketFetch` throws them (a 401 ends the session); labels come in the UI language. */
const send = async (url: string, method = 'GET', body?: unknown): Promise<unknown> => {
  const headers: Record<string, string> = { 'Accept-Language': apiLanguage(), ...(body !== undefined && { 'Content-Type': 'application/json' }) };
  const answer = await (await ticketFetch(url, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) })).text();
  return answer ? JSON.parse(answer) : null;
};
const get = (url: string) => send(url);

/**
 * A write refused because the user may not change the folder's rules: the repository answers 500 with "Insufficient
 * permissions to save a rule." (ACS Community 26.1), not 403.
 */
export function isRulePermissionError(error: unknown): boolean {
  const { status, message } = (error ?? {}) as { status?: number; message?: string };
  return status === 403 || (status === 500 && /Insufficient permissions/i.test(message ?? ''));
}

const ruleSet = (folderId: string) => `${NODE}/${encodeURIComponent(folderId)}/ruleset`;

/** The folder's own (or linked) rules and what it inherits; readers may ask too. 404 when the folder is gone. */
export const getRuleSet = async (folderId: string) => parseRuleSet(await get(ruleSet(folderId)));

/** What the folder inherits, disabled rules included. */
export const getInheritedRules = async (folderId: string) =>
  list(unwrap(await get(`${ruleSet(folderId)}/inheritedrules`))).map(parseRuleSummary);

/** One rule with its conditions and actions, read from the folder it is set on. */
export const getRuleDetail = async (folderId: string, ruleId: string) =>
  parseRuleDetail(await get(`${ruleSet(folderId)}/rules/${encodeURIComponent(ruleId)}`));

/** The lists of values parameters take (`ac-aspects`, `ac-properties`, …). */
export const getRuleConstraints = async () => parseConstraints(await get(`${REPOSITORY}/s/api/actionConstraints`));

/**
 * The body as the repository takes it: without the `actionContext` parameter it adds to every rule action on read (and
 * puts back itself). Sent back, it is refused with a 500 by actions such as `copy` ("Invalid parameter actionContext",
 * ACS Community 26.1). Everything else goes as given.
 */
export function writableRule(body: Record<string, unknown>): Record<string, unknown> {
  const step = (raw: unknown) => {
    const s = obj(raw);
    if (!('parameterValues' in s)) return raw;
    const { actionContext: _, ...params } = obj(s.parameterValues);
    return { ...s, parameterValues: params };
  };
  if (!('action' in body)) return body;
  const action = obj(body.action);
  return {
    ...body,
    action: {
      ...action,
      ...('conditions' in action && { conditions: list(action.conditions).map(step) }),
      ...('actions' in action && { actions: list(action.actions).map(step) }),
      ...('compensatingAction' in action && action.compensatingAction !== null && { compensatingAction: step(action.compensatingAction) }),
    },
  };
}

/** Creates a rule on the folder (the body as `ruleBody` builds it); resolves to the new rule's id. */
export async function createRule(folderId: string, body: Record<string, unknown>): Promise<string> {
  return text(obj(unwrap(await send(`${ruleSet(folderId)}/rules`, 'POST', writableRule(body)))).id);
}

/** Replaces a rule: the body is the whole rule, as read, with the changes. */
export const updateRule = async (folderId: string, ruleId: string, body: Record<string, unknown>) =>
  parseRuleDetail(await send(`${ruleSet(folderId)}/rules/${encodeURIComponent(ruleId)}`, 'PUT', writableRule(body)));

export const deleteRule = async (folderId: string, ruleId: string): Promise<void> => {
  await send(`${ruleSet(folderId)}/rules/${encodeURIComponent(ruleId)}`, 'DELETE');
};

export async function getRuleDefinitions(): Promise<RuleDefinitions> {
  const [actions, conditions] = await Promise.all([get(`${REPOSITORY}/s/api/actiondefinitions`), get(`${REPOSITORY}/s/api/actionconditiondefinitions`)]);
  return { actions: parseDefinitions(actions), conditions: parseDefinitions(conditions) };
}
