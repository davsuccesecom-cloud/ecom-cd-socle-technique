import { Navigation } from "lucide-react";

interface ProcessingBarProps {
  orderCode: string;
  onFinish: () => void;
}

/**
 * Bandeau compact affiché dès qu'une livraison est en cours.
 * Il marque visuellement la commande comme prise en charge et expose
 * un bouton "Terminer" immédiatement accessible, comme la barre d'appel.
 */
export default function ProcessingBar({ orderCode, onFinish }: ProcessingBarProps) {
  return (
    <div
      style={{ backgroundColor: "#ffffff", borderColor: "#e2e8f0" }}
      className="mb-2.5 flex h-9 items-center justify-between rounded-xl border !border-slate-200 !bg-white px-3 shadow-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
        </span>
        <Navigation className="h-3.5 w-3.5 shrink-0 text-amber-600" />
        <span
          style={{ color: "#0f172a" }}
          className="truncate text-xs font-bold !text-slate-900"
        >
          Livraison en cours · {orderCode}
        </span>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFinish();
        }}
        style={{ backgroundColor: "#ecfdf5", borderColor: "#a7f3d0", color: "#047857" }}
        className="ml-auto inline-flex items-center justify-center rounded-lg border !border-emerald-200 !bg-emerald-50 px-2.5 py-1 text-[11px] font-bold !text-emerald-700 shadow-xs transition-all hover:!bg-emerald-100 hover:!text-emerald-800 active:scale-95 cursor-pointer"
      >
        Terminer
      </button>
    </div>
  );
}
