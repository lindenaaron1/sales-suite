import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Value } from '../index';

const drawn = (text: string): string => renderToStaticMarkup(<Value text={text} />);

describe('a value in the history', () => {
  it('stands there as it is when it is short', () => {
    expect([drawn('Lead Status'), drawn('{!Record.Name}'), drawn('[Draft]')]).toEqual(['Lead Status', '{!Record.Name}', '[Draft]']);
  });
  it('is folded in when it is a whole part of a design, and easy to read when opened', () => {
    const html = drawn('{"identifier":"a","fields":["Name"]}');
    expect(html).toMatch(/^<details[^>]*><summary>Show details<\/summary><pre>/);
    expect(html).toContain('\n  &quot;identifier&quot;: &quot;a&quot;');
    expect(drawn('[{"name":"cut off by the ser')).toContain('<summary>Show details</summary>');
  });
  it('shows the beginning of a very long text', () => {
    expect(drawn('word '.repeat(100))).toContain('<summary>word word');
  });
});
