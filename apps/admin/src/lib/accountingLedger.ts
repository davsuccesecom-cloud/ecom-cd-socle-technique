import { getDb, type Order, type Team, type ProductStock } from "@ecomcod/shared";
import { collection, doc, getDocs, setDoc, query, deleteDoc } from "firebase/firestore";

export interface MetaCampaignSpend {
  id: string;
  name: string;
  spend: number;
  clicks?: number;
  leads?: number;
}

export interface UntrackedRevenueEntry {
  id: string;
  amount: number;
  currency: string;
  countryCode: string;
  countryName: string;
  teamId?: string;
  sourceLabel: string;
  productName?: string;
  unitsCount?: number;
  note?: string;
  dateTs: number;
  createdAt: number;
}

export interface LedgerProductSnapshot {
  stockId?: string;
  name: string;
  ordersReceived: number;
  deliveredUnits: number;
  revenue: number;
  landedCost: number;
  adSpend: number;
  netProfit: number;
  campaignName?: string;
  stockRemaining: number;
  deliveryRate: number;
  performanceStatus?: "winner" | "unprofitable_ad" | "no_orders" | "neutral" | "surge";
}

export interface AccountingLedgerEntry {
  id: string;
  monthKey: string; // "2026-11"
  monthLabel: string; // "Novembre 2026"
  periodLabel: string;
  fromTs: number;
  toTs: number;
  countryCode: string;
  countryName: string;
  currency: string;

  // Volume & Livraisons
  ordersReceived: number;
  ordersDelivered: number;
  unitsDelivered: number;
  deliveryRatePercent: number;

  // Finances Brutes & Opérationnelles
  revenue: number; // CA Encaissé total (tracké + hors-suivi intégré)
  untrackedRevenue?: number; // Part hors-suivi incluse dans revenue
  untrackedRevenueCount?: number;
  cogs: number; // Coût achat usine
  transitCost: number; // Fret + douane
  landedCost: number; // cogs + transitCost
  commCloseuses: number;
  commLivreurs: number;
  totalCommissions: number;
  operationalProfit: number; // CA - Landed - Commissions

  // Dépenses Publicitaires Meta Ads
  metaCampaigns: MetaCampaignSpend[];
  adSpendTotal: number;
  adSpendChannel: "meta_ads" | "tiktok_ads" | "multi_canal" | "manuel";

  // RÉSULTAT NET RÉEL (Bénéfice de Poche)
  netProfit: number;
  netMarginPercent: number;
  roasReal: number;

  // Répartition par Canaux d'Acquisition (Source Traffic)
  trafficBreakdown: {
    meta_ads: { orders: number; revenue: number };
    tiktok_ads: { orders: number; revenue: number };
    organique: { orders: number; revenue: number };
    autres: { orders: number; revenue: number };
  };

  // Lieux & Zones de forte conversion
  topLocations: { name: string; delivered: number; rate: number }[];

  // Comparaison vs Période précédente
  comparisonVsPrevious: {
    deltaRevenuePercent: number;
    deltaNetProfitPercent: number;
    deltaDeliveryRatePercent: number;
  };

  // Détecteur d'Alerte
  auditStatus: "optimal" | "warning" | "crash";
  auditAlertMessage: string;

  // Courbe temporelle journalière
  dailyTrajectory: {
    date: string;
    revenue: number;
    netProfit: number;
    deliveredCount: number;
  }[];

  // Snapshot figé des produits au moment de la clôture (le bilan ne doit pas
  // changer quand le catalogue évolue plus tard).
  productSnapshot?: LedgerProductSnapshot[];

  // Métadonnées d'audit
  certifiedBy: "manual_closure" | "ai_director" | "system";
  aiNotes?: string;
  createdAt: number;
}

const LOCAL_STORAGE_KEY_PREFIX = "waritrack_accounting_ledger_";
const DELETED_IDS_KEY_PREFIX = "waritrack_deleted_ledger_";
const UNTRACKED_STORAGE_KEY_PREFIX = "waritrack_untracked_revenues_";

/** Conservé vide pour compatibilité d'import — aucune donnée fictive n'est injectée. */
export const DEFAULT_LEDGER_ENTRIES: AccountingLedgerEntry[] = [];

function getDeletedLedgerIds(workspaceId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${DELETED_IDS_KEY_PREFIX}${workspaceId}`);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch {}
  return new Set();
}

function addDeletedLedgerIds(workspaceId: string, ids: string[]) {
  try {
    const set = getDeletedLedgerIds(workspaceId);
    ids.forEach((id) => set.add(id));
    localStorage.setItem(`${DELETED_IDS_KEY_PREFIX}${workspaceId}`, JSON.stringify(Array.from(set)));
  } catch {}
}

function removeDeletedLedgerId(workspaceId: string, id: string) {
  try {
    const set = getDeletedLedgerIds(workspaceId);
    if (set.delete(id)) {
      localStorage.setItem(`${DELETED_IDS_KEY_PREFIX}${workspaceId}`, JSON.stringify(Array.from(set)));
    }
  } catch {}
}

/**
 * Récupère le Grand Livre des clôtures réelles (Firestore + cache local, sans aucune fausse donnée)
 */
export async function getAccountingLedger(workspaceId: string): Promise<AccountingLedgerEntry[]> {
  const localKey = `${LOCAL_STORAGE_KEY_PREFIX}${workspaceId}`;
  const deletedIds = getDeletedLedgerIds(workspaceId);

  let localEntries: AccountingLedgerEntry[] = [];
  try {
    const raw = localStorage.getItem(localKey);
    if (raw) {
      const parsed = JSON.parse(raw) as AccountingLedgerEntry[];
      // Purger d'éventuelles anciennes fausses entrées de démo si elles n'existent plus
      localEntries = parsed.filter((e) => !deletedIds.has(e.id));
    }
  } catch {}

  try {
    const db = getDb();
    const colRef = collection(db, "workspaces", workspaceId, "stocks");
    const ledgerSnap = await getDocs(query(colRef));
    const remoteList: AccountingLedgerEntry[] = [];
    const staleDemoIds = ["cloture_2026_11_togo_w46", "cloture_2026_11_ci_w46", "cloture_2026_11_benin_w46", "cloture_2026_10_all_consolide"];

    ledgerSnap.forEach((docSnap) => {
      const data = docSnap.data() as any;
      if (data && data.isLedgerEntry === true) {
        const entryId = data.id || docSnap.id.replace(/^ledger_/, "");
        if (!deletedIds.has(entryId)) {
          remoteList.push({ ...data, id: entryId } as AccountingLedgerEntry);
        }
      }
    });

    // Nettoyer le cache local : Firestore fait autorité pour les entrées existantes
    const map = new Map<string, AccountingLedgerEntry>();
    remoteList.forEach((e) => map.set(e.id, e));
    // Garder uniquement les entrées locales créées récemment pas encore sur Firestore (hors fausses démos)
    localEntries.forEach((e) => {
      if (!map.has(e.id) && !staleDemoIds.includes(e.id) && !deletedIds.has(e.id)) {
        map.set(e.id, e);
      }
    });

    const merged = Array.from(map.values()).sort((a, b) => b.toTs - a.toTs);
    try {
      localStorage.setItem(localKey, JSON.stringify(merged));
    } catch {}
    return merged;
  } catch (err) {
    console.warn("Lecture Firestore Grand Livre (repli local) :", err);
  }

  return localEntries.sort((a, b) => b.toTs - a.toTs);
}

/**
 * Enregistre une clôture dans le Grand Livre (Local optimiste + Firestore)
 */
export async function saveAccountingLedgerEntry(
  workspaceId: string,
  entry: AccountingLedgerEntry
): Promise<void> {
  const localKey = `${LOCAL_STORAGE_KEY_PREFIX}${workspaceId}`;
  removeDeletedLedgerId(workspaceId, entry.id);
  try {
    const raw = localStorage.getItem(localKey);
    const existing: AccountingLedgerEntry[] = raw ? JSON.parse(raw) : [];
    const updated = [entry, ...existing.filter((e) => e.id !== entry.id)];
    localStorage.setItem(localKey, JSON.stringify(updated));
  } catch {}

  try {
    const db = getDb();
    const docRef = doc(db, "workspaces", workspaceId, "stocks", `ledger_${entry.id}`);
    await setDoc(docRef, { ...entry, isLedgerEntry: true, updatedAt: Date.now() }, { merge: true });
  } catch (err) {
    console.warn("Écriture distante clôture échouée (sauvegardé en local) :", err);
  }
}

/**
 * Supprime définitivement une ou plusieurs clôtures du Grand Livre (Local + Firestore)
 */
export async function deleteAccountingLedgerEntry(
  workspaceId: string,
  entryId: string
): Promise<void> {
  return deleteAccountingLedgerEntries(workspaceId, [entryId]);
}

export async function deleteAccountingLedgerEntries(
  workspaceId: string,
  entryIds: string[]
): Promise<void> {
  if (!workspaceId || entryIds.length === 0) return;
  const idSet = new Set(entryIds);
  addDeletedLedgerIds(workspaceId, entryIds);

  const localKey = `${LOCAL_STORAGE_KEY_PREFIX}${workspaceId}`;
  try {
    const raw = localStorage.getItem(localKey);
    const existing: AccountingLedgerEntry[] = raw ? JSON.parse(raw) : [];
    const updated = existing.filter((e) => !idSet.has(e.id));
    localStorage.setItem(localKey, JSON.stringify(updated));
  } catch {}

  try {
    const db = getDb();
    await Promise.all(
      entryIds.flatMap((entryId) => [
        deleteDoc(doc(db, "workspaces", workspaceId, "stocks", `ledger_${entryId}`)).catch(() => {}),
        deleteDoc(doc(db, "workspaces", workspaceId, "stocks", entryId)).catch(() => {}),
      ])
    );
  } catch {}
}

/**
 * Recettes Hors-Suivi (Non Trackées) : permet d'ajouter et surveiller les ventes directes hors système
 */
export async function getUntrackedRevenues(workspaceId: string): Promise<UntrackedRevenueEntry[]> {
  const localKey = `${UNTRACKED_STORAGE_KEY_PREFIX}${workspaceId}`;
  let localEntries: UntrackedRevenueEntry[] = [];
  try {
    const raw = localStorage.getItem(localKey);
    if (raw) localEntries = JSON.parse(raw);
  } catch {}

  try {
    const db = getDb();
    const colRef = collection(db, "workspaces", workspaceId, "stocks");
    const snap = await getDocs(query(colRef));
    const remoteList: UntrackedRevenueEntry[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as any;
      if (data && data.isUntrackedRevenue === true) {
        remoteList.push({ ...data, id: data.id || docSnap.id.replace(/^untracked_/, "") } as UntrackedRevenueEntry);
      }
    });
    const sorted = remoteList.sort((a, b) => b.dateTs - a.dateTs);
    try {
      localStorage.setItem(localKey, JSON.stringify(sorted));
    } catch {}
    return sorted;
  } catch {
    return localEntries.sort((a, b) => b.dateTs - a.dateTs);
  }
}

export async function saveUntrackedRevenueEntry(
  workspaceId: string,
  entry: UntrackedRevenueEntry
): Promise<void> {
  const localKey = `${UNTRACKED_STORAGE_KEY_PREFIX}${workspaceId}`;
  try {
    const raw = localStorage.getItem(localKey);
    const existing: UntrackedRevenueEntry[] = raw ? JSON.parse(raw) : [];
    const updated = [entry, ...existing.filter((e) => e.id !== entry.id)];
    localStorage.setItem(localKey, JSON.stringify(updated));
  } catch {}

  try {
    const db = getDb();
    const docRef = doc(db, "workspaces", workspaceId, "stocks", `untracked_${entry.id}`);
    await setDoc(docRef, { ...entry, isUntrackedRevenue: true, updatedAt: Date.now() }, { merge: true });
  } catch (err) {
    console.warn("Écriture distante recette hors-suivi échouée (sauvegardé en local) :", err);
  }
}

export async function deleteUntrackedRevenueEntry(
  workspaceId: string,
  entryId: string
): Promise<void> {
  const localKey = `${UNTRACKED_STORAGE_KEY_PREFIX}${workspaceId}`;
  try {
    const raw = localStorage.getItem(localKey);
    const existing: UntrackedRevenueEntry[] = raw ? JSON.parse(raw) : [];
    localStorage.setItem(localKey, JSON.stringify(existing.filter((e) => e.id !== entryId)));
  } catch {}

  try {
    const db = getDb();
    await deleteDoc(doc(db, "workspaces", workspaceId, "stocks", `untracked_${entryId}`));
  } catch {}
}

/**
 * Génère une nouvelle Clôture Comptable à partir des commandes réelles, des recettes hors-suivi et de la pub Meta
 */
export function generateClosureFromOrders(params: {
  orders: Order[];
  team: Team | null;
  periodLabel: string;
  fromTs: number;
  toTs: number;
  metaCampaigns: MetaCampaignSpend[];
  manualAdSpend?: number;
  untrackedRevenue?: number;
  untrackedRevenueCount?: number;
  stockMap?: Map<string, ProductStock>;
  productSnapshot?: LedgerProductSnapshot[];
  aiNotes?: string;
  certifiedBy?: "manual_closure" | "ai_director" | "system";
}): AccountingLedgerEntry {
  const {
    orders,
    team,
    periodLabel,
    fromTs,
    toTs,
    metaCampaigns,
    manualAdSpend = 0,
    untrackedRevenue = 0,
    untrackedRevenueCount = 0,
    stockMap = new Map(),
    productSnapshot,
    aiNotes,
    certifiedBy = "manual_closure",
  } = params;

  const isGlobal = !team || team.id === "all";
  const currency = isGlobal ? "XOF" : team?.currency || "XOF";
  const countryCode = isGlobal ? "ALL" : team?.defaultCountry || "TG";
  const countryName = isGlobal ? "Toutes les équipes" : team?.name || "Équipe";

  // IMPORTANT : une clôture doit porter sur SA période, pas sur toutes les
  // commandes du workspace. Sans ce filtre, chaque "Audit IA" recréait une
  // clôture contenant tout l'historique → doublons et CA gonflé.
  const scopedOrders = orders.filter((o) => {
    const raw =
      o.timestamps?.received ??
      o.timestamps?.delivered ??
      (o as any).received ??
      (o as any).createdAt;
    let ts = 0;
    if (typeof raw === "number") ts = raw;
    else if (raw && typeof (raw as any).toMillis === "function") ts = (raw as any).toMillis();
    else if (raw && typeof (raw as any).seconds === "number") ts = (raw as any).seconds * 1000;
    else if (typeof raw === "string") ts = Date.parse(raw) || 0;
    if (!ts) return true; // commande sans timestamp : on ne la perd pas
    return ts >= fromTs && ts <= toTs;
  });

  const deliveredOrders = scopedOrders.filter((o) => {
    return o.statutCloseuse === "livre" || o.statutLivreur === "livre" || (o as any).status === "delivered";
  });

  const ordersReceived = scopedOrders.length;
  const ordersDelivered = deliveredOrders.length;
  const unitsDelivered = deliveredOrders.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
  const deliveryRatePercent = ordersReceived > 0 ? Math.round((ordersDelivered / ordersReceived) * 100) : 0;

  const trackedRevenue = deliveredOrders.reduce((sum, o) => sum + (Number(o.amount ?? (o as any).price) || 0), 0);
  const revenue = trackedRevenue + (untrackedRevenue || 0);

  let commCloseuses = 0;
  let commLivreurs = 0;
  deliveredOrders.forEach(() => {
    commCloseuses += team?.remunerationCloseusePerOrder ?? 0;
    commLivreurs += team?.remunerationLivreurPerOrder ?? 0;
  });
  const totalCommissions = commCloseuses + commLivreurs;

  // Coûts Marchandises réels uniquement (0 si non configuré, jamais de faux chiffre inventé)
  let cogs = 0;
  let transitCost = 0;
  deliveredOrders.forEach((o) => {
    const prodKey = (o.product || "").toLowerCase().trim();
    const stock = stockMap.get(prodKey);
    const uCogs = stock?.cogsUnitPrice || 0;
    const uTransit = stock?.transitUnitCost || 0;
    const qty = Number(o.quantity) || 1;
    cogs += uCogs * qty;
    transitCost += uTransit * qty;
  });
  const landedCost = cogs + transitCost;
  const operationalProfit = revenue - landedCost - totalCommissions;

  const adSpendFromCampaigns = metaCampaigns.reduce((sum, c) => sum + (Number(c.spend) || 0), 0);
  const adSpendTotal = adSpendFromCampaigns > 0 ? adSpendFromCampaigns : manualAdSpend;

  const netProfit = operationalProfit - adSpendTotal;
  const netMarginPercent = revenue > 0 ? Number(((netProfit / revenue) * 100).toFixed(1)) : 0;
  const roasReal = adSpendTotal > 0 ? Number((revenue / adSpendTotal).toFixed(2)) : 0;

  const trafficBreakdown = {
    meta_ads: { orders: 0, revenue: 0 },
    tiktok_ads: { orders: 0, revenue: 0 },
    organique: { orders: 0, revenue: 0 },
    autres: { orders: 0, revenue: 0 },
  };
  deliveredOrders.forEach((o) => {
    const src = ((o as any).trafficSource || "organique") as keyof typeof trafficBreakdown;
    const rev = Number(o.amount ?? (o as any).price) || 0;
    if (trafficBreakdown[src]) {
      trafficBreakdown[src].orders += 1;
      trafficBreakdown[src].revenue += rev;
    } else {
      trafficBreakdown.autres.orders += 1;
      trafficBreakdown.autres.revenue += rev;
    }
  });
  if (untrackedRevenue > 0) {
    trafficBreakdown.autres.orders += untrackedRevenueCount || 1;
    trafficBreakdown.autres.revenue += untrackedRevenue;
  }

  const locMap = new Map<string, number>();
  deliveredOrders.forEach((o) => {
    const loc = (o.city || (o as any).commune || (o as any).quartier || o.addressNote || "Zone Principale").trim();
    locMap.set(loc, (locMap.get(loc) || 0) + 1);
  });
  const topLocations = Array.from(locMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, delivered]) => ({
      name,
      delivered,
      rate: ordersDelivered > 0 ? Math.round((delivered / ordersDelivered) * 100) : 0,
    }));

  let auditStatus: "optimal" | "warning" | "crash" = "optimal";
  let auditAlertMessage = `Bilan certifié : ${deliveryRatePercent}% de livraison${adSpendTotal > 0 ? ` et ROAS réel de ${roasReal}x` : ""}.`;
  if (netProfit < 0 || (adSpendTotal > 0 && roasReal < 2.0) || (ordersReceived > 0 && deliveryRatePercent < 55)) {
    auditStatus = "crash";
    auditAlertMessage = `Alerte Rentabilité : Marge nette ${netMarginPercent}% (${netProfit.toLocaleString("fr-FR")} ${currency})${adSpendTotal > 0 ? ` · ROAS ${roasReal}x` : ""}.`;
  } else if (ordersReceived > 0 && (deliveryRatePercent < 70 || (adSpendTotal > 0 && roasReal < 3.0))) {
    auditStatus = "warning";
    auditAlertMessage = `À surveiller : Taux de livraison de ${deliveryRatePercent}%.`;
  }

  const dObj = new Date(toTs || Date.now());
  const monthKey = `${dObj.getFullYear()}-${String(dObj.getMonth() + 1).padStart(2, "0")}`;
  const monthLabel = dObj.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const capMonthLabel = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);

  return {
    id: `cloture_${Date.now()}_${countryCode.toLowerCase()}`,
    monthKey,
    monthLabel: capMonthLabel,
    periodLabel,
    fromTs,
    toTs,
    countryCode,
    countryName,
    currency,
    ordersReceived,
    ordersDelivered,
    unitsDelivered,
    deliveryRatePercent,
    revenue,
    untrackedRevenue: untrackedRevenue > 0 ? untrackedRevenue : undefined,
    untrackedRevenueCount: untrackedRevenueCount > 0 ? untrackedRevenueCount : undefined,
    cogs,
    transitCost,
    landedCost,
    commCloseuses,
    commLivreurs,
    totalCommissions,
    operationalProfit,
    metaCampaigns,
    adSpendTotal,
    adSpendChannel: metaCampaigns.length > 0 ? "meta_ads" : "manuel",
    netProfit,
    netMarginPercent,
    roasReal,
    trafficBreakdown,
    topLocations,
    comparisonVsPrevious: {
      deltaRevenuePercent: 0,
      deltaNetProfitPercent: 0,
      deltaDeliveryRatePercent: 0,
    },
    auditStatus,
    auditAlertMessage,
    dailyTrajectory: [],
    productSnapshot,
    certifiedBy,
    aiNotes,
    createdAt: Date.now(),
  };
}
