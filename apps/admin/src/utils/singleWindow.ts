/**
 * Gestionnaire d'onglets / fenêtres nommées uniques pour WariTrack.
 * Empêche la prolifération d'onglets ou de fenêtres pop-up en double
 * lors des allers-retours entre WariTrack, Azify Studio et la boutique en live.
 */

export const AZIFY_STUDIO_WINDOW_NAME = "azify_studio_app";
export const LIVE_STORE_WINDOW_NAME = "azify_live_preview";

const registry = new Map<string, Window>();

export function openNamedWindow(url: string, windowName: string): Window | null {
  if (typeof window === "undefined") return null;

  const existing = registry.get(windowName);
  if (existing && !existing.closed) {
    try {
      existing.focus();
    } catch {}
  }

  // Sans `noopener` et sans windowFeatures (width/height/menubar=no) :
  // - laisse Chrome/Edge capturer le lien dans la PWA installée si `handle_links: preferred` est actif
  // - sinon réutilise nativement le même onglet nommé au lieu d'en ouvrir un nouveau.
  const win = window.open(url, windowName);
  if (win) {
    registry.set(windowName, win);
    try {
      win.focus();
    } catch {}
  }
  return win;
}

export function openAzifyStudio(url = "https://azify.vercel.app/admin"): Window | null {
  return openNamedWindow(url, AZIFY_STUDIO_WINDOW_NAME);
}

export function openLiveStorefront(url: string): Window | null {
  return openNamedWindow(url, LIVE_STORE_WINDOW_NAME);
}
