import { describe, expect, it } from 'vitest';
import { personName, personNodeQuery, pickSearchRequest, pickTypeQuery, pickWhere } from './associations';

describe('what the picker offers for a target class', () => {
  it('lists documents, folders, both, or nodes of the class with its subtypes', () => {
    expect(['cm:content', 'cm:folder', 'cm:cmobject', 'sys:base', 'acme:case'].map(pickWhere)).toEqual([
      '(isFile=true)', '(isFolder=true)', undefined, undefined, "(nodeType='acme:case INCLUDESUBTYPES')",
    ]);
    expect(['cm:content', 'cm:folder', 'sys:base', 'acme:case'].map(pickTypeQuery)).toEqual([
      'TYPE:"cm:content"', 'TYPE:"cm:folder"', 'TYPE:"cm:content" OR TYPE:"cm:folder"', 'TYPE:"acme:case"',
    ]);
  });

  it('searches the words in the sites and the given roots, only nodes of the class', () => {
    expect(pickSearchRequest('  ', 'cm:content', [], 0)).toBeNull();
    const request = pickSearchRequest('budget', 'cm:content', ['root-1'], 25)!;
    expect(request.paging).toEqual({ skipCount: 25, maxItems: 25 });
    expect(request.query.query).toContain('cm:name:"budget"');
    expect(request.filterQueries?.map((f) => f.query).slice(0, 2)).toEqual([
      'PATH:"/app:company_home/st:sites/*/cm:documentLibrary//*" OR ANCESTOR:"workspace://SpacesStore/root-1"',
      'TYPE:"cm:content"',
    ]);
  });
});

describe('person nodes', () => {
  it('finds the node by the exact user id, escaped', () => {
    expect(personNodeQuery('ann')).toBe('TYPE:"cm:person" AND =cm:userName:"ann"');
    expect(personNodeQuery('a"b\\c')).toBe('TYPE:"cm:person" AND =cm:userName:"a\\"b\\\\c"');
  });

  it('names a person by first and last name, else the user id', () => {
    expect(personName({ properties: { 'cm:userName': 'ann', 'cm:firstName': 'Ann', 'cm:lastName': 'Author' } })).toEqual({ id: 'ann', name: 'Ann Author' });
    expect(personName({ properties: { 'cm:userName': 'svc' } })).toEqual({ id: 'svc', name: 'svc' });
  });
});
