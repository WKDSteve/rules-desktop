import { describe, expect, it } from 'vitest';
import { pageTitle } from './pageTitle';

describe('the title of the tab', () => {
  it('names the app and the folder of the vault', () => {
    expect(pageTitle('Rules', 'rules-vault')).toBe('Rules - rules-vault');
  });

  it('is the name of the app alone while no vault is known', () => {
    for (const none of [null, '', ' \u202e\n']) expect(pageTitle('Rules', none)).toBe('Rules');
  });

  it('leaves out what turns or breaks the line, and cuts a long name', () => {
    expect(pageTitle('Rules', 'a\u202eb\nc')).toBe('Rules - a b c');
    expect(pageTitle('Rules', 'x'.repeat(200))).toBe(`Rules - ${'x'.repeat(59)}…`);
  });
});
