import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  ShieldAlert,
  Truck,
  Users,
  X,
} from "lucide-react";

export interface ControlTowerAlerts {
  staleNew: number;
  overdueReminders: number;
  unassigned: number;
  stuck: number;
  duplicates: number;
}

export interface ControlTowerCounts {
  total: number;
  enAttente: number;
  enCours: number;
  livrees: number;
  rejetees: number;
}

interface ControlTowerProps {
  workspaceId: string;
  alerts: ControlTowerAlerts;
  counts: ControlTowerCounts;
  onNavigate?: (page: string, filter?: string) => void;
}

const SEEN_KEY_PREFIX = "waritrack_control_tower_seen_";

export default function ControlTower({ workspaceId, alerts, counts, onNavigate }: ControlTowerProps) {
  const [open, setOpen] = useState(false);
  const [seenSignature, setSeenSignature] = useState<string>(() => {
    try {
      return localStorage.getItem(`${SEEN_KEY_PREFIX}${workspaceId}`) || "";
    } catch {
      return "";
    }
  });

  const totalAlerts =
    alerts.staleNew + alerts.overdueReminders + alerts.unassigned + alerts.stuck + alerts.duplicates;

  // Signature stable : elle change dès qu'une nouvelle anomalie apparaît.
  const signature = useMemo(
    () =>
      JSON.stringify({
        staleNew: alerts.staleNew,
        overdueReminders: alerts.overdueReminders,
        unassigned: alerts.unassigned,
        stuck: alerts.stuck,
        duplicates: alerts.duplicates,
        total: counts.total,
      }),
    [alerts, counts.total]
  );

  // À l'ouverture de l'app : si anomalies non consultées, le popup s'ouvre seul.
  useEffect(() => {
    if (!workspaceId) return;
    if (totalAlerts > 0 && signature !== seenSignature) {
      setOpen(true);
    }
    // On ne dépend volontairement que du montage / workspace / signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, signature]);

  const markSeen = () => {
    try {
      localStorage.setItem(`${SEEN_KEY_PREFIX}${workspaceId}`, signature);
    } catch {}
    setSeenSignature(signature);
    setOpen(false);
  };

  const hasNew = totalAlerts > 0 && signature !== seenSignature;

  const go = (page: string, filter?: string) => {
    setOpen(false);
    onNavigate?.(page, filter);
  };

  const items = [
    {
      key: "stale",
      count: alerts.staleNew,
      title: "Commandes sans appel",
      desc: "Nouvelles commandes en attente depuis plus de 20 min.",
      icon: Clock3,
      tone: "amber",
      page: "orders",
      filter: "nouveau",
    },
    {
      key: "reminders",
      count: alerts.overdueReminders,
      title: "Rappels en retard",
      desc: "Clients à rappeler dont l'heure est dépassée.",
      icon: BellIcon,
      tone: "rose",
      page: "orders",
      filter: "programme",
    },
    {
      key: "unassigned",
      count: alerts.unassigned,
      title: "Colis sans livreur",
      desc: "Commandes confirmées qui n'ont pas encore de coursier.",
      icon: Truck,
      tone: "sky",
      page: "orders",
      filter: "en_cours",
    },
    {
      key: "stuck",
      count: alerts.stuck,
      title: "Colis bloqués terrain",
      desc: "Livraisons en route ou reçues depuis plus de 3 h.",
      icon: AlertTriangle,
      tone: "rose",
      page: "orders",
      filter: "en_cours",
    },
    {
      key: "duplicates",
      count: alerts.duplicates,
      title: "Doublons à vérifier",
      desc: "Numéros clients déjà présents dans l'historique.",
      icon: Users,
      tone: "violet",
      page: "orders",
      filter: "tous",
    },
  ].filter((item) => item.count > 0);

  return (
    <>
      {/* Bouton flottant : toujours accessible, badge rouge si nouvelle anomalie */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ouvrir la Control Tower"
        className="fixed bottom-20 right-4 z-[70] flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-400/30 bg-[#0B1220] text-emerald-300 shadow-[0_12px_35px_-10px_rgba(0,0,0,0.7)] transition hover:scale-105 hover:border-emerald-300/60 active:scale-95 md:bottom-6 md:right-6"
      >
        <ShieldAlert className="h-5 w-5" />
        {hasNew && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-black text-white shadow-lg ring-2 ring-[#0B1220]">
            {totalAlerts > 9 ? "9+" : totalAlerts}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-surface-border bg-surface-raised shadow-2xl sm:rounded-3xl"
          >
            {/* Header */}
            <div className="relative overflow-hidden bg-[radial-gradient(circle_at_20%_20%,#064E3B_0%,transparent_45%),linear-gradient(135deg,#0B1220_0%,#111827_65%,#052E22_100%)] px-5 py-5 text-white">
              <div className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full border border-white/10" />
              <div className="relative flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/30">
                    <ShieldAlert className="h-5 w-5" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold tracking-tight">Control Tower</h2>
                      {hasNew && (
                        <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-300 ring-1 ring-rose-400/30">
                          Nouveau
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-white/60">
                      {totalAlerts > 0
                        ? `${totalAlerts} anomalie${totalAlerts > 1 ? "s" : ""} à traiter maintenant`
                        : "Aucune anomalie critique détectée"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-xl border border-white/10 bg-white/5 p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
                  aria-label="Fermer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="relative mt-4 grid grid-cols-4 gap-2">
                {[
                  { label: "Total", value: counts.total },
                  { label: "En attente", value: counts.enAttente },
                  { label: "En cours", value: counts.enCours },
                  { label: "Livrées", value: counts.livrees },
                ].map((s) => (
                  <div key={s.label} className="rounded-xl border border-white/10 bg-white/5 px-2 py-1.5 text-center backdrop-blur">
                    <p className="text-sm font-extrabold tabular-nums">{s.value}</p>
                    <p className="text-[9px] text-white/55">{s.label}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-2.5 overflow-y-auto bg-[#FAFAF8] p-4 dark:bg-surface">
              {items.length === 0 ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center dark:border-emerald-900 dark:bg-emerald-950/30">
                  <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
                  <p className="mt-2 text-sm font-bold text-emerald-900 dark:text-emerald-200">
                    Tout est sous contrôle
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                    Aucun retard, colis bloqué ou doublon critique sur le terrain.
                  </p>
                </div>
              ) : (
                items.map((item) => {
                  const Icon = item.icon;
                  const tone =
                    item.tone === "rose"
                      ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
                      : item.tone === "amber"
                        ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300"
                        : item.tone === "sky"
                          ? "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-300"
                          : "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-300";
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => go(item.page, item.filter)}
                      className="flex w-full items-center gap-3 rounded-2xl border border-[#E3E3E3] bg-white p-3 text-left transition hover:border-[#1A1A1A]/30 hover:shadow-sm dark:border-surface-border dark:bg-surface-raised"
                    >
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${tone}`}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                            {item.title}
                          </p>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-black tabular-nums ${tone}`}>
                            {item.count}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                          {item.desc}
                        </p>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="space-y-2 border-t border-[#EBEBEB] bg-white p-3 dark:border-surface-border dark:bg-surface-raised">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => go("orders")}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1A1A1A] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-black"
                >
                  Ouvrir les commandes
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex-1 rounded-xl border border-[#D4D4D4] bg-white px-3 py-2 text-xs font-semibold text-[#4A4A4A] transition hover:bg-[#F7F7F7] dark:border-surface-border dark:bg-surface dark:text-slate-300"
                >
                  Fermer
                </button>
                <button
                  type="button"
                  onClick={markSeen}
                  className="flex-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                >
                  J&apos;ai consulté
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function BellIcon(props: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={props.className}
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}
