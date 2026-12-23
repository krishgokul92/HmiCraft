/** The chat over a headless project and a scripted Claude, for tests. */
import { useAgent } from '../agent-store';
import { fakeCanvas, testHost, type TestHost } from '../test-host';
import { ToolQueue } from '../tools';
import { ClaudeChat } from './chat';
import { useChat, type ChatRow, type ChatRowWithId, type ChatSettings } from './chat-store';
import { FakeClaudeApi, type FakeBlock, type FakeReply } from './fake-api';
import { DEFAULT_PERMISSIONS, type Permissions } from './permissions';

export function setupChat(
  script: FakeReply[],
  host: TestHost = testHost(),
  openExternal: (url: string) => void = () => {},
) {
  const api = new FakeClaudeApi(script);
  const chat = new ClaudeChat(
    { claudeApi: api, shell: { reveal: () => {}, openExternal }, fs: host.platform.fs },
    host,
    new ToolQueue(),
  );
  return { api, host, chat };
}

/** Before each test: a new installation, in Build mode with a limit of $2. */
export function resetChat(): void {
  fakeCanvas();
  localStorage.clear();
  const settings: ChatSettings = {
    model: 'claude-opus-5-5',
    effort: 'medium',
    limitUsd: 2,
    mode: 'build',
    permissions: DEFAULT_PERMISSIONS,
  };
  useChat.setState({ settings, spend: { month: '2026-12', usd: 0 }, draft: '', pictures: [] });
  useAgent.getState().setSettings({ access: 'edit' });
}

export const allow = (permissions: Partial<Permissions>): void =>
  useChat.getState().setSettings({ permissions: { ...DEFAULT_PERMISSIONS, ...permissions } });

// ---- replies ----

export const say = (text: string): FakeReply => ({ blocks: [{ text }] });
export const call = (tool: string, input: object = {}): FakeBlock => ({ tool, input });
export const operations = (label: string, ...ops: object[]): FakeReply => ({
  blocks: [call('edit_project', { label, operations: ops })],
});
export const edit = (label: string, opacity: number): FakeReply =>
  operations(label, { op: 'set_props', doc: 'Home', node: 'gauge', props: { opacity } });
export const look: FakeReply = { blocks: [call('screenshot', { doc: 'Home' })] };
export const refusal = (message: string): FakeReply => ({
  error: { status: 400, type: 'invalid_request_error', message },
});

// ---- what is shown ----

export const rows = (): readonly ChatRowWithId[] => useChat.getState().rows;
export const of = <K extends ChatRow['kind']>(kind: K) =>
  rows().filter((r): r is Extract<ChatRow, { kind: K }> & { id: number } => r.kind === kind);
export const notices = (): string[] => of('notice').map((r) => r.text);

// ---- the project ----

export const homeOf = (host: TestHost): string =>
  JSON.stringify(host.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!.data);
export const opacityOf = (host: TestHost): unknown =>
  /"name":"gauge".*?"opacity":([\d.]+)/.exec(homeOf(host))?.[1];
export const hasLayer = (host: TestHost, name: string): boolean =>
  homeOf(host).includes(`"name":"${name}"`);
