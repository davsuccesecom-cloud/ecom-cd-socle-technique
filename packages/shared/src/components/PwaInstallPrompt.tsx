import { useEffect, useState } from "react";
import { Download, Share, SquarePlus, X } from "lucide-react";

/**
 * Invite d'installation PWA, pensée pour les téléphones (iPhone/iPad + Android).
 *
 * - Android / Chrome : on capture `beforeinstallprompt` et le bouton déclenche
 *   l'installation native en un seul clic.
 * - iPhone / iPad (Safari et autres navigateurs iOS) : Apple n'expose aucune API
 *   d'installation. On affiche donc les 2 gestes exacts (Partager → Sur l'écran
 *   d'accueil), ce qui reste la seule voie possible.
 *
 * Règles d'affichage :
 * - jamais si l'app tourne déjà en mode standalone (installée) ;
 * - jamais sur desktop ;
 * - masquée pendant 7 jours après « Plus tard ».
 */

const DISMISS_KEY = "waritrack_pwa_install_dismissed_until";
const DISMISS_DAYS = 7;

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes("android-app://")
  );
}

function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  // iPadOS 13+ se présente comme un Mac : on le détecte via le tactile.
  return (
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  if (isIosDevice()) return true;
  return (
    /android|mobile|iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && window.innerWidth < 1024)
  );
}

function wasDismissedRecently(): boolean {
  try {
    const until = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export default function PwaInstallPrompt() {
  const [open, setOpen] = useState(false);
  const [ios, setIos] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (isStandaloneMode() || !isMobileDevice() || wasDismissedRecently()) return;

    let showTimer: ReturnType<typeof setTimeout> | null = null;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      setIos(false);
      setOpen(true);
    };

    const onInstalled = () => {
      setOpen(false);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onInstalled);

    if (isIosDevice()) {
      setIos(true);
      // Petit délai : laisse le cockpit s'afficher avant l'invite.
      showTimer = setTimeout(() => setOpen(true), 1600);
    }

    return () => {
      if (showTimer) clearTimeout(showTimer);
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismiss = () => {
    setOpen(false);
    try {
      localStorage.setItem(
        DISMISS_KEY,
        String(Date.now() + DISMISS_DAYS * 24 * 3600 * 1000)
      );
    } catch {
      // Ignore (navigation privée)
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) {
      // iOS : rien à déclencher, le popup explique la manipulation.
      return;
    }
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setOpen(false);
      } else {
        dismiss();
      }
    } catch {
      // Ignore : l'utilisateur peut réessayer plus tard.
    } finally {
      setInstalling(false);
      setDeferredPrompt(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/60 px-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center sm:pb-3"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className="w-full max-w-sm overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
        <div className="flex items-start justify-between gap-3 px-5 pt-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/30">
              <Download className="h-5 w-5" />
            </span>
            <div>
              <h2 id="pwa-install-title" className="text-[15px] font-bold leading-tight">
                Installer WariTrack
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Pour ouvrir l'app en plein écran, comme une vraie application.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Fermer"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {ios ? (
          <div className="space-y-2.5 px-5 pb-4 pt-4">
            <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900/60">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                <Share className="h-4 w-4" />
              </span>
              <p className="text-[12px] leading-snug">
                <strong>1.</strong> Touchez l'icône <strong>Partager</strong> en bas de
                Safari.
              </p>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900/60">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <SquarePlus className="h-4 w-4" />
              </span>
              <p className="text-[12px] leading-snug">
                <strong>2.</strong> Faites défiler puis touchez{" "}
                <strong>« Sur l'écran d'accueil »</strong>.
              </p>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900/60">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                <Download className="h-4 w-4" />
              </span>
              <p className="text-[12px] leading-snug">
                <strong>3.</strong> Touchez <strong>« Ajouter »</strong> en haut à
                droite. L'icône WariTrack apparaît sur votre écran.
              </p>
            </div>
            <button
              type="button"
              onClick={dismiss}
              className="mt-1 w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white transition-colors hover:bg-indigo-500"
            >
              J'ai compris
            </button>
            <p className="pt-0.5 text-center text-[10px] leading-snug text-slate-400">
              Si vous êtes dans WhatsApp ou Facebook, ouvrez d'abord ce lien dans Safari.
            </p>
          </div>
        ) : (
          <div className="space-y-3 px-5 pb-4 pt-4">
            <p className="text-[12px] leading-relaxed text-slate-600 dark:text-slate-300">
              Ajoutez WariTrack à votre écran d'accueil pour recevoir vos commandes et
              alertes en plein écran, même quand le navigateur est fermé.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={dismiss}
                className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                Plus tard
              </button>
              <button
                type="button"
                disabled={installing || !deferredPrompt}
                onClick={handleInstall}
                className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-xs font-bold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {installing ? "Installation…" : "Installer maintenant"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
