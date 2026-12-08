import { describe, expect, it } from 'vitest';
import { sectionOf, setSection } from './index.ts';

const TEXT = ['# Title', '', '## First', '', 'one', '### Inner', 'two', '', '## Second', 'three'].join('\n');

describe('sectionOf and setSection isolation', () => {
  it('sectionOf gives the lines between the heading and the next level-two heading, a deeper heading kept', () => {
    const lines = sectionOf(TEXT, 'First');

    expect(lines).toEqual(['', 'one', '### Inner', 'two', '']);
  });

  it('sectionOf gives the last section up to the end', () => {
    const lines = sectionOf(TEXT, 'Second');

    expect(lines).toEqual(['three']);
  });

  it('sectionOf gives no lines for a missing heading', () => {
    const lines = sectionOf(TEXT, 'Third');

    expect(lines).toEqual([]);
  });

  it('setSection puts the body between blank lines under the heading and gives the lines it replaced', () => {
    const edit = setSection(TEXT, 'First', ['new', 'body']);

    expect(edit).toEqual({
      text: ['# Title', '', '## First', '', 'new', 'body', '', '## Second', 'three'].join('\n'),
      replaced: ['', 'one', '### Inner', 'two', ''],
    });
  });

  it('setSection leaves a text without the heading as it is', () => {
    const edit = setSection(TEXT, 'Third', ['new']);

    expect(edit).toEqual({ text: TEXT, replaced: [] });
  });

  it('setSection puts the body under each copy of a repeated heading and gives the old bodies of all copies', () => {
    const repeated = ['## First', 'one', '## Second', 'two', '## First', 'three'].join('\n');

    const edit = setSection(repeated, 'First', ['new']);

    expect(edit).toEqual({
      text: ['## First', '', 'new', '', '## Second', 'two', '## First', '', 'new', ''].join('\n'),
      replaced: ['one', 'three'],
    });
  });
});
