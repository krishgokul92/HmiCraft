import { moveNodes, setDocField, setProps } from '@hmicraft/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AGENT_LABEL } from '../edits';
import type { TestHost } from '../test-host';
import { TOOLS } from '../tools';
import type { ClaudeChat } from './chat';
import { useChat } from './chat-store';
import { ChatFiles, storedMessages, type SavedChat } from './chat-files';
import type { FakeReply } from './fake-api';
import { CHAT_TOOLS } from './harness';
import { money, replyCost } from './models';
import {
  allow,
  call,
  edit,
  hasLayer,
  look,
  notices,
  of,
  opacityOf,
  operations,
  refusal,
  resetChat,
  rows,
  say,
  setupChat,
} from './test-chat';

const picture = {
  mime: 'image/png' as const,
  base64: 'AAAA',
  url: 'data:x',
  name: 'My Sketch.png',
  original: new Uint8Array([1, 2, 3]),
};

beforeEach(resetChat);

describe('11.7.2 the loop', () => {
  it('sends what is open with the message, and shows and prices the reply', async () => {
    const { api, host, chat } = setupChat([
      {
        blocks: [{ note: '' }, { text: 'It is **fine**.' }],
        usage: {
          input_tokens: 100,
          cache_creation_input_tokens: 10_000,
          cache_read_input_tokens: 0,
          output_tokens: 1000,
        },
      },
    ]);
    const home = host.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!;
    host.current = { activeDocId: home.id, selection: [] };
    await host.design.writeBrief('# Brief\n\nAlways blue.');
    await chat.send('Is this good?', [picture]);

    const { body, beta, version } = api.requests[0]!;
    expect(version).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(beta.split(',')).toContain('compact-2026-01-12');
    expect(body).toMatchObject({
      model: 'claude-opus-5-5',
      stream: true,
      output_config: { effort: 'medium' },
      fallbacks: 'default',
      cache_control: { type: 'ephemeral', ttl: '1h' },
    });
    expect(body.system[0].text).toContain('# Working in a HmiCraft project');
    expect(body.tools).toHaveLength(TOOLS.length + CHAT_TOOLS.length);
    expect(body.tools[0]).toMatchObject({ name: 'add_from_library', eager_input_streaming: true });
    expect(body.tools[0].input_schema.type).toBe('object');
    const [image, text] = body.messages[0].content;
    expect(image.source).toEqual({ type: 'base64', media_type: 'image/png', data: 'AAAA' });
    expect(text.text).toContain(`Open: screen "Home" (${home.id})`);
    expect(text.text).toContain('Build mode: you may change the project.');
    expect(text.text).toContain(
      '<memory>\ndesign/brief.md of this project:\n# Brief\n\nAlways blue.',
    );
    // The picture is kept in the project under its own name, for the reference tools.
    expect(text.text).toContain('stored as references: my-sketch.png');
    expect(await host.design.readReference('my-sketch.png')).toEqual(picture.original);
    expect(text.text.endsWith('\n\nIs this good?')).toBe(true);
    // No key in the page: the shell adds it.
    expect(api.requests[0]!.text).not.toContain('sk-ant');

    expect(rows().map((r) => r.kind)).toEqual(['user', 'text', 'end']);
    expect(of('text')[0]!.text).toBe('It is **fine**.');
    const usd = (100 * 4 + 10_000 * 8 + 1000 * 20) / 1e6;
    expect(of('end')[0]!.usd).toBeCloseTo(usd);
    expect(useChat.getState().usd).toBeCloseTo(usd);
    expect(JSON.parse(localStorage.getItem('hmicraft.chatSpend')!)).toMatchObject({
      usd: expect.closeTo(usd) as number,
    });
    expect(useChat.getState().busy).toBe(false);
  });

  it('runs tools, sends the results back unchanged and offers to undo the edits', async () => {
    const first = edit('Dim the gauge', 0.5);
    const { api, host, chat } = setupChat([
      { blocks: [{ note: 'I look first.' }, { tool: 'get_project', input: {} }] },
      { blocks: [...first.blocks!, ...edit('Dim it more', 0.25).blocks!] },
      look,
      { blocks: [{ text: 'Done.' }] },
    ]);
    await chat.send('Dim the gauge', []);

    expect(api.requests).toHaveLength(4);
    // Everything already sent stays as it was: the cache and Claude's reasoning depend on it.
    for (const [i, r] of api.requests.entries()) {
      const before = api.requests[i - 1];
      if (before === undefined) continue;
      expect(r.body.messages.slice(0, before.body.messages.length)).toEqual(before.body.messages);
      expect(r.body.tools).toEqual(before.body.tools);
      expect(r.body.system).toEqual(before.body.system);
    }
    const [, asked, answered, , results] = api.requests[2]!.body.messages;
    expect(asked.content[0]).toMatchObject({
      type: 'thinking',
      thinking: 'I look first.',
      signature: 'sig_0',
    });
    expect(answered.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: asked.content[1].id,
    });
    expect(answered.content[0].content[0].text).toContain('Home');
    expect(results.content).toHaveLength(2);

    expect(of('note').map((r) => r.text)).toEqual(['I look first.']);
    expect(of('tool').map((r) => [r.status, r.detail])).toEqual([
      ['ok', ''],
      ['ok', 'Dim the gauge'],
      ['ok', 'Dim it more'],
      ['ok', 'Home'],
    ]);
    expect(opacityOf(host)).toBe('0.25');
    const { edits } = of('end')[0]!;
    expect(edits?.labels).toEqual([`${AGENT_LABEL}Dim the gauge`, `${AGENT_LABEL}Dim it more`]);
    expect(chat.canUndo(edits!)).toBe(true);
    chat.undo(edits!);
    expect(opacityOf(host)).not.toBe('0.25');
    expect(host.store.canUndo()).toBe(false);
    expect(chat.canUndo(edits!)).toBe(false);
  });

  it('only looks in Ask mode, whatever the link allows', async () => {
    const { api, host, chat } = setupChat([edit('Dim', 0.5), { blocks: [{ text: 'I may not.' }] }]);
    useChat.getState().setSettings({ mode: 'ask' });
    await chat.send('Dim the gauge', []);
    expect(api.requests[0]!.body.messages[0].content[0].text).toContain('Ask mode');
    expect(JSON.stringify(api.requests[1]!.body.messages[2].content[0])).toContain('Ask mode');
    expect(api.requests[1]!.body.messages[2].content[0]).toMatchObject({ is_error: true });
    expect(of('tool')[0]!.status).toBe('failed');
    expect(host.store.canUndo()).toBe(false);
    expect(of('end')[0]!.edits).toBeNull();
  });

  it('pauses at the spending limit and goes on when the user says so', async () => {
    const costly = { output_tokens: 60_000 };
    const { api, chat } = setupChat([
      { blocks: [{ tool: 'get_project', input: {} }], usage: costly },
      { blocks: [{ tool: 'get_project', input: {} }], usage: costly },
      { blocks: [{ text: 'Done.' }] },
    ]);
    await chat.send('Work', []);
    expect(api.requests).toHaveLength(2);
    expect(of('notice')[0]).toMatchObject({ action: 'continue' });
    expect(of('notice')[0]!.text).toContain('$2.41, and your limit is $2.00');
    await chat.resume();
    expect(api.requests).toHaveLength(3);
    // The old offer is gone, and the limit counts again from zero.
    expect(of('notice')[0]!.action).toBeUndefined();
    expect(of('end')).toHaveLength(2);
    expect(of('text')[0]!.text).toBe('Done.');
  });

  it('counts the limit before it repeats a reply that broke off', async () => {
    const { api, chat } = setupChat([
      {
        blocks: [{ text: 'x'.repeat(35_000) }],
        lost: 'The connection was lost',
        usage: { input_tokens: 1000, cache_creation_input_tokens: 100_000 },
      },
      say('Whole.'),
    ]);
    useChat.getState().setSettings({ limitUsd: 0.1 });
    await chat.send('Go', []);
    expect(api.requests).toHaveLength(1);
    expect(notices()).toEqual([
      'A reply broke off and has to be asked for again. Paused: this message has cost $1.00, and your limit is $0.10 per message.',
    ]);
    expect(of('notice')[0]!.action).toBe('continue');
    expect(of('text')).toEqual([]);
    await chat.resume();
    expect(api.requests[1]!.text).toBe(api.requests[0]!.text);
    expect(of('text').map((r) => r.text)).toEqual(['Whole.']);
  });

  it('stops a reply, and keeps what was written and the conversation', async () => {
    const { api, chat } = setupChat([{ blocks: [{ text: 'Half of' }], hang: true }]);
    const sending = chat.send('Tell me', []);
    await expect.poll(() => of('text')[0]?.text).toBe('Half of');
    chat.stop();
    await sending;
    expect(api.cancelled).toBe(1);
    expect(of('notice')[0]!.text).toBe('Stopped.');
    // What was read and written has to be paid, so it is counted.
    expect(of('end')[0]!.usd).toBeGreaterThan(0.004);
    await chat.send('Again', []);
    expect(api.requests[1]!.body.messages.map((m: { role: string }) => m.role)).toEqual([
      'user',
      'user',
    ]);
  });

  it('answers every call when it is stopped between two', async () => {
    const { api, host, chat } = setupChat([
      { blocks: [...edit('One', 0.5).blocks!, ...edit('Two', 0.25).blocks!] },
    ]);
    const off = host.store.subscribe(() => chat.stop());
    await chat.send('Both', []);
    off();
    expect(of('tool').map((r) => r.status)).toEqual(['ok', 'failed']);
    expect(of('notice')[0]!.text).toBe('Stopped.');
    expect(opacityOf(host)).toBe('0.5');
    await chat.send('Next', []);
    const results = api.requests[1]!.body.messages[2].content;
    expect(results.map((r: { type: string }) => r.type)).toEqual(['tool_result', 'tool_result']);
  });

  it('does not run a call that the length limit cut off', async () => {
    const { api, host, chat } = setupChat([
      { ...edit('Cut', 0.5), stop: 'max_tokens' },
      { blocks: [{ text: 'A long text' }], stop: 'max_tokens' },
      { blocks: [{ text: 'and its end.' }] },
    ]);
    await chat.send('Go', []);
    expect(host.store.canUndo()).toBe(false);
    expect(api.requests[1]!.body.messages[2].content[0].content).toContain('length limit');
    expect(of('notice')[0]).toMatchObject({ action: 'continue' });
    await chat.resume();
    expect(api.requests[2]!.body.messages.at(-1)).toMatchObject({
      role: 'user',
      content: 'Go on.',
    });
  });

  it('takes a declined message out of the conversation and back into the box', async () => {
    const { api, chat } = setupChat([
      say('Fine.'),
      { blocks: [{ text: 'I' }], stop: 'refusal' },
      say('Third.'),
    ]);
    await chat.send('First', []);
    await chat.send('Second', [picture]);
    expect(notices()[0]).toContain('taken out of the conversation');
    expect(useChat.getState()).toMatchObject({ draft: 'Second', pictures: [picture] });
    await chat.send('Third', []);
    const texts = api.requests[2]!.body.messages.map((m: { content: unknown }) =>
      JSON.stringify(m.content),
    );
    expect(texts).toHaveLength(3);
    expect(texts.join()).not.toContain('Second');
  });

  it('keeps the work when Claude declines in the middle of it, once', async () => {
    const no: FakeReply = { blocks: [{ text: 'I' }], stop: 'refusal' };
    const { api, host, chat } = setupChat([edit('Dim', 0.5), no, look, no, no, say('New.')]);
    await chat.send('Dim the gauge', []);
    expect(notices()).toEqual([expect.stringContaining('What it did so far stays') as string]);
    expect(of('notice')[0]!.action).toBe('retry');
    expect(useChat.getState().draft).toBe('');
    // Only the newest result goes: what is declined once is declined again.
    await chat.resume();
    const [, asked, results] = api.requests[2]!.body.messages;
    expect(asked).toEqual(api.requests[1]!.body.messages[1]);
    expect(results.content).toEqual([
      {
        type: 'tool_result',
        tool_use_id: asked.content[0].id,
        content: 'Result left out: Claude declined to go on after it. The call ran.',
      },
    ]);
    // It went on, and was declined further on: kept again, and then not.
    expect(api.requests).toHaveLength(4);
    await chat.resume();
    expect(notices().at(-1)).toContain('declined again');
    expect(useChat.getState().draft).toBe('Dim the gauge');
    expect(opacityOf(host)).toBe('0.5');
    await chat.send('Something else', []);
    expect(api.requests[5]!.body.messages).toHaveLength(1);
  });

  it('keeps the work when a request is refused in the middle of it', async () => {
    const limit = refusal('You have reached your specified API usage limits');
    const script = [edit('Dim', 0.5), limit, limit, limit, look, say('Done.')];
    const { api, host, chat } = setupChat(script);
    await chat.send('Dim the gauge', []);
    // As it is, without the extras, and without the newest result; none of them costs anything.
    expect(api.requests).toHaveLength(4);
    expect(notices()).toEqual([
      'Anthropic refused the request: You have reached your specified API usage limits. Nothing is lost: press Try again when that is solved.',
    ]);
    expect(useChat.getState().draft).toBe('');
    await chat.resume();
    expect(api.requests[4]!.text).toBe(api.requests[1]!.text);
    expect(of('text').map((r) => r.text)).toEqual(['Done.']);
    expect(opacityOf(host)).toBe('0.5');
  });

  it('goes on without a result that the API does not take', async () => {
    const bad = refusal('messages.2.content.0: image exceeds 5 MB maximum');
    const { api, chat } = setupChat([
      { blocks: [...look.blocks!, call('read_document', { doc: 'Nowhere' })] },
      bad,
      bad,
      say('I go on without the picture.'),
      say('Yes.'),
    ]);
    await chat.send('How does it look?', []);
    const { messages, fallbacks } = api.requests[3]!.body;
    const why = `Result left out: Anthropic's API did not take it (messages.2.content.0: image exceeds 5 MB maximum.)`;
    expect(messages[2].content).toMatchObject([
      { tool_use_id: messages[1].content[0].id, content: `${why} The call ran.` },
      {
        tool_use_id: messages[1].content[1].id,
        content: `${why} The call failed.`,
        is_error: true,
      },
    ]);
    expect(notices()).toEqual([expect.stringContaining('goes on without it') as string]);
    // The extras were not the reason, so they stay.
    expect(fallbacks).toBe('default');
    await chat.send('Sure?', []);
    expect(api.requests[4]!.body.messages.slice(0, 3)).toEqual(messages);
    expect(api.requests[4]!.body.fallbacks).toBe('default');
  });

  it('has the whole results again when it is stopped while it tries without them', async () => {
    const bad = refusal('no');
    const { api, chat } = setupChat([look, bad, bad, say('Never read.'), say('Done.')]);
    api.onRequest = (n) => {
      if (n === 4) chat.stop();
    };
    await chat.send('Look', []);
    expect(notices()).toEqual(['Stopped.']);
    await chat.send('Go on', []);
    expect(api.requests[4]!.body.messages.slice(0, 3)).toEqual(api.requests[1]!.body.messages);
    expect(api.requests[4]!.body.fallbacks).toBe('default');
  });

  it('goes on without a result from before a pause that the API does not take', async () => {
    const bad = refusal('messages.2.content.0: image exceeds 5 MB maximum');
    const spent = { input_tokens: 0, output_tokens: 1_000_000 };
    const { api, chat } = setupChat([
      { ...look, usage: spent },
      ...[bad, bad, say('I go on without the picture.')],
      ...[look, bad, bad, bad],
    ]);
    await chat.send('How does it look?', []);
    expect(notices()).toEqual([expect.stringContaining('Paused') as string]);
    // Not "Continue", but a message of the user's own.
    await chat.send('And the colors?', []);
    const { messages } = api.requests[3]!.body;
    expect(messages).toHaveLength(4);
    expect(messages[2].content[0].content).toContain('Result left out');
    expect(messages[3].content[0].text).toContain('And the colors?');
    expect(notices().at(-1)).toContain('goes on without it');
    // When that does not help either, all of it is there again.
    useChat.getState().setSettings({ limitUsd: 1000 });
    await chat.send('Look again', []);
    expect(notices().at(-1)).toContain('Nothing is lost');
    await chat.resume();
    expect(api.requests[8]!.body.messages.slice(0, -1)).toEqual(
      api.requests[5]!.body.messages.slice(0, -1),
    );
    expect(api.requests[8]!.text).toBe(api.requests[5]!.text);
  });

  it('leaves out a result from before a pause when Claude declines right after it', async () => {
    const no: FakeReply = { blocks: [{ text: 'I' }], stop: 'refusal' };
    const { api, chat } = setupChat([
      { ...look, usage: { input_tokens: 0, output_tokens: 1_000_000 } },
      ...[no, say('Fine.')],
    ]);
    await chat.send('How does it look?', []);
    await chat.send('And the colors?', []);
    expect(notices().at(-1)).toContain('and the last results of its work with it');
    expect(useChat.getState().draft).toBe('And the colors?');
    await chat.send('Is it dark?', []);
    const { messages } = api.requests[2]!.body;
    expect(messages).toHaveLength(4);
    expect(messages[2].content[0].content).toBe(
      'Result left out: Claude declined to go on after it. The call ran.',
    );
    expect(of('text').at(-1)?.text).toBe('Fine.');
  });

  it('does not send back a text without a word, which the API refuses', async () => {
    const { api, chat } = setupChat([
      { blocks: [{ note: 'I look.' }, { text: '' }, ...look.blocks!, { text: ' \n' }] },
      { blocks: [{ text: '' }] },
      say('Yes.'),
    ]);
    await chat.send('Look', []);
    await chat.send('Sure?', []);
    const types = api.requests[2]!.body.messages.map((m: { content: { type: string }[] }) =>
      m.content.map((b) => b.type),
    );
    expect(types).toEqual([['text'], ['thinking', 'tool_use'], ['tool_result'], ['text']]);
  });

  it('sends the notes with the first message that stays, and names the chat after it', async () => {
    const bad = refusal('Credit balance too low');
    const { api, host, chat } = setupChat([bad, bad, say('Hello.')]);
    await host.design.writeBrief('Always blue.');
    await chat.send('A question', []);
    await chat.send('Another question', []);
    expect(api.requests[2]!.body.messages).toHaveLength(1);
    expect(api.requests[2]!.body.messages[0].content[0].text).toContain('Always blue.');
    expect(useChat.getState().saved.map((c) => c.title)).toEqual(['Another question']);
  });

  it('puts the message back into the box when only "Try again" was refused', async () => {
    const busy = { status: 529, type: 'overloaded_error', message: 'Overloaded' };
    const bad = refusal('Could not process image');
    const { chat } = setupChat([{ error: busy }, bad, bad]);
    await chat.send('Build this', [picture]);
    expect(useChat.getState().draft).toBe('');
    await chat.resume();
    expect(useChat.getState()).toMatchObject({ draft: 'Build this', pictures: [picture] });
    // What the user has typed since stays.
    useChat.setState({ draft: 'My own words', pictures: [] });
    await chat.send('Something', []);
    expect(useChat.getState().draft).toBe('My own words');
  });

  it('runs only the calls of the model that went on', async () => {
    const { api, chat } = setupChat([
      {
        blocks: [
          { note: 'I look.' },
          { text: 'First the project.' },
          call('get_project'),
          { fallback: ['claude-opus-5-5', 'claude-opus-4-8'] },
          ...look.blocks!,
        ],
      },
      say('Done.'),
    ]);
    await chat.send('Go', []);
    const [, asked, results] = api.requests[1]!.body.messages;
    expect(asked.content.map((b: { type: string }) => b.type)).toEqual([
      'text',
      'fallback',
      'tool_use',
    ]);
    expect(asked.content[2].name).toBe('screenshot');
    expect(results.content.map((r: { tool_use_id: string }) => r.tool_use_id)).toEqual([
      asked.content[2].id,
    ]);
    expect(of('tool').map((r) => [r.title, r.status])).toEqual([['Screenshot', 'ok']]);
  });

  it('can be stopped before anything was sent', async () => {
    const { api, chat } = setupChat([say('Never read.')]);
    const sending = chat.send('Go', []);
    chat.stop();
    await sending;
    expect(api.requests).toEqual([]);
    expect(notices()).toEqual(['Stopped.']);
  });

  it('repeats a reply that broke off or came back damaged', async () => {
    const { api, chat } = setupChat([
      { blocks: [{ text: 'Half' }], lost: 'The connection was lost' },
      { blocks: [{ tool: 'get_project', input: {}, raw: '{"a": nope' }] },
      { blocks: [{ text: 'Whole.' }] },
    ]);
    await chat.send('Go', []);
    expect(api.requests).toHaveLength(3);
    expect(api.requests[2]!.body.messages).toHaveLength(1);
    expect(of('text').map((r) => r.text)).toEqual(['Whole.']);
    expect(of('tool')).toEqual([]);
  }, 15_000);

  it('goes on without the beta extras when the API refuses them', async () => {
    const bad = { status: 400, type: 'invalid_request_error', message: 'unknown beta' };
    const { api, chat } = setupChat([{ error: bad }, { blocks: [{ text: 'Plain.' }] }]);
    await chat.send('Go', []);
    expect(api.requests[1]!.beta).toBe('');
    expect(api.requests[1]!.body.fallbacks).toBeUndefined();
    expect(api.requests[1]!.body.thinking).toEqual({ type: 'adaptive' });
    expect(of('text')[0]!.text).toBe('Plain.');
  });

  it('says in plain words what went wrong', async () => {
    const bad = { status: 400, type: 'invalid_request_error', message: 'Credit balance too low' };
    const { api, chat } = setupChat([
      { error: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } },
      { error: { status: 402, type: 'billing_error', message: 'no credit' } },
      { error: { status: 429, type: 'rate_limit_error', message: 'slow down' } },
      { error: { status: 529, type: 'overloaded_error', message: 'Overloaded' } },
      { error: bad },
      { error: bad },
    ]);
    await chat.send('Go', []);
    for (let i = 0; i < 3; i++) await chat.resume();
    expect(of('notice').map((r) => r.text)).toEqual([
      'Anthropic does not accept the stored API key.',
      expect.stringContaining('Add credit') as string,
      expect.stringContaining('slow down') as string,
      expect.stringContaining('busy') as string,
    ]);
    // Failed requests keep the message, so "Try again" needs nothing typed.
    expect(api.requests[3]!.body.messages).toHaveLength(1);
    await chat.send('More', []);
    expect(of('notice')[4]!.text).toContain('Credit balance too low');
    expect(useChat.getState().draft).toBe('More');
  });

  it('tells when the chat was summarized or another model went on', async () => {
    const { api, chat } = setupChat([
      {
        blocks: [
          { compaction: 'What happened so far' },
          { fallback: ['claude-opus-5-5', 'claude-opus-4-8'] },
          { text: 'Going on.' },
        ],
      },
      { blocks: [{ text: 'Yes.' }] },
    ]);
    await chat.send('Go', []);
    expect(of('notice').map((r) => r.text)).toEqual([
      expect.stringContaining('summarized') as string,
      'Opus 5.5 declined this; claude-opus-4-8 goes on.',
    ]);
    await chat.send('And now?', []);
    expect(api.requests[1]!.body.messages[1].content[0]).toMatchObject({
      type: 'compaction',
      content: 'What happened so far',
      encrypted_content: 'enc',
    });
  });

  it('writes nothing into the next project after its own was closed', async () => {
    const { api, chat } = setupChat([{ blocks: [{ text: 'Half' }], hang: true }]);
    const sending = chat.send('Go', []);
    await expect.poll(() => of('text').length).toBe(1);
    chat.dispose();
    await sending;
    expect(api.cancelled).toBe(1);
    expect(rows()).toEqual([]);
    expect(useChat.getState().busy).toBe(false);
  });
});

describe('11.11 the harness', () => {
  it('sends Claude back when the result was not looked at or has new problems', async () => {
    const broken: FakeReply = {
      blocks: [
        {
          tool: 'edit_project',
          input: {
            label: 'Break it',
            operations: [
              {
                op: 'set_props',
                doc: 'Home',
                node: 'gauge',
                props: { opacity: { $bind: 'data.nothing.here' } },
              },
            ],
          },
        },
      ],
    };
    const { api, chat } = setupChat([
      broken,
      { blocks: [{ text: 'Done.' }] },
      edit('Repair it', 1),
      look,
      { blocks: [{ text: 'Now it is done.' }] },
    ]);
    await chat.send('Go', []);
    expect(api.requests).toHaveLength(5);
    const check = api.requests[2]!.body.messages.at(-1);
    expect(check.role).toBe('user');
    expect(check.content).toContain('<harness>');
    expect(check.content).toMatch(/brought in \d+ problem/);
    expect(check.content).toContain('after your last picture');
    expect(of('note')[0]!.text).toMatch(/^Check before the end: 1 new problem.*not been looked at/);
    expect(of('text').map((r) => r.text)).toEqual(['Done.', 'Now it is done.']);
    expect(of('notice')).toEqual([]);
  });

  it('tells Claude once about the same thing, and then the user', async () => {
    const steps = [
      { text: 'Build', state: 'done' },
      { text: 'Test', state: 'open' },
    ];
    const end: FakeReply = { blocks: [{ text: 'I stop.' }] };
    const { api, chat } = setupChat([
      { blocks: [{ tool: 'plan', input: { steps } }, ...edit('Dim', 0.5).blocks!] },
      look,
      end,
      end,
    ]);
    await chat.send('Go', []);
    expect(api.requests).toHaveLength(4);
    expect(api.requests[3]!.body.messages.at(-1).content).toContain('not done: Test');
    expect(of('notice').map((r) => r.text)).toEqual(['Still open: 1 step of the plan open.']);
    expect(useChat.getState().plan).toEqual(steps);
  });

  it('checks at most twice', async () => {
    const end: FakeReply = { blocks: [{ text: 'Done.' }] };
    const { api, chat } = setupChat([
      edit('A', 0.5),
      end,
      edit('B', 0.6),
      end,
      edit('C', 0.7),
      end,
    ]);
    await chat.send('Go', []);
    expect(api.requests).toHaveLength(6);
    expect(of('note')).toHaveLength(2);
    expect(of('notice')[0]!.text).toBe('Still open: the result has not been looked at.');
  });

  it('checks also what was done before a pause, but not what the user did in it', async () => {
    const unknown = { $bind: 'data.nothing.here' };
    const wrong = (label: string, node: string) =>
      operations(label, { op: 'set_props', doc: 'Home', node, props: { opacity: unknown } });
    const { api, host, chat } = setupChat([
      { ...wrong('Break it', 'gauge'), usage: { input_tokens: 600_000 } },
      say('Done.'),
      say('I leave it like that.'),
    ]);
    await chat.send('Go', []);
    expect(notices()[0]).toMatch(/^Paused: this message has cost \$2/);
    const { store } = host;
    const home = store.listDocs('screen').find((d) => d.data['name'] === 'Home')!;
    store.apply(setProps(home.id, [{ nodeId: 'n_range', prop: 'opacity', value: unknown }]));
    await chat.resume();
    const check = api.requests[2]!.body.messages.at(-1).content;
    expect(check).toContain('brought in 1 problem:');
    expect(check).toContain('n_gauge');
    expect(check).not.toContain('n_range');
    expect(api.requests).toHaveLength(3);
  });

  it('counts the checks of a message, however often it pauses', async () => {
    const paid = { usage: { input_tokens: 600_000 } };
    const { api, chat } = setupChat([
      edit('A', 0.5),
      { ...say('Done.'), ...paid },
      { ...say('It is done.'), ...paid },
    ]);
    await chat.send('Go', []);
    expect(of('note')).toHaveLength(1);
    await chat.resume();
    expect(api.requests).toHaveLength(3);
    expect(of('note')).toHaveLength(1);
    expect(notices().at(-1)).toBe('Still open: the result has not been looked at.');
  });

  it('does not hold an earlier plan against a later message', async () => {
    const steps = [
      { text: 'Draw the gauge', state: 'doing' },
      { text: 'Draw the map', state: 'open' },
    ];
    const { api, chat } = setupChat([
      { blocks: [call('plan', { steps }), ...edit('Start', 0.5).blocks!] },
      { blocks: [{ text: 'Working' }], hang: true },
      { blocks: [...edit('Lighter', 0.75).blocks!, ...look.blocks!] },
      say('It is lighter now.'),
    ]);
    const building = chat.send('Build a cluster', []);
    await expect.poll(() => of('text').length).toBe(1);
    chat.stop();
    await building;
    await chat.send('Forget the rest. Just make the gauge lighter.', []);
    expect(api.requests).toHaveLength(4);
    expect(notices()).toEqual(['Stopped.']);
  });

  it('does not disturb a message without edits', async () => {
    const { api, chat } = setupChat([{ blocks: [{ text: 'It looks fine.' }] }]);
    await chat.send('Is it fine?', []);
    expect(api.requests).toHaveLength(1);
  });

  it('gives advice when the same call fails three times', async () => {
    const wrong: FakeReply = { blocks: [{ tool: 'read_document', input: { doc: 'Nowhere' } }] };
    const { api, chat } = setupChat([wrong, wrong, wrong, { blocks: [{ text: 'I give up.' }] }]);
    await chat.send('Go', []);
    const results = [1, 2, 3].map((i) =>
      JSON.stringify(api.requests[i]!.body.messages.at(-1).content),
    );
    expect(results.map((r) => r.includes('failed 3 times'))).toEqual([false, false, true]);
  });

  it('saves a chat and goes on with it later, without pictures and reasoning', async () => {
    const first = setupChat([
      { blocks: [{ note: 'I look.' }, ...look.blocks!] },
      { blocks: [{ text: 'A dark screen.' }] },
    ]);
    await first.chat.send('What is this?', [picture]);
    const { saved } = useChat.getState();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.title).toBe('What is this?');
    const path = `/projects/Test/.hmicraft/chats/${saved[0]!.id}.json`;
    const file = await first.host.platform.fs.readText(path);
    expect(file).not.toContain('base64');
    expect(file).not.toContain('sig_0');
    first.chat.dispose();

    const { api, chat } = setupChat([say('Still dark.')], first.host);
    await chat.open();
    await chat.openSaved(saved[0]!.id);
    expect(rows().map((r) => r.kind)).toEqual(['user', 'note', 'tool', 'text', 'end']);
    await chat.send('And now?', []);
    const { messages } = api.requests[0]!.body;
    expect(messages.map((m: { role: string }) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
    ]);
    expect(JSON.stringify(messages)).toContain('[picture, not kept]');
    expect(messages[4].content[0].text).not.toContain('<memory>');
    expect(useChat.getState().saved).toHaveLength(1);
    await chat.removeSaved(saved[0]!.id);
    expect(useChat.getState().saved).toEqual([]);
    expect(first.host.platform.trashed.has(path)).toBe(true);
  });

  /** What is on the disk of this project's chats, by title. */
  const onDisk = async (host: TestHost): Promise<SavedChat[]> => {
    const files = new ChatFiles(host.platform.fs, '/projects/Test');
    return Promise.all((await files.list()).map((c) => files.read(c.id)));
  };
  const open: FakeReply = { blocks: [{ text: 'Half' }], hang: true };
  const question: FakeReply = {
    blocks: [
      call('ask_user', {
        question: 'Red or blue?',
        options: [{ label: 'Red' }, { label: 'Blue' }],
      }),
    ],
  };

  it('is on the disk after every step, whatever happens then', async () => {
    const { host, chat } = setupChat([edit('Dim', 0.5), open]);
    const sending = chat.send('Dim the gauge', []);
    await expect.poll(() => of('text').length).toBe(1);
    const [saved] = await onDisk(host);
    expect(saved).toMatchObject({ title: 'Dim the gauge' });
    expect(saved!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(saved!.usd).toBeGreaterThan(0);
    chat.stop();
    await sending;
    expect((await onDisk(host)).map((c) => c.rows.at(-1)!.kind)).toEqual(['end']);
  });

  it.each<[string, FakeReply, () => boolean]>([
    ['Claude writes', open, () => of('text').length === 1],
    [
      'a change waits for an OK',
      operations('Remove', { op: 'remove_nodes', doc: 'Home', nodes: ['gauge'] }),
      () => of('approve').length === 1,
    ],
    ['a question is open', question, () => of('question').length === 1],
  ])('ends the work and saves the chat before the project closes while %s', async (...given) => {
    const [, reply, ready] = given;
    const { api, host, chat } = setupChat([edit('Dim', 0.5), reply, say('Never read.')]);
    const sending = chat.send('Dim the gauge', []);
    await expect.poll(ready).toBe(true);
    await chat.finish();
    expect(useChat.getState().busy).toBe(false);
    const [saved] = await onDisk(host);
    expect(saved!.rows.map((r) => r.kind).slice(-2)).toEqual(['notice', 'end']);
    expect(saved!.rows.some((r) => 'open' in r && r.open)).toBe(false);
    expect(saved!.messages.at(-1)!.role).toBe('user');
    chat.dispose();
    await sending;
    expect(api.requests).toHaveLength(2);
    // It opens again, and Claude knows what was done.
    const again = setupChat([say('The gauge is dim.')], host);
    await again.chat.open();
    await again.chat.openSaved(saved!.id);
    await again.chat.send('Where were we?', []);
    expect(again.api.requests[0]!.text).toContain('Dim the gauge');
    expect(notices().filter((t) => t !== 'Stopped.')).toEqual([]);
  });

  it('waits for a tool that runs, but not for one that hangs', async () => {
    const { host, chat } = setupChat([
      { blocks: [call('save_project')] },
      { blocks: [call('save_project')] },
      say('Never read.'),
    ]);
    allow({ save: 'allow' });
    let written = (): void => {};
    host.save = () =>
      new Promise((done) => {
        written = () => done(1);
      });
    const running = () => expect.poll(() => of('tool').at(-1)?.status).toBe('running');
    void chat.send('Save', []);
    await running();
    let finished = false;
    const finishing = chat.finish().then(() => (finished = true));
    await new Promise((done) => setTimeout(done, 50));
    expect(finished).toBe(false);
    written();
    await finishing;
    expect(of('tool')[0]!.status).toBe('ok');

    void chat.send('Save again', []);
    await running();
    vi.useFakeTimers();
    try {
      const late = chat.finish();
      await vi.advanceTimersByTimeAsync(5_000);
      await late;
    } finally {
      vi.useRealTimers();
    }
    const [saved] = await onDisk(host);
    expect(saved!.rows.at(-1)).toMatchObject({ kind: 'tool', status: 'failed' });
    expect(saved!.messages.at(-1)!.role).toBe('user');
  });

  it('keeps the chat also when the project closes without waiting', async () => {
    const { host, chat } = setupChat([edit('Dim', 0.5), open]);
    const sending = chat.send('Dim the gauge', []);
    await expect.poll(() => of('text').length).toBe(1);
    const title = await onDisk(host).then((list) => list[0]!.title);
    // Not even the first step was reached.
    chat.dispose();
    await sending;
    const early = setupChat([open], host);
    const second = early.chat.send('Another chat', []);
    await expect.poll(() => of('text').length).toBe(1);
    early.chat.dispose();
    await second;
    await expect.poll(async () => (await onDisk(host)).map((c) => c.title)).toHaveLength(2);
    expect((await onDisk(host)).map((c) => c.title)).toEqual(['Another chat', title]);
  });

  it('does not take a summary that did not work out for one', async () => {
    const { api, host, chat } = setupChat([
      say('First answer.'),
      { blocks: [{ compaction: null }, { text: 'Second answer.' }] },
      say('Third answer.'),
    ]);
    await chat.send('First', []);
    await chat.send('Second', []);
    expect(notices()).toEqual([]);
    const [saved] = await onDisk(host);
    expect(JSON.stringify(saved!.messages)).toContain('First answer.');
    expect(JSON.stringify(saved!.messages)).not.toContain('compaction');
    // In this chat the reply goes back as it came.
    await chat.send('Third', []);
    expect(api.requests[2]!.body.messages[3].content[0]).toMatchObject({
      type: 'compaction',
      content: null,
    });
  });

  it('never sends half an emoji, which the API would refuse', async () => {
    const { api, host, chat } = setupChat([{ blocks: [call('get_project')] }, say('Done.')]);
    const project = host.store.listDocs('project')[0]!;
    host.store.apply(setDocField(project.id, '/name', 'Half \ud83d'));
    await chat.send('A \ud83d\ud83d half, a \\ud83d word and a 😀', []);
    const { text, body } = api.requests[1]!;
    expect(/\\ud[89a-f]/.test(text.replaceAll('\\\\', ''))).toBe(false);
    expect(body.messages[0].content[0].text).toContain(
      'A \ufffd\ufffd half, a \\ud83d word and a 😀',
    );
    expect(JSON.stringify(body.messages[2])).toContain('Half \ufffd');
  });

  it('stores only what can be sent again', () => {
    const call = { type: 'tool_use' as const, id: 't1', name: 'x', input: {} };
    const long = 'y'.repeat(5000);
    const result = { type: 'tool_result' as const, tool_use_id: 't1', content: long };
    const turns = Array.from({ length: 6 }, () => [
      { role: 'assistant' as const, content: [call] },
      { role: 'user' as const, content: [result] },
    ]).flat();
    const out = storedMessages([
      { role: 'user', content: 'before the summary' },
      {
        role: 'assistant',
        content: [{ type: 'compaction', content: 'sum', encrypted_content: '' }],
      },
      ...turns,
      { role: 'assistant', content: [call] },
    ]);
    expect(JSON.stringify(out)).not.toContain('before the summary');
    // The open call at the end is gone; old results are cut, new ones whole.
    expect(out.at(-1)!.role).toBe('user');
    const length = (i: number) => JSON.stringify(out.at(i)).length;
    expect(length(2)).toBeLessThan(900);
    expect(length(-1)).toBeGreaterThan(5000);
  });

  it('keeps the summary when the project closes during the call that came with it', () => {
    const sum = { type: 'compaction' as const, content: 'sum', encrypted_content: 'enc' };
    const out = storedMessages([
      { role: 'user', content: 'before the summary' },
      {
        role: 'assistant',
        content: [
          sum,
          { type: 'text', text: ' ' },
          { type: 'text', text: 'I save.' },
          { type: 'tool_use', id: 't1', name: 'save_project', input: {} },
        ],
      },
    ]);
    expect(out).toEqual([{ role: 'assistant', content: [sum, { type: 'text', text: 'I save.' }] }]);
  });

  it('does not lose the other chats when their list cannot be read once', async () => {
    const { host, chat } = setupChat([say('One.')]);
    await chat.send('First', []);
    chat.dispose();
    const { fs } = host.platform;
    const { readText } = fs;
    let busy = 1;
    fs.readText = (path) =>
      path.endsWith('index.json') && busy-- > 0
        ? Promise.reject(new Error('used by another process'))
        : readText.call(fs, path);
    const again = setupChat([say('Two.')], host);
    await again.chat.send('Second', []);
    expect((await onDisk(host)).map((c) => c.title)).toEqual(['Second', 'First']);
    // Held for longer: it is told, and nothing is written over the list.
    busy = 99;
    await again.chat.open();
    expect(notices().at(-1)).toContain('used by another process');
    await again.chat.send('More', []);
    busy = 0;
    expect((await onDisk(host)).map((c) => c.title)).toEqual(['Second', 'First']);
  });
});

describe('11.7.3 spending', () => {
  it('adds up every step of a reply at its own price', () => {
    const step = {
      input_tokens: 1_000_000,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_creation: null,
    };
    const usage = {
      ...step,
      iterations: [
        { ...step, type: 'compaction' as const },
        { ...step, type: 'message' as const, model: null },
        { ...step, type: 'fallback_message' as const, model: 'claude-opus-4-8' },
      ],
    };
    expect(replyCost('claude-opus-5-5', usage)).toBeCloseTo(4 + 4 + 5);
    expect(
      replyCost('claude-sonnet-5-5', {
        ...step,
        input_tokens: 0,
        cache_read_input_tokens: 1_000_000,
        cache_creation_input_tokens: 2_000_000,
        cache_creation: {
          ephemeral_5m_input_tokens: 1_000_000,
          ephemeral_1h_input_tokens: 1_000_000,
        },
      }),
    ).toBeCloseTo(0.1 + 2.5 + 4);
    // An unknown model counts at the highest price, not at none.
    expect(replyCost('claude-next', step)).toBe(8);
  });

  it('shows small amounts without pretending they are free', () => {
    expect([0, 0.001, 0.014, 2].map(money)).toEqual(['$0.00', 'less than $0.01', '$0.01', '$2.00']);
  });
});

describe('11.7.5 Ask, Build and permissions', () => {
  const remove = (node: string): FakeReply =>
    operations('Remove', { op: 'remove_nodes', doc: 'Home', nodes: [node] });
  const card = () => vi.waitFor(() => expect(of('approve').some((r) => r.open)).toBe(true));
  /** Sends, waits for the approval card and answers it. */
  async function answered(chat: ClaudeChat, answer: 'allow' | 'chat' | 'deny') {
    const sent = chat.send('Remove the gauge', []);
    await card();
    expect(of('approve')[0]!.title).toBe('Claude wants to delete');
    expect(of('approve')[0]!.items[0]).toBe('gauge in Home');
    chat.approve(answer);
    await sent;
  }

  it('asks before deleting and deletes once allowed', async () => {
    const { host, chat } = setupChat([remove('gauge'), say('Gone.')]);
    await answered(chat, 'allow');
    expect(hasLayer(host, 'gauge')).toBe(false);
    expect(of('approve')[0]).toMatchObject({ open: false, answer: 'allow' });
    expect(of('tool')[0]!.status).toBe('ok');
  });

  it('keeps the layer when the user says no, and tells Claude not to work around it', async () => {
    const { api, host, chat } = setupChat([remove('gauge'), say('Kept.')]);
    await answered(chat, 'deny');
    expect(hasLayer(host, 'gauge')).toBe(true);
    expect(of('tool')[0]!.status).toBe('failed');
    const result = JSON.stringify(api.requests[1]!.body.messages[2].content[0]);
    expect(result).toContain('said no');
    expect(result).toContain('Do not do it another way');
  });

  it('asks once for the rest of the chat after "Allow for this chat"', async () => {
    const { host, chat } = setupChat([remove('gauge'), remove('range'), say('Done.')]);
    await answered(chat, 'chat');
    expect(hasLayer(host, 'gauge')).toBe(false);
    expect(hasLayer(host, 'range')).toBe(false);
    expect(of('approve')).toHaveLength(1);
  });

  it('refuses without asking what the user never allows', async () => {
    const { api, host, chat } = setupChat([remove('gauge'), say('I may not.')]);
    allow({ delete: 'never' });
    await chat.send('Remove the gauge', []);
    expect(of('approve')).toHaveLength(0);
    expect(hasLayer(host, 'gauge')).toBe(true);
    expect(JSON.stringify(api.requests[1]!.body.messages[2].content[0])).toContain(
      'does not let you delete',
    );
  });

  it('answers "no" when the user stops while a card is open', async () => {
    const { api, host, chat } = setupChat([remove('gauge'), say('Never read.')]);
    const sent = chat.send('Remove the gauge', []);
    await card();
    chat.stop();
    await sent;
    expect(hasLayer(host, 'gauge')).toBe(true);
    expect(of('approve')[0]).toMatchObject({ open: false, answer: 'deny' });
    expect(api.requests).toHaveLength(1);
    expect(of('tool')[0]!.detail).toContain('the user pressed Stop');
  });

  // Home holds clock, gauge, gearLabel, gear (with four letters), range and themeButton.
  it.each<[string, object, string[]]>([
    ['by its place', { op: 'remove', path: '/root/children/1' }, ['gauge in Home']],
    [
      'by a field of its group',
      { op: 'remove', node: 'gear', path: '/children' },
      ['gearP', 'gearR', 'gearN', 'gearD'].map((n) => `${n} in Home`),
    ],
    [
      'by writing its group anew',
      { op: 'set', path: '/root/children', value: [] },
      ['clock', 'gauge', 'gearLabel', 'gear', 'range', 'themeButton'].map((n) => `${n} in Home`),
    ],
    [
      'by writing the screen anew',
      { op: 'set', path: '/root', value: { id: 'n_new', type: 'group', name: 'root' } },
      ['everything in Home'],
    ],
  ])('asks when a layer goes %s', async (_how, op, items) => {
    const { host, chat } = setupChat([operations('Tidy up', { doc: 'Home', ...op }), say('Ok.')]);
    const before = host.store.history().applied;
    const sent = chat.send('Tidy up', []);
    await card();
    expect(of('approve')[0]).toMatchObject({ title: 'Claude wants to delete', items });
    chat.approve('deny');
    await sent;
    expect(host.store.history().applied).toBe(before);
    expect(hasLayer(host, 'gearP')).toBe(true);
  });

  it('does not ask about layers that only move or change', async () => {
    const { host, chat } = setupChat([
      operations(
        'Regroup',
        { op: 'move_nodes', doc: 'Home', nodes: ['range'], parent: 'gear' },
        { op: 'set', doc: 'Home', node: 'clock', path: '/props/opacity', value: 0.5 },
        { op: 'add_nodes', doc: 'Home', nodes: [{ type: 'text', name: 'extra' }] },
        { op: 'remove_nodes', doc: 'Home', nodes: ['extra'] },
      ),
      say('Done.'),
    ]);
    await chat.send('Regroup', []);
    expect(of('approve')).toEqual([]);
    expect(of('tool')[0]!.status).toBe('ok');
    expect(hasLayer(host, 'extra')).toBe(false);
  });

  it('does not ask about an edit that fails anyway, or that only looks', async () => {
    const gone = { op: 'remove_nodes', doc: 'Home', nodes: ['gauge'] };
    const { host, chat } = setupChat([
      operations('Remove', gone, { op: 'remove_nodes', doc: 'Home', nodes: ['no_such_node'] }),
      { blocks: [call('edit_project', { label: 'Try', operations: [gone], dryRun: true })] },
      say('It would work.'),
    ]);
    await chat.send('Remove the gauge', []);
    expect(of('approve')).toEqual([]);
    expect(of('tool').map((t) => t.status)).toEqual(['failed', 'ok']);
    expect(hasLayer(host, 'gauge')).toBe(true);
  });

  it('asks again when the project has changed so that more would go', async () => {
    const { host, chat } = setupChat([
      operations('Empty the row', { op: 'remove', doc: 'Home', node: 'gear', path: '/children' }),
      say('Done.'),
    ]);
    const sent = chat.send('Empty the gear row', []);
    await card();
    const home = host.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!;
    host.store.apply(moveNodes(home.id, ['n_gauge'], 'n_gear'));
    chat.approve('allow');
    await vi.waitFor(() => expect(of('approve')).toHaveLength(2));
    expect(of('approve')[1]!.items).toContain('gauge in Home');
    chat.approve('deny');
    await sent;
    expect(hasLayer(host, 'gauge')).toBe(true);
    expect(hasLayer(host, 'gearP')).toBe(true);
  });

  it('counts a call by all it does', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path d="M0 0h9v9z"/></svg>';
    const { api, host, chat } = setupChat([
      { blocks: [call('import_svg', { doc: 'Home', name: 'mark.svg', text: svg })] },
      operations('Drop the media', { op: 'delete_document', doc: 'media' }),
      operations('New field', {
        op: 'set',
        doc: 'media',
        path: '/fields/volume',
        value: { kind: 'value', type: 'number', value: 0 },
      }),
      say('I may not.'),
    ]);
    const before = host.store.history().applied;
    allow({ change: 'never', data: 'never' });
    await chat.send('Go', []);
    const said = api.requests
      .slice(1)
      .map((r) => JSON.stringify(r.body.messages.at(-1).content))
      .map((t) => /does not let you ([a-z ]+) \(/.exec(t)?.[1]);
    expect(said).toEqual(['change the project', 'change data', 'change data']);
    expect(host.store.history().applied).toBe(before);
  });
});
