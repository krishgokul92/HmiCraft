/** 11 § 11.2 and § 11.6: the Claude link's life cycle, its dialog, and the project setup file. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import type { AgentServer } from '../platform/types';
import { AgentDialog } from './AgentDialog';
import { AgentLink, addCommand } from './agent-link';
import { loadAgentSettings, useAgent } from './agent-store';
import { testHost } from './test-host';

/** A stand-in for `src-tauri/src/agent.rs`. */
class FakeServer implements AgentServer {
  running: { port: number; onMessage: (m: { id: number; text: string }) => void } | null = null;
  readonly replies = new Map<number, string | null>();
  readonly log: string[] = [];
  token = 'token-1';
  fail: string | null = null;

  async start(
    o: { port: number; renewToken: boolean },
    onMessage: (m: { id: number; text: string }) => void,
  ) {
    await Promise.resolve();
    this.log.push('start');
    if (this.fail !== null) throw new Error(this.fail);
    if (o.renewToken) this.token = 'token-2';
    this.running = { port: o.port, onMessage };
    return { url: `http://127.0.0.1:${o.port}/mcp`, token: this.token };
  }

  async stop() {
    await Promise.resolve();
    this.log.push('stop');
    this.running = null;
  }

  reply(id: number, text: string | null) {
    this.replies.set(id, text);
    return Promise.resolve(true);
  }

  private nextId = 0;
  /** A message from Claude; resolves with the answer. */
  async send(message: object): Promise<unknown> {
    const id = ++this.nextId;
    this.running!.onMessage({ id, text: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }) });
    await waitFor(() => expect(this.replies.has(id)).toBe(true));
    const text = this.replies.get(id);
    return text === null || text === undefined ? null : (JSON.parse(text) as unknown);
  }
}

const links: AgentLink[] = [];
function setup(files: Record<string, string> = {}) {
  const server = new FakeServer();
  const host = testHost();
  const platform = new MemoryPlatform({
    agentServer: server,
    files: Object.fromEntries(
      Object.entries({ 'project.hmc.json': '{}', ...files }).map(([k, v]) => [
        `${host.root}/${k}`,
        v,
      ]),
    ),
  });
  const edits: string[] = [];
  const link = new AgentLink(platform, host, {
    version: '1.2.3',
    onEdit: (label) => edits.push(label),
  });
  links.push(link);
  const read = (name: string) => platform.fs.readText(`${host.root}/${name}`);
  return { server, host, platform, link, edits, read };
}

beforeEach(() => {
  localStorage.clear();
  useAgent.setState({ dialogOpen: false, settings: loadAgentSettings() });
});
afterEach(() => {
  cleanup();
  for (const l of links.splice(0)) l.dispose();
});

describe('11.2 the link', () => {
  it('is off until started, and stops a leftover server', async () => {
    const { server } = setup();
    await waitFor(() => expect(server.log).toEqual(['stop']));
    expect(useAgent.getState().status).toBe('off');
  });

  it('answers messages, shows who connected and what was done', async () => {
    const { server, link, edits, host } = setup();
    await link.start();
    expect(useAgent.getState().status).toBe('on');
    const init = await server.send({
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code' } },
    });
    expect(init).toMatchObject({ result: { serverInfo: { name: 'hmicraft', version: '1.2.3' } } });
    expect(useAgent.getState().client).toBe('claude-code');
    expect(await server.send({ method: 'notifications/initialized', id: undefined })).toBeNull();
    const call = (name: string, args: object) =>
      server.send({ method: 'tools/call', params: { name, arguments: args } });
    await call('get_project', {});
    await call('edit_project', {
      label: 'Dim the gauge',
      operations: [{ op: 'set_props', doc: 'Home', node: 'gauge', props: { opacity: 0.5 } }],
    });
    expect(host.store.undoLabel()).toBe('Claude: Dim the gauge');
    expect(edits).toEqual(['Dim the gauge']);
    expect(useAgent.getState().activity.map((a) => a.title)).toEqual([
      'Edit the project',
      'Project overview',
    ]);
  });

  it('changes of access apply at once', async () => {
    const { server, link } = setup();
    await link.start();
    useAgent.getState().setSettings({ access: 'look' });
    const r = await server.send({ method: 'tools/call', params: { name: 'undo', arguments: {} } });
    expect(JSON.stringify(r)).toContain('look only');
  });

  it('starts and stops in order, and reports failures', async () => {
    const { server, link } = setup();
    server.fail = 'Port 7430 is used by another program.';
    await link.start();
    expect(useAgent.getState()).toMatchObject({ status: 'error', error: server.fail });
    server.fail = null;
    void link.start();
    void link.stop();
    void link.start();
    await waitFor(() => expect(useAgent.getState().status).toBe('on'));
    expect(server.running).not.toBeNull();
    link.dispose();
    await waitFor(() => expect(server.running).toBeNull());
    expect(useAgent.getState().status).toBe('off');
  });

  it('starts by itself only when the user asked for that', async () => {
    useAgent.getState().setSettings({ autoStart: true });
    const { server } = setup();
    await waitFor(() => expect(useAgent.getState().status).toBe('on'));
    expect(server.log).toEqual(['stop', 'start']);
    expect(loadAgentSettings().autoStart).toBe(true);
  });
});

describe('11.6 project setup file', () => {
  it('writes .mcp.json and keeps it out of Git', async () => {
    const { link, read } = setup({ '.gitignore': '.hmicraft/' });
    expect((await link.setUpProjectFolder()).ok).toBe(false);
    await link.start();
    expect((await link.setUpProjectFolder()).ok).toBe(true);
    expect(JSON.parse(await read('.mcp.json'))).toEqual({
      mcpServers: {
        hmicraft: {
          type: 'http',
          url: 'http://127.0.0.1:7430/mcp',
          headers: { Authorization: 'Bearer token-1' },
        },
      },
    });
    expect(await read('.gitignore')).toBe('.hmicraft/\n.mcp.json\n');
    // Again, with a new token: replaced, and .gitignore stays as it is.
    await link.start(true);
    expect((await link.setUpProjectFolder()).ok).toBe(true);
    expect(await read('.mcp.json')).toContain('token-2');
    expect(await read('.gitignore')).toBe('.hmicraft/\n.mcp.json\n');
  });

  it('leaves a file with other servers, or one it cannot read, alone', async () => {
    for (const text of ['{"mcpServers":{"github":{}}}', '{"mcpServers":{},"x":1}', 'not json']) {
      const { link, read } = setup({ '.mcp.json': text });
      await link.start();
      const r = await link.setUpProjectFolder();
      expect(r.ok).toBe(false);
      expect(await read('.mcp.json')).toBe(text);
      await expect(read('.gitignore')).rejects.toThrow();
    }
  });
});

describe('11.6 dialog', () => {
  it('starts, offers the setup, and stops', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { link, server } = setup();
    useAgent.getState().setDialogOpen(true);
    render(<AgentDialog link={link} />);
    fireEvent.click(screen.getByLabelText(/Look only/));
    expect(useAgent.getState().settings.access).toBe('look');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByText(/Waiting for Claude Code/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
    expect(writeText).toHaveBeenCalledWith(addCommand(useAgent.getState().info!));
    fireEvent.click(screen.getByRole('button', { name: 'Set up this project folder' }));
    await screen.findByText(/Start a new Claude Code session/);
    await server.send({ method: 'tools/call', params: { name: 'undo', arguments: {} } });
    await screen.findByText('(failed)', { exact: false });
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await screen.findByRole('button', { name: 'Start' });
    await waitFor(() => expect(server.running).toBeNull());
  });

  it('says so where no server can run', () => {
    const host = testHost();
    const link = new AgentLink(new MemoryPlatform(), host, { version: '1', onEdit: () => {} });
    links.push(link);
    useAgent.getState().setDialogOpen(true);
    render(<AgentDialog link={link} />);
    expect(screen.getByText(/needs the HmiCraft desktop app/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
  });
});
