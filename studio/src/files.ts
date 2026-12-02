/* Saving files: native dialogs in the desktop app, downloads in a browser. */
import { isTauri } from './device/sources.ts';

export async function saveText(defaultName: string, text: string, filters?: { name: string; extensions: string[] }[]) {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { invoke } = await import('@tauri-apps/api/core');
    const path = await save({ defaultPath: defaultName, filters });
    if (!path) return null;
    await invoke('write_text', { path, text });
    return path;
  }
  download(defaultName, new Blob([text], { type: 'text/plain' }));
  return defaultName;
}

export async function saveBytes(defaultName: string, bytes: Uint8Array, filters?: { name: string; extensions: string[] }[]) {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { invoke } = await import('@tauri-apps/api/core');
    const path = await save({ defaultPath: defaultName, filters });
    if (!path) return null;
    await invoke('write_bytes', { path, bytes: Array.from(bytes) });
    return path;
  }
  download(defaultName, new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
  return defaultName;
}

/* desktop only: write a whole file tree into a folder the user picks */
export async function saveFolder(files: { path: string; content: string }[], subdir: string) {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { invoke } = await import('@tauri-apps/api/core');
  const dir = await open({ directory: true, multiple: false, title: 'Choose where to create the library' });
  if (!dir || Array.isArray(dir)) return null;
  const sep = dir.includes('\\') ? '\\' : '/';
  const target = `${dir}${sep}${subdir}`;
  await invoke('write_files', { dir: target, files: files.map(f => ({ path: f.path, content: f.content })) });
  return target;
}

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
