import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UserInText } from './UserLink';

const html = (text: (user: string) => string) => renderToStaticMarkup(createElement(UserInText, { text, id: 'ann', name: 'Ann Author' }));
const plain = (markup: string) => markup.replace(/<[^>]+>/g, '');

describe('UserInText', () => {
  it('puts the name as the button where the sentence has it', () => {
    const out = html((user) => `Changed by ${user} today`);
    expect(plain(out)).toBe('Changed by Ann Author today');
    expect(out.match(/<button/g)).toHaveLength(1);
  });

  it('a sentence with the name twice keeps all of it: the button at the first, the plain name at the second', () => {
    const out = html((user) => `${user} wrote it; ask ${user}.`);
    expect(plain(out)).toBe('Ann Author wrote it; ask Ann Author.');
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out.indexOf('<button')).toBe(0);
  });

  it('a sentence without the name is shown as it is, with no name added', () => {
    const out = html(() => 'Changed today');
    expect(out).toBe('Changed today');
  });
});
