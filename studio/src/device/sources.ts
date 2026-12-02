/*
 * Where lines come from: the Tauri serial bridge (desktop app), Web Serial
 * (browser dev), or the built-in simulator.
 */
import { DemoDevice } from './demo.ts';

export interface PortInfo { name: string; description: string; vid?: number | null; pid?: number | null; likely_orbit?: boolean }

export interface LineSource {
  readonly kind: 'tauri' | 'webserial' | 'demo';
  readonly label: string;
  open(onLines: (lines: string[]) => void, onClose: (reason: string) => void): Promise<void>;
  send(text: string): Promise<void>;
  close(): Promise<void>;
}

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const hasWebSerial = () => typeof navigator !== 'undefined' && 'serial' in navigator;

/* ---------------------------------------------------------------- Tauri */
export async function listPorts(): Promise<PortInfo[]> {
  if (!isTauri()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<PortInfo[]>('list_ports');
}

export class TauriSource implements LineSource {
  readonly kind = 'tauri' as const;
  private unlisten: (() => void)[] = [];
  constructor(readonly port: string, readonly baud = 115200) {}
  get label() { return this.port.replace('/dev/cu.', ''); }

  async open(onLines: (l: string[]) => void, onClose: (r: string) => void) {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');
    this.unlisten.push(await listen<string[]>('serial-lines', e => onLines(e.payload)));
    this.unlisten.push(await listen<string>('serial-closed', e => { this.dispose(); onClose(e.payload); }));
    try { await invoke('connect', { port: this.port, baud: this.baud }); }
    catch (e) { this.dispose(); throw new Error(String(e)); }
  }
  async send(text: string) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('send', { text });
  }
  async close() {
    const { invoke } = await import('@tauri-apps/api/core');
    this.dispose();
    await invoke('disconnect');
  }
  private dispose() { this.unlisten.forEach(u => u()); this.unlisten = []; }
}

/* ---------------------------------------------------------------- Web Serial */
type SerialPortLike = {
  open(o: { baudRate: number; bufferSize?: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  setSignals?(s: { dataTerminalReady?: boolean }): Promise<void>;
};

export class WebSerialSource implements LineSource {
  readonly kind = 'webserial' as const;
  readonly label = 'USB serial';
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private closing = false;

  async open(onLines: (l: string[]) => void, onClose: (r: string) => void) {
    const serial = (navigator as unknown as { serial: { requestPort(): Promise<SerialPortLike> } }).serial;
    this.port = await serial.requestPort();
    await this.port.open({ baudRate: 115200, bufferSize: 1 << 16 });
    await this.port.setSignals?.({ dataTerminalReady: true }).catch(() => {});
    const dec = new TextDecoder();
    let acc = '';
    (async () => {
      try {
        while (this.port?.readable) {
          this.reader = this.port.readable.getReader();
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            acc += dec.decode(value, { stream: true });
            const parts = acc.split('\n');
            acc = parts.pop() ?? '';
            const lines = parts.map(s => s.replace(/\r$/, '')).filter(Boolean);
            if (lines.length) onLines(lines);
          }
          this.reader.releaseLock();
          if (this.closing) break;
        }
      } catch (e) {
        if (!this.closing) onClose(String(e));
        return;
      }
      if (!this.closing) onClose('closed');
    })();
  }
  async send(text: string) {
    const w = this.port?.writable?.getWriter();
    if (!w) throw new Error('not connected');
    await w.write(new TextEncoder().encode(text.endsWith('\n') ? text : text + '\n'));
    w.releaseLock();
  }
  async close() {
    this.closing = true;
    try { await this.reader?.cancel(); } catch { /* already closed */ }
    try { await this.port?.close(); } catch { /* already closed */ }
    this.port = null;
  }
}

/* ---------------------------------------------------------------- Demo */
export class DemoSource implements LineSource {
  readonly kind = 'demo' as const;
  readonly label = 'Demo · simulated walk';
  private dev: DemoDevice | null = null;
  async open(onLines: (l: string[]) => void) {
    this.dev = new DemoDevice(onLines);
    this.dev.start();
  }
  async send(text: string) { this.dev?.command(text.trim()); }
  async close() { this.dev?.stop(); this.dev = null; }
}
