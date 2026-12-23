/** The Claude panel (11 § 11.7.4): the key, the conversation and what it costs. */
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';

import { useEditor } from '../../state/editor-store';
import type { ClaudeChat } from './chat';
import {
  MAX_LIMIT,
  MIN_LIMIT,
  useChat,
  validLimit,
  type ChatMode,
  type ChatRowWithId,
  type Effort,
  type NoticeAction,
} from './chat-store';
import { DEFAULT_PERMISSIONS, PERMISSIONS, type Permission } from './permissions';
import { MAX_IMAGES, imageFiles, readImage } from './images';
import { Icon } from '../../ui/Icon';
import { Markdown } from './markdown';
import { CHAT_MODELS, money } from './models';
import './chat.css';

const EFFORTS: readonly { id: Effort; name: string; note: string }[] = [
  { id: 'low', name: 'Quick', note: 'Thinks little; cheapest' },
  { id: 'medium', name: 'Normal', note: 'For most work' },
  { id: 'high', name: 'Thorough', note: 'Thinks longer; costs more' },
];

const IDEAS: readonly { title: string; text: string; picture?: boolean }[] = [
  {
    title: 'Build a screen from a picture…',
    text: 'Build this picture as a working screen of this project, with live data and states. Keep its look as exactly as you can.',
    picture: true,
  },
  {
    title: 'Design something new from a description…',
    text: 'Design a new HMI with me. Ask me what you need to know first, then make a plan and build it. It is for: ',
  },
  {
    title: 'Check this project and fix what is wrong',
    text: 'Check every screen in all themes and with low, normal and high values. Fix what looks or works wrong, and tell me what you changed.',
  },
  {
    title: 'Suggest improvements for the open screen',
    text: 'Look at the open screen and suggest three improvements. Do not change anything yet.',
  },
];

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Toolbar button (07 § 7.1): shows the panel; highlighted while Claude works. */
export function ChatButton() {
  const busy = useChat((s) => s.busy);
  return (
    <button
      type="button"
      className={busy ? 'ask-claude sharing' : 'ask-claude'}
      title="Ask Claude about this project"
      aria-label="Claude"
      onClick={() => useChat.getState().show()}
    >
      Ask Claude
    </button>
  );
}

/** First use, or a new key: what happens with the data and the money, and the key. */
function KeyForm({ chat, onDone }: { chat: ClaudeChat; onDone?: () => void }) {
  const [key, setKey] = useState('');
  const [state, setState] = useState<'idle' | 'checking' | { error: string }>('idle');
  const save = (e: FormEvent) => {
    e.preventDefault();
    setState('checking');
    chat.setKey(key).then(
      () => {
        setKey('');
        setState('idle');
        onDone?.();
      },
      (err: unknown) => setState({ error: errorText(err) }),
    );
  };
  return (
    <form className="chat-setup" onSubmit={save}>
      <h3>Work with Claude here</h3>
      <p>
        Claude can look at the open project, edit it, take pictures and test it. Each edit is one
        Undo step.
      </p>
      <ul>
        <li>
          Your messages and what Claude reads, including pictures of your screens, are sent to
          Anthropic.
        </li>
        <li>
          It uses your own Claude API key, and Anthropic charges your account for it. The panel
          shows the cost and stops at a limit you set.
        </li>
        <li>The key is kept in this computer&apos;s password store, not in the project.</li>
      </ul>
      <p>
        <button type="button" className="secondary" onClick={() => chat.openConsole()}>
          Get a key in the Claude Console…
        </button>
      </p>
      <label>
        API key
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="sk-ant-…"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      {typeof state === 'object' && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <div className="chat-setup-actions">
        {onDone !== undefined && (
          <button type="button" className="secondary" onClick={onDone}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={key.trim() === '' || state === 'checking'}>
          {state === 'checking' ? 'Checking…' : 'Use this key'}
        </button>
      </div>
    </form>
  );
}

/** Less used choices: the limit, the memory and the key. */
function ChatSettingsForm({ chat, onKey }: { chat: ClaudeChat; onKey: () => void }) {
  const limit = useChat((s) => s.settings.limitUsd);
  const key = useChat((s) => s.key);
  const spend = useChat((s) => s.spend);
  const [text, setText] = useState(String(limit));
  const [memory, setMemory] = useState(false);
  const value = Number(text.replace(',', '.'));
  const [known, setKnown] = useState(limit);
  if (known !== limit) {
    setKnown(limit);
    // Not typed here: another window has changed it.
    if (value !== limit) setText(String(limit));
  }
  return (
    <div className="chat-settings">
      <label>
        Pause when one message has cost ${' '}
        <input
          className="chat-limit"
          inputMode="decimal"
          aria-invalid={!validLimit(value)}
          title={`From ${money(MIN_LIMIT)} to ${money(MAX_LIMIT)}`}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value.replace(',', '.'));
            if (validLimit(v)) useChat.getState().setSettings({ limitUsd: v });
          }}
        />
      </label>
      <p className="muted">
        This month on this computer: about {money(spend.usd)}. Your bill and a monthly limit are in
        the{' '}
        <button type="button" className="link" onClick={() => chat.openConsole()}>
          Claude Console
        </button>
        .
      </p>
      <p>
        <button type="button" className="secondary small-btn" onClick={() => setMemory(true)}>
          What Claude remembers…
        </button>
      </p>
      {memory && <MemoryDialog chat={chat} onClose={() => setMemory(false)} />}
      <p>
        Key ending in <code>{key}</code>{' '}
        <button type="button" className="secondary small-btn" onClick={onKey}>
          Change…
        </button>{' '}
        <button
          type="button"
          className="secondary small-btn"
          onClick={() => {
            chat
              .clearKey()
              .catch((e: unknown) => useEditor.getState().toast(errorText(e), 'error'));
          }}
        >
          Remove
        </button>
      </p>
    </div>
  );
}

const CHOICES: readonly { id: Permission; title: string }[] = [
  { id: 'allow', title: 'Allow' },
  { id: 'ask', title: 'Ask me' },
  { id: 'never', title: 'Never' },
];

/** What Claude may do in Build mode (11 § 11.7.5). */
function PermissionsForm({ onDone }: { onDone: () => void }) {
  const permissions = useChat((s) => s.settings.permissions);
  const set = (id: (typeof PERMISSIONS)[number]['id'], value: Permission) =>
    useChat.getState().setSettings({ permissions: { ...permissions, [id]: value } });
  return (
    <div className="chat-permissions" role="group" aria-label="Permissions">
      <h3>What Claude may do in Build</h3>
      <p className="muted">
        On this computer, in every project. Looking, pictures and Play are always allowed; Ask mode
        changes nothing. Claude never turns on a data feed or a bus.
      </p>
      {PERMISSIONS.map((p) => (
        <div key={p.id} className="chat-permission">
          <div>
            <strong>{p.title}</strong>
            <span className="muted">{p.note}</span>
          </div>
          <div className="segmented" role="radiogroup" aria-label={p.title}>
            {CHOICES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={permissions[p.id] === c.id}
                className={`choice-${c.id}`}
                onClick={() => set(p.id, c.id)}
              >
                {c.title}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="chat-permissions-end">
        <button
          type="button"
          className="secondary small-btn"
          onClick={() => useChat.getState().setSettings({ permissions: DEFAULT_PERMISSIONS })}
        >
          Reset to the defaults
        </button>
        <span className="spacer" />
        <button type="button" className="small-btn" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

/** Both memories as plain text (11 § 11.9). */
function MemoryDialog({ chat, onClose }: { chat: ClaudeChat; onClose: () => void }) {
  const [texts, setTexts] = useState<{ brief: string; user: string } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    chat.memory().then(setTexts, (e: unknown) => setError(errorText(e)));
  }, [chat]);
  // At the top of the page: a docked panel would cut it off.
  return createPortal(
    <div className="modal-backdrop">
      <div
        className="modal chat-memory"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-memory-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <h2 id="chat-memory-title">What Claude remembers</h2>
        <p>A new chat starts with these notes. Claude adds to them; change them as you like.</p>
        <label>
          This project (<code>design/brief.md</code>, shared with everyone who has the project)
          <textarea
            rows={12}
            disabled={texts === null}
            placeholder="Nothing yet. For example: the product, the style, decisions you made."
            value={texts?.brief ?? ''}
            onChange={(e) => texts !== null && setTexts({ ...texts, brief: e.target.value })}
          />
        </label>
        <label>
          You, in every project (only on this computer)
          <textarea
            rows={5}
            disabled={texts === null}
            placeholder="Nothing yet. For example: short answers, km/h, always both themes."
            value={texts?.user ?? ''}
            onChange={(e) => texts !== null && setTexts({ ...texts, user: e.target.value })}
          />
        </label>
        {error !== '' && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={texts === null}
            onClick={() => {
              if (texts !== null)
                chat.saveMemory(texts).then(onClose, (e: unknown) => setError(errorText(e)));
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const ACTION_LABEL: Record<NoticeAction, string> = {
  continue: 'Continue',
  retry: 'Try again',
  key: 'Change key…',
};

function Pictures({ urls, label }: { urls: readonly string[]; label: string }) {
  const [large, setLarge] = useState<string | null>(null);
  if (urls.length === 0) return null;
  return (
    <div className="chat-pictures">
      {urls.map((url, i) => (
        <button
          key={i}
          type="button"
          className={large === url ? 'large' : ''}
          title={large === url ? 'Smaller' : 'Larger'}
          onClick={() => setLarge(large === url ? null : url)}
        >
          <img src={url} alt={`${label} ${i + 1}`} />
        </button>
      ))}
    </div>
  );
}

const TOOL_MARK = { writing: '…', running: '…', ok: '✓', failed: '✕' } as const;

function Row({
  row,
  chat,
  onAction,
}: {
  row: ChatRowWithId;
  chat: ClaudeChat;
  onAction: (a: NoticeAction) => void;
}) {
  // "Undo" is offered while the edits are the newest ones; the history changes with the store.
  useEditor((s) => (row.kind === 'end' && row.edits !== null ? s.revision : 0));
  const busy = useChat((s) => s.busy);
  switch (row.kind) {
    case 'user':
      return (
        <div className="chat-user">
          {row.text}
          <Pictures urls={row.images} label="Your picture" />
        </div>
      );
    case 'text':
      return (
        <div className="chat-text">
          <Markdown text={row.text} />
        </div>
      );
    case 'note':
      return <p className="chat-note">{row.text}</p>;
    case 'tool':
      return (
        <div className={`chat-tool ${row.status}`}>
          <span className="mark" aria-hidden="true">
            {TOOL_MARK[row.status]}
          </span>
          <span className="what">{row.title}</span>
          {row.detail !== '' && <span className="detail">{row.detail}</span>}
          {row.status === 'failed' && <span className="sr-only"> (failed)</span>}
          <Pictures urls={row.images} label={row.title} />
        </div>
      );
    case 'notice': {
      const { action } = row;
      return (
        <div className={`chat-notice ${row.tone}`} role={row.tone === 'error' ? 'alert' : 'status'}>
          <span>{row.text}</span>
          {action !== undefined && (
            <button
              type="button"
              className="small-btn"
              disabled={busy}
              onClick={() => onAction(action)}
            >
              {ACTION_LABEL[action]}
            </button>
          )}
        </div>
      );
    }
    case 'question':
      return (
        <div className="chat-question">
          <p>{row.question.question}</p>
          {row.question.options.map((o) => (
            <button
              key={o.label}
              type="button"
              className={row.answer === o.label ? '' : 'secondary'}
              disabled={!row.open}
              aria-pressed={row.answer === o.label}
              onClick={() => chat.answer(o.label)}
            >
              {o.label}
              {o.note !== undefined && <span className="note">{o.note}</span>}
            </button>
          ))}
          {row.open && <p className="muted">Or write your own answer below.</p>}
          {!row.open && !row.question.options.some((o) => o.label === row.answer) && (
            <p className="answer">{row.answer ?? 'Not answered.'}</p>
          )}
        </div>
      );
    case 'approve':
      return (
        <div className={row.open ? 'chat-approve open' : 'chat-approve'}>
          <p>
            <strong>{row.title}</strong>
          </p>
          {row.items.length > 0 && (
            <ul>
              {row.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          {row.open ? (
            <div className="chat-approve-actions">
              <button type="button" className="primary" onClick={() => chat.approve('allow')}>
                Allow
              </button>
              <button type="button" className="secondary" onClick={() => chat.approve('chat')}>
                Allow for this chat
              </button>
              <button type="button" className="secondary" onClick={() => chat.approve('deny')}>
                Don&apos;t
              </button>
            </div>
          ) : (
            <p className="muted">
              {row.answer === 'deny'
                ? 'Not allowed.'
                : row.answer === 'chat'
                  ? 'Allowed for this chat.'
                  : 'Allowed.'}
            </p>
          )}
        </div>
      );
    case 'end': {
      const { edits } = row;
      return (
        <div className="chat-end">
          <span className="muted">{money(row.usd)}</span>
          {edits !== null && !busy && chat.canUndo(edits) && (
            <button type="button" className="secondary small-btn" onClick={() => chat.undo(edits)}>
              Undo {edits.labels.length === 1 ? 'this change' : `${edits.labels.length} changes`}
            </button>
          )}
        </div>
      );
    }
  }
}

const STEP_MARK = { open: '○', doing: '◐', done: '●' } as const;

/** Claude's plan for a larger job (11 § 11.11), above the message box while there is one. */
function Plan() {
  const plan = useChat((s) => s.plan);
  const busy = useChat((s) => s.busy);
  const [open, setOpen] = useState(true);
  const done = plan.filter((s) => s.state === 'done').length;
  // A finished plan has nothing more to say once Claude is done.
  if (plan.length === 0 || (done === plan.length && !busy)) return null;
  const now = plan.find((s) => s.state === 'doing');
  return (
    <details
      className="chat-plan"
      open={open}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary>
        Plan: {done} of {plan.length} done{!open && now !== undefined ? ` · ${now.text}` : ''}
      </summary>
      <ol>
        {plan.map((s, i) => (
          <li key={i} className={s.state} aria-current={s.state === 'doing' ? 'step' : undefined}>
            <span aria-hidden="true">{STEP_MARK[s.state]}</span> {s.text}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** The start of a new chat: what to ask for, and the chats before. */
function NewChat({ chat }: { chat: ClaudeChat }) {
  const saved = useChat((s) => s.saved);
  const fail = (e: unknown) => useEditor.getState().toast(errorText(e), 'error');
  return (
    <div className="chat-ideas">
      <p className="muted">
        Claude knows this project and what you have open and selected. Say what you want in your own
        words, add a picture to follow, or start with:
      </p>
      {IDEAS.map((idea) => (
        <button
          key={idea.title}
          type="button"
          className="secondary"
          onClick={() => {
            useChat.getState().compose(idea.text);
            if (idea.picture === true) document.getElementById(PICTURE_INPUT)?.click();
          }}
        >
          {idea.title}
        </button>
      ))}
      {saved.length > 0 && (
        <>
          <h3>Earlier chats</h3>
          <ul className="chat-saved">
            {saved.slice(0, 8).map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="link"
                  title="Open this chat and go on with it"
                  onClick={() => void chat.openSaved(c.id).catch(fail)}
                >
                  {c.title}
                </button>
                <span className="muted">{new Date(c.savedAt).toLocaleDateString()}</span>
                <button
                  type="button"
                  className="secondary small-btn"
                  aria-label={`Delete the chat "${c.title}"`}
                  title="Delete"
                  onClick={() => void chat.removeSaved(c.id).catch(fail)}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const PICTURE_INPUT = 'chat-picture-input';

const MODES: readonly { id: ChatMode; title: string; hint: string }[] = [
  {
    id: 'ask',
    title: 'Ask',
    hint: 'Ask: Claude looks, plays and answers. It changes nothing.',
  },
  {
    id: 'build',
    title: 'Build',
    hint: 'Build: Claude changes the project, and asks first where your permissions say so.',
  },
];

function Composer({ chat }: { chat: ClaudeChat }) {
  const asking = useChat((s) => s.asking);
  const mode = useChat((s) => s.settings.mode);
  const draft = useChat((s) => s.draft);
  const images = useChat((s) => s.pictures);
  const busy = useChat((s) => s.busy);
  const showSeq = useChat((s) => s.showSeq);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (showSeq > 0) box.current?.focus();
  }, [showSeq]);
  // As tall as its text, up to the limit in the style sheet.
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft]);

  const addFiles = (files: readonly File[]) => {
    const room = MAX_IMAGES - images.length;
    if (files.length > room)
      useEditor.getState().toast(`A message can have ${MAX_IMAGES} pictures.`, 'error');
    for (const file of files.slice(0, room))
      readImage(file).then(
        (image) => {
          const { pictures, setPictures } = useChat.getState();
          setPictures([...pictures, image].slice(0, MAX_IMAGES));
        },
        (e: unknown) => useEditor.getState().toast(errorText(e), 'error'),
      );
  };
  const ready = (!busy || asking) && draft.trim() !== '';
  const send = () => {
    if (!ready) return;
    const { setDraft, setPictures } = useChat.getState();
    setDraft('');
    // An answer is text; pictures wait for the next message.
    if (!asking) setPictures([]);
    void chat.send(draft.trim(), asking ? [] : images);
  };

  return (
    <form
      className="chat-composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        const files = imageFiles(e.dataTransfer);
        if (files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        addFiles(files);
      }}
    >
      {images.length > 0 && (
        <div className="chat-added">
          {images.map((image, i) => (
            <button
              key={i}
              type="button"
              title={`Remove ${image.name || 'picture'}`}
              aria-label={`Remove picture ${i + 1}`}
              onClick={() => useChat.getState().setPictures(images.filter((x) => x !== image))}
            >
              <img src={image.url} alt="" />
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={box}
        rows={2}
        aria-label="Message to Claude"
        placeholder={
          asking
            ? 'Your answer'
            : mode === 'ask'
              ? 'Ask about this project; Claude changes nothing'
              : 'Ask Claude to design, build, change or check something'
        }
        value={draft}
        onChange={(e) => useChat.getState().setDraft(e.target.value)}
        onPaste={(e) => {
          const files = imageFiles(e.clipboardData);
          if (files.length === 0) return;
          e.preventDefault();
          addFiles(files);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      <div className="chat-send">
        <div className="segmented chat-mode" role="radiogroup" aria-label="Mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              className={`mode-${m.id}`}
              title={m.hint}
              onClick={() => useChat.getState().setSettings({ mode: m.id })}
            >
              {m.title}
            </button>
          ))}
        </div>
        <input
          ref={picker}
          id={PICTURE_INPUT}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="secondary"
          title="Add a picture, e.g. a sketch or a design to follow (or paste one)"
          onClick={() => picker.current?.click()}
        >
          + Picture
        </button>
        <span className="spacer" />
        {busy && (
          <button type="button" className="stop" onClick={() => chat.stop()}>
            ■ Stop
          </button>
        )}
        {(!busy || asking) && (
          <button type="submit" disabled={!ready} title="Send (Enter). Shift+Enter: new line">
            {asking ? 'Answer' : 'Send'}
          </button>
        )}
      </div>
      <p className="chat-mode-hint">{MODES.find((m) => m.id === mode)!.hint}</p>
    </form>
  );
}

export function ChatPanel({ chat }: { chat: ClaudeChat }) {
  const key = useChat((s) => s.key);
  const rows = useChat((s) => s.rows);
  const busy = useChat((s) => s.busy);
  const asking = useChat((s) => s.asking);
  const usd = useChat((s) => s.usd);
  const settings = useChat((s) => s.settings);
  const [more, setMore] = useState(false);
  const [rights, setRights] = useState(false);
  const [changingKey, setChangingKey] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  /** Follow the conversation unless the user scrolled up to read. */
  const follow = useRef(true);

  useEffect(() => {
    void chat.open();
  }, [chat]);
  useLayoutEffect(() => {
    const el = log.current;
    if (el !== null && follow.current) el.scrollTop = el.scrollHeight;
  }, [rows]);

  if (!chat.available)
    return (
      <p className="panel-empty">
        Claude needs the HmiCraft desktop app. It keeps your API key safe.
      </p>
    );
  if (key === undefined) return <p className="panel-empty">Looking for your API key…</p>;
  if (key === null || changingKey)
    return (
      <div className="chat-panel">
        <KeyForm chat={chat} {...(key !== null ? { onDone: () => setChangingKey(false) } : {})} />
      </div>
    );

  const { setSettings } = useChat.getState();
  const onAction = (a: NoticeAction) => {
    if (a === 'key') setChangingKey(true);
    else void chat.resume();
  };
  return (
    <div className="chat-panel">
      <div className="panel-toolbar" role="toolbar" aria-label="Claude">
        <select
          aria-label="Model"
          title={CHAT_MODELS.find((m) => m.id === settings.model)?.note}
          value={settings.model}
          disabled={busy}
          onChange={(e) => setSettings({ model: e.target.value })}
        >
          {CHAT_MODELS.map((m) => (
            <option key={m.id} value={m.id} title={m.note}>
              {m.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Effort"
          title={EFFORTS.find((e) => e.id === settings.effort)?.note}
          value={settings.effort}
          disabled={busy}
          onChange={(e) => setSettings({ effort: e.target.value as Effort })}
        >
          {EFFORTS.map((e) => (
            <option key={e.id} value={e.id} title={e.note}>
              {e.name}
            </option>
          ))}
        </select>
        <span className="muted chat-cost" title="Cost of this chat (estimate)">
          {/* There is little room here. */}
          {money(usd).replace('less than ', '<')}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="secondary small-btn"
          disabled={busy || rows.length === 0}
          onClick={() => chat.newChat()}
        >
          New chat
        </button>
        <button
          type="button"
          className="secondary small-btn"
          aria-label="Permissions"
          aria-expanded={rights}
          title="What Claude may do in Build"
          onClick={() => {
            setRights(!rights);
            setMore(false);
          }}
        >
          <Icon name="shield" size={14} />
        </button>
        <button
          type="button"
          className="secondary small-btn"
          aria-label="Claude settings"
          aria-expanded={more}
          title="Spending limit, memory and key"
          onClick={() => {
            setMore(!more);
            setRights(false);
          }}
        >
          ⚙
        </button>
      </div>
      {rights && <PermissionsForm onDone={() => setRights(false)} />}
      {more && <ChatSettingsForm chat={chat} onKey={() => setChangingKey(true)} />}
      <div
        ref={log}
        className="chat-log"
        role="log"
        aria-label="Conversation"
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {rows.length === 0 && <NewChat chat={chat} />}
        {rows.map((row) => (
          <Row key={row.id} row={row} chat={chat} onAction={onAction} />
        ))}
        {busy && (
          <p className="chat-busy">
            {asking ? 'Claude waits for your answer.' : 'Claude is working…'}
          </p>
        )}
      </div>
      <Plan />
      <Composer chat={chat} />
    </div>
  );
}
