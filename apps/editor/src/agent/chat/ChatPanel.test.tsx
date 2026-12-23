import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { testHost } from '../test-host';
import { ToolQueue } from '../tools';
import { ClaudeChat } from './chat';
import { useChat } from './chat-store';
import { ChatPanel } from './ChatPanel';
import type { FakeReply } from './fake-api';
import { scaledSize } from './images';
import { Markdown } from './markdown';
import { DEFAULT_PERMISSIONS } from './permissions';
import { refusal, resetChat, say, setupChat } from './test-chat';

function open(script: FakeReply[] = [], stored: string | null = 'wxyz') {
  const openExternal = vi.fn();
  const { api, host, chat } = setupChat(script, undefined, openExternal);
  api.stored = stored;
  render(<ChatPanel chat={chat} />);
  return { api, host, chat, openExternal };
}

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message to Claude' });

beforeEach(() => {
  resetChat();
  useChat.setState({ key: undefined, showSeq: 0 });
});
afterEach(cleanup);

describe('11.7.4 the Claude panel', () => {
  it('explains itself and takes a key before anything is sent', async () => {
    const { api, openExternal } = open([], null);
    const field = await screen.findByLabelText<HTMLInputElement>(/API key/);
    expect(field.type).toBe('password');
    expect(screen.getByText(/are sent to\s+Anthropic/)).toBeTruthy();
    expect(screen.getByText(/charges your account/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Claude Console/ }));
    expect(openExternal).toHaveBeenCalledWith('https://platform.claude.com/settings/keys');

    fireEvent.change(field, { target: { value: 'nonsense' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this key' }));
    expect((await screen.findByRole('alert')).textContent).toContain('not a Claude API key');

    fireEvent.change(field, { target: { value: 'sk-ant-0000000000000000abcd' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this key' }));
    expect(await screen.findByRole('log')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
    // Only its end stays in the page, and nothing in the settings.
    expect(JSON.stringify(useChat.getState())).not.toContain('sk-ant');
    expect(JSON.stringify({ ...localStorage })).not.toContain('sk-ant');
  });

  it('sends with Enter, shows the reply and undoes its edit', async () => {
    const { api, host } = open([
      {
        blocks: [
          {
            tool: 'edit_project',
            input: {
              label: 'Dim the gauge',
              operations: [
                { op: 'set_props', doc: 'Home', node: 'gauge', props: { opacity: 0.5 } },
              ],
            },
          },
        ],
      },
      { blocks: [{ tool: 'screenshot', input: { doc: 'Home' } }] },
      { blocks: [{ text: 'The gauge is at **half** opacity.' }] },
    ]);
    await screen.findByRole('log');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(api.requests).toHaveLength(0);
    fireEvent.change(box(), { target: { value: 'Dim the gauge' } });
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(api.requests).toHaveLength(0);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('');
    expect((await screen.findByText('half')).tagName).toBe('STRONG');
    expect(screen.getByText('Edit the project')).toBeTruthy();
    expect(screen.getByText('Dim the gauge', { selector: '.detail' })).toBeTruthy();
    expect(host.store.canUndo()).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this change' }));
    expect(host.store.canUndo()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(within(screen.getByRole('log')).queryByText('half')).toBeNull();
  });

  it('shows Stop while Claude works', async () => {
    const { api } = open([{ blocks: [{ text: 'Half' }], hang: true }]);
    await screen.findByRole('log');
    fireEvent.change(box(), { target: { value: 'Go' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Half');
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    await screen.findByText('Stopped.');
    expect(api.cancelled).toBe(1);
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('asks for another key when the stored one is refused', async () => {
    open([{ error: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } }]);
    await screen.findByRole('log');
    fireEvent.change(box(), { target: { value: 'Go' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Change key…' }));
    expect(screen.getByLabelText(/API key/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('log')).toBeTruthy();
  });

  it('switches between Ask and Build and keeps the permissions', async () => {
    open();
    await screen.findByRole('log');
    const mode = screen.getByRole('radiogroup', { name: 'Mode' });
    expect(within(mode).getByRole('radio', { name: 'Build' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(within(mode).getByRole('radio', { name: 'Ask' }));
    expect(useChat.getState().settings.mode).toBe('ask');
    expect(screen.getByText(/It changes nothing/)).toBeTruthy();
    expect(localStorage.getItem('hmicraft.chatSettings')).toContain('"mode":"ask"');

    fireEvent.click(screen.getByRole('button', { name: 'Permissions' }));
    const deleting = screen.getByRole('radiogroup', { name: 'Delete' });
    expect(
      within(deleting).getByRole('radio', { name: 'Ask me' }).getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(within(deleting).getByRole('radio', { name: 'Never' }));
    expect(useChat.getState().settings.permissions.delete).toBe('never');
    fireEvent.click(screen.getByRole('button', { name: 'Reset to the defaults' }));
    expect(useChat.getState().settings.permissions).toEqual(DEFAULT_PERMISSIONS);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('group', { name: 'Permissions' })).toBeNull();
  });

  it('shows an approval card and acts on the answer', async () => {
    const { host } = open([
      {
        blocks: [
          {
            tool: 'edit_project',
            input: {
              label: 'Remove the gauge',
              operations: [{ op: 'remove_nodes', doc: 'Home', nodes: ['gauge'] }],
            },
          },
        ],
      },
      { blocks: [{ tool: 'screenshot', input: { doc: 'Home' } }] },
      { blocks: [{ text: 'Removed.' }] },
    ]);
    await screen.findByRole('log');
    fireEvent.change(box(), { target: { value: 'Remove the gauge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Claude wants to delete')).toBeTruthy();
    expect(screen.getByText('gauge in Home')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await screen.findByText('Removed.');
    await waitFor(() => expect(useChat.getState().busy).toBe(false));
    expect(screen.getByText('Allowed.')).toBeTruthy();
    expect(host.store.canUndo()).toBe(true);
  });

  it('keeps the limit within its range and removes the key', async () => {
    const { api } = open();
    await screen.findByRole('log');
    fireEvent.click(screen.getByRole('button', { name: 'Claude settings' }));
    const limit = screen.getByLabelText(/Pause when/);
    fireEvent.change(limit, { target: { value: '0' } });
    expect(limit.getAttribute('aria-invalid')).toBe('true');
    expect(useChat.getState().settings.limitUsd).toBe(2);
    fireEvent.change(limit, { target: { value: '0,5' } });
    expect(useChat.getState().settings.limitUsd).toBe(0.5);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.stored).toBeNull());
    expect(await screen.findByLabelText(/API key/)).toBeTruthy();
  });

  it('takes over a limit that another window has set, but not over what is typed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Claude settings' }));
    const limit = screen.getByRole<HTMLInputElement>('textbox', { name: /Pause when/ });
    const elsewhere = (limitUsd: number) =>
      act(() => {
        const { settings } = useChat.getState();
        localStorage.setItem('hmicraft.chatSettings', JSON.stringify({ ...settings, limitUsd }));
        window.dispatchEvent(new StorageEvent('storage', { key: 'hmicraft.chatSettings' }));
      });
    elsewhere(0.5);
    expect(limit.value).toBe('0.5');
    // "3." is on its way to 3.5 and must not become "3".
    fireEvent.change(limit, { target: { value: '3.' } });
    expect(useChat.getState().settings.limitUsd).toBe(3);
    expect(limit.value).toBe('3.');
  });

  it('puts a refused message back into the box with its pictures', async () => {
    const bad = refusal('Could not process image');
    const { api } = open([bad, bad, say('A blue gauge.')]);
    await screen.findByRole('log');
    const picture = {
      mime: 'image/png' as const,
      base64: 'AAAA',
      url: 'data:image/png;base64,AAAA',
      name: 'gauge.png',
      original: new Uint8Array([1]),
    };
    act(() => useChat.getState().setPictures([picture]));
    fireEvent.change(box(), { target: { value: 'What is this?' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(screen.queryByRole('button', { name: /Remove.*picture/ })).toBeNull();
    await waitFor(() => expect(box().value).toBe('What is this?'));
    const remove = screen.getByRole('button', { name: /Remove.*picture/ });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // Without the picture it goes through.
    fireEvent.click(remove);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(await screen.findByText('A blue gauge.')).toBeTruthy();
    expect(api.requests).toHaveLength(3);
    expect(api.requests[2]!.body.messages).toHaveLength(1);
    expect(api.requests[2]!.text).not.toContain('"type":"image"');
  });

  it('shows the plan, asks with buttons and takes own words as the answer', async () => {
    const question = {
      question: 'Which display?',
      options: [{ label: 'Cluster', note: '1920×720' }, { label: 'Center display' }],
    };
    const { api } = open([
      {
        blocks: [
          {
            tool: 'plan',
            input: {
              steps: [
                { text: 'Agree on the display', state: 'doing' },
                { text: 'Build it', state: 'open' },
              ],
            },
          },
          { tool: 'ask_user', input: question },
        ],
      },
      { blocks: [{ tool: 'ask_user', input: question }] },
      { blocks: [{ text: 'Thanks.' }] },
    ]);
    await screen.findByRole('log');
    fireEvent.change(box(), { target: { value: 'New HMI' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(await screen.findByText('Plan: 0 of 2 done')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Cluster/ }));
    await waitFor(() => expect(api.requests).toHaveLength(2));
    const [plan, answer] = api.requests[1]!.body.messages[2].content;
    expect(plan.content).toBe('Shown.');
    expect(answer.content).toBe('The user answered: Cluster');

    await screen.findByText('Claude waits for your answer.');
    fireEvent.change(box(), { target: { value: 'A motorcycle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    await screen.findByText('Thanks.');
    expect(api.requests[2]!.body.messages[4].content[0].content).toBe(
      'The user answered: A motorcycle',
    );
    expect(screen.getByText('A motorcycle')).toBeTruthy();
    expect(
      screen.getAllByRole<HTMLButtonElement>('button', { name: /^Cluster/ })[0]!.disabled,
    ).toBe(true);
  });

  it('opens and deletes earlier chats, and edits what Claude remembers', async () => {
    const { host } = open([{ blocks: [{ text: 'Hello there.' }] }]);
    await screen.findByRole('log');
    fireEvent.change(box(), { target: { value: 'Say hello' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await screen.findByText('Hello there.');
    await waitFor(() => expect(useChat.getState().saved).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('Hello there.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Say hello' }));
    expect(await screen.findByText('Hello there.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete the chat "Say hello"' }));
    await waitFor(() => expect(screen.queryByText('Earlier chats')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Claude settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'What Claude remembers…' }));
    const dialog = screen.getByRole('dialog');
    const brief = within(dialog).getByLabelText<HTMLTextAreaElement>(/This project/);
    await waitFor(() => expect(brief.disabled).toBe(false));
    fireEvent.change(brief, { target: { value: '# Brief\n\nA boat.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await host.design.brief()).toBe('# Brief\n\nA boat.\n');
  });

  it('says so where there is no place for a key', () => {
    const host = testHost();
    const chat = new ClaudeChat(
      { shell: { reveal: () => {}, openExternal: () => {} }, fs: host.platform.fs },
      host,
      new ToolQueue(),
    );
    render(<ChatPanel chat={chat} />);
    expect(screen.getByText(/desktop app/)).toBeTruthy();
  });
});

describe('11.7.4 Markdown', () => {
  const html = (text: string) => render(<Markdown text={text} />).container.innerHTML;

  it('shows headings, lists, bold and code', () => {
    expect(
      html('## Done\nI changed `gauge`:\n\n- **one**\n  - inner\n- two\n\n3. third\n4. fourth'),
    ).toBe(
      '<h4>Done</h4><p>I changed <code>gauge</code>:</p>' +
        '<ul><li><strong>one</strong><ul><li>inner</li></ul></li><li>two</li></ul>' +
        '<ol start="3"><li>third</li><li>fourth</li></ol>',
    );
    expect(html('```json\n{ "a": 1 }\n')).toBe('<pre>{ "a": 1 }\n</pre>');
    expect(html('2 * 3 * 4 and a*b')).toBe('<p>2 * 3 * 4 and a*b</p>');
  });

  it('never makes markup, links or pictures out of a reply', () => {
    const c = render(
      <Markdown text={'<img src=x onerror=alert(1)> [a](https://b) ![c](https://d/e.png)'} />,
    ).container;
    expect(c.querySelector('img, a')).toBeNull();
    expect(c.textContent).toContain('<img src=x onerror=alert(1)> [a](https://b)');
  });
});

it('scales large pictures down and leaves small ones', () => {
  expect(scaledSize(4000, 1000)).toEqual([2000, 500]);
  expect(scaledSize(1920, 720)).toEqual([1920, 720]);
  expect(scaledSize(10_000, 1)).toEqual([2000, 1]);
});
