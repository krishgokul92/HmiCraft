/**
 * What is dropped where nothing takes it (07 § 7.11): a browser would open the file in place of
 * the editor.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ignoreDrops } from '@hmicraft/player';

beforeAll(() => ignoreDrops(window));

const page = document.body.appendChild(document.createElement('div'));
page.innerHTML = '<p>Inspector</p><input /><div class="takes">Assets</div>';
const at = (selector: string) => page.querySelector(selector)!;
at('.takes').addEventListener('drop', (e) => e.preventDefault());

afterAll(() => page.remove());

/** Drops something with these types; true when the browser does what it does by itself. */
function drop(selector: string, ...types: string[]): { byItself: boolean; effect: string } {
  const dataTransfer = { types, dropEffect: 'copy' };
  const e = new Event('drop', { bubbles: true, cancelable: true });
  const byItself = at(selector).dispatchEvent(Object.assign(e, { dataTransfer }));
  return { byItself, effect: dataTransfer.dropEffect };
}

describe('07.11 a drop that nothing takes', () => {
  it('a file or a link does not replace the page', () => {
    expect(drop('p', 'Files')).toEqual({ byItself: false, effect: 'none' });
    expect(drop('p', 'text/uri-list', 'text/plain')).toEqual({ byItself: false, effect: 'none' });
    expect(drop('input', 'Files')).toEqual({ byItself: false, effect: 'none' });
  });

  it('text into a field, and what a panel takes, stay as they are', () => {
    expect(drop('input', 'text/plain')).toEqual({ byItself: true, effect: 'copy' });
    expect(drop('.takes', 'Files')).toEqual({ byItself: false, effect: 'copy' });
  });
});
