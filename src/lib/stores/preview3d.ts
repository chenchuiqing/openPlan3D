import { writable } from 'svelte/store';

const STORAGE_KEY = 'o3d_preview3d';

/** Starts closed so the server-rendered toolbar matches the first client render.
 *  `restorePreview3d` applies the remembered choice once the editor has mounted. */
export const preview3dOpen = writable(false);

/** Applies the remembered choice. The preview is off by default: opening it loads
 *  Three.js, so users who only work in 2D keep the editor's fast first paint. */
export function restorePreview3d() {
  if (typeof localStorage === 'undefined') return;
  try { preview3dOpen.set(localStorage.getItem(STORAGE_KEY) === '1'); } catch { /* Storage can be disabled. */ }
}

export function setPreview3dOpen(open: boolean) {
  preview3dOpen.set(open);
  try { localStorage.setItem(STORAGE_KEY, open ? '1' : '0'); } catch { /* Storage can be disabled. */ }
}
