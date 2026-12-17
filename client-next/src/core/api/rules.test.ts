import { afterEach, describe, expect, it, vi } from 'vitest';
import { onUnauthorized } from './client';
import {
  createRule, deleteRule, getInheritedRules, getRuleConstraints, getRuleDefinitions, getRuleDetail, getRuleSet, isRulePermissionError,
  parseConstraints, parseDefinitions, parseRuleDetail, parseRuleSet, updateRule, writableRule,
} from './rules';

// Shapes as ACS Community 26.1 answers the rule web scripts; ids and names invented.
const summary = (id: string, owner: string, disabled = false) => ({
  id, title: `Rule ${id}`, description: 'd', ruleType: ['inbound'], disabled,
  owningNode: { nodeRef: `workspace://SpacesStore/${owner}`, name: `Folder ${owner}` },
  url: `/api/node/workspace/SpacesStore/${owner}/ruleset/rules/${id}`,
});
const parsed = (id: string, owner: string, disabled = false) => ({
  id, title: `Rule ${id}`, description: 'd', ruleType: ['inbound'], disabled, owner: { id: owner, name: `Folder ${owner}` },
});

describe('parseRuleSet', () => {
  it('reads own and inherited rules and a link; keys left out are empty, not errors', () => {
    expect(parseRuleSet({ data: { url: '/api/node/workspace/SpacesStore/f1/ruleset' } })).toEqual({ rules: [], inherited: [], linkedTo: null });
    expect(parseRuleSet({ data: { rules: [summary('r1', 'f1')], inheritedRules: [summary('r2', 'top', true)], url: 'x' } })).toEqual({
      rules: [parsed('r1', 'f1')], inherited: [parsed('r2', 'top', true)], linkedTo: null,
    });
  });

  it('takes the linked folder from `linkedToRuleSet`; its rules are listed as the folder\'s', () => {
    const set = parseRuleSet({ data: { rules: [summary('r1', 'other')], linkedToRuleSet: '/api/node/workspace/SpacesStore/other/ruleset', url: 'x' } });
    expect(set).toEqual({ rules: [parsed('r1', 'other')], inherited: [], linkedTo: 'other' });
  });

  it('survives an answer of an unexpected shape', () => {
    expect(parseRuleSet(null)).toEqual({ rules: [], inherited: [], linkedTo: null });
    expect(parseRuleSet({ data: { rules: 'no', inheritedRules: [{}] } }).inherited).toEqual([
      { id: '', title: '', description: '', ruleType: [], disabled: false, owner: { id: '', name: '' } },
    ]);
  });
});

describe('parseRuleDetail', () => {
  const detail = {
    ...summary('r1', 'f1'), ruleType: ['update', 'outbound'], applyToChildren: true, executeAsynchronously: false,
    action: {
      actionDefinitionName: 'composite-action',
      conditions: [{ id: 'c1', conditionDefinitionName: 'compare-mime-type', invertCondition: true, parameterValues: { value: 'application/pdf' } }],
      actions: [{ id: 'a1', actionDefinitionName: 'add-features', parameterValues: { 'aspect-name': 'cm:versionable', actionContext: 'rule' } }],
    },
  };
  const expected = {
    ...parsed('r1', 'f1'), ruleType: ['update', 'outbound'], applyToChildren: true, runInBackground: false,
    conditions: [{ name: 'compare-mime-type', inverted: true, params: { value: 'application/pdf' } }],
    actions: [{ name: 'add-features', inverted: false, params: { 'aspect-name': 'cm:versionable', actionContext: 'rule' } }],
    raw: detail,
  };

  it('reads the unwrapped answer the repository gives for one rule, and a wrapped one alike', () => {
    expect(parseRuleDetail(detail)).toEqual(expected);
    expect(parseRuleDetail({ data: detail })).toEqual(expected);
  });

  it('a step without parameters has none; a rule without an action has no steps', () => {
    const bare = parseRuleDetail({ ...summary('r2', 'f1'), action: { conditions: [{ conditionDefinitionName: 'no-condition', invertCondition: false }] } });
    expect(bare.conditions).toEqual([{ name: 'no-condition', inverted: false, params: {} }]);
    expect(bare.actions).toEqual([]);
    expect(parseRuleDetail(summary('r3', 'f1'))).toMatchObject({ conditions: [], actions: [], applyToChildren: false, runInBackground: false });
  });
});

describe('parseDefinitions', () => {
  it('maps definitions by name; a null or missing label is null', () => {
    const defs = parseDefinitions({ data: [
      { name: 'add-features', displayLabel: 'Add aspect', parameterDefinitions: [{ name: 'aspect-name', displayLabel: 'Aspect', type: 'd:qname', constraint: 'ac-aspects', isMultiValued: false, isMandatory: true }] },
      { name: 'plugin-action', displayLabel: null, parameterDefinitions: [] },
      { name: 'bare' },
    ] });
    expect(defs.get('add-features')).toEqual({
      name: 'add-features', label: 'Add aspect',
      params: [{ name: 'aspect-name', label: 'Aspect', type: 'd:qname', multiValued: false, mandatory: true, constraint: 'ac-aspects' }],
    });
    expect(defs.get('plugin-action')?.label).toBeNull();
    expect(defs.get('bare')).toEqual({ name: 'bare', label: null, params: [] });
  });
});

describe('parseConstraints', () => {
  it('maps the value lists by name; a missing label is the value, an entry without a value is dropped', () => {
    const constraints = parseConstraints({ data: [
      { name: 'ac-aspects', values: [{ value: 'cm:versionable', displayLabel: 'Versionable' }, { value: 'my:bare', displayLabel: null }, { displayLabel: 'nothing' }] },
      { name: 'ac-empty' },
    ] });
    expect(constraints.get('ac-aspects')).toEqual([{ value: 'cm:versionable', label: 'Versionable' }, { value: 'my:bare', label: 'my:bare' }]);
    expect(constraints.get('ac-empty')).toEqual([]);
  });
});

describe('writableRule', () => {
  it('drops actionContext from every action, condition and the compensating action; everything else stays', () => {
    const body = {
      id: 'r1', title: 'T', extra: { kept: true },
      action: {
        id: 'ca', actionDefinitionName: 'composite-action',
        conditions: [{ id: 'c1', conditionDefinitionName: 'no-condition', invertCondition: false }, { id: 'c2', conditionDefinitionName: 'has-aspect', parameterValues: { aspect: 'cm:titled', actionContext: 'rule' } }],
        actions: [{ id: 'a1', actionDefinitionName: 'copy', parameterValues: { 'destination-folder': 'workspace://SpacesStore/f2', actionContext: 'rule', hidden: 1 }, url: 'u' }],
        compensatingAction: { actionDefinitionName: 'script', parameterValues: { 'script-ref': 's', actionContext: 'rule' } },
      },
    };
    expect(writableRule(body)).toEqual({
      ...body,
      action: {
        ...body.action,
        conditions: [body.action.conditions[0], { ...body.action.conditions[1], parameterValues: { aspect: 'cm:titled' } }],
        actions: [{ ...body.action.actions[0], parameterValues: { 'destination-folder': 'workspace://SpacesStore/f2', hidden: 1 } }],
        compensatingAction: { actionDefinitionName: 'script', parameterValues: { 'script-ref': 's' } },
      },
    });
    expect(writableRule({ title: 'no action' })).toEqual({ title: 'no action' });
  });
});

describe('isRulePermissionError', () => {
  it('is the repository\'s 500 "Insufficient permissions" (or a 403), nothing else', () => {
    const failed = (status: number, body: string) => Object.assign(new Error(body), { status });
    expect(isRulePermissionError(failed(500, '{"status":{"code":500},"message":"00110012 Insufficient permissions to save a rule."}'))).toBe(true);
    expect(isRulePermissionError(failed(403, ''))).toBe(true);
    expect(isRulePermissionError(failed(500, '{"message":"Something else"}'))).toBe(false);
    expect(isRulePermissionError(new TypeError('Failed to fetch'))).toBe(false);
  });
});

describe('requests', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('asks the web scripts with the ticket in the header and the UI language', async () => {
    const fetchMock = answer({ data: { url: 'x' } });
    vi.stubGlobal('fetch', fetchMock);
    await getRuleSet('f 1');
    const [url, init] = (fetchMock.mock.calls as unknown as [string, RequestInit][])[0];
    expect(url).toBe('/repository/s/api/node/workspace/SpacesStore/f%201/ruleset');
    expect(Object.keys(init.headers as object)).toEqual(expect.arrayContaining(['Authorization', 'Accept-Language']));
  });

  it('reads inherited rules, a rule and both definition lists from their addresses', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.endsWith('/inheritedrules') ? { data: [summary('r1', 'top')] } : url.includes('/rules/') ? summary('r2', 'f1') : { data: [] })));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getInheritedRules('f1')).toEqual([parsed('r1', 'top')]);
    expect((await getRuleDetail('f1', 'r2')).id).toBe('r2');
    await getRuleDefinitions();
    expect((fetchMock.mock.calls as unknown as [string][]).map(([u]) => u)).toEqual([
      '/repository/s/api/node/workspace/SpacesStore/f1/ruleset/inheritedrules',
      '/repository/s/api/node/workspace/SpacesStore/f1/ruleset/rules/r2',
      '/repository/s/api/actiondefinitions',
      '/repository/s/api/actionconditiondefinitions',
    ]);
  });

  it('writes: POST answers the new id in data, PUT the rule unwrapped, DELETE success; JSON bodies', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      new Response(JSON.stringify(init.method === 'POST' ? { data: { id: 'new', title: 'T' } } : init.method === 'PUT' ? summary('r1', 'f1') : { success: true })));
    vi.stubGlobal('fetch', fetchMock);
    expect(await createRule('f1', { title: 'T' })).toBe('new');
    const withContext = { title: 'U', action: { actions: [{ actionDefinitionName: 'copy', parameterValues: { actionContext: 'rule', x: 1 } }] } };
    expect((await updateRule('f1', 'r1', withContext)).id).toBe('r1');
    await deleteRule('f1', 'r1');
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([u, i]) => `${i.method} ${u}`)).toEqual([
      'POST /repository/s/api/node/workspace/SpacesStore/f1/ruleset/rules',
      'PUT /repository/s/api/node/workspace/SpacesStore/f1/ruleset/rules/r1',
      'DELETE /repository/s/api/node/workspace/SpacesStore/f1/ruleset/rules/r1',
    ]);
    expect(calls[0][1].body).toBe('{"title":"T"}');
    // Every write goes without actionContext.
    expect(JSON.parse(calls[1][1].body as string).action.actions[0].parameterValues).toEqual({ x: 1 });
    expect((calls[0][1].headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(calls[2][1].body).toBeUndefined();
  });

  it('reads the constraints', async () => {
    const fetchMock = answer({ data: [{ name: 'ac-aspects', values: [{ value: 'cm:titled', displayLabel: 'Titled' }] }] });
    vi.stubGlobal('fetch', fetchMock);
    expect((await getRuleConstraints()).get('ac-aspects')).toEqual([{ value: 'cm:titled', label: 'Titled' }]);
    expect((fetchMock.mock.calls as unknown as [string][])[0][0]).toBe('/repository/s/api/actionConstraints');
  });

  it('a refusal throws with its status; a 401 ends the session', async () => {
    const ended = vi.fn();
    onUnauthorized(ended);
    vi.stubGlobal('fetch', answer({ status: { code: 404 }, message: 'gone' }, 404));
    await expect(getRuleSet('f1')).rejects.toMatchObject({ status: 404 });
    expect(ended).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', answer({}, 401));
    await expect(getRuleSet('f1')).rejects.toMatchObject({ status: 401 });
    expect(ended).toHaveBeenCalledOnce();
  });
});
