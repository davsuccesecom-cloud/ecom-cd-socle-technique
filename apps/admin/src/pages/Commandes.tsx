import { useEffect, useMemo, useState } from "react";
import { doc, updateDoc, deleteDoc } from "firebase/firestore";
import {
  getDb,
  ConfirmDialog,
  buildWhatsAppLink,
  cleanAfricanPhone,
  cleanOrderNumber,
  cleanProductTitle,
  buildSavWhatsAppMessage,
  openBatchPrintDialog,
} from "@ecomcod/shared";
import type { AppUser, CloseuseStatus, LivreurStatus, Order, Team } from "@ecomcod/shared";
import {
  Search,
  Printer,
  Box,
  Trash2,
  Phone,
  MapPin,
  Store,
  UserCheck,
  Truck,
  AlertTriangle,
  X,
  Edit3,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  CheckCheck,
  Copy,
  Check,
} from "lucide-react";
import OrderReceipt3DModal from "../components/OrderReceipt3DModal";
import WhatsAppIcon from "../components/WhatsAppIcon";
import { formatFirebaseError } from "../lib/firebaseErrors";
import { resolveMetaEventOwner } from "../lib/metaOwnership";

interface CommandesProps {
  workspaceId: string;
  team: Team | null;
  orders: Order[];
  closeuses: AppUser[];
  livreurs: AppUser[];
  initialFilter?: string | null;
  onConsumeInitialFilter?: () => void;
}

type OrderFilter = CloseuseStatus | "tous" | "a_traiter" | "a_livrer";

function getSafeReceivedTs(o: Order): number {
  const r: any = o.timestamps?.received ?? (o as any).received ?? (o as any).createdAt;
  if (typeof r === "number") return r;
  if (r && typeof r.toMillis === "function") return r.toMillis();
  if (r && typeof r.seconds === "number") return r.seconds * 1000;
  if (typeof r === "string") {
    const p = Date.parse(r);
    if (!Number.isNaN(p)) return p;
  }
  return 0;
}

function isOrderPendingDelivery(o: Order): boolean {
  const isFinal =
    o.statutLivreur === "livre" ||
    o.statutLivreur === "injoignable" ||
    o.statutCloseuse === "livre" ||
    o.statutCloseuse === "rejete" ||
    o.statutCloseuse === "injoignable" ||
    o.statutCloseuse === "indisponible";
  if (isFinal) return false;
  return (
    o.statutCloseuse === "en_cours" ||
    o.statutCloseuse === "programme" ||
    o.statutLivreur === "recu" ||
    o.statutLivreur === "en_route"
  );
}

function isOrderUntreated(o: Order): boolean {
  const isUnconfirmed =
    (!o.statutCloseuse || o.statutCloseuse === "nouveau") &&
    o.statutLivreur !== "livre" &&
    o.statutLivreur !== "injoignable";
  return isUnconfirmed || isOrderPendingDelivery(o);
}

function getOlderUntreatedLabel(o: Order, startOfTodayMs: number): string | null {
  if (!isOrderUntreated(o)) return null;
  const ts = getSafeReceivedTs(o);
  if (!ts || ts >= startOfTodayMs) return null;
  const daysAgo = Math.max(1, Math.ceil((startOfTodayMs - ts) / 86400000));
  return daysAgo === 1 ? "Hier · À traiter" : `Il y a ${daysAgo}j · À traiter`;
}

const PAGE_SIZE = 12;

const CLOSEUSE_LABELS: Record<CloseuseStatus, string> = {
  nouveau: "Nouveau",
  programme: "Programmé",
  en_cours: "En cours",
  livre: "Livré",
  rejete: "Rejeté",
  injoignable: "Injoignable",
  indisponible: "Indisponible",
};

const CLOSEUSE_COLORS: Record<CloseuseStatus, string> = {
  nouveau: "bg-slate-500/15 text-slate-300 border border-slate-500/25",
  programme: "bg-purple-500/15 text-purple-300 border border-purple-500/25",
  en_cours: "bg-sky-500/15 text-sky-300 border border-sky-500/25",
  livre: "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25",
  rejete: "bg-amber-500/15 text-amber-300 border border-amber-500/25",
  injoignable: "bg-rose-500/15 text-rose-300 border border-rose-500/25",
  indisponible: "bg-slate-500/15 text-slate-400 border border-slate-500/25",
};

const LIVREUR_LABELS: Record<LivreurStatus, string> = {
  recu: "Reçu",
  en_route: "En route",
  livre: "Livré",
  injoignable: "Injoignable",
};

function formatDate(ts: number) {
  return new Date(ts).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getEffectiveTrafficSource(order: Order): "meta_ads" | "tiktok_ads" | "google_ads" | "organique" | "acces_libre_site" {
  if (order.isDuplicatePhone) return "acces_libre_site";

  const sData = order.shopifyData;
  const raw = order as any;
  // Un clic Meta réel (fbc/fbclid) prime sur un libellé organique/TikTok erroné.
  const hasMetaClickProof = Boolean(
    (sData?.fbc && String(sData.fbc).startsWith("fb.")) ||
    sData?.fbclid ||
    raw.fbc ||
    raw.fbclid ||
    ["facebook", "fb", "instagram", "ig", "meta"].some((s) =>
      String(sData?.utm?.source || "").toLowerCase().includes(s)
    )
  );
  if (hasMetaClickProof) return "meta_ads";

  if (order.trafficSource === "acces_libre_site") return "acces_libre_site";
  if (order.trafficSource === "tiktok_ads") return "tiktok_ads";
  if (order.trafficSource === "google_ads") return "google_ads";
  if (order.trafficSource === "organique") return "organique";
  if (order.trafficSource === "meta_ads") return "meta_ads";

  return "organique";
}

/**
 * Éligibilité réelle à l'envoi Meta CAPI : un signal Meta (fbc/fbclid/fbp)
 * suffit même si la commande est classée organique ou TikTok. Un doublon de
 * téléphone explicitement détecté reste exclu.
 */
export function isMetaCapiEligible(order: Order): boolean {
  if (order.isDuplicatePhone) return false;
  const sData = order.shopifyData;
  const raw = order as any;
  const hasMetaSignal = Boolean(
    sData?.fbc || sData?.fbp || sData?.fbclid || raw.fbc || raw.fbp || raw.fbclid
  );
  if (hasMetaSignal) return true;
  return order.trafficSource === "meta_ads" && !order.capiIsolated;
}

export default function Commandes({
  workspaceId,
  team,
  orders,
  closeuses,
  livreurs,
  initialFilter,
  onConsumeInitialFilter,
}: CommandesProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderFilter>("tous");
  const [closeuseFilter, setCloseuseFilter] = useState<string>("toutes");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Order | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);

  useEffect(() => {
    if (!initialFilter) return;
    if (initialFilter === "a_confirmer") {
      setStatusFilter("nouveau");
    } else if (initialFilter === "a_livrer" || initialFilter === "a_traiter" || initialFilter === "tous") {
      setStatusFilter(initialFilter);
    } else if (initialFilter in CLOSEUSE_LABELS) {
      setStatusFilter(initialFilter as CloseuseStatus);
    }
    setPage(1);
    onConsumeInitialFilter?.();
  }, [initialFilter, onConsumeInitialFilter]);

  const currency = team?.currency || team?.metaCapiConfig?.currency || "FCFA";

  const startOfTodayMs = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  }, []);

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = { tous: orders.length, a_traiter: 0, a_livrer: 0 };
    for (const key of Object.keys(CLOSEUSE_LABELS)) map[key] = 0;
    for (const o of orders) {
      const key = o.statutCloseuse || "nouveau";
      map[key] = (map[key] || 0) + 1;
      if (isOrderUntreated(o)) map.a_traiter += 1;
      if (isOrderPendingDelivery(o)) map.a_livrer += 1;
    }
    return map;
  }, [orders]);

  const olderUntreatedCount = useMemo(
    () =>
      orders.filter((o) => {
        if (!isOrderUntreated(o)) return false;
        const ts = getSafeReceivedTs(o);
        return ts > 0 && ts < startOfTodayMs;
      }).length,
    [orders, startOfTodayMs]
  );

  // Comptage des commandes par numéro pour identifier les doublons et l'isolation Meta ("Accès libre site")
  const phoneStatsMap = useMemo(() => {
    const map = new Map<string, { total: number; rejected: number; firstOrderId: string }>();
    const chronological = [...orders].sort((a, b) => a.timestamps.received - b.timestamps.received);
    for (const o of chronological) {
      const key = (o.clientPhoneFormatted || o.clientPhoneRaw || "").trim();
      if (!key) continue;
      const cur = map.get(key) ?? { total: 0, rejected: 0, firstOrderId: o.id };
      cur.total += 1;
      if (o.statutCloseuse === "rejete" || o.statutCloseuse === "injoignable") {
        cur.rejected += 1;
      }
      map.set(key, cur);
    }
    return map;
  }, [orders]);

  const handleUpdateAttribution = async (
    orderId: string,
    newSource: "meta_ads" | "tiktok_ads" | "google_ads" | "organique" | "acces_libre_site"
  ) => {
    try {
      const db = getDb();
      const orderRef = doc(db, "workspaces", workspaceId, "orders", orderId);
      await updateDoc(orderRef, {
        trafficSource: newSource,
        capiIsolated: newSource !== "meta_ads",
      });
      if (selected && selected.id === orderId) {
        setSelected({
          ...selected,
          trafficSource: newSource,
          capiIsolated: newSource !== "meta_ads",
        });
      }
    } catch (err) {
      console.error("Échec mise à jour attribution:", err);
    }
  };

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return orders
      .filter((o) => {
        if (statusFilter === "tous") return true;
        if (statusFilter === "a_traiter") return isOrderUntreated(o);
        if (statusFilter === "a_livrer") return isOrderPendingDelivery(o);
        return (o.statutCloseuse || "nouveau") === statusFilter;
      })
      .filter((o) => (closeuseFilter === "toutes" ? true : o.closeuseId === closeuseFilter))
      .filter((o) =>
        term === ""
          ? true
          : o.clientName.toLowerCase().includes(term) ||
            o.clientPhoneFormatted.toLowerCase().includes(term) ||
            (o.product || "").toLowerCase().includes(term) ||
            String(o.shopifyData?.orderNumber || "").includes(term)
      )
      .sort((a, b) => {
        // Sur l'onglet "À traiter", placer les plus anciennes en haut pour les traiter et classer en priorité
        if (statusFilter === "a_traiter") {
          return getSafeReceivedTs(a) - getSafeReceivedTs(b);
        }
        return getSafeReceivedTs(b) - getSafeReceivedTs(a);
      });
  }, [orders, search, statusFilter, closeuseFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageItems = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // État de sélection groupée (Batch actions)
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(new Set());
  const [batchAssigning, setBatchAssigning] = useState(false);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);

  const allPageSelected = pageItems.length > 0 && pageItems.every((o) => selectedOrderIds.has(o.id));

  const toggleSelectAllPage = () => {
    const next = new Set(selectedOrderIds);
    if (allPageSelected) {
      pageItems.forEach((o) => next.delete(o.id));
    } else {
      pageItems.forEach((o) => next.add(o.id));
    }
    setSelectedOrderIds(next);
  };

  const toggleOrderSelect = (orderId: string) => {
    const next = new Set(selectedOrderIds);
    if (next.has(orderId)) {
      next.delete(orderId);
    } else {
      next.add(orderId);
    }
    setSelectedOrderIds(next);
  };

  const selectedOrdersList = useMemo(() => {
    return orders.filter((o) => selectedOrderIds.has(o.id));
  }, [orders, selectedOrderIds]);

  const selectedOrdersTotal = useMemo(() => {
    return selectedOrdersList.reduce((sum, o) => sum + (o.amount || 0), 0);
  }, [selectedOrdersList]);

  const [batchDeleting, setBatchDeleting] = useState(false);

  const handleDeleteOrder = async (orderId: string, clientName?: string) => {
    if (!window.confirm(`Supprimer définitivement la commande de "${clientName || orderId}" ?`)) return;
    try {
      const db = getDb();
      await deleteDoc(doc(db, "workspaces", workspaceId, "orders", orderId));
      setSelected(null);
      setBatchNotice("Commande supprimée avec succès.");
      setTimeout(() => setBatchNotice(null), 3000);
    } catch (err) {
      const f = formatFirebaseError(err);
      setBatchNotice(`Erreur suppression : ${f.message}`);
    }
  };

  const handleBatchDelete = async () => {
    const count = selectedOrderIds.size;
    if (count === 0) return;
    if (!window.confirm(`Êtes-vous sûr de vouloir supprimer DÉFINITIVEMENT ces ${count} commandes ? Cette action est irréversible.`)) return;
    setBatchDeleting(true);
    try {
      const db = getDb();
      const deletes = Array.from(selectedOrderIds).map((orderId) =>
        deleteDoc(doc(db, "workspaces", workspaceId, "orders", orderId))
      );
      await Promise.all(deletes);
      setSelectedOrderIds(new Set());
      setBatchNotice(`${count} commande(s) supprimée(s) avec succès.`);
      setTimeout(() => setBatchNotice(null), 4000);
    } catch (err) {
      const f = formatFirebaseError(err);
      setBatchNotice(`Erreur : ${f.message}`);
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleBatchAssignLivreur = async (livreurId: string) => {
    if (!livreurId || selectedOrderIds.size === 0) return;
    const targetLivreur = livreurs.find((l) => l.id === livreurId);
    const livreurName = targetLivreur?.name || "Livreur";
    setBatchAssigning(true);
    setBatchNotice(null);
    try {
      const db = getDb();
      const count = selectedOrderIds.size;
      const updates = Array.from(selectedOrderIds).map((orderId) =>
        updateDoc(doc(db, "workspaces", workspaceId, "orders", orderId), {
          livreurId,
          assignedLivreurName: livreurName,
          statutLivreur: "recu",
          "timestamps.dispatched": Date.now(),
        })
      );
      await Promise.all(updates);
      setBatchNotice(`${count} commande(s) assignée(s) avec succès à ${livreurName}.`);
      setSelectedOrderIds(new Set());
      setTimeout(() => setBatchNotice(null), 4500);
    } catch (err) {
      const f = formatFirebaseError(err);
      setBatchNotice(`Erreur : ${f.message}`);
    } finally {
      setBatchAssigning(false);
    }
  };

  const nameFor = (userId: string | null, list: AppUser[]) =>
    userId ? list.find((u) => u.id === userId)?.name ?? "—" : "—";

  const updateOrder = async (orderId: string, data: Partial<Order>) => {
    const db = getDb();
    await updateDoc(doc(db, "workspaces", workspaceId, "orders", orderId), data as Record<string, unknown>);
  };

  if (!team) {
    return (
      <div className="rounded-2xl border border-surface-border bg-surface-raised p-8 text-center">
        <p className="text-sm text-slate-400">Sélectionnez d'abord un marché en haut de page.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Alerte dédiée aux anciennes commandes non traitées (hier, semaine...) — masquée si 0 */}
      {olderUntreatedCount > 0 && (
        <div className="wt-glow-amber flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/85 dark:border-amber-500/35 px-4 py-3 transition-all">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/50 bg-amber-500/20 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {olderUntreatedCount} ancienne{olderUntreatedCount > 1 ? "s" : ""} commande{olderUntreatedCount > 1 ? "s" : ""} (jours précédents) toujours non traitée{olderUntreatedCount > 1 ? "s" : ""}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Ces commandes d&apos;hier ou de la semaine restent visibles quel que soit le jour : traitez-les et classez-les pour garder votre registre propre.
              </p>
            </div>
          </div>
          {statusFilter !== "a_traiter" && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("a_traiter");
                setPage(1);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-sm transition-colors cursor-pointer shrink-0"
            >
              <span>Afficher et classer ({statusCounts.a_traiter || olderUntreatedCount})</span>
            </button>
          )}
        </div>
      )}

      {/* Status Tabs Bar (Shopify-style quick filters) */}
      <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-surface-border bg-surface-raised p-1.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("tous");
            setPage(1);
          }}
          className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            statusFilter === "tous"
              ? "bg-brand text-white shadow-sm"
              : "text-slate-400 hover:bg-surface hover:text-slate-200"
          }`}
        >
          <span>Toutes</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
              statusFilter === "tous" ? "bg-white/20 text-white" : "bg-surface text-slate-500"
            }`}
          >
            {statusCounts.tous || 0}
          </span>
        </button>

        {(statusCounts.a_traiter > 0 || statusFilter === "a_traiter") && (
          <button
            type="button"
            onClick={() => {
              setStatusFilter("a_traiter");
              setPage(1);
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              statusFilter === "a_traiter"
                ? "bg-amber-500 text-slate-950 shadow-sm"
                : "text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20"
            }`}
          >
            <span>À traiter</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums font-bold ${
                statusFilter === "a_traiter" ? "bg-slate-950/15 text-slate-950" : "bg-amber-500/20 text-amber-800 dark:text-amber-300"
              }`}
            >
              {statusCounts.a_traiter || 0}
            </span>
          </button>
        )}

        {(statusCounts.a_livrer > 0 || statusFilter === "a_livrer") && (
          <button
            type="button"
            onClick={() => {
              setStatusFilter("a_livrer");
              setPage(1);
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              statusFilter === "a_livrer"
                ? "bg-sky-500 text-slate-950 shadow-sm"
                : "text-sky-700 dark:text-sky-300 bg-sky-500/10 hover:bg-sky-500/20"
            }`}
          >
            <span>À livrer</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums font-bold ${
                statusFilter === "a_livrer" ? "bg-slate-950/15 text-slate-950" : "bg-sky-500/20 text-sky-800 dark:text-sky-300"
              }`}
            >
              {statusCounts.a_livrer || 0}
            </span>
          </button>
        )}

        {(Object.keys(CLOSEUSE_LABELS) as CloseuseStatus[]).map((s) => {
          const active = statusFilter === s;
          const count = statusCounts[s] || 0;
          return (
            <button
              key={s}
              type="button"
              onClick={() => {
                setStatusFilter(s);
                setPage(1);
              }}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "bg-brand text-white shadow-sm"
                  : "text-slate-400 hover:bg-surface hover:text-slate-200"
              }`}
            >
              <span>{CLOSEUSE_LABELS[s]}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                  active
                    ? "bg-white/20 text-white"
                    : s === "nouveau" && count > 0
                      ? "bg-amber-500/20 text-amber-400 font-semibold"
                      : "bg-surface text-slate-500"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search & Operator Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Rechercher un client, téléphone, produit ou #commande…"
            className="w-full rounded-xl border border-surface-border bg-surface-raised py-2 pl-10 pr-4 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-brand"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-surface-border bg-surface-raised px-3 py-1.5">
          <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
          <select
            value={closeuseFilter}
            onChange={(e) => {
              setCloseuseFilter(e.target.value);
              setPage(1);
            }}
            className="bg-transparent text-xs font-medium text-slate-200 outline-none"
          >
            <option value="toutes" className="bg-surface-raised">
              Toutes les closeuses
            </option>
            {closeuses.map((c) => (
              <option key={c.id} value={c.id} className="bg-surface-raised">
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {batchNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-300 shadow-sm animate-in fade-in">
          <CheckCheck className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{batchNotice}</span>
        </div>
      )}

      {/* Orders Table */}
      <div className="overflow-hidden rounded-2xl border border-surface-border bg-surface-raised">
        {pageItems.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-300">Aucune commande trouvée</p>
            <p className="mt-1 text-xs text-slate-500">
              Modifiez vos filtres ou recherchez un autre terme.
            </p>
          </div>
        ) : (
          <>
          {/* Vue Cartes Mobiles */}
          <div className="divide-y divide-surface-border md:hidden">
            {pageItems.map((order) => {
              const phoneClean = cleanAfricanPhone(order.clientPhoneFormatted || order.clientPhoneRaw || "", team?.defaultCountry || "TG") || order.clientPhoneFormatted;
              const olderLabel = getOlderUntreatedLabel(order, startOfTodayMs);

              return (
                <div
                  key={order.id}
                  onClick={() => setSelected(order)}
                  className={`p-3.5 space-y-2.5 transition-colors cursor-pointer ${
                    selectedOrderIds.has(order.id) ? "bg-brand/10" : "hover:bg-surface/60"
                  }`}
                >
                  {/* Ligne 1 : Checkbox, Client, ID, Statut */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedOrderIds.has(order.id)}
                        onChange={() => toggleOrderSelect(order.id)}
                        className="h-4 w-4 rounded border-surface-border bg-surface accent-brand cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-100 text-sm truncate block">
                          {order.clientName}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {order.shopifyData?.orderNumber && (
                            <span className="rounded bg-brand/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-brand">
                              #{cleanOrderNumber(order.shopifyData.orderNumber)}
                            </span>
                          )}
                          {olderLabel && (
                            <span className="rounded-md border border-amber-300 dark:border-amber-500/35 bg-amber-100 dark:bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              {olderLabel}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <span className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${CLOSEUSE_COLORS[order.statutCloseuse]}`}>
                      {CLOSEUSE_LABELS[order.statutCloseuse]}
                    </span>
                  </div>

                  {/* Ligne 2 : Produit & Montant */}
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="text-slate-400 truncate flex-1">{order.product || "Article standard"}</span>
                    <span className="font-bold tabular-nums text-slate-100 shrink-0 text-sm">
                      {order.amount.toLocaleString("fr-FR")}{" "}
                      <span className="text-[10px] font-normal text-slate-400">{currency}</span>
                    </span>
                  </div>

                  {/* Ligne 3 : Téléphone WhatsApp + Assignation + Bon 3D */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-surface-border/40 text-xs" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-slate-300 font-mono text-xs tabular-nums">
                        {phoneClean}
                      </span>
                      {phoneClean && phoneClean !== "Non renseigné" && (
                        <a
                          href={buildWhatsAppLink(phoneClean, buildSavWhatsAppMessage(order, team))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-110"
                        >
                          <WhatsAppIcon size={20} />
                        </a>
                      )}
                      <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
                        · {nameFor(order.closeuseId, closeuses)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setReceiptOrder(order)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-surface-border bg-surface px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-brand"
                      >
                        <Box className="h-3 w-3 text-brand" />
                        <span>Bon 3D</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteOrder(order.id, order.clientName)}
                        className="inline-flex min-h-[34px] w-8 items-center justify-center rounded-lg border border-surface-border bg-surface text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Vue Tableau Desktop (>= md) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-surface-border bg-surface/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="w-10 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={toggleSelectAllPage}
                      title="Sélectionner toutes les commandes de cette page"
                      className="h-4 w-4 rounded border-surface-border bg-surface accent-brand cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-3">Client & Produit</th>
                  <th className="px-4 py-3">Téléphone</th>
                  <th className="px-4 py-3">Montant</th>
                  <th className="px-4 py-3">Closeuse / Livreur</th>
                  <th className="px-4 py-3">Statut</th>
                  <th className="px-4 py-3">Reçue</th>
                  <th className="px-4 py-3 text-right">Bon 3D</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {pageItems.map((order) => {
                  const phoneKey = (order.clientPhoneFormatted || order.clientPhoneRaw || "").trim();
                  const pStats = phoneStatsMap.get(phoneKey);
                  const isDup =
                    Boolean(order.isDuplicatePhone || order.capiIsolated) ||
                    Boolean(pStats && pStats.total > 1 && pStats.firstOrderId !== order.id);
                  const effSource = getEffectiveTrafficSource(order);

                  return (
                    <tr
                      key={order.id}
                      onClick={() => setSelected(order)}
                      className={`group cursor-pointer transition-colors ${
                        selectedOrderIds.has(order.id) ? "bg-brand/10 hover:bg-brand/15" : "hover:bg-surface/60"
                      }`}
                    >
                      <td className="w-10 px-3 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedOrderIds.has(order.id)}
                          onChange={() => toggleOrderSelect(order.id)}
                          className="h-4 w-4 rounded border-surface-border bg-surface accent-brand cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-100">{order.clientName}</span>
                          {order.shopifyData?.orderNumber && (
                            <span className="rounded bg-brand/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-brand">
                              #{cleanOrderNumber(order.shopifyData.orderNumber)}
                            </span>
                          )}

                          {/* Badge d'Attribution & Canal */}
                          {effSource === "meta_ads" && (
                            <span
                              title={`Attribué Meta Ads · fbc: ${order.shopifyData?.fbc || "non"} · fbp: ${order.shopifyData?.fbp || "non"} (Éligible Meta CAPI)`}
                              className="inline-flex items-center gap-1 rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300"
                            >
                              🎯 Meta Ads
                            </span>
                          )}
                          {effSource === "tiktok_ads" && (
                            <span
                              title={`Attribué TikTok Ads · ttclid: ${order.shopifyData?.ttclid || "non"} (Isolé de Meta CAPI)`}
                              className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300"
                            >
                              🎵 TikTok Ads
                            </span>
                          )}
                          {effSource === "google_ads" && (
                            <span
                              title={`Attribué Google Ads · gclid: ${order.shopifyData?.gclid || "non"} (Isolé de Meta CAPI)`}
                              className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
                            >
                              🔍 Google Ads
                            </span>
                          )}
                          {effSource === "organique" && !isDup && (
                            <span
                              title="Source libre / Trafic direct sur le site (hors campagne publicitaire). Isolé de Meta CAPI pour préserver vos données et budgets."
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300"
                            >
                              🌿 Source Libre · Organique
                            </span>
                          )}
                          {effSource === "acces_libre_site" && (
                            <span
                              title="Numéro doublon : isolé du tracking Meta CAPI et comptabilisé en Source libre. Vérifier avec le client s'il souhaite 1 ou 2 produits."
                              className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400"
                            >
                              🔄 Doublon N° ({pStats?.total ?? 2}x) · Source libre
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 max-w-[240px] truncate text-xs text-slate-500">
                          {order.product || "Article standard"}
                        </p>
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-300 tabular-nums">
                            {cleanAfricanPhone(order.clientPhoneFormatted || order.clientPhoneRaw || "", team?.defaultCountry || "TG") || order.clientPhoneFormatted}
                          </span>
                          {order.clientPhoneFormatted && order.clientPhoneFormatted !== "Non renseigné" && (
                            <a
                              href={buildWhatsAppLink(
                                cleanAfricanPhone(order.clientPhoneFormatted || order.clientPhoneRaw || "", team?.defaultCountry || "TG"),
                                buildSavWhatsAppMessage(order, team)
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Écrire au client sur WhatsApp (Script Auto SAV / Suivi personnalisé)"
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-110"
                            >
                              <WhatsAppIcon size={22} />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-200">
                        {order.amount.toLocaleString("fr-FR")}{" "}
                        <span className="text-[11px] font-normal text-slate-500">{currency}</span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="text-slate-300">{nameFor(order.closeuseId, closeuses)}</div>
                        {order.livreurId && (
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                            <Truck className="h-3 w-3" />
                            <span>{nameFor(order.livreurId, livreurs)}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${CLOSEUSE_COLORS[order.statutCloseuse]}`}
                          >
                            {CLOSEUSE_LABELS[order.statutCloseuse]}
                          </span>
                          {(order.rejectionReason ||
                            order.rescheduleReason ||
                            order.fieldNote ||
                            order.deliveryFailureReason ||
                            order.deliveryFieldNote) && (
                            <span
                              className="max-w-[200px] truncate text-[10px] text-slate-400"
                              title={
                                order.fieldNote ||
                                order.deliveryFieldNote ||
                                order.rejectionReason ||
                                order.rescheduleReason ||
                                order.deliveryFailureReason || undefined
                              }
                            >
                              Motif :{" "}
                              {order.rejectionReason ||
                                order.rescheduleReason ||
                                order.deliveryFailureReason ||
                                order.fieldNote ||
                                order.deliveryFieldNote}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums text-slate-500">
                        <div className="flex flex-col items-start gap-1">
                          <span>{formatDate(getSafeReceivedTs(order) || order.timestamps.received)}</span>
                          {getOlderUntreatedLabel(order, startOfTodayMs) && (
                            <span className="inline-flex items-center rounded-md border border-amber-300 dark:border-amber-500/35 bg-amber-100 dark:bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              {getOlderUntreatedLabel(order, startOfTodayMs)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setReceiptOrder(order)}
                            title="Ouvrir le Bon de Livraison 3D & Imprimer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border bg-surface px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-brand/50 hover:text-brand"
                          >
                            <Box className="h-3.5 w-3.5 text-brand" />
                            <span className="hidden sm:inline">Bon 3D</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteOrder(order.id, order.clientName)}
                            title="Supprimer cette commande"
                            className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-surface-border bg-surface text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-surface-border px-4 py-3 text-xs text-slate-500">
            <span>
              Page <strong className="text-slate-300">{page}</strong> sur {totalPages} — {filtered.length} commande
              {filtered.length > 1 ? "s" : ""}
            </span>
            <div className="flex gap-1.5">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-surface-border bg-surface px-2.5 py-1 text-slate-300 hover:bg-surface-border/40 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Précédent
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-surface-border bg-surface px-2.5 py-1 text-slate-300 hover:bg-surface-border/40 disabled:opacity-40"
              >
                Suivant
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Barre d'actions groupées flottante (Batch Operations) */}
      {selectedOrderIds.size > 0 && (
        <div className="sticky bottom-4 z-30 mx-auto flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/40 bg-slate-900/95 p-3.5 shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-2">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-xs font-bold text-white shadow-sm">
              {selectedOrderIds.size}
            </span>
            <div>
              <p className="text-xs font-bold text-slate-100">
                {selectedOrderIds.size} commande{selectedOrderIds.size > 1 ? "s" : ""} sélectionnée{selectedOrderIds.size > 1 ? "s" : ""}
              </p>
              <p className="text-[11px] text-slate-400">
                Total à percevoir : <strong className="text-emerald-400 tabular-nums">{selectedOrdersTotal.toLocaleString("fr-FR")} {currency}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bouton Impression Groupée */}
            <button
              type="button"
              onClick={() => openBatchPrintDialog(selectedOrdersList, team)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand hover:opacity-95 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition active:scale-[0.98]"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Imprimer {selectedOrderIds.size} bordereaux (80mm)</span>
            </button>

            {/* Supprimer les commandes sélectionnées */}
            <button
              type="button"
              disabled={batchDeleting}
              onClick={handleBatchDelete}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-bold text-rose-300 transition active:scale-[0.98]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Supprimer ({selectedOrderIds.size})</span>
            </button>

            {/* Assigner en masse à un livreur */}
            <div className="flex items-center gap-1.5 rounded-xl border border-surface-border bg-surface px-2.5 py-1.5">
              <Truck className="h-3.5 w-3.5 text-slate-400" />
              <select
                disabled={batchAssigning}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleBatchAssignLivreur(e.target.value);
                    e.target.value = "";
                  }
                }}
                className="bg-transparent text-xs font-medium text-slate-200 outline-none cursor-pointer"
              >
                <option value="" disabled className="bg-slate-900">
                  {batchAssigning ? "Assignation en cours..." : "Assigner au livreur…"}
                </option>
                {livreurs.map((l) => (
                  <option key={l.id} value={l.id} className="bg-slate-900">
                    {l.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Bouton Tout désélectionner */}
            <button
              type="button"
              onClick={() => setSelectedOrderIds(new Set())}
              className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 transition"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {selected && (
        <OrderDetail
          order={selected}
          team={team}
          currency={currency}
          closeuses={closeuses}
          livreurs={livreurs}
          onClose={() => setSelected(null)}
          onOpenReceipt3D={() => {
            const ord = selected;
            setSelected(null);
            setReceiptOrder(ord);
          }}
          onSave={async (data) => {
            await updateOrder(selected.id, data);
            setSelected((prev) => (prev ? { ...prev, ...data } : prev));
          }}
        />
      )}

      {receiptOrder && (
        <OrderReceipt3DModal
          order={receiptOrder}
          team={team}
          closeuses={closeuses}
          livreurs={livreurs}
          onClose={() => setReceiptOrder(null)}
        />
      )}
    </div>
  );
}

function OrderDetail({
  order,
  team,
  currency,
  closeuses,
  livreurs,
  onClose,
  onOpenReceipt3D,
  onSave,
}: {
  order: Order;
  team: Team | null;
  currency: string;
  closeuses: AppUser[];
  livreurs: AppUser[];
  onClose: () => void;
  onOpenReceipt3D: () => void;
  onSave: (data: Partial<Order>) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [clientName, setClientName] = useState(order.clientName);
  const [amount, setAmount] = useState(String(order.amount));
  const [closeuseId, setCloseuseId] = useState(order.closeuseId ?? "");
  const [livreurId, setLivreurId] = useState(order.livreurId ?? "");
  const [overrideStatus, setOverrideStatus] = useState<CloseuseStatus>(order.statutCloseuse);
  const [scriptMode, setScriptMode] = useState<"auto" | "sav" | "relance" | "confirmation" | "doublon">("auto");
  const [copiedScript, setCopiedScript] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanPhone = cleanAfricanPhone(order.clientPhoneFormatted || order.clientPhoneRaw || "", team?.defaultCountry || "TG");
  const currentScript = buildSavWhatsAppMessage(order, team, scriptMode);

  const handleCopyScript = () => {
    navigator.clipboard.writeText(currentScript);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  };
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const runSave = async (data: Partial<Order>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(data);
      after?.();
    } catch (err) {
      const formatted = formatFirebaseError(err);
      setError(`${formatted.title} : ${formatted.message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = () => {
    const newAmount = Number(amount) || 0;
    const newName = clientName.trim();
    if (newAmount !== order.amount) {
      setConfirmAction({
        title: "Modifier le montant de la commande ?",
        message: `Le montant passera de ${order.amount.toLocaleString("fr-FR")} ${currency} à ${newAmount.toLocaleString("fr-FR")} ${currency}. Cette modification impactera directement le calcul du chiffre d'affaires.`,
        confirmLabel: "Valider le nouveau montant",
        danger: false,
        onConfirm: async () => {
          setConfirmAction(null);
          await runSave({ clientName: newName, amount: newAmount }, () => setEditing(false));
        },
      });
      return;
    }
    runSave({ clientName: newName, amount: newAmount }, () => setEditing(false));
  };

  const handleAssign = () => {
    const nextCloseuse = closeuseId || null;
    const nextLivreur = livreurId || null;
    const isReassigningCloseuse = !!order.closeuseId && order.closeuseId !== nextCloseuse;
    const isReassigningLivreur = !!order.livreurId && order.livreurId !== nextLivreur;

    if (isReassigningCloseuse || isReassigningLivreur) {
      setConfirmAction({
        title: "Confirmer la réassignation ?",
        message:
          "Cette commande est déjà attribuée à un opérateur. Le changement transférera le suivi et les futures commissions au nouvel opérateur sélectionné.",
        confirmLabel: "Confirmer le transfert",
        danger: false,
        onConfirm: async () => {
          setConfirmAction(null);
          await runSave({ closeuseId: nextCloseuse, livreurId: nextLivreur });
        },
      });
      return;
    }

    runSave({
      closeuseId: nextCloseuse,
      livreurId: nextLivreur,
    });
  };

  const handleOverride = () => {
    if (overrideStatus === order.statutCloseuse) return;
    const isFinal = overrideStatus === "livre" || overrideStatus === "rejete" || overrideStatus === "injoignable";
    setConfirmAction({
      title: `Forcer le statut « ${CLOSEUSE_LABELS[overrideStatus]} » ?`,
      message: isFinal
        ? `Attention : passer cette commande en statut final « ${CLOSEUSE_LABELS[overrideStatus]} » met à jour les statistiques définitives, déclenche le calcul des commissions / événements Meta CAPI et programme sa purge.`
        : `Le statut de la commande passera de « ${CLOSEUSE_LABELS[order.statutCloseuse]} » à « ${CLOSEUSE_LABELS[overrideStatus]} ».`,
      confirmLabel: "Forcer le statut",
      danger: true,
      onConfirm: async () => {
        setConfirmAction(null);
        await runSave({
          statutCloseuse: overrideStatus,
          statutAdminOverride: overrideStatus,
        });
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-surface-border bg-surface-raised p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Détail de la commande</h2>
            <p className="font-mono text-xs text-slate-500">
              {order.shopifyData?.orderNumber ? `#${order.shopifyData.orderNumber}` : `ID: ${order.id.slice(0, 10)}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenReceipt3D}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand/15 px-3 py-1.5 text-xs font-semibold text-brand transition hover:bg-brand/25"
            >
              <Printer className="h-3.5 w-3.5" />
              Bon 3D / Imprimer
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-surface-border p-1.5 text-slate-400 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Infos client */}
        <div className="mb-4 space-y-2.5 rounded-xl border border-surface-border bg-surface/40 p-4">
          {editing ? (
            <>
              <div>
                <label className="mb-1 block text-xs text-slate-500">Nom du client</label>
                <input
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2 text-sm text-slate-100 outline-none focus:border-brand"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">Montant ({currency})</label>
                <input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2 text-sm text-slate-100 outline-none focus:border-brand"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => setEditing(false)}
                  className="flex-1 rounded-lg border border-surface-border py-2 text-xs font-medium text-slate-300"
                >
                  Annuler
                </button>
                <button
                  disabled={busy}
                  onClick={handleSaveEdit}
                  className="flex-1 rounded-lg bg-brand py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Enregistrer
                </button>
              </div>
            </>
          ) : (
            <>
              <Row label="Client" value={order.clientName} />
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-500">Téléphone</span>
                <span className="flex items-center gap-2 font-medium text-slate-200">
                  <Phone className="h-3.5 w-3.5 text-slate-500" />
                  <span className="tabular-nums">{cleanPhone || order.clientPhoneFormatted}</span>
                </span>
              </div>

              {/* Module Script WhatsApp SAV / Relance Intelligent */}
              {cleanPhone && (
                <div className="mt-2.5 space-y-2.5 rounded-xl border border-surface-border bg-surface/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <WhatsAppIcon size={14} />
                      Scripts WhatsApp 1-Clic
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyScript}
                        className="inline-flex items-center gap-1 rounded-md border border-surface-border px-2 py-1 text-[10px] font-medium text-slate-300 transition hover:border-brand/40"
                      >
                        {copiedScript ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3 text-slate-400" />}
                        {copiedScript ? "Copié !" : "Copier"}
                      </button>
                      <a
                        href={buildWhatsAppLink(cleanPhone, currentScript)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-400 transition hover:bg-emerald-500/25"
                      >
                        <WhatsAppIcon size={14} />
                        Ouvrir WhatsApp
                      </a>
                    </div>
                  </div>

                  {/* Boutons modes */}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setScriptMode("auto")}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        scriptMode === "auto"
                          ? "bg-brand text-white"
                          : "border border-surface-border bg-surface text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      🎯 Auto
                    </button>
                    <button
                      type="button"
                      onClick={() => setScriptMode("sav")}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        scriptMode === "sav"
                          ? "bg-brand text-white"
                          : "border border-surface-border bg-surface text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      📦 SAV
                    </button>
                    <button
                      type="button"
                      onClick={() => setScriptMode("relance")}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        scriptMode === "relance"
                          ? "bg-brand text-white"
                          : "border border-surface-border bg-surface text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      📞 Relance
                    </button>
                    <button
                      type="button"
                      onClick={() => setScriptMode("confirmation")}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        scriptMode === "confirmation"
                          ? "bg-brand text-white"
                          : "border border-surface-border bg-surface text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      🕒 Prise RDV
                    </button>
                    {order.isDuplicatePhone && (
                      <button
                        type="button"
                        onClick={() => setScriptMode("doublon")}
                        className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                          scriptMode === "doublon"
                            ? "bg-amber-500 text-black font-semibold"
                            : "border border-amber-500/30 bg-amber-500/10 text-amber-400"
                        }`}
                      >
                        🔄 Vérif Doublon
                      </button>
                    )}
                  </div>

                  {/* Aperçu du texte */}
                  <div className="rounded-lg border border-surface-border bg-surface/90 p-2.5 text-xs text-slate-300 whitespace-pre-line leading-relaxed select-all">
                    {currentScript}
                  </div>
                </div>
              )}
              <Row label="Produit" value={order.product} />
              <Row label="Montant" value={`${order.amount.toLocaleString("fr-FR")} ${currency}`} />
              <Row label="Reçue le" value={formatDate(order.timestamps.received)} />
              {order.sourceType === "shopify" && (
                <Row
                  label="Source"
                  value={`Shopify (${order.shopifyData?.shopDomain || ""})`}
                  icon={<Store className="h-3.5 w-3.5 text-brand" />}
                />
              )}
              {order.shopifyData?.locationHint && (
                <Row
                  label="Localisation"
                  value={order.shopifyData.locationHint}
                  icon={<MapPin className="h-3.5 w-3.5 text-amber-400" />}
                />
              )}
              {order.shopifyData?.noteAttributes && order.shopifyData.noteAttributes.length > 0 && (
                <div className="mt-2 space-y-1.5 rounded-lg border border-surface-border bg-surface p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Attributs Formulaire COD
                  </p>
                  {order.shopifyData.noteAttributes.map((attr, idx) => (
                    <div key={idx} className="flex justify-between gap-2 text-xs">
                      <span className="text-slate-500">{attr.name}</span>
                      <span className="font-medium text-slate-200 text-right">{attr.value}</span>
                    </div>
                  ))}
                </div>
              )}

              {(order.rejectionReason ||
                order.rescheduleReason ||
                order.fieldNote ||
                order.deliveryFailureReason ||
                order.deliveryFieldNote) && (
                <div className="mt-2 space-y-1.5 rounded-lg border border-surface-border bg-surface p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Retours Terrain &amp; Motifs COD
                  </p>
                  {order.rejectionReason && (
                    <div className="flex justify-between gap-2 text-xs">
                      <span className="text-slate-500">Motif rejet / injoignable</span>
                      <span className="text-right font-medium text-rose-300">{order.rejectionReason}</span>
                    </div>
                  )}
                  {order.rescheduleReason && (
                    <div className="flex justify-between gap-2 text-xs">
                      <span className="text-slate-500">Raison report / programmé</span>
                      <span className="text-right font-medium text-amber-300">{order.rescheduleReason}</span>
                    </div>
                  )}
                  {order.fieldNote && (
                    <div className="text-xs">
                      <span className="text-slate-500">Note libre closeuse : </span>
                      <span className="font-medium text-slate-200">{order.fieldNote}</span>
                    </div>
                  )}
                  {order.deliveryFailureReason && (
                    <div className="flex justify-between gap-2 text-xs">
                      <span className="text-slate-500">Échec livraison terrain</span>
                      <span className="text-right font-medium text-rose-300">{order.deliveryFailureReason}</span>
                    </div>
                  )}
                  {order.deliveryFieldNote && (
                    <div className="text-xs">
                      <span className="text-slate-500">Note libre livreur : </span>
                      <span className="font-medium text-slate-200">{order.deliveryFieldNote}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Attribution & Tracking Réel Multi-Canaux */}
              {(() => {
                const effSource = getEffectiveTrafficSource(order);
                const capiEligible = isMetaCapiEligible(order);
                const owner = resolveMetaEventOwner(team?.metaCapiConfig);
                const sentByAzify =
                  order.capiSentBy === "azify" ||
                  String((order as any).metaEventSent || "").toLowerCase() === "purchase";
                const metaStatus = !capiEligible
                  ? { label: "Isolé du Pixel (Non envoyé à Meta)", tone: "text-amber-400" }
                  : order.capiSent
                    ? {
                        label: sentByAzify
                          ? "Envoyé par Azify (Purchase)"
                          : "Envoyé par WariTrack (Purchase)",
                        tone: "text-emerald-400",
                      }
                    : owner === "azify"
                      ? { label: "En attente d'Azify (Purchase)", tone: "text-indigo-300" }
                      : owner === "none"
                        ? { label: "Aucun envoi (mode désactivé)", tone: "text-slate-400" }
                        : { label: "Éligible WariTrack (Purchase / Confirmé)", tone: "text-emerald-400" };
                return (
                  <div className="mt-2 space-y-2 rounded-lg border border-surface-border bg-surface p-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Attribution & Canal Publicitaire
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                          effSource === "meta_ads"
                            ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
                            : effSource === "tiktok_ads"
                            ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                            : effSource === "google_ads"
                            ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                            : effSource === "acces_libre_site"
                            ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                            : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                        }`}
                      >
                        {effSource === "meta_ads"
                          ? "🎯 Meta Ads"
                          : effSource === "tiktok_ads"
                          ? "🎵 TikTok Ads"
                          : effSource === "google_ads"
                          ? "🔍 Google Ads"
                          : effSource === "acces_libre_site"
                          ? "🔄 Source Libre (Doublon)"
                          : "🌿 Source Libre · Organique"}
                      </span>
                    </div>

                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between gap-2 text-slate-400">
                        <span>Statut Meta CAPI :</span>
                        <span className={`font-medium ${metaStatus.tone}`}>{metaStatus.label}</span>
                      </div>

                      {order.metaConflict === "azify_purchase_detected" && (
                        <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200">
                          ⚠️ Azify a envoyé Purchase alors que WariTrack est émetteur. Vérifiez le mode de
                          tracking de l'équipe.
                        </div>
                      )}

                      {order.shopifyData?.fbc && (
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span className="font-mono text-[11px]">_fbc (Clic Meta) :</span>
                          <span className="font-mono text-[11px] text-indigo-300 truncate max-w-[180px]">{order.shopifyData.fbc}</span>
                        </div>
                      )}

                      {order.shopifyData?.fbp && (
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span className="font-mono text-[11px]">_fbp (Pixel navigateur) :</span>
                          <span className="font-mono text-[11px] text-slate-300 truncate max-w-[180px]">{order.shopifyData.fbp}</span>
                        </div>
                      )}

                      {order.shopifyData?.ttclid && (
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span className="font-mono text-[11px]">ttclid (TikTok Clic) :</span>
                          <span className="font-mono text-[11px] text-rose-300 truncate max-w-[180px]">{order.shopifyData.ttclid}</span>
                        </div>
                      )}

                      {order.shopifyData?.gclid && (
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span className="font-mono text-[11px]">gclid (Google Clic) :</span>
                          <span className="font-mono text-[11px] text-sky-300 truncate max-w-[180px]">{order.shopifyData.gclid}</span>
                        </div>
                      )}

                      {order.shopifyData?.utm?.source && (
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span>Source UTM :</span>
                          <span className="font-medium text-slate-200">{order.shopifyData.utm.source}</span>
                        </div>
                      )}

                      {order.shopifyData?.utm?.campaign && (
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span>Campagne :</span>
                          <span className="font-medium text-slate-200">{order.shopifyData.utm.campaign}</span>
                        </div>
                      )}
                    </div>

                    {/* Modification manuelle en 1 clic */}
                    <div className="pt-2 border-t border-surface-border">
                      <p className="text-[10px] uppercase font-semibold text-slate-500 mb-1.5">Modifier le canal attribué :</p>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runSave({ trafficSource: "organique", capiIsolated: true })}
                          className={`rounded px-1.5 py-1 text-[10px] font-semibold transition-colors text-center ${
                            effSource === "organique"
                              ? "bg-emerald-600 text-white shadow-sm"
                              : "bg-surface-raised text-slate-300 hover:bg-emerald-500/20"
                          }`}
                        >
                          🌿 Source Libre
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runSave({ trafficSource: "meta_ads", capiIsolated: false })}
                          className={`rounded px-1.5 py-1 text-[10px] font-semibold transition-colors text-center ${
                            effSource === "meta_ads"
                              ? "bg-indigo-600 text-white shadow-sm"
                              : "bg-surface-raised text-slate-300 hover:bg-indigo-500/20"
                          }`}
                        >
                          🎯 Meta Ads
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runSave({ trafficSource: "acces_libre_site", capiIsolated: true })}
                          className={`rounded px-1.5 py-1 text-[10px] font-semibold transition-colors text-center ${
                            effSource === "acces_libre_site"
                              ? "bg-amber-600 text-white shadow-sm"
                              : "bg-surface-raised text-slate-300 hover:bg-amber-500/20"
                          }`}
                        >
                          🔄 Doublon
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
              {order.statutLivreur && <Row label="Statut livreur" value={LIVREUR_LABELS[order.statutLivreur]} />}
              <button
                onClick={() => setEditing(true)}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-surface-border bg-surface py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Modifier les informations
              </button>
            </>
          )}
        </div>

        {/* Assignation */}
        <div className="mb-4 space-y-3 rounded-xl border border-surface-border bg-surface/40 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <UserCheck className="h-3.5 w-3.5 text-brand" />
            <span>Assignation Opérationnelle</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-500">Closeuse</label>
              <select
                value={closeuseId}
                onChange={(e) => setCloseuseId(e.target.value)}
                className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2 text-xs text-slate-100 outline-none focus:border-brand"
              >
                <option value="">Non assignée</option>
                {closeuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Livreur</label>
              <select
                value={livreurId}
                onChange={(e) => setLivreurId(e.target.value)}
                className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2 text-xs text-slate-100 outline-none focus:border-brand"
              >
                <option value="">Non assigné</option>
                {livreurs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            disabled={busy}
            onClick={handleAssign}
            className="w-full rounded-lg bg-brand py-2 text-xs font-semibold text-white transition hover:bg-brand-hover disabled:opacity-50"
          >
            Enregistrer l'assignation
          </button>
        </div>

        {/* Admin override */}
        <div className="space-y-2.5 rounded-xl border border-rose-500/25 bg-rose-500/5 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-400">Correction Statut Admin</h3>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${CLOSEUSE_COLORS[order.statutCloseuse]}`}>
              {CLOSEUSE_LABELS[order.statutCloseuse]}
            </span>
          </div>
          <div className="flex gap-2">
            <select
              value={overrideStatus}
              onChange={(e) => setOverrideStatus(e.target.value as CloseuseStatus)}
              className="flex-1 rounded-lg border border-surface-border bg-surface px-3 py-2 text-xs text-slate-100 outline-none focus:border-rose-400"
            >
              {(Object.keys(CLOSEUSE_LABELS) as CloseuseStatus[]).map((s) => (
                <option key={s} value={s}>
                  {CLOSEUSE_LABELS[s]}
                </option>
              ))}
            </select>
            <button
              disabled={busy}
              onClick={handleOverride}
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              Appliquer
            </button>
          </div>
        </div>

        <ConfirmDialog
          open={!!confirmAction}
          title={confirmAction?.title ?? ""}
          message={confirmAction?.message ?? ""}
          confirmLabel={confirmAction?.confirmLabel ?? "Confirmer"}
          danger={confirmAction?.danger}
          loading={busy}
          onConfirm={() => confirmAction?.onConfirm()}
          onCancel={() => setConfirmAction(null)}
        />
      </div>
    </div>
  );
}

function Row({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-slate-500">{label}</span>
      <span className="flex items-center gap-1.5 font-medium text-slate-200 text-right">
        {icon}
        <span>{value}</span>
      </span>
    </div>
  );
}
