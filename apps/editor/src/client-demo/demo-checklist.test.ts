/** 07 § 7.25: the client marks the use cases, and the file that comes back. */
import {
  DemoPanel,
  readResult,
  resultFileName,
  resultPage,
  type DemoHost,
  type DemoList,
  type DemoResult,
} from '@hmicraft/player';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => vi.useRealTimers());
// jsdom has no layout.
Element.prototype.scrollIntoView ??= () => undefined;

const PICTURE = 'data:image/jpeg;base64,AAAA';
const caseOf = (id: string, name: string) =>
  ({
    kind: 'case',
    id,
    name,
    steps: [{ do: 'set', path: 'data.car.fuel', value: id.length }],
  }) as const;
const LIST: DemoList = {
  title: 'Cluster',
  client: 'Northfield',
  checklist: { project: 'prj_a', made: '2027-01-02T10:00:00.000Z' },
  groups: [
    {
      name: 'Use cases',
      controls: [
        caseOf('low', 'Fuel: low'),
        caseOf('drive', 'Drive off'),
        { kind: 'key', name: 'Next', key: 'ArrowRight' },
      ],
    },
  ],
};

function setup(list = LIST, room = Infinity) {
  const browser = { text: null as string | null };
  const files: { name: string; text: string }[] = [];
  const pictures: ((src: string | null) => void)[] = [];
  const nothing = (): void => {};
  const host: DemoHost = {
    write: nothing,
    hold: nothing,
    look: nothing,
    show: nothing,
    key: nothing,
    restart: nothing,
    picture: () => new Promise((done) => pictures.push(done)),
    saveFile: (name, text) => files.push({ name, text }),
    keep: {
      read: () => browser.text,
      write: (text) => {
        if (text.length > room) return false;
        browser.text = text;
        return true;
      },
    },
  };
  const open = () => {
    const panel = new DemoPanel(list, host);
    const all = <T extends Element>(what: string) => [
      ...panel.element.shadowRoot!.querySelectorAll<T>(what),
    ];
    const find = (name: string) =>
      all<HTMLElement>('button, input, textarea').find(
        (e) =>
          (e.getAttribute('aria-label') ?? e.textContent) === name &&
          e.closest('[hidden]') === null,
      );
    return {
      panel,
      all,
      find,
      press: (name: string) => find(name)!.click(),
      type: (name: string, text: string) => {
        const field = find(name) as HTMLTextAreaElement;
        field.value = text;
        field.dispatchEvent(new Event('input'));
      },
      sum: () => all('.sum span')[0]?.textContent,
    };
  };
  return { open, files, pictures, browser };
}

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1000);
};

describe('07.25 the checklist in the demo', () => {
  it('marks a use case with a comment and a picture, and saves one file', async () => {
    const s = setup();
    const t = s.open();
    expect(t.sum()).toBe('Mark each use case: is it OK?');
    t.press('Fuel: low: Not OK');
    expect(t.find('Fuel: low: Not OK')!.getAttribute('aria-pressed')).toBe('true');
    s.pictures[0]!(PICTURE);
    await settle();
    expect(t.all<HTMLImageElement>('.comment img')[0]?.src).toBe(PICTURE);
    t.type('Comment on Fuel: low', 'The number should be red, too.');
    t.press('Done');
    expect(t.sum()).toBe('1 of 2 checked, 1 not OK');
    t.press('Your result');
    // The buttons make room for the result.
    expect(t.find('Next')).toBeUndefined();
    t.type('Anything else?', 'Good work');
    const name = t.all<HTMLInputElement>('input[type=text]')[0]!;
    name.value = ' Anna ';
    name.dispatchEvent(new Event('input'));
    t.press('Save result');
    expect(s.files[0]?.name).toMatch(/^cluster-result-\d{4}-\d\d-\d\d-\d{6}\.html$/);
    const read = readResult(s.files[0]!.text)!;
    expect(read.result).toMatchObject({
      demo: {
        project: 'prj_a',
        title: 'Cluster',
        client: 'Northfield',
        made: '2027-01-02T10:00:00.000Z',
      },
      by: 'Anna',
      comment: 'Good work',
      cases: [
        {
          id: 'low',
          name: 'Fuel: low',
          mark: 'notOk',
          comment: 'The number should be red, too.',
        },
        { id: 'drive', name: 'Drive off', mark: null },
      ],
    });
    expect([...read.pictures]).toEqual([['low', PICTURE]]);
  });

  it('another mark keeps the comment; the same one again only opens it', async () => {
    const s = setup();
    const t = s.open();
    t.press('Fuel: low: Not OK');
    t.type('Comment on Fuel: low', 'Hm');
    // The first picture comes late: it is not of this mark any more.
    t.press('Fuel: low: OK');
    s.pictures[0]!(PICTURE);
    await settle();
    expect(t.all('.comment img')).toHaveLength(0);
    t.press('Done');
    t.press('Fuel: low: OK');
    expect((t.find('Comment on Fuel: low') as HTMLTextAreaElement).value).toBe('Hm');
    // It has no picture yet: another one is taken, and the next time none.
    expect(s.pictures).toHaveLength(3);
    s.pictures[2]!(PICTURE);
    await settle();
    t.press('Done');
    t.press('Fuel: low: OK');
    expect(s.pictures).toHaveLength(3);
  });

  it('a mark that was removed comes back, but not with the second click of a double click', async () => {
    const s = setup();
    const t = s.open();
    t.press('Fuel: low: Not OK');
    t.type('Comment on Fuel: low', 'Hm');
    await settle();
    t.press('Remove the mark of Fuel: low');
    expect(t.sum()).toBe('Mark each use case: is it OK?');
    t.press('Bring the mark back');
    expect(t.sum()).toBe('Mark each use case: is it OK?');
    await settle();
    t.press('Bring the mark back');
    expect(t.sum()).toBe('1 of 2 checked, 1 not OK');
    await settle();
    const again = s.open();
    again.press('Fuel: low: Not OK');
    expect((again.find('Comment on Fuel: low') as HTMLTextAreaElement).value).toBe('Hm');
  });

  it('another file each time it is saved, and the page names the last one', async () => {
    const s = setup();
    const t = s.open();
    t.press('Fuel: low: OK');
    t.press('Done');
    t.press('Your result');
    t.press('Save result');
    await settle();
    t.type('Anything else?', 'More');
    t.press('Save result');
    const [first, second] = s.files.map((f) => f.name);
    expect(second).not.toBe(first);
    expect(t.all('.sheet .saved')[0]?.textContent).toContain(second);
  });

  it('two tabs with the same demo keep what was said in both', async () => {
    const s = setup();
    const [a, b] = [s.open(), s.open()];
    b.press('Fuel: low: Not OK');
    b.type('Comment on Fuel: low', 'Red');
    s.pictures[0]!(PICTURE);
    await settle();
    a.press('Drive off: OK');
    a.press('Done');
    await settle();
    expect(a.sum()).toBe('All 2 checked, 1 not OK');
    b.press('Done');
    b.panel.checklist!.sync();
    expect(b.sum()).toBe('All 2 checked, 1 not OK');
    // Taken away in one tab, it is gone in the other one, too.
    a.press('Drive off: OK');
    a.press('Remove the mark of Drive off');
    await settle();
    b.panel.checklist!.sync();
    expect(b.sum()).toBe('1 of 2 checked, 1 not OK');
    const { text } = s.browser;
    expect(text).toContain(PICTURE);
    expect(text).toContain('Red');
  });

  it('after the press of a key the focus goes to what comes next, after a click to none', () => {
    const t = setup().open();
    document.body.append(t.panel.element);
    const at = () => {
      const e = t.panel.element.shadowRoot!.activeElement;
      return e?.getAttribute('aria-label') ?? e?.textContent;
    };
    t.press('Fuel: low: OK');
    t.press('Done');
    expect(at()).toBe('Fuel: low: OK');
    t.press('Your result');
    expect(at()).toBe('Anything else?');
    t.press('Back to the buttons');
    expect(at()).toBe('Your result');
    const mouse = (name: string) =>
      t.find(name)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    mouse('Your result');
    mouse('Back to the buttons');
    expect(at()).toBeUndefined();
    t.panel.element.remove();
  });

  it('is there again when the page is opened again, until it is cleared, which can be undone', async () => {
    const s = setup();
    const t = s.open();
    t.press('Drive off: OK');
    s.pictures[0]!(PICTURE);
    t.press('Fuel: low: OK');
    await settle();
    const again = s.open();
    expect(again.sum()).toBe('All 2 checked');
    again.press('Your result');
    again.press('Clear all');
    await settle();
    expect(s.open().sum()).toBe('Mark each use case: is it OK?');
    again.press('Bring everything back');
    await settle();
    expect(s.open().sum()).toBe('All 2 checked');
  });

  it('a browser without room keeps what fits; without any, the page asks first', async () => {
    const small = setup(LIST, 1000);
    const t = small.open();
    const picture = (of: string): string => `data:image/jpeg;base64,${of.repeat(400)}`;
    t.press('Drive off: OK');
    small.pictures[0]!(picture('A'));
    await settle();
    t.press('Fuel: low: OK');
    small.pictures[1]!(picture('B'));
    await settle();
    expect(t.panel.checklist!.atRisk).toBe(false);
    // The older picture had to go, and the page says what the file will have.
    const again = small.open();
    expect(again.sum()).toBe('All 2 checked');
    again.press('Your result');
    expect(again.all('.sheet p')[0]?.textContent).toContain(
      'with pictures of 1 of the 2 use cases you marked',
    );
    expect(small.browser.text).toContain('BBBB');

    const none = setup(LIST, 0);
    const u = none.open();
    u.press('Drive off: OK');
    await settle();
    expect(u.panel.checklist!.atRisk).toBe(true);
    u.press('Done');
    u.press('Your result');
    u.press('Save result');
    expect(u.panel.checklist!.atRisk).toBe(false);
  });

  it('goes along into another window, with the comment that is open', () => {
    const t = setup().open();
    t.press('Fuel: low: Not OK');
    t.type('Comment on Fuel: low', 'Red');
    t.panel.moveTo(document.implementation.createHTMLDocument());
    expect((t.find('Comment on Fuel: low') as HTMLTextAreaElement).value).toBe('Red');
    expect(t.find('Fuel: low: Not OK')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('what is typed is not for the prototype, Escape neither', () => {
    const t = setup().open();
    document.body.append(t.panel.element);
    const seen: string[] = [];
    const listen = (e: KeyboardEvent): number => seen.push(e.key);
    document.addEventListener('keydown', listen);
    t.press('Fuel: low: Not OK');
    const press = (from: HTMLElement, key: string) =>
      from.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));
    press(t.find('Comment on Fuel: low')!, 'a');
    press(t.find('Comment on Fuel: low')!, 'Escape');
    press(t.find('Next')!, 'Escape');
    expect(seen).toEqual(['Escape']);
    document.removeEventListener('keydown', listen);
    t.panel.element.remove();
  });

  it('a demo without the checklist, or without a use case, has none', () => {
    const { checklist: _, ...plain } = LIST;
    expect(setup(plain).open().all('.check, .foot')).toHaveLength(0);
    const keys = { ...LIST, groups: [{ name: 'Keys', controls: [LIST.groups[0]!.controls[2]!] }] };
    expect(setup(keys).open().panel.checklist).toBeNull();
  });
});

describe('07.25 the file of a result', () => {
  const RESULT: DemoResult = {
    format: 'hmicraft.demo-result',
    version: 1,
    demo: { project: 'prj_a', title: '<b>A & B</b>' },
    by: '</script><script>alert(1)</script>',
    at: '2027-01-02T12:30:00.000Z',
    cases: [{ id: 'x', name: '"><img src=x onerror=alert(1)>', mark: 'ok', comment: '<i>' }],
  };

  it('shows texts as they were written, and reads them back', () => {
    const page = resultPage(RESULT, { logo: { src: 'data:image/png;base64,AA', plate: true } });
    const doc = new DOMParser().parseFromString(page, 'text/html');
    expect(doc.querySelector('h1')?.textContent).toBe('<b>A & B</b>');
    expect(doc.querySelectorAll('img')).toHaveLength(1);
    expect([...doc.scripts].map((x) => x.type)).toEqual(['application/json']);
    expect(readResult(page)?.result).toEqual(RESULT);
  });

  it('takes nothing from a file that is none, and only pictures that are pictures', () => {
    expect(readResult('<!doctype html><p>Hello</p>')).toBeNull();
    expect(readResult(resultPage({ ...RESULT, version: 2 } as never))).toBeNull();
    const pictures = new Map([['x', 'https://example.com/a.png']]);
    expect(readResult(resultPage(RESULT, { pictures }))?.pictures.size).toBe(0);
    const odd = { ...RESULT, by: 7, cases: [{ id: 'x', mark: 'maybe' }, null, { name: 'no id' }] };
    const page = resultPage(RESULT).replace(
      /(id="hmicraft-demo-result">)[^<]*/,
      (_, start: string) => start + JSON.stringify(odd).replace(/</g, '\\u003c'),
    );
    expect(readResult(page)?.result).toMatchObject({
      cases: [{ id: 'x', name: 'x', mark: null }],
    });
  });

  it('is named after the demo and the day', () => {
    const day = new Date(2027, 0, 2, 9, 5, 30);
    expect(resultFileName('Hybrid Cluster / EU', day)).toBe(
      'hybrid-cluster-eu-result-2027-01-02-090530.html',
    );
    expect(resultFileName('…', day)).toBe('demo-result-2027-01-02-090530.html');
  });
});
