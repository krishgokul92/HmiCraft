/**
 * An in-memory stand-in for the desktop shell's preview server (08 § 8.4), for tests: it keeps
 * the published files and asset table, enforces the same rules as `src-tauri/src/preview.rs`
 * (token, read-only message types, 8 devices) and lets a test connect fake devices.
 */
import type {
  NetInterface,
  PreviewAsset,
  PreviewServer,
  PreviewServerEvent,
  PreviewServerInfo,
} from './types';

/** What a device may send (08 § 8.4); everything else is dropped by the server. */
export const DEVICE_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'hello',
  'ready',
  'log',
  'trace',
  'perf',
  'picked',
  'snapshot',
  'resync',
  'error',
  'pong',
]);

export const MAX_DEVICES = 8;

/** The paths the server publishes (`preview_cmd::publishable` in src-tauri). */
export function publishable(path: string): boolean {
  if (path === 'index.html' || path === 'bundle.json') return true;
  if (path.startsWith('bundle.json?v=')) return /^[A-Za-z0-9]+$/.test(path.slice(14));
  if (!path.startsWith('player/')) return false;
  const segs = path.slice(7).split('/');
  return segs.every((s) => s !== '' && s !== '.' && s !== '..' && /^[\w.-]+$/.test(s));
}

/** A device connected to a `MemoryPreviewServer`. */
export interface MemoryDevice {
  readonly id: number;
  /** Messages the editor sent to it, in order. */
  readonly received: string[];
  /** Sends a frame to the editor (dropped unless its type is allowed). */
  send(text: string): void;
  /** Closes the connection from the device's side. */
  close(): void;
  readonly closed: boolean;
  /** Called for each message the editor sends. */
  onReceive?: (text: string) => void;
}

function typeOf(text: string): string | null {
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string'
      ? (v as { type: string }).type
      : null;
  } catch {
    return null;
  }
}

export class MemoryPreviewServer implements PreviewServer {
  readonly files = new Map<string, { bytes: Uint8Array; mime: string }>();
  assets: readonly PreviewAsset[] = [];
  info: PreviewServerInfo | null = null;
  readonly starts: { address: string; port: number }[] = [];
  /** Ports that count as taken. */
  readonly takenPorts = new Set<number>();
  private onEvent: ((e: PreviewServerEvent) => void) | null = null;
  private readonly devices = new Map<number, MemoryDevice & { closed: boolean }>();
  private nextId = 0;
  private tokens = 0;

  constructor(
    private readonly nets: NetInterface[] = [
      { name: 'Wi-Fi', address: '192.168.1.23', private: true, loopback: false },
      { name: 'Loopback', address: '127.0.0.1', private: false, loopback: true },
    ],
  ) {}

  get running(): boolean {
    return this.info !== null;
  }

  async interfaces(): Promise<NetInterface[]> {
    return this.nets.map((n) => ({ ...n }));
  }

  async start(
    options: { address: string; port: number },
    onEvent: (e: PreviewServerEvent) => void,
  ): Promise<PreviewServerInfo> {
    await this.stop();
    this.starts.push({ ...options });
    let port = options.port;
    while (this.takenPorts.has(port)) port++;
    const token = `tok${++this.tokens}`.padEnd(22, 'x');
    const host =
      options.address === '0.0.0.0'
        ? (this.nets.find((n) => !n.loopback)?.address ?? '127.0.0.1')
        : options.address;
    const url = `http://${host}:${port}/?t=${token}`;
    this.info = {
      url,
      address: options.address,
      port,
      token,
      qrSvg: `<svg xmlns="http://www.w3.org/2000/svg" data-url="${url}"></svg>`,
    };
    this.onEvent = onEvent;
    return { ...this.info };
  }

  async stop(): Promise<void> {
    for (const id of [...this.devices.keys()]) this.drop(id);
    this.info = null;
    this.onEvent = null;
    this.files.clear();
    this.assets = [];
  }

  async putFile(path: string, bytes: Uint8Array, mime: string): Promise<void> {
    if (!this.info) throw new Error('the preview server is not running');
    if (!publishable(path)) throw new Error(`the preview server does not serve '${path}'`);
    this.files.set(path, { bytes: bytes.slice(), mime });
    if (path.startsWith('bundle.json?v='))
      this.files.set('bundle.json', { bytes: bytes.slice(), mime });
  }

  async setAssets(assets: readonly PreviewAsset[]): Promise<void> {
    if (!this.info) throw new Error('the preview server is not running');
    this.assets = assets.map((a) => ({ ...a }));
  }

  async send(deviceId: number, texts: readonly string[]): Promise<boolean> {
    const d = this.devices.get(deviceId);
    if (!d || d.closed) return false;
    // Delivered later, like a network: the editor's send returns first.
    const list = [...texts];
    void Promise.resolve().then(() => {
      for (const t of list) {
        if (d.closed) return;
        d.received.push(t);
        d.onReceive?.(t);
      }
    });
    return true;
  }

  async disconnect(deviceId: number): Promise<boolean> {
    if (!this.devices.has(deviceId)) return false;
    this.drop(deviceId);
    return true;
  }

  /** A file as the server would answer `GET /<path>?t=<token>`; null without the token (403). */
  get(path: string, token: string | null): { status: number; text?: string } {
    if (!this.info || token !== this.info.token) return { status: 403 };
    const f = this.files.get(path === '/' ? 'index.html' : path.replace(/^\//, ''));
    return f ? { status: 200, text: new TextDecoder().decode(f.bytes) } : { status: 404 };
  }

  /** Connects a fake device (as `WS /ws?t=…` would); null when 8 are connected already. */
  connect(
    userAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile',
    address = '192.168.1.40',
  ): MemoryDevice | null {
    if (!this.info || !this.onEvent || this.devices.size >= MAX_DEVICES) return null;
    const id = ++this.nextId;
    const emit = this.onEvent;
    const device: MemoryDevice & { closed: boolean } = {
      id,
      received: [],
      closed: false,
      send: (text) => {
        if (device.closed || !DEVICE_MESSAGE_TYPES.has(typeOf(text) ?? '')) return;
        void Promise.resolve().then(() => {
          if (!device.closed) emit({ kind: 'message', id, text });
        });
      },
      close: () => this.drop(id),
    };
    this.devices.set(id, device);
    emit({ kind: 'connect', id, address, userAgent });
    return device;
  }

  private drop(id: number): void {
    const d = this.devices.get(id);
    if (!d) return;
    this.devices.delete(id);
    d.closed = true;
    this.onEvent?.({ kind: 'disconnect', id });
  }
}
