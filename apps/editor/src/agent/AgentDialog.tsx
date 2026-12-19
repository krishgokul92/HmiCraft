/**
 * "Connect Claude" (11 § 11.6): what the connection does, what Claude may do, Start and Stop, the
 * one-time setup for Claude Code, and what Claude did. Closing the dialog keeps the connection;
 * the toolbar button shows that it is on.
 */
import { useEffect, useState } from 'react';

import type { AgentServerInfo } from '../platform/types';
import { addCommand, type AgentLink } from './agent-link';
import { Icon } from '../ui/Icon';
import { useAgent, validPort } from './agent-store';

/** Toolbar button (07 § 7.1): opens the dialog; highlighted while Claude Code can connect. */
export function AgentButton() {
  const on = useAgent((s) => s.status === 'on');
  const client = useAgent((s) => s.client);
  return (
    <button
      type="button"
      className={on ? 'sharing' : undefined}
      title={
        on
          ? `Claude Code ${client === null ? 'can connect' : 'is connected'}`
          : 'Connect Claude Code to this project'
      }
      aria-label="Connect Claude"
      onClick={() => useAgent.getState().setDialogOpen(true)}
    >
      <Icon name="link" />
      {on ? ' Claude Code' : ''}
    </button>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="secondary"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

/** The one-time setup of Claude Code. */
function SetupSteps(p: { link: AgentLink; info: AgentServerInfo; open: boolean }) {
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <details open={p.open}>
      <summary>Set up Claude Code (once)</summary>
      <p>
        For this project: writes <code>.mcp.json</code> into the project folder. Then start a new
        Claude Code session in that folder.
      </p>
      <button type="button" onClick={() => void p.link.setUpProjectFolder().then(setResult)}>
        Set up this project folder
      </button>
      {result !== null && (
        <p className={result.ok ? '' : 'error'} role={result.ok ? 'status' : 'alert'}>
          {result.message}
        </p>
      )}
      <p>
        For every folder: run this in a terminal. It contains a secret token, so do not share it.
      </p>
      <CopyButton text={addCommand(p.info)} label="Copy command" />{' '}
      <button
        type="button"
        className="secondary"
        title="Everything set up before stops working until you set it up again"
        onClick={() => void p.link.start(true)}
      >
        New token
      </button>
    </details>
  );
}

export function AgentDialog({ link }: { link: AgentLink }) {
  const open = useAgent((s) => s.dialogOpen);
  const status = useAgent((s) => s.status);
  const info = useAgent((s) => s.info);
  const error = useAgent((s) => s.error);
  const client = useAgent((s) => s.client);
  const activity = useAgent((s) => s.activity);
  const settings = useAgent((s) => s.settings);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useAgent.getState().setDialogOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const close = () => useAgent.getState().setDialogOpen(false);
  const set = useAgent.getState().setSettings;
  const on = status === 'on' && info !== null;

  return (
    <div className="modal-backdrop">
      <div
        className="modal preview-dialog agent-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-title"
      >
        <h2 id="agent-title">Connect Claude</h2>
        {!link.available ? (
          <>
            <p>Connecting Claude needs the HmiCraft desktop app.</p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={close}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Claude Code on this computer can work in the open project while the connection is on.
              What Claude reads, including pictures of your screens, is sent to Anthropic by Claude
              Code, and no other computer can connect. To work with Claude inside HmiCraft, use the
              Claude panel instead.
            </p>
            <fieldset className="agent-access">
              <legend>Claude may</legend>
              <label>
                <input
                  type="radio"
                  name="agent-access"
                  checked={settings.access === 'look'}
                  onChange={() => set({ access: 'look' })}
                />{' '}
                Look only
              </label>
              <label>
                <input
                  type="radio"
                  name="agent-access"
                  checked={settings.access === 'edit'}
                  onChange={() => set({ access: 'edit' })}
                />{' '}
                Look and edit (each edit is one Undo step)
              </label>
            </fieldset>
            <label className="agent-auto">
              <input
                type="checkbox"
                checked={settings.autoStart}
                onChange={(e) => set({ autoStart: e.target.checked })}
              />{' '}
              Connect whenever I open a project
            </label>
            {error !== null && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {!on ? (
              <div className="preview-form">
                <label>
                  Port{' '}
                  <input
                    aria-label="Port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={settings.port}
                    onChange={(e) => {
                      const port = Math.round(Number(e.target.value));
                      if (validPort(port)) set({ port });
                    }}
                  />
                </label>
              </div>
            ) : (
              <>
                <p role="status">
                  {client === null ? 'On. Waiting for Claude Code.' : `On. ${client} is connected.`}
                </p>
                <SetupSteps key={info.token} link={link} info={info} open={client === null} />
                <h3>What Claude did</h3>
                {activity.length === 0 ? (
                  <p className="muted">Nothing yet.</p>
                ) : (
                  <ul className="agent-activity">
                    {activity.map((a) => (
                      <li key={a.id} className={a.ok ? '' : 'error'}>
                        <span>{a.title}</span> <span className="muted">{a.detail}</span>
                        {a.ok ? '' : ' (failed)'}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={close}>
                Close
              </button>
              {on ? (
                <button type="button" onClick={() => void link.stop()}>
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  disabled={status === 'starting'}
                  onClick={() => void link.start()}
                >
                  {status === 'starting' ? 'Starting…' : 'Start'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
