import { send } from './client';

/**
 * Open an http(s) address in the user's browser. The Tauri webview drops
 * window.open/new-window navigation, so the App Host opens the address with
 * the OS default browser. In a plain browser build (or if the host route is
 * unavailable) fall back to window.open.
 */
export async function openExternal(url: string): Promise<boolean> {
  try {
    await send('POST', '/api/artifacts/open', { action: 'open', url }, 8000);
    return true;
  } catch {
    try {
      const opened = window.open(url, '_blank', 'noopener,noreferrer');
      if (opened) opened.opener = null;
      return Boolean(opened);
    } catch {
      return false;
    }
  }
}
