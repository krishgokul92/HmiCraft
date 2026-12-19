import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AGENT_LABEL } from '../edits';
import { fakeCanvas, testHost, type TestHost } from '../test-host';
import { TOOLS, ToolQueue } from '../tools';
import { useAgent } from '../agent-store';
import { ClaudeChat } from './chat';
import { useChat, type ChatRow } from './chat-store';
import { storedMessages } from './chat-files';
import { FakeClaudeApi, type FakeReply } from './fake-api';
import { CHAT_TOOLS } from './harness';
import { money, replyCost } from './models';
import { DEFAULT_PERMISSIONS } from './permissions';

const edit = (label: string, opacity: number): FakeReply => ({
  blocks: [
    {
      tool: 'edit_project',
      input: {
        label,
        operations: [{ op: 'set_props', doc: 'Home', node: 'gauge', props: { opacity } }],
      },
    },
  ],
});

const picture = {
  mime: 'image/png' as const,
  base64: 'AAAA',
  url: 'data:x',
  name: 'My Sketch.png',
  original: new Uint8Array([1, 2, 3]),
};
const look: FakeReply = { blocks: [{ tool: 'screenshot', input: { doc: 'Home' } }] };

function setup(script: FakeReply[]) {
  const api = new FakeClaudeApi(script);
  const host = testHost();
  const chat = new ClaudeChat(
    {
      claudeApi: api,
      shell: { reveal: () => {}, openExternal: () => {} },
      fs: host.platform.fs,
    },
    host,
    new ToolQueue(),
  );
  return { api, host, chat };
}

const rows = () => useChat.getState().rows;
const of = <K extends ChatRow['kind']>(kind: K) =>
  rows().filter((r): r is Extract<ChatRow, { kind: K }> & { id: number } => r.kind === kind);
const opacityOf = (host: TestHost): unknown =>
  JSON.stringify(host.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!.data).match(
    /"name":"gauge".*?"opacity":([\d.]+)/,
  )?.[1];

beforeEach(() => {
  fakeCanvas();
  localStorage.clear();
  useChat.setState({
    settings: {
      model: 'claude-opus-5-5',
      effort: 'medium',
      limitUsd: 2,
      mode: 'build',
      permissions: DEFAULT_PERMISSIONS,
    },
    spend: { month: '2026-12', usd: 0 },
    draft: '',
  });
  useAgent.getState().setSettings({ access: 'edit' });
});

describe('11.7.2 the loop', () => {
  it('sends what is open with the message, and shows and prices the reply', async () => {
    const { api, host, chat } = setup([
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
    const { api, host, chat } = setup([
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
    const { api, host, chat } = setup([edit('Dim', 0.5), { blocks: [{ text: 'I may not.' }] }]);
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
    const { api, chat } = setup([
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

  it('stops a reply, and keeps what was written and the conversation', async () => {
    const { api, chat } = setup([{ blocks: [{ text: 'Half of' }], hang: true }]);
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
    const { api, host, chat } = setup([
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
    const { api, host, chat } = setup([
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
    const { api, chat } = setup([
      { blocks: [{ text: 'Fine.' }] },
      { blocks: [{ tool: 'get_project', input: {} }] },
      { blocks: [{ text: 'I' }], stop: 'refusal' },
    ]);
    await chat.send('First', []);
    await chat.send('Second', []);
    expect(of('notice')[0]!.text).toContain('taken out of the conversation');
    expect(useChat.getState().draft).toBe('Second');
    await chat.send('Third', []);
    const texts = api.requests[3]!.body.messages.map((m: { content: unknown }) =>
      JSON.stringify(m.content),
    );
    expect(texts).toHaveLength(3);
    expect(texts.join()).not.toContain('Second');
  });

  it('repeats a reply that broke off or came back damaged', async () => {
    const { api, chat } = setup([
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
    const { api, chat } = setup([{ error: bad }, { blocks: [{ text: 'Plain.' }] }]);
    await chat.send('Go', []);
    expect(api.requests[1]!.beta).toBe('');
    expect(api.requests[1]!.body.fallbacks).toBeUndefined();
    expect(api.requests[1]!.body.thinking).toEqual({ type: 'adaptive' });
    expect(of('text')[0]!.text).toBe('Plain.');
  });

  it('says in plain words what went wrong', async () => {
    const bad = { status: 400, type: 'invalid_request_error', message: 'Credit balance too low' };
    const { api, chat } = setup([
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
    const { api, chat } = setup([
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
    const { api, chat } = setup([{ blocks: [{ text: 'Half' }], hang: true }]);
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
    const { api, chat } = setup([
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
    const { api, chat } = setup([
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
    const { api, chat } = setup([edit('A', 0.5), end, edit('B', 0.6), end, edit('C', 0.7), end]);
    await chat.send('Go', []);
    expect(api.requests).toHaveLength(6);
    expect(of('note')).toHaveLength(2);
    expect(of('notice')[0]!.text).toBe('Still open: the result has not been looked at.');
  });

  it('does not disturb a message without edits', async () => {
    const { api, chat } = setup([{ blocks: [{ text: 'It looks fine.' }] }]);
    await chat.send('Is it fine?', []);
    expect(api.requests).toHaveLength(1);
  });

  it('gives advice when the same call fails three times', async () => {
    const wrong: FakeReply = { blocks: [{ tool: 'read_document', input: { doc: 'Nowhere' } }] };
    const { api, chat } = setup([wrong, wrong, wrong, { blocks: [{ text: 'I give up.' }] }]);
    await chat.send('Go', []);
    const results = [1, 2, 3].map((i) =>
      JSON.stringify(api.requests[i]!.body.messages.at(-1).content),
    );
    expect(results.map((r) => r.includes('failed 3 times'))).toEqual([false, false, true]);
  });

  it('saves a chat and goes on with it later, without pictures and reasoning', async () => {
    const first = setup([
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

    const api = new FakeClaudeApi([{ blocks: [{ text: 'Still dark.' }] }]);
    const chat = new ClaudeChat(
      {
        claudeApi: api,
        shell: { reveal: () => {}, openExternal: () => {} },
        fs: first.host.platform.fs,
      },
      first.host,
      new ToolQueue(),
    );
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
  const remove = (node: string): FakeReply => ({
    blocks: [
      {
        tool: 'edit_project',
        input: {
          label: 'Remove',
          operations: [{ op: 'remove_nodes', doc: 'Home', nodes: [node] }],
        },
      },
    ],
  });
  const hasGauge = (host: TestHost) =>
    JSON.stringify(
      host.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!.data,
    ).includes('"name":"gauge"');
  /** Sends, waits for the approval card and answers it. */
  async function answered(chat: ClaudeChat, answer: 'allow' | 'chat' | 'deny') {
    const sent = chat.send('Remove the gauge', []);
    await vi.waitFor(() => expect(of('approve').some((r) => r.open)).toBe(true));
    expect(of('approve')[0]!.title).toBe('Claude wants to delete');
    expect(of('approve')[0]!.items[0]).toBe('gauge in Home');
    chat.approve(answer);
    await sent;
  }

  it('asks before deleting and deletes once allowed', async () => {
    const { host, chat } = setup([remove('gauge'), { blocks: [{ text: 'Gone.' }] }]);
    await answered(chat, 'allow');
    expect(hasGauge(host)).toBe(false);
    expect(of('approve')[0]).toMatchObject({ open: false, answer: 'allow' });
    expect(of('tool')[0]!.status).toBe('ok');
  });

  it('keeps the layer when the user says no, and tells Claude not to work around it', async () => {
    const { api, host, chat } = setup([remove('gauge'), { blocks: [{ text: 'Kept.' }] }]);
    await answered(chat, 'deny');
    expect(hasGauge(host)).toBe(true);
    expect(of('tool')[0]!.status).toBe('failed');
    const result = JSON.stringify(api.requests[1]!.body.messages[2].content[0]);
    expect(result).toContain('said no');
    expect(result).toContain('Do not do it another way');
  });

  it('asks once for the rest of the chat after "Allow for this chat"', async () => {
    const { host, chat } = setup([
      remove('gauge'),
      remove('no_such_node'),
      { blocks: [{ text: 'Done.' }] },
    ]);
    await answered(chat, 'chat');
    expect(hasGauge(host)).toBe(false);
    expect(of('approve')).toHaveLength(1);
    // The second delete ran without a card (and failed for its own reason).
    expect(of('tool').map((t) => t.status)).toEqual(['ok', 'failed']);
  });

  it('refuses without asking what the user never allows', async () => {
    const { api, host, chat } = setup([remove('gauge'), { blocks: [{ text: 'I may not.' }] }]);
    useChat.getState().setSettings({
      permissions: { ...DEFAULT_PERMISSIONS, delete: 'never' },
    });
    await chat.send('Remove the gauge', []);
    expect(of('approve')).toHaveLength(0);
    expect(hasGauge(host)).toBe(true);
    expect(JSON.stringify(api.requests[1]!.body.messages[2].content[0])).toContain(
      'does not let you delete',
    );
  });

  it('answers "no" when the user stops while a card is open', async () => {
    const { host, chat } = setup([remove('gauge'), { blocks: [{ text: 'Stopped.' }] }]);
    const sent = chat.send('Remove the gauge', []);
    await vi.waitFor(() => expect(of('approve').some((r) => r.open)).toBe(true));
    chat.stop();
    await sent;
    expect(hasGauge(host)).toBe(true);
    expect(of('approve')[0]).toMatchObject({ open: false, answer: 'deny' });
  });
});
