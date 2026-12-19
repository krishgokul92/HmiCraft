/** 11 § 11.2 the protocol, and § 11.3 the guide the tools serve. */
import { isJsonObject, type JsonObject } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { editProject } from './edits';
import { GUIDE_TOPICS, sectionOf, tableOfContents } from './guide';
import designPage from './guide/design.md?raw';
import startPage from './guide/start.md?raw';
import { INSTRUCTIONS, handleMcpMessage } from './mcp';
import { setupTools as setup, templateStore } from './test-host';
import { TOOLS } from './tools';

describe('11.3 guide', () => {
  it('every topic loads; long ones give sections', async () => {
    const { call } = setup();
    const guide = async (topic: string, section?: string) =>
      await call('get_guide', { topic, ...(section !== undefined ? { section } : {}) });
    for (const t of GUIDE_TOPICS) expect((await guide(t.id)).ok).toBe(true);
    expect((await guide('data-model')).text).toContain('- 2.6.6 arc');
    const arc = (await guide('data-model', '2.6.6')).text;
    expect(arc).toMatch(/^### 2\.6\.6 `arc`/);
    expect(arc).not.toContain('2.6.7');
    expect((await guide('behavior', 'Easing')).text).toContain('### Easing');
    expect((await guide('behavior', 'nothing here')).ok).toBe(false);
  });

  it('sections end at the next heading of the same level, and code is not a heading', () => {
    const page = '# T\n## A\n```\n# not me\n```\n### A1\nx\n## B\ny';
    expect(tableOfContents(page)).toBe('- A\n  - A1\n- B');
    expect(sectionOf(page, 'a')).toBe('## A\n```\n# not me\n```\n### A1\nx');
  });

  it('the examples of the start page are valid edits without new errors', () => {
    const store = templateStore('cluster');
    const screen = store.listDocs('screen')[0]!.id;
    const blocks = [...startPage.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (m) => JSON.parse(m[1]!) as JsonObject,
    );
    const nodes = blocks.filter((b) => b['type'] !== undefined);
    const groups = blocks.filter((b) => b['states'] !== undefined);
    expect([nodes.length, groups.length]).toEqual([1, 1]);
    const inline = [...startPage.matchAll(/`(\{ "[^\n]*?\})`/g)].map((m) => m[1]!);
    const example = (has: string) => JSON.parse(inline.find((s) => s.includes(has))!) as JsonObject;
    const fields = JSON.parse(`{${/`("fields": [^\n]*?)`/.exec(startPage)![1]!}}`) as JsonObject;
    const setId = (n: JsonObject, name: string, id: string): void => {
      if (n['name'] === name) n['id'] = id;
      const children = n['children'];
      if (Array.isArray(children))
        for (const c of children) if (isJsonObject(c)) setId(c, name, id);
    };
    setId(nodes[0]!, 'speed', 'n_speed');
    setId(nodes[0]!, 'speedPanel', 'n_panel');
    const trigger = { ...example('"on": "click"'), on: 'created' };
    const r = editProject(
      store,
      [
        { op: 'create_document', kind: 'data', name: 'vehicle', data: fields },
        { op: 'create_document', kind: 'screen', id: 'scr_media', name: 'Media' },
        { op: 'add_nodes', doc: screen, nodes },
        { op: 'set', doc: screen, path: '/stateGroups/-', value: groups[0]! },
        { op: 'set', doc: screen, path: '/animations/-', value: example('"intro"') },
        { op: 'set', doc: screen, path: '/triggers/-', value: trigger },
        { op: 'set_props', doc: screen, node: 'root', props: { fill: example('"linear"') } },
      ],
      { label: 'Example', device: { width: 1920, height: 720 } },
    );
    expect(r.newProblems.filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('names only topics and props that exist', async () => {
    const { call } = setup();
    for (const m of startPage.split('Other topics:')[1]!.matchAll(/`([a-z-]+)`/g))
      expect(GUIDE_TOPICS.map((t) => t.id)).toContain(m[1]);
    expect(designPage).toContain('tabularNumbers');
    expect((await call('describe_node', { type: 'text' })).text).toContain('tabularNumbers');
    const named = [...startPage.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1]!);
    for (const n of named.filter((x) => !x.startsWith('n_')))
      expect([...TOOLS.map((t) => t.name), 'create_document']).toContain(n);
  });
});

describe('11.2 protocol', () => {
  const options = () => {
    const clients: string[] = [];
    const { tools } = setup();
    return { clients, tools, version: '0.1.0', onClient: (n: string) => void clients.push(n) };
  };
  const send = async (message: unknown, o = options()) => {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    const out = await handleMcpMessage(text, o);
    return out === null ? null : (JSON.parse(out) as Record<string, JsonObject>);
  };
  const request = (method: string, params?: unknown, o = options()) =>
    send({ jsonrpc: '2.0', id: 1, method, params }, o);

  it('initializes with the revision the client asked for, or the newest', async () => {
    const o = options();
    const init = async (protocolVersion: string) =>
      (await request('initialize', { protocolVersion, clientInfo: { name: 'claude-code' } }, o))![
        'result'
      ]!;
    expect((await init('2025-06-18'))['protocolVersion']).toBe('2025-06-18');
    const newest = await init('2031-01-01');
    expect(newest['protocolVersion']).toBe('2025-11-25');
    expect(newest['instructions']).toBe(INSTRUCTIONS);
    expect(o.clients).toEqual(['claude-code', 'claude-code']);
  });

  it('lists and calls tools; failures are results', async () => {
    const list = await request('tools/list');
    expect((list!['result']!['tools'] as unknown[]).length).toBe(TOOLS.length);
    expect(await request('tools/call', { name: 'get_project' })).toMatchObject({
      id: 1,
      result: { content: [{ type: 'text' }] },
    });
    expect(await request('tools/call', { name: 'read_document', arguments: {} })).toMatchObject({
      result: { isError: true },
    });
  });

  it('answers nothing to notifications and responses, and errors to bad messages', async () => {
    expect(await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await send({ jsonrpc: '2.0', id: 1, result: {} })).toBeNull();
    expect(await send('{')).toMatchObject({ error: { code: -32700 } });
    expect(await send('[]')).toMatchObject({ error: { code: -32600 } });
    expect(await request('server/discover')).toMatchObject({ id: 1, error: { code: -32601 } });
    expect(await request('tools/call', { name: 'rm' })).toMatchObject({ error: { code: -32602 } });
    expect(await request('ping')).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });
});
