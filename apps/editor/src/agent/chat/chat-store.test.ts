import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'hmicraft.chatSettings';

/** A window has its own copy of every module, over the same storage. */
async function openWindow() {
  vi.resetModules();
  return (await import('./chat-store')).useChat;
}

/** As the browser tells the other windows what one has stored. */
const spread = (): void =>
  void window.dispatchEvent(
    new StorageEvent('storage', {
      key: KEY,
      newValue: localStorage.getItem(KEY),
      storageArea: localStorage,
    }),
  );

beforeEach(() => localStorage.clear());

describe('11.7.5 the settings with two windows open', () => {
  it('holds a stricter limit and permission in all of them', async () => {
    const a = await openWindow();
    const b = await openWindow();
    const { permissions } = a.getState().settings;
    a.getState().setSettings({ limitUsd: 0.5, permissions: { ...permissions, delete: 'never' } });
    spread();
    expect(b.getState().settings).toMatchObject({
      limitUsd: 0.5,
      permissions: { delete: 'never', change: 'allow' },
    });
  });

  it('leaves each window its own model, effort and mode', async () => {
    const a = await openWindow();
    const b = await openWindow();
    a.getState().setSettings({ mode: 'ask', effort: 'high', model: 'claude-sonnet-5-5' });
    spread();
    expect(b.getState().settings).toMatchObject({
      mode: 'build',
      effort: 'medium',
      model: 'claude-opus-5-5',
    });
    // A new window starts with the last choice.
    expect((await openWindow()).getState().settings.mode).toBe('ask');
  });

  it('does not write old values over what another window has just stored', async () => {
    const a = await openWindow();
    const b = await openWindow();
    const { permissions } = a.getState().settings;
    a.getState().setSettings({ limitUsd: 0.5, permissions: { ...permissions, data: 'never' } });
    // Before the event has arrived.
    b.getState().setSettings({ mode: 'ask' });
    expect((await openWindow()).getState().settings).toMatchObject({
      limitUsd: 0.5,
      mode: 'ask',
      permissions: { data: 'never' },
    });
  });
});
