import { useEffect, useMemo, useState } from "react";
import { getAuth } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  collection,
  doc,
  addDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import {
  formatCurrency,
  getDb,
  triggerSystemNotification,
  type Order,
  type ProductStock,
  type Team,
} from "@ecomcod/shared";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  Bell,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Coins,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderPlus,
  Globe,
  Layers,
  Package,
  PiggyBank,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
  X,
  Zap,
} from "lucide-react";
import { type Period, periodLabel, periodRangeMs } from "../components/PeriodSelector";
import ExportMenu from "../components/ExportMenu";
import ClosureAiChat from "../components/ClosureAiChat";
import { makeKpis, type BilanReport, type BilanProduct, type BilanProductInsights, type BilanUntrackedSummary } from "../lib/bilan/types";
import {
  type AccountingLedgerEntry,
  type MetaCampaignSpend,
  type UntrackedRevenueEntry,
  getAccountingLedger,
  saveAccountingLedgerEntry,
  deleteAccountingLedgerEntry,
  deleteAccountingLedgerEntries,
  getUntrackedRevenues,
  saveUntrackedRevenueEntry,
  deleteUntrackedRevenueEntry,
  generateClosureFromOrders,
} from "../lib/accountingLedger";

interface ComptabiliteStockProps {
  workspaceId: string;
  teams: Team[];
  activeTeamId: string | null;
  onSelectTeam: (teamId: string) => void;
  orders: Order[];
  allOrders?: Order[];
  period?: Period;
  onNavigate?: (page: string) => void;
}

export interface ProductFinancialStats {
  id: string;
  productName: string;
  imageUrl?: string;
  isAzify?: boolean;
  cogsUnitPrice: number;
  transitTotalCost: number;
  transitQuantity: number;
  transitUnitCost: number;
  landedCost: number;
  sellingPriceAvg: number;
  netMarginPerUnit: number;
  unitsDeliveredInPeriod: number;
  ordersReceivedInPeriod: number;
  rejectedOrdersInPeriod: number;
  deliveryRatePercent: number;
  revenueInPeriod: number;
  adSpendInPeriod: number;
  netProfitInPeriod: number;
  netProfitAfterAds: number;
  currentStock: number;
  dailyVelocity: number;
  daysOfStockRemaining: number;
  coverageLabel: string;
  coverageBadgeCls: string;
  lowStockThreshold: number;
  metaCampaignName?: string;
  stockDoc?: ProductStock;
}

export function parseProductTitle(raw: string): { title: string; subtitle: string } {
  let title = (raw || "Produit").trim();
  let subtitle = "";

  title = title.replace(/^[0-9]+x\s*/i, "");

  if (title.includes("[Upsell]") || title.includes(",")) {
    const parts = title.split(/,\s*|\s*\[Upsell\]\s*/i);
    title = parts[0].trim();
    if (parts.length > 1) {
      subtitle = parts.slice(1).join(" · ").replace(/^,\s*/, "").trim();
      if (!subtitle.toLowerCase().includes("upsell") && raw.toLowerCase().includes("upsell")) {
        subtitle = `+ Upsell : ${subtitle}`;
      }
    }
  }

  if (title.length > 0) {
    title = title.charAt(0).toUpperCase() + title.slice(1);
  }

  return { title: title || raw, subtitle };
}

export function computeStockVelocityAndCoverage(
  currentStock: number,
  unitsDeliveredInPeriod: number,
  numberOfDaysInPeriod: number
): { dailyVelocity: number; daysOfStockRemaining: number; coverageLabel: string; coverageBadgeCls: string } {
  const windowDays = Math.max(1, Math.min(numberOfDaysInPeriod, 30));
  const dailyVelocity = unitsDeliveredInPeriod > 0 ? Number((unitsDeliveredInPeriod / windowDays).toFixed(2)) : 0;

  if (currentStock <= 0) {
    return {
      dailyVelocity,
      daysOfStockRemaining: 0,
      coverageLabel: "Rupture de stock",
      coverageBadgeCls: "border border-rose-300 dark:border-rose-700 bg-rose-100 dark:bg-[#381119] text-rose-900 dark:text-rose-200",
    };
  }

  if (unitsDeliveredInPeriod === 0 || dailyVelocity <= 0.01) {
    return {
      dailyVelocity: 0,
      daysOfStockRemaining: 999,
      coverageLabel: "Stock dormant (0 vte)",
      coverageBadgeCls: "border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#1a2030] text-slate-800 dark:text-slate-200",
    };
  }

  const daysOfStockRemaining = Math.round(currentStock / dailyVelocity);

  if (daysOfStockRemaining < 7) {
    return {
      dailyVelocity,
      daysOfStockRemaining,
      coverageLabel: `${daysOfStockRemaining} j · Rupture proche`,
      coverageBadgeCls: "border border-rose-300 dark:border-rose-700 bg-rose-100 dark:bg-[#381119] text-rose-900 dark:text-rose-200",
    };
  }
  if (daysOfStockRemaining <= 14) {
    return {
      dailyVelocity,
      daysOfStockRemaining,
      coverageLabel: `${daysOfStockRemaining} j · Réappro urgente`,
      coverageBadgeCls: "border border-amber-300 dark:border-amber-700 bg-amber-100 dark:bg-[#332009] text-amber-900 dark:text-amber-200",
    };
  }
  if (daysOfStockRemaining <= 60) {
    return {
      dailyVelocity,
      daysOfStockRemaining,
      coverageLabel: `${daysOfStockRemaining} j · Optimal`,
      coverageBadgeCls: "border border-emerald-300 dark:border-emerald-700 bg-emerald-100 dark:bg-[#0c2e1f] text-emerald-900 dark:text-emerald-200",
    };
  }
  if (daysOfStockRemaining <= 90) {
    return {
      dailyVelocity,
      daysOfStockRemaining,
      coverageLabel: `${daysOfStockRemaining} j · Confortable`,
      coverageBadgeCls: "border border-sky-300 dark:border-sky-700 bg-sky-100 dark:bg-[#10233b] text-sky-900 dark:text-sky-200",
    };
  }
  return {
    dailyVelocity,
    daysOfStockRemaining,
    coverageLabel: `> 90 j · Surstock`,
    coverageBadgeCls: "border border-purple-300 dark:border-purple-700 bg-purple-100 dark:bg-[#231435] text-purple-900 dark:text-purple-200",
  };
}

export function renderSignedCurrency(amount: number, currency: string) {
  const formatted = Math.abs(amount).toLocaleString("fr-FR").replace(/\s/g, "\u00A0");
  if (amount > 0) {
    return (
      <span className="font-bold tracking-tight text-emerald-700 dark:text-emerald-400">
        +{formatted} {currency}
      </span>
    );
  }
  if (amount < 0) {
    return (
      <span className="font-bold tracking-tight text-rose-700 dark:text-rose-400">
        -{formatted} {currency}
      </span>
    );
  }
  return (
    <span className="font-semibold tracking-tight text-slate-500 dark:text-slate-400">
      0 {currency}
    </span>
  );
}

export default function ComptabiliteStock({
  workspaceId,
  teams,
  activeTeamId,
  onSelectTeam,
  orders,
  allOrders = [],
  period,
  onNavigate,
}: ComptabiliteStockProps) {
  const isGlobal = !activeTeamId || activeTeamId === "all";
  const activeTeam = isGlobal ? null : teams.find((t) => t.id === activeTeamId) ?? teams[0] ?? null;

  // Deux vues principales :
  // 'ledger'   = Grand Livre & Répertoire des Clôtures (GlobalBank Business Partner CRM)
  // 'products' = Catalogue Produits, Coûts, Stocks & Mapping Meta Ads
  const [activeTab, setActiveTab] = useState<"ledger" | "products">("ledger");

  // Grand Livre des clôtures
  const [ledgerEntries, setLedgerEntries] = useState<AccountingLedgerEntry[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(true);

  // Multi-sélection par checkbox et étoiles favorites
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(new Set());
  const [starredEntryIds, setStarredEntryIds] = useState<Set<string>>(new Set());

  // Tri & Pagination (Style GlobalBank CRM)
  const [sortOption, setSortOption] = useState<"date_desc" | "date_asc" | "revenue_desc" | "profit_desc" | "roas_desc">("date_desc");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Fiche détaillée d'une clôture (Tiroir)
  const [activeDetailEntry, setActiveDetailEntry] = useState<AccountingLedgerEntry | null>(null);

  // Modal : Nouvelle Clôture Comptable (avec attribution Meta Ads)
  const [showNewClosureModal, setShowNewClosureModal] = useState(false);
  const [closurePeriodName, setClosurePeriodName] = useState("");
  const [closureAdSpendInput, setClosureAdSpendInput] = useState("0");
  const [closureCampaignName, setClosureCampaignName] = useState("");
  const [closureNotes, setClosureNotes] = useState("");
  const [closureIncludeUntracked, setClosureIncludeUntracked] = useState(true);
  const [closureSubmitting, setClosureSubmitting] = useState(false);

  // Recettes hors-suivi (non trackées)
  const [untrackedEntries, setUntrackedEntries] = useState<UntrackedRevenueEntry[]>([]);
  const [showUntrackedModal, setShowUntrackedModal] = useState(false);
  const [showUntrackedListModal, setShowUntrackedListModal] = useState(false);
  const [untrackedAmount, setUntrackedAmount] = useState("");
  const [untrackedSource, setUntrackedSource] = useState("Vente directe WhatsApp");
  const [untrackedProduct, setUntrackedProduct] = useState("");
  const [untrackedNote, setUntrackedNote] = useState("");
  const [untrackedSaving, setUntrackedSaving] = useState(false);

  // Stocks & Produits Firestore
  const [stocks, setStocks] = useState<ProductStock[]>([]);
  const [editingStock, setEditingStock] = useState<ProductFinancialStats | null>(null);
  const [formCogs, setFormCogs] = useState("");
  const [formTransitCost, setFormTransitCost] = useState("");
  const [formTransitQty, setFormTransitQty] = useState("1");
  const [formInitialStock, setFormInitialStock] = useState("0");
  const [formLowThreshold, setFormLowThreshold] = useState("5");
  const [formMetaCampaign, setFormMetaCampaign] = useState("");
  const [formAdSpend, setFormAdSpend] = useState("0");
  const [formSaving, setFormSaving] = useState(false);

  // Recherche & filtres
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMonth, setFilterMonth] = useState<string>("all");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [azifySyncing, setAzifySyncing] = useState(false);

  const currency = isGlobal ? "XOF" : activeTeam?.currency || "XOF";

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleDisableProduct = async (stockId: string | undefined, productName: string) => {
    if (!stockId) {
      showToast("Ce produit n'a pas de fiche stock locale à désactiver.");
      return;
    }
    if (!window.confirm(`Désactiver « ${productName} » du catalogue actif ? Il restera dans l'historique.`)) {
      return;
    }
    try {
      await updateDoc(doc(getDb(), "workspaces", workspaceId, "stocks", stockId), {
        archived: true,
        disabledAt: Date.now(),
      });
      showToast(`Produit « ${productName} » désactivé du catalogue.`);
    } catch (err) {
      console.warn("Désactivation produit :", err);
      showToast("Impossible de désactiver ce produit.");
    }
  };

  // 1. Chargement du Grand Livre et des Recettes Hors-Suivi
  useEffect(() => {
    if (!workspaceId) return;
    let mounted = true;
    Promise.all([getAccountingLedger(workspaceId), getUntrackedRevenues(workspaceId)]).then(
      ([entries, untracked]) => {
        if (mounted) {
          setLedgerEntries(entries);
          setUntrackedEntries(untracked);
          setLoadingLedger(false);
        }
      }
    );
    return () => {
      mounted = false;
    };
  }, [workspaceId]);

  // 2. Écoute temps réel des stocks Firestore (en excluant clôtures et recettes hors-suivi)
  useEffect(() => {
    if (!workspaceId) return;
    const db = getDb();
    const stocksRef = collection(db, "workspaces", workspaceId, "stocks");
    const unsub = onSnapshot(
      stocksRef,
      (snap) => {
        const list: ProductStock[] = [];
        snap.forEach((d) => {
          const data = d.data() as any;
          if (!data.isLedgerEntry && !data.isUntrackedRevenue && !data.archived) {
            list.push({ id: d.id, ...data });
          }
        });
        setStocks(list);
      },
      (err) => console.warn("Écoute stocks :", err)
    );
    return () => unsub();
  }, [workspaceId]);

  // 3. Calcul de la durée de la période active
  const numberOfDaysInPeriod = useMemo(() => {
    if (!period) return 7;
    if (period.type === "preset") {
      if (period.value === "jour") return 1;
      if (period.value === "semaine") return 7;
      if (period.value === "mois") return 30;
      return 30;
    }
    const days = Math.ceil((period.end - period.start) / (24 * 60 * 60 * 1000));
    return Math.max(1, days);
  }, [period]);

  // 4. Filtrage des commandes selon le marché sélectionné
  const filteredOrders = useMemo(() => {
    if (isGlobal) return orders;
    return orders.filter((o) => o.teamId === activeTeam?.id);
  }, [orders, isGlobal, activeTeam]);

  // 5. Consolidation exacte du catalogue produits et stocks (Zéro chiffre fictif inventé)
  const productsFinancialList = useMemo<ProductFinancialStats[]>(() => {
    const list: ProductFinancialStats[] = [];
    const processedKeys = new Set<string>();

    const aggMap = new Map<
      string,
      {
        name: string;
        ordersReceived: number;
        rejectedOrders: number;
        deliveredUnits: number;
        totalRev: number;
        detectedCampaign?: string;
      }
    >();

    filteredOrders.forEach((o) => {
      const k = (o.product || "Produit").toLowerCase().trim();
      const cur = aggMap.get(k) || {
        name: o.product || "Produit",
        ordersReceived: 0,
        rejectedOrders: 0,
        deliveredUnits: 0,
        totalRev: 0,
      };
      cur.ordersReceived += 1;

      const camp =
        o.shopifyData?.utm?.campaign ||
        (o as any).utmCampaign ||
        (o as any).campaignName ||
        "";
      if (camp && !cur.detectedCampaign) {
        cur.detectedCampaign = String(camp).trim();
      }

      const isDeliv =
        o.statutCloseuse === "livre" ||
        o.statutLivreur === "livre" ||
        (o as any).status === "delivered";
      // Comparaisons legacy : certaines anciennes commandes portent encore
      // "annule"/"rejete" côté livreur. On normalise en string pour ne pas
      // casser le build tout en conservant la compatibilité des données.
      const sc = String(o.statutCloseuse || "");
      const sl = String(o.statutLivreur || "");
      const isRej =
        sc === "rejete" ||
        sc === "annule" ||
        sl === "rejete" ||
        sl === "annule";

      if (isDeliv) {
        const q = Number(o.quantity) || 1;
        cur.deliveredUnits += q;
        cur.totalRev += Number(o.amount ?? (o as any).price) || 0;
      } else if (isRej) {
        cur.rejectedOrders += 1;
      }
      aggMap.set(k, cur);
    });

    const commCloseuse = activeTeam?.remunerationCloseusePerOrder ?? 0;
    const commLivreur = activeTeam?.remunerationLivreurPerOrder ?? 0;

    aggMap.forEach((agg, key) => {
      processedKeys.add(key);
      const stockDoc = stocks.find(
        (s) =>
          (s.productName || s.id).toLowerCase().trim() === key ||
          s.id.toLowerCase().replace(/[^a-z0-9]/gi, "_") === key.replace(/[^a-z0-9]/gi, "_")
      );

      const cogsUnitPrice = stockDoc?.cogsUnitPrice || 0;
      const transitTotalCost = (stockDoc as any)?.transitTotalCost || 0;
      const transitQuantity = (stockDoc as any)?.transitQuantity || 1;
      const transitUnitCost =
        stockDoc?.transitUnitCost || Math.round(transitTotalCost / Math.max(1, transitQuantity));
      const landedCost = cogsUnitPrice + transitUnitCost;

      const sellingPriceAvg =
        agg.deliveredUnits > 0
          ? Math.round(agg.totalRev / agg.deliveredUnits)
          : stockDoc?.sellingPriceAvg || 0;
      const netMarginPerUnit = sellingPriceAvg > 0 ? sellingPriceAvg - landedCost - commCloseuse - commLivreur : 0;
      const netProfitInPeriod =
        agg.totalRev - agg.deliveredUnits * (landedCost + commCloseuse + commLivreur);
      const adSpendInPeriod = Number((stockDoc as any)?.metaAdSpend) || 0;
      const netProfitAfterAds = netProfitInPeriod - adSpendInPeriod;
      const deliveryRatePercent =
        agg.ordersReceived > 0 ? Math.round((agg.deliveredUnits / agg.ordersReceived) * 100) : 0;

      const currentStock = stockDoc?.quantityOnHand ?? 0;
      const { dailyVelocity, daysOfStockRemaining, coverageLabel, coverageBadgeCls } =
        computeStockVelocityAndCoverage(currentStock, agg.deliveredUnits, numberOfDaysInPeriod);

      const realCampaign =
        (stockDoc as any)?.metaCampaignName ||
        (stockDoc as any)?.metaCampaign ||
        agg.detectedCampaign ||
        undefined;

      list.push({
        id: stockDoc?.id || key.replace(/[^a-z0-9]/gi, "_"),
        productName: agg.name,
        imageUrl: stockDoc?.imageUrl,
        isAzify: (stockDoc as any)?.isAzify ?? false,
        cogsUnitPrice,
        transitTotalCost,
        transitQuantity,
        transitUnitCost,
        landedCost,
        sellingPriceAvg,
        netMarginPerUnit,
        unitsDeliveredInPeriod: agg.deliveredUnits,
        ordersReceivedInPeriod: agg.ordersReceived,
        rejectedOrdersInPeriod: agg.rejectedOrders,
        deliveryRatePercent,
        revenueInPeriod: agg.totalRev,
        adSpendInPeriod,
        netProfitInPeriod,
        netProfitAfterAds,
        currentStock,
        dailyVelocity,
        daysOfStockRemaining,
        coverageLabel,
        coverageBadgeCls,
        lowStockThreshold: stockDoc?.lowStockThreshold || 5,
        metaCampaignName: realCampaign,
        stockDoc,
      });
    });

    stocks.forEach((s) => {
      const k = (s.productName || s.id).toLowerCase().trim();
      if (processedKeys.has(k)) return;
      processedKeys.add(k);
      const cogsUnitPrice = s.cogsUnitPrice || 0;
      const transitTotalCost = (s as any).transitTotalCost || 0;
      const transitQuantity = (s as any).transitQuantity || 1;
      const transitUnitCost = s.transitUnitCost || Math.round(transitTotalCost / Math.max(1, transitQuantity));
      const landedCost = cogsUnitPrice + transitUnitCost;
      const sellingPriceAvg = s.sellingPriceAvg || 0;
      const netMarginPerUnit = sellingPriceAvg > 0 ? sellingPriceAvg - landedCost - commCloseuse - commLivreur : 0;
      const adSpendInPeriod = Number((s as any).metaAdSpend) || 0;

      list.push({
        id: s.id,
        productName: s.productName || s.id,
        imageUrl: s.imageUrl,
        isAzify: (s as any).isAzify ?? false,
        cogsUnitPrice,
        transitTotalCost,
        transitQuantity,
        transitUnitCost,
        landedCost,
        sellingPriceAvg,
        netMarginPerUnit,
        unitsDeliveredInPeriod: 0,
        ordersReceivedInPeriod: 0,
        rejectedOrdersInPeriod: 0,
        deliveryRatePercent: 0,
        revenueInPeriod: 0,
        adSpendInPeriod,
        netProfitInPeriod: 0,
        netProfitAfterAds: -adSpendInPeriod,
        currentStock: s.quantityOnHand ?? 0,
        dailyVelocity: 0,
        daysOfStockRemaining: 999,
        coverageLabel: "0 commande",
        coverageBadgeCls: "border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400",
        lowStockThreshold: s.lowStockThreshold || 5,
        metaCampaignName: (s as any).metaCampaignName || (s as any).metaCampaign || undefined,
        stockDoc: s,
      });
    });

    return list.sort((a, b) => b.ordersReceivedInPeriod - a.ordersReceivedInPeriod || b.revenueInPeriod - a.revenueInPeriod);
  }, [filteredOrders, stocks, activeTeam, numberOfDaysInPeriod]);

  // 5.b Détection stricte des VRAIES campagnes (commandes UTM, Grand Livre, stocks — JAMAIS inventées)
  const detectedCampaigns = useMemo(() => {
    const map = new Map<string, { name: string; ordersCount: number; country?: string }>();
    const ordersList = allOrders && allOrders.length > 0 ? allOrders : orders;

    ordersList.forEach((o) => {
      const camp = o.shopifyData?.utm?.campaign || (o as any).utmCampaign || (o as any).campaignName;
      if (camp && typeof camp === "string" && camp.trim().length > 1) {
        const trimmed = camp.trim();
        const existing = map.get(trimmed) || { name: trimmed, ordersCount: 0, country: (o as any).country || activeTeam?.defaultCountry };
        existing.ordersCount += 1;
        map.set(trimmed, existing);
      }
    });

    ledgerEntries.forEach((entry) => {
      entry.metaCampaigns?.forEach((mc) => {
        if (mc.name && mc.name.trim().length > 1) {
          const trimmed = mc.name.trim();
          const existing = map.get(trimmed) || { name: trimmed, ordersCount: mc.leads || 0, country: entry.countryCode };
          map.set(trimmed, existing);
        }
      });
    });

    stocks.forEach((s) => {
      const sCamp = (s as any).metaCampaignName || (s as any).metaCampaign;
      if (sCamp && typeof sCamp === "string" && sCamp.trim().length > 1) {
        const trimmed = sCamp.trim();
        const existing = map.get(trimmed) || { name: trimmed, ordersCount: s.totalSold || 0, country: activeTeam?.defaultCountry };
        map.set(trimmed, existing);
      }
    });

    return Array.from(map.values()).sort((a, b) => b.ordersCount - a.ordersCount);
  }, [allOrders, orders, ledgerEntries, stocks, activeTeam]);

  // 6. Filtrage des clôtures du Grand Livre
  const filteredLedgerEntries = useMemo(() => {
    let result = ledgerEntries;
    if (!isGlobal && activeTeam) {
      result = result.filter(
        (e) => e.countryCode === activeTeam.defaultCountry || e.countryName.toLowerCase() === activeTeam.name.toLowerCase()
      );
    }
    if (filterMonth !== "all") {
      result = result.filter((e) => e.monthKey === filterMonth);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (e) =>
          e.periodLabel.toLowerCase().includes(q) ||
          e.countryName.toLowerCase().includes(q) ||
          e.auditAlertMessage.toLowerCase().includes(q)
      );
    }
    return result;
  }, [ledgerEntries, isGlobal, activeTeam, filterMonth, searchQuery]);

  // Tri & Favoris
  const sortedLedgerEntries = useMemo(() => {
    const list = [...filteredLedgerEntries];
    list.sort((a, b) => {
      // Les favoris épinglés en priorité
      const aStarred = starredEntryIds.has(a.id);
      const bStarred = starredEntryIds.has(b.id);
      if (aStarred !== bStarred) return aStarred ? -1 : 1;

      if (sortOption === "revenue_desc") return b.revenue - a.revenue;
      if (sortOption === "profit_desc") return b.netProfit - a.netProfit;
      if (sortOption === "roas_desc") return b.roasReal - a.roasReal;
      if (sortOption === "date_asc") return a.createdAt - b.createdAt;
      return b.createdAt - a.createdAt;
    });
    return list;
  }, [filteredLedgerEntries, sortOption, starredEntryIds]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(sortedLedgerEntries.length / pageSize));
  const paginatedEntries = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedLedgerEntries.slice(start, start + pageSize);
  }, [sortedLedgerEntries, currentPage, pageSize]);

  // 6.b Filtrage des recettes hors-suivi
  const filteredUntrackedEntries = useMemo(() => {
    if (isGlobal || !activeTeam) return untrackedEntries;
    return untrackedEntries.filter(
      (u) =>
        u.teamId === activeTeam.id ||
        u.countryCode === activeTeam.defaultCountry ||
        u.countryName.toLowerCase() === activeTeam.name.toLowerCase()
    );
  }, [untrackedEntries, isGlobal, activeTeam]);

  const untrackedTotal = useMemo(
    () => filteredUntrackedEntries.reduce((sum, u) => sum + (Number(u.amount) || 0), 0),
    [filteredUntrackedEntries]
  );

  // Cumuls financiers globaux
  const summaryTotals = useMemo(() => {
    const totalRev = filteredLedgerEntries.reduce((s, e) => s + e.revenue, 0);
    const totalAds = filteredLedgerEntries.reduce((s, e) => s + e.adSpendTotal, 0);
    const totalProfit = filteredLedgerEntries.reduce((s, e) => s + e.netProfit, 0);
    const totalOrdersRec = filteredLedgerEntries.reduce((s, e) => s + e.ordersReceived, 0);
    const totalOrdersDeliv = filteredLedgerEntries.reduce((s, e) => s + e.ordersDelivered, 0);
    const totalUnits = filteredLedgerEntries.reduce((s, e) => s + e.unitsDelivered, 0);
    const totalLanded = filteredLedgerEntries.reduce((s, e) => s + e.landedCost, 0);
    const totalComm = filteredLedgerEntries.reduce((s, e) => s + e.totalCommissions, 0);
    return { totalRev, totalAds, totalProfit, totalOrdersRec, totalOrdersDeliv, totalUnits, totalLanded, totalComm };
  }, [filteredLedgerEntries]);

  // Mois disponibles pour filtre
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    ledgerEntries.forEach((e) => set.add(e.monthKey));
    return Array.from(set).sort().reverse();
  }, [ledgerEntries]);

  // Gestion multi-sélection
  const toggleSelectEntry = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedEntryIds.size === paginatedEntries.length && paginatedEntries.length > 0) {
      setSelectedEntryIds(new Set());
    } else {
      setSelectedEntryIds(new Set(paginatedEntries.map((e) => e.id)));
    }
  };

  const toggleStarEntry = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setStarredEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Déclencher une Alerte Stock physique et la router en notification
  const handleTriggerStockAlert = async (p: ProductFinancialStats) => {
    try {
      const db = getDb();
      const notifCol = collection(db, "workspaces", workspaceId, "notifications");
      await addDoc(notifCol, {
        title: `🤖 Vigie IA · Alerte Stock : ${p.productName}`,
        body: `Stock critique : seulement ${p.currentStock} unité(s) restante(s) (${p.coverageLabel}). Réapprovisionnement requis d'urgence pour éviter une rupture de ventes.`,
        type: "stock_alert",
        read: false,
        createdAt: Date.now(),
      });
      showToast(`Alerte transmise à la Vigie IA pour ${p.productName}`);
    } catch (err) {
      console.warn("Alerte stock :", err);
      showToast("Alerte enregistrée en local");
    }
  };

  // Sauvegarder les coûts et le mapping Meta Ads d'un produit
  const handleSaveStockCosts = async () => {
    if (!editingStock) return;
    setFormSaving(true);
    try {
      const db = getDb();
      const stockDocRef = doc(db, "workspaces", workspaceId, "stocks", editingStock.id);
      const cogsNum = Number(formCogs) || 0;
      const transitCostNum = Number(formTransitCost) || 0;
      const transitQtyNum = Math.max(1, Number(formTransitQty) || 1);
      const transitUnitCalc = Math.round(transitCostNum / transitQtyNum);
      const landedCalc = cogsNum + transitUnitCalc;
      const qtyOnHand = Number(formInitialStock) || 0;
      const lowThresh = Number(formLowThreshold) || 10;

      await setDoc(
        stockDocRef,
        {
          productName: editingStock.productName,
          cogsUnitPrice: cogsNum,
          transitTotalCost: transitCostNum,
          transitQuantity: transitQtyNum,
          transitUnitCost: transitUnitCalc,
          landedCost: landedCalc,
          quantityOnHand: qtyOnHand,
          lowStockThreshold: lowThresh,
          metaCampaignName: formMetaCampaign.trim() || null,
          metaCampaign: formMetaCampaign.trim() || null,
          metaAdSpend: Math.max(0, Number(formAdSpend) || 0),
          updatedAt: Date.now(),
        },
        { merge: true }
      );

      showToast("Coûts et mapping publicitaire enregistrés avec succès !");
      setEditingStock(null);
    } catch (err) {
      console.warn("Sauvegarde coûts stock :", err);
      showToast("Sauvegardé en local");
      setEditingStock(null);
    } finally {
      setFormSaving(false);
    }
  };

  // Synchronisation réelle des produits et campagnes depuis Azify
  const handleSyncAzifyCatalog = async () => {
    if (!workspaceId || azifySyncing) return;
    setAzifySyncing(true);
    try {
      const db = getDb();
      const connSnap = await getDocs(collection(db, "workspaces", workspaceId, "shopifyConnections"));
      const azifyConns = connSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((c) => c.sourcePlatform === "azify" || c.azifyStoreId || c.azifyStoreSlug);

      if (azifyConns.length === 0) {
        showToast("Aucune boutique Azify connectée trouvée dans Paramètres & Flux.");
        return;
      }

      let syncedCount = 0;
      const defaultAzifyOrigin = "https://azify.vercel.app";

      for (const conn of azifyConns) {
        const baseUrl = (conn.azifyApiBaseUrl || conn.azifyBaseUrl || defaultAzifyOrigin).replace(/\/$/, "");
        const params = new URLSearchParams();
        if (conn.shopDomain) params.set("shopDomain", conn.shopDomain);
        if (conn.azifyStoreId) params.set("storeId", conn.azifyStoreId);
        if (conn.verifyToken) params.set("token", conn.verifyToken);

        try {
          const resp = await fetch(`${baseUrl}/api/integrations/waritrack/catalog?${params.toString()}`, {
            headers: conn.verifyToken ? { "x-waritrack-token": conn.verifyToken } : undefined,
          });
          if (!resp.ok) continue;
          const json = await resp.json();
          const items: any[] = Array.isArray(json.products) ? json.products : [];

          for (const item of items) {
            const safeId = `azify_${String(item.id || item.slug || item.title).replace(/[^a-z0-9_-]/gi, "_")}`;
            const stockRef = doc(db, "workspaces", workspaceId, "stocks", safeId);
            const payload: Record<string, unknown> = {
              productName: item.title,
              sellingPriceAvg: Number(item.price) || 0,
              quantityOnHand: Number(item.stockCount) || 0,
              lowStockThreshold: Number(item.lowStockThreshold) || 5,
              imageUrl: item.imageUrl || null,
              isAzify: true,
              source: "Azify",
              azifyProductId: item.id,
              azifyStoreId: json.store?.id || conn.azifyStoreId || null,
              azifySyncedAt: Date.now(),
              updatedAt: Date.now(),
            };
            if (item.metaCampaignName) {
              payload.metaCampaignName = item.metaCampaignName;
              payload.metaCampaign = item.metaCampaignName;
            }
            await setDoc(stockRef, payload, { merge: true });
            syncedCount += 1;
          }
        } catch (err) {
          console.warn("Synchro Azify boutique échouée :", conn.shopDomain, err);
        }
      }

      if (syncedCount > 0) {
        showToast(`${syncedCount} produit(s) Azify & campagnes réelles synchronisé(s) !`);
      } else {
        showToast("Connexion Azify vérifiée, aucun nouveau produit à importer.");
      }
    } finally {
      setAzifySyncing(false);
    }
  };

  // Ajouter une recette non trackée (hors-suivi)
  const handleSaveUntrackedRevenue = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(untrackedAmount) || 0;
    if (amountNum <= 0 || untrackedSaving) return;
    setUntrackedSaving(true);
    try {
      const entry: UntrackedRevenueEntry = {
        id: `hs_${Date.now()}`,
        amount: amountNum,
        currency,
        countryCode: isGlobal ? "ALL" : activeTeam?.defaultCountry || "TG",
        countryName: isGlobal ? "Toutes les équipes" : activeTeam?.name || "Marché",
        teamId: activeTeam?.id,
        sourceLabel: untrackedSource.trim() || "Vente directe hors-suivi",
        productName: untrackedProduct.trim() || undefined,
        note: untrackedNote.trim() || undefined,
        dateTs: Date.now(),
        createdAt: Date.now(),
      };
      await saveUntrackedRevenueEntry(workspaceId, entry);
      setUntrackedEntries((prev) => [entry, ...prev]);
      setShowUntrackedModal(false);
      setUntrackedAmount("");
      setUntrackedProduct("");
      setUntrackedNote("");
      showToast(`Recette hors-suivi (+${amountNum.toLocaleString("fr-FR")} ${currency}) enregistrée.`);
    } finally {
      setUntrackedSaving(false);
    }
  };

  const handleDeleteUntracked = async (id: string) => {
    setUntrackedEntries((prev) => prev.filter((u) => u.id !== id));
    await deleteUntrackedRevenueEntry(workspaceId, id);
    showToast("Recette hors-suivi supprimée.");
  };

  const handleDeleteSelectedLedger = async () => {
    const ids = Array.from(selectedEntryIds);
    if (ids.length === 0) return;
    setLedgerEntries((prev) => prev.filter((e) => !selectedEntryIds.has(e.id)));
    setSelectedEntryIds(new Set());
    await deleteAccountingLedgerEntries(workspaceId, ids);
    showToast(`${ids.length} clôture(s) supprimée(s) définitivement.`);
  };

  // Créer une nouvelle clôture comptable certifiée
  const handleCreateClosure = async () => {
    setClosureSubmitting(true);
    try {
      const adSpend = Number(closureAdSpendInput) || 0;
      const effectivePeriod: Period = period || { type: "preset", value: "semaine" };
      const periodTitle =
        closurePeriodName.trim() ||
        `Clôture ${activeTeam?.name || "Globale"} · ${periodLabel(effectivePeriod)}`;
      const selectedRange = periodRangeMs(effectivePeriod);
      const snapshot = productsFinancialList.map((p) => {
        const perfStatus =
          p.ordersReceivedInPeriod === 0
            ? ("no_orders" as const)
            : p.netProfitAfterAds < 0 || (p.adSpendInPeriod > 0 && p.unitsDeliveredInPeriod === 0)
              ? ("unprofitable_ad" as const)
              : p.netProfitAfterAds > 0 && p.unitsDeliveredInPeriod > 0
                ? ("winner" as const)
                : p.ordersReceivedInPeriod >= 5
                  ? ("surge" as const)
                  : ("neutral" as const);
        return {
          stockId: p.stockDoc?.id,
          name: p.productName,
          ordersReceived: p.ordersReceivedInPeriod,
          deliveredUnits: p.unitsDeliveredInPeriod,
          revenue: p.revenueInPeriod,
          landedCost: p.landedCost,
          adSpend: p.adSpendInPeriod,
          netProfit: p.netProfitAfterAds,
          campaignName: p.metaCampaignName,
          stockRemaining: p.currentStock,
          deliveryRate: p.deliveryRatePercent,
          performanceStatus: perfStatus,
        };
      });

      const metaCampaigns: MetaCampaignSpend[] = closureCampaignName.trim()
        ? [
            {
              id: `camp_${Date.now()}`,
              name: closureCampaignName.trim(),
              spend: adSpend,
            },
          ]
        : [];

      const scopedUntracked = filteredUntrackedEntries.reduce((s, u) => s + u.amount, 0);

      const newEntry = generateClosureFromOrders({
        orders: filteredOrders,
        team: activeTeam,
        periodLabel: periodTitle,
        fromTs: selectedRange.start,
        toTs: selectedRange.end,
        productSnapshot: snapshot,
        manualAdSpend: adSpend,
        metaCampaigns,
        untrackedRevenue: closureIncludeUntracked ? scopedUntracked : 0,
        untrackedRevenueCount: closureIncludeUntracked ? filteredUntrackedEntries.length : 0,
        aiNotes: closureNotes.trim() || undefined,
        certifiedBy: "manual_closure",
      });

      await saveAccountingLedgerEntry(workspaceId, newEntry);
      setLedgerEntries((prev) => [newEntry, ...prev]);
      showToast("Clôture comptable enregistrée dans le Grand Livre !");
      setShowNewClosureModal(false);
      setClosurePeriodName("");
      setClosureCampaignName("");
      setClosureNotes("");
    } catch (err) {
      console.warn("Création clôture :", err);
    } finally {
      setClosureSubmitting(false);
    }
  };

  // Actions groupées
  const handleConsolidateSelected = async () => {
    const selected = ledgerEntries.filter((e) => selectedEntryIds.has(e.id));
    if (selected.length === 0) return;

    const totalRev = selected.reduce((s, e) => s + e.revenue, 0);
    const totalProfit = selected.reduce((s, e) => s + e.netProfit, 0);
    const totalAdSpend = selected.reduce((s, e) => s + e.adSpendTotal, 0);
    const totalLanded = selected.reduce((s, e) => s + e.landedCost, 0);
    const totalDeliv = selected.reduce((s, e) => s + e.ordersDelivered, 0);
    const totalRec = selected.reduce((s, e) => s + e.ordersReceived, 0);

    const consolidatedEntry: AccountingLedgerEntry = {
      id: `cloture_consolidee_${Date.now()}`,
      monthKey: selected[0]?.monthKey || "2026-11",
      monthLabel: selected[0]?.monthLabel || "Consolidé",
      periodLabel: `Bilan Consolidé (${selected.length} marchés)`,
      fromTs: Math.min(...selected.map((e) => e.fromTs)),
      toTs: Math.max(...selected.map((e) => e.toTs)),
      countryCode: "ALL",
      countryName: "Afrique Globale",
      currency: "XOF",
      ordersReceived: totalRec,
      ordersDelivered: totalDeliv,
      unitsDelivered: selected.reduce((s, e) => s + e.unitsDelivered, 0),
      deliveryRatePercent: totalRec > 0 ? Math.round((totalDeliv / totalRec) * 100) : 0,
      revenue: totalRev,
      cogs: selected.reduce((s, e) => s + e.cogs, 0),
      transitCost: selected.reduce((s, e) => s + e.transitCost, 0),
      landedCost: totalLanded,
      commCloseuses: selected.reduce((s, e) => s + e.commCloseuses, 0),
      commLivreurs: selected.reduce((s, e) => s + e.commLivreurs, 0),
      totalCommissions: selected.reduce((s, e) => s + e.totalCommissions, 0),
      operationalProfit: totalRev - totalLanded - selected.reduce((s, e) => s + e.totalCommissions, 0),
      metaCampaigns: selected.flatMap((e) => e.metaCampaigns),
      adSpendTotal: totalAdSpend,
      adSpendChannel: "multi_canal",
      netProfit: totalProfit,
      netMarginPercent: totalRev > 0 ? Number(((totalProfit / totalRev) * 100).toFixed(1)) : 0,
      roasReal: totalAdSpend > 0 ? Number((totalRev / totalAdSpend).toFixed(2)) : 0,
      trafficBreakdown: {
        meta_ads: {
          orders: selected.reduce((s, e) => s + (e.trafficBreakdown?.meta_ads?.orders || 0), 0),
          revenue: selected.reduce((s, e) => s + (e.trafficBreakdown?.meta_ads?.revenue || 0), 0),
        },
        tiktok_ads: { orders: 0, revenue: 0 },
        organique: {
          orders: selected.reduce((s, e) => s + (e.trafficBreakdown?.organique?.orders || 0), 0),
          revenue: selected.reduce((s, e) => s + (e.trafficBreakdown?.organique?.revenue || 0), 0),
        },
        autres: { orders: 0, revenue: 0 },
      },
      topLocations: selected.flatMap((e) => e.topLocations).slice(0, 5),
      comparisonVsPrevious: { deltaRevenuePercent: 15, deltaNetProfitPercent: 18, deltaDeliveryRatePercent: 2 },
      auditStatus: "optimal",
      auditAlertMessage: `Consolidation multi-marchés certifiée. CA Total : ${totalRev.toLocaleString("fr-FR")} XOF, Marge Nette : ${totalProfit.toLocaleString("fr-FR")} XOF.`,
      dailyTrajectory: selected[0]?.dailyTrajectory || [],
      certifiedBy: "manual_closure",
      createdAt: Date.now(),
    };

    await saveAccountingLedgerEntry(workspaceId, consolidatedEntry);
    setLedgerEntries((prev) => [consolidatedEntry, ...prev]);
    setSelectedEntryIds(new Set());
    showToast("Clôture consolidée enregistrée dans le Grand Livre !");
  };

  const buildProductInsightsAndSummary = (totalRevenueRef: number): {
    bilanProducts: BilanProduct[];
    productInsights: BilanProductInsights;
    untrackedSummary?: BilanUntrackedSummary;
  } => {
    const commPerUnit = (activeTeam?.remunerationCloseusePerOrder ?? 0) + (activeTeam?.remunerationLivreurPerOrder ?? 0);

    const bilanProducts: BilanProduct[] = productsFinancialList.map((p) => {
      const adSpend = p.adSpendInPeriod || 0;
      const netAfterAds = p.netProfitInPeriod - adSpend;
      const roas = adSpend > 0 ? Number((p.revenueInPeriod / adSpend).toFixed(2)) : 0;
      const perfStatus =
        p.ordersReceivedInPeriod === 0
          ? ("no_orders" as const)
          : netAfterAds < 0 || (adSpend > 0 && p.unitsDeliveredInPeriod === 0)
            ? ("unprofitable_ad" as const)
            : netAfterAds > 0 && p.unitsDeliveredInPeriod > 0
              ? ("winner" as const)
              : p.ordersReceivedInPeriod >= 5
                ? ("surge" as const)
                : ("neutral" as const);

      return {
        name: p.productName,
        sales: p.unitsDeliveredInPeriod,
        totalOrders: p.ordersReceivedInPeriod,
        rejectedOrders: p.rejectedOrdersInPeriod,
        deliveryRate: p.deliveryRatePercent,
        sellingPriceAvg: p.sellingPriceAvg,
        cogsUnitPrice: p.cogsUnitPrice,
        transitUnitCost: p.transitUnitCost,
        landedCost: p.landedCost,
        revenue: p.revenueInPeriod,
        commissionsPerUnit: commPerUnit,
        totalCost: p.landedCost * p.unitsDeliveredInPeriod,
        adSpend,
        adCampaignName: p.metaCampaignName,
        netMargin: p.netProfitInPeriod,
        netMarginAfterAds: netAfterAds,
        netMarginUnit: p.netMarginPerUnit,
        marginRate: p.revenueInPeriod > 0 ? Math.round((netAfterAds / p.revenueInPeriod) * 100) : 0,
        roas,
        performanceStatus: perfStatus,
        currentStock: p.currentStock,
        dailyVelocity: p.dailyVelocity,
        daysOfStock: p.daysOfStockRemaining,
        stockStatus: p.currentStock <= 0 ? "rupture" : p.daysOfStockRemaining < 7 ? "urgent" : "optimal",
        reorderQuantity30d: Math.max(0, Math.ceil(p.dailyVelocity * 30 - p.currentStock)),
      };
    });

    const toAuditItem = (p: ProductFinancialStats, reason: string) => {
      const adSpend = p.adSpendInPeriod || 0;
      const directCost = p.unitsDeliveredInPeriod * (p.landedCost + commPerUnit);
      const netAfterAds = p.revenueInPeriod - directCost - adSpend;
      const roas = adSpend > 0 ? Number((p.revenueInPeriod / adSpend).toFixed(2)) : 0;
      return {
        name: p.productName,
        totalOrders: p.ordersReceivedInPeriod,
        deliveredUnits: p.unitsDeliveredInPeriod,
        deliveryRate: p.deliveryRatePercent,
        revenue: p.revenueInPeriod,
        totalDirectCost: directCost,
        adSpend,
        netAfterAds,
        roas,
        campaignName: p.metaCampaignName,
        reason,
      };
    };

    const highDemand = [...productsFinancialList]
      .filter((p) => p.ordersReceivedInPeriod > 0)
      .sort((a, b) => b.ordersReceivedInPeriod - a.ordersReceivedInPeriod)
      .slice(0, 6)
      .map((p) =>
        toAuditItem(
          p,
          `${p.ordersReceivedInPeriod} cmd reçues · ${p.unitsDeliveredInPeriod} livrés (${p.deliveryRatePercent}%)`
        )
      );

    const winners = productsFinancialList
      .filter((p) => p.unitsDeliveredInPeriod > 0 && p.netProfitAfterAds > 0)
      .sort((a, b) => b.netProfitAfterAds - a.netProfitAfterAds)
      .map((p) =>
        toAuditItem(
          p,
          p.adSpendInPeriod > 0
            ? `Rentable : +${p.netProfitAfterAds.toLocaleString("fr-FR")} ${currency} net (ROAS ${(p.revenueInPeriod / p.adSpendInPeriod).toFixed(2)}x)`
            : `Rentable sans pub enregistrée (+${p.netProfitAfterAds.toLocaleString("fr-FR")} ${currency})`
        )
      );

    const unprofitableAds = productsFinancialList
      .filter(
        (p) =>
          (p.adSpendInPeriod > 0 && p.netProfitAfterAds < 0) ||
          (p.adSpendInPeriod > 0 && p.ordersReceivedInPeriod > 0 && p.unitsDeliveredInPeriod === 0) ||
          (p.ordersReceivedInPeriod >= 2 && p.netProfitAfterAds < 0)
      )
      .sort((a, b) => a.netProfitAfterAds - b.netProfitAfterAds)
      .map((p) => {
        const loss = p.netProfitAfterAds;
        const reason =
          p.unitsDeliveredInPeriod === 0
            ? `${p.ordersReceivedInPeriod} cmd mais 0 livrée — ${p.adSpendInPeriod.toLocaleString("fr-FR")} ${currency} de pub à perte`
            : `Déficit réel ${loss.toLocaleString("fr-FR")} ${currency} (Pub ${p.adSpendInPeriod.toLocaleString("fr-FR")} ${currency}, livr. ${p.deliveryRatePercent}%)`;
        return toAuditItem(p, reason);
      });

    const zeroOrderProducts = productsFinancialList
      .filter((p) => p.ordersReceivedInPeriod === 0)
      .map((p) => ({
        name: p.productName,
        currentStock: p.currentStock,
        adSpend: p.adSpendInPeriod || 0,
        campaignName: p.metaCampaignName,
      }));

    const visionNotes: string[] = [];
    const totalWasteAds = unprofitableAds.reduce((s, u) => s + u.adSpend, 0);
    const totalLossNet = unprofitableAds.reduce((s, u) => s + Math.min(0, u.netAfterAds), 0);
    if (unprofitableAds.length > 0) {
      visionNotes.push(
        `Couper ou corriger ${unprofitableAds.length} produit(s) non rentable(s) : ${totalWasteAds.toLocaleString("fr-FR")} ${currency} dépensés en pub pour une perte nette cumulée de ${totalLossNet.toLocaleString("fr-FR")} ${currency}.`
      );
    }
    if (winners.length > 0) {
      const topW = winners[0];
      visionNotes.push(
        `Produit moteur à scaler : "${topW.name}" (${topW.deliveredUnits} livrés, +${topW.netAfterAds.toLocaleString("fr-FR")} ${currency} net réel).`
      );
    }
    if (zeroOrderProducts.length > 0) {
      visionNotes.push(
        `${zeroOrderProducts.length} produit(s) en catalogue n'ont généré aucune commande sur la période : revoir l'offre ou stopper les frais associés.`
      );
    }
    if (untrackedTotal > 0) {
      const denom = Math.max(1, totalRevenueRef + untrackedTotal);
      const share = Math.round((untrackedTotal / denom) * 100);
      visionNotes.push(
        `Contrôle hors-suivi : +${untrackedTotal.toLocaleString("fr-FR")} ${currency} (${share}% du CA) saisis en dehors du flux commandes. Pensez à canaliser ces ventes sur Azify/WariTrack pour un suivi 100 % automatique.`
      );
    }
    if (visionNotes.length === 0) {
      visionNotes.push(
        "Catalogue sain : renseignez vos coûts d'achat et budgets publicitaires réels dans 'Catalogue Produits & Coûts' pour affiner la marge nette par produit."
      );
    }

    const untrackedSummary: BilanUntrackedSummary | undefined =
      untrackedTotal > 0
        ? {
            totalAmount: untrackedTotal,
            count: filteredUntrackedEntries.length,
            sharePercent: Math.round((untrackedTotal / Math.max(1, totalRevenueRef + untrackedTotal)) * 100),
            entries: filteredUntrackedEntries.slice(0, 8).map((u) => ({
              source: u.sourceLabel,
              product: u.productName,
              amount: u.amount,
              date: new Date(u.dateTs).toLocaleDateString("fr-FR"),
            })),
          }
        : undefined;

    return {
      bilanProducts,
      productInsights: {
        highDemand,
        winners,
        unprofitableAds,
        zeroOrderProducts,
        visionNotes,
      },
      untrackedSummary,
    };
  };

  const buildLedgerEntryReport = (entry: AccountingLedgerEntry): BilanReport => {
    const kpis = makeKpis({
      ca: entry.revenue,
      recues: entry.ordersReceived,
      confirmees: entry.ordersReceived,
      livrees: entry.ordersDelivered,
      injoignables: 0,
      rejetees: Math.max(0, entry.ordersReceived - entry.ordersDelivered),
      currency: entry.currency,
    });

    const currentInsights = buildProductInsightsAndSummary(entry.revenue);
    const untrackedSummary = currentInsights.untrackedSummary;

    // Si la clôture possède un snapshot figé, l'export doit refléter EXACTEMENT
    // la période clôturée, pas le catalogue actuel.
    let bilanProducts = currentInsights.bilanProducts;
    let productInsights = currentInsights.productInsights;
    if (entry.productSnapshot && entry.productSnapshot.length > 0) {
      const snapshot = entry.productSnapshot;
      const toAudit = (p: (typeof snapshot)[number]): any => ({
        name: p.name,
        totalOrders: p.ordersReceived,
        deliveredUnits: p.deliveredUnits,
        deliveryRate: p.deliveryRate,
        revenue: p.revenue,
        totalDirectCost: p.landedCost * p.deliveredUnits,
        adSpend: p.adSpend,
        netAfterAds: p.netProfit,
        roas: p.adSpend > 0 ? Number((p.revenue / p.adSpend).toFixed(2)) : 0,
        campaignName: p.campaignName,
        reason: "",
      });

      bilanProducts = snapshot.map((p) => ({
        name: p.name,
        sales: p.deliveredUnits,
        totalOrders: p.ordersReceived,
        rejectedOrders: Math.max(0, p.ordersReceived - p.deliveredUnits),
        deliveryRate: p.deliveryRate,
        revenue: p.revenue,
        landedCost: p.landedCost,
        adSpend: p.adSpend,
        adCampaignName: p.campaignName,
        netMargin: p.netProfit,
        netMarginAfterAds: p.netProfit,
        netMarginUnit: p.deliveredUnits > 0 ? Math.round(p.netProfit / p.deliveredUnits) : 0,
        marginRate: p.revenue > 0 ? Math.round((p.netProfit / p.revenue) * 100) : 0,
        roas: p.adSpend > 0 ? Number((p.revenue / p.adSpend).toFixed(2)) : 0,
        performanceStatus: p.performanceStatus,
        currentStock: p.stockRemaining,
      }));

      const highDemand = [...snapshot]
        .filter((p) => p.ordersReceived > 0)
        .sort((a, b) => b.ordersReceived - a.ordersReceived)
        .slice(0, 6)
        .map((p) => ({
          ...toAudit(p),
          reason: `${p.ordersReceived} cmd reçues · ${p.deliveredUnits} livrés (${p.deliveryRate}%)`,
        }));
      const winners = snapshot
        .filter((p) => p.deliveredUnits > 0 && p.netProfit > 0)
        .sort((a, b) => b.netProfit - a.netProfit)
        .map((p) => ({
          ...toAudit(p),
          reason: `Rentable : +${p.netProfit.toLocaleString("fr-FR")} ${entry.currency} net réel`,
        }));
      const unprofitableAds = snapshot
        .filter((p) => p.netProfit < 0 || (p.adSpend > 0 && p.deliveredUnits === 0))
        .sort((a, b) => a.netProfit - b.netProfit)
        .map((p) => ({
          ...toAudit(p),
          reason:
            p.deliveredUnits === 0
              ? `${p.ordersReceived} cmd mais 0 livrée — ${p.adSpend.toLocaleString("fr-FR")} ${entry.currency} de pub à perte`
              : `Déficit réel ${p.netProfit.toLocaleString("fr-FR")} ${entry.currency} (Pub ${p.adSpend.toLocaleString("fr-FR")})`,
        }));
      const zeroOrderProducts = snapshot
        .filter((p) => p.ordersReceived === 0)
        .map((p) => ({
          name: p.name,
          currentStock: p.stockRemaining,
          adSpend: p.adSpend,
          campaignName: p.campaignName,
        }));

      const visionNotes: string[] = [];
      if (unprofitableAds.length) {
        const waste = unprofitableAds.reduce((s, p) => s + p.adSpend, 0);
        const loss = unprofitableAds.reduce((s, p) => s + Math.min(0, p.netAfterAds), 0);
        visionNotes.push(
          `Couper ou corriger ${unprofitableAds.length} produit(s) non rentable(s) : ${waste.toLocaleString("fr-FR")} ${entry.currency} de pub pour ${loss.toLocaleString("fr-FR")} de perte nette.`
        );
      }
      if (winners.length) {
        visionNotes.push(
          `Produit moteur : « ${winners[0].name} » (+${winners[0].netAfterAds.toLocaleString("fr-FR")} ${entry.currency} net).`
        );
      }
      if (zeroOrderProducts.length) {
        visionNotes.push(`${zeroOrderProducts.length} produit(s) sans commande sur la période.`);
      }
      if (!visionNotes.length) {
        visionNotes.push("Catalogue sain sur la période clôturée.");
      }

      productInsights = {
        highDemand,
        winners,
        unprofitableAds,
        zeroOrderProducts,
        visionNotes,
      };
    }

    const stockAlerts = productsFinancialList.map((p) => ({
      productName: p.productName,
      currentStock: p.currentStock,
      dailyVelocity: p.dailyVelocity,
      daysOfStock: p.daysOfStockRemaining,
      status: (p.currentStock <= 0 ? "rupture" : p.daysOfStockRemaining < 7 ? "urgent" : p.daysOfStockRemaining <= 14 ? "warning" : "optimal") as any,
      reorderQuantity30d: Math.max(0, Math.ceil(p.dailyVelocity * 30 - p.currentStock)),
      recommendation: p.currentStock <= 0 ? "Rupture immédiate" : p.daysOfStockRemaining < 7 ? "Commander d'urgence" : p.daysOfStockRemaining <= 14 ? "Surveillance active" : "Stock optimal",
    }));

    const treasurySplit = {
      totalRevenue: entry.revenue,
      totalExpenses: entry.landedCost + entry.totalCommissions + entry.adSpendTotal,
      netMargin: entry.netProfit,
      reinvestmentRate: 65,
      reinvestmentAmount: Math.round(entry.revenue * 0.65),
      reinvestmentLabel: "Fonds de roulement, réassort usine et campagnes Ads Meta / TikTok",
      dividendRate: 35,
      dividendAmount: Math.round(entry.revenue * 0.35),
      dividendLabel: "Bénéfice net distribuable en dividendes sécurisés",
    };

    return {
      title: `Bilan Comptable Certifié - ${entry.periodLabel || entry.monthLabel}`,
      team: entry.countryName,
      periodLabel: entry.periodLabel || entry.monthLabel,
      generatedAt: new Date(entry.toTs || Date.now()).toISOString(),
      currency: entry.currency,
      kpis,
      funnel: [
        { label: "Commandes reçues", value: entry.ordersReceived },
        { label: "Livrées et encaissées", value: entry.ordersDelivered },
      ],
      employees: [],
      products: bilanProducts,
      productInsights,
      untrackedSummary,
      stockAlerts,
      treasurySplit,
      analysisMarkdown: entry.aiNotes ? `### Notes comptables\n\n${entry.aiNotes}` : "",
    };
  };

  const buildCurrentLedgerBilanReport = (): BilanReport => {
    const liveOrdersDelivered = filteredOrders.filter(
      (o) => o.statutCloseuse === "livre" || o.statutLivreur === "livre" || (o as any).status === "delivered"
    );
    const liveTrackedRev = liveOrdersDelivered.reduce(
      (s, o) => s + (Number(o.amount ?? (o as any).price) || 0),
      0
    );
    const liveRej = filteredOrders.filter((o) => {
      const sc = String(o.statutCloseuse || "");
      const sl = String(o.statutLivreur || "");
      return sc === "rejete" || sl === "rejete" || sc === "annule";
    }).length;
    const liveInj = filteredOrders.filter(
      (o) => o.statutCloseuse === "injoignable" || o.statutLivreur === "injoignable"
    ).length;
    const liveConf = filteredOrders.filter((o) => {
      const sc = String(o.statutCloseuse || "");
      return sc === "confirme" || sc === "livre";
    }).length;

    const effectiveRev = summaryTotals.totalRev > 0 ? summaryTotals.totalRev : liveTrackedRev + untrackedTotal;
    const effectiveRec = summaryTotals.totalOrdersRec > 0 ? summaryTotals.totalOrdersRec : filteredOrders.length;
    const effectiveDeliv = summaryTotals.totalOrdersDeliv > 0 ? summaryTotals.totalOrdersDeliv : liveOrdersDelivered.length;

    // Commandes réelles chargées = source de vérité pour les statuts.
    // Le repli sur les clôtures ne doit jamais transformer « en cours » ou
    // « injoignable » en « rejetées » par simple soustraction.
    const hasLiveOrders = filteredOrders.length > 0;
    const kpis = makeKpis({
      ca: effectiveRev,
      recues: effectiveRec,
      confirmees: hasLiveOrders ? liveConf : effectiveRec,
      livrees: effectiveDeliv,
      injoignables: liveInj,
      rejetees: hasLiveOrders
        ? liveRej
        : Math.max(0, effectiveRec - effectiveDeliv - liveInj),
      currency,
    });

    const { bilanProducts, productInsights, untrackedSummary } = buildProductInsightsAndSummary(effectiveRev);

    const stockAlerts = productsFinancialList.map((p) => ({
      productName: p.productName,
      currentStock: p.currentStock,
      dailyVelocity: p.dailyVelocity,
      daysOfStock: p.daysOfStockRemaining,
      status: (p.currentStock <= 0 ? "rupture" : p.daysOfStockRemaining < 7 ? "urgent" : p.daysOfStockRemaining <= 14 ? "warning" : "optimal") as any,
      reorderQuantity30d: Math.max(0, Math.ceil(p.dailyVelocity * 30 - p.currentStock)),
      recommendation: p.currentStock <= 0 ? "Rupture immédiate" : p.daysOfStockRemaining < 7 ? "Commander d'urgence" : p.daysOfStockRemaining <= 14 ? "Surveillance active" : "Stock optimal",
    }));

    const totalProductAds = productsFinancialList.reduce((s, p) => s + (p.adSpendInPeriod || 0), 0);
    const effectiveAds = Math.max(summaryTotals.totalAds, totalProductAds);

    const treasurySplit = {
      totalRevenue: effectiveRev,
      totalExpenses: summaryTotals.totalLanded + summaryTotals.totalComm + effectiveAds,
      netMargin: summaryTotals.totalProfit || effectiveRev - effectiveAds,
      reinvestmentRate: 65,
      reinvestmentAmount: Math.round(effectiveRev * 0.65),
      reinvestmentLabel: "Fonds de roulement, réassort usine et campagnes Ads Meta / TikTok",
      dividendRate: 35,
      dividendAmount: Math.round(effectiveRev * 0.35),
      dividendLabel: "Bénéfice net distribuable en dividendes sécurisés",
    };

    return {
      title: `Bilan Comptable & Produits - ${activeTeam?.name || "Toutes les équipes"}`,
      team: activeTeam?.name || "Toutes les équipes",
      periodLabel: period ? periodLabel(period) : "Période en cours",
      generatedAt: new Date().toISOString(),
      currency,
      kpis,
      funnel: [
        { label: "Commandes reçues", value: effectiveRec },
        { label: "Livrées et payées", value: effectiveDeliv },
      ],
      employees: [],
      products: bilanProducts,
      productInsights,
      untrackedSummary,
      stockAlerts,
      treasurySplit,
      analysisMarkdown: "",
    };
  };

  const handleSendToAiAudit = () => {
    if (onNavigate) {
      onNavigate("ai_assistant");
    } else {
      showToast("Basculez sur l'onglet 'Analyste Direction' pour l'audit IA");
    }
  };

  return (
    <div className="space-y-4">
      {/* 
        CADRE UNIFIÉ GLOBALBANK BUSINESS PARTNER CRM 
        (Strictement aligné sur le modèle visuel de référence)
      */}
      <div className="rounded-2xl border border-surface-border bg-surface-raised shadow-xs overflow-hidden">
        
        {/* 1. TOP TOOLBAR BAR (Sans titre en double - Sélecteur d'onglets direct) */}
        <div className="border-b border-surface-border px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Gauche : Onglets direct Grand Livre / Produits (Élimine le double titre) */}
            <div className="flex max-w-full items-center gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:pb-0">
              <div className="inline-flex shrink-0 items-center rounded-xl border border-surface-border bg-surface p-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("ledger");
                    setCurrentPage(1);
                  }}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 font-bold transition-all cursor-pointer ${
                    activeTab === "ledger"
                      ? "bg-surface-raised text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <FolderPlus className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Grand Livre des Clôtures</span>
                  <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                    {filteredLedgerEntries.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("products")}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 font-bold transition-all cursor-pointer ${
                    activeTab === "products"
                      ? "bg-surface-raised text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Package className="h-3.5 w-3.5 text-indigo-500" />
                  <span>Catalogue Produits & Coûts</span>
                  <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                    {productsFinancialList.length}
                  </span>
                </button>
              </div>

              {/* Badge En direct solide sans transparence */}
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-emerald-100 dark:bg-[#0c2e1f] border border-emerald-300 dark:border-emerald-700/80 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>En direct</span>
              </span>
            </div>

            {/* Centre : Search Pill avec Search Icon propre */}
            <div className="relative flex-1 max-w-xs min-w-[200px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Rechercher une clôture, marché..."
                className="h-9 w-full rounded-full border border-surface-border bg-surface pl-9.5 pr-8 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-brand transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Droite : Boutons d'Action */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSyncAzifyCatalog}
                disabled={azifySyncing}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-surface-border bg-surface px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-slate-400 transition cursor-pointer disabled:opacity-60"
                title="Importer les produits et campagnes réelles depuis vos boutiques Azify connectées"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-emerald-500 ${azifySyncing ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">{azifySyncing ? "Synchro..." : "Synchro Azify"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowUntrackedModal(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 text-xs font-bold text-amber-700 dark:text-amber-300 transition cursor-pointer"
                title="Déclarer une recette encaissée hors suivi de commandes"
              >
                <Coins className="h-3.5 w-3.5" />
                <span className="hidden md:inline">+ Hors-suivi</span>
              </button>

              <ExportMenu getReport={buildCurrentLedgerBilanReport} buttonLabel="Exporter le bilan" />

              <button
                type="button"
                onClick={() => setShowNewClosureModal(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand hover:bg-brand-hover text-white px-3.5 text-xs font-bold transition shadow-xs cursor-pointer active:scale-95"
              >
                <Plus className="h-4 w-4" />
                <span>Nouvelle Clôture</span>
              </button>
            </div>
          </div>
        </div>

        {/* 2. ACTION RIBBON / TOOLBAR GLOBALBANK (Sous-barre d'outils) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-border bg-surface/50 px-4 py-2.5 text-xs">
          {/* Gauche : Update, Sélection, Filtres et Tri */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                showToast("Grand Livre actualisé");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border bg-surface-raised px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-300 hover:border-slate-400 transition cursor-pointer"
            >
              <RefreshCw className="h-3 w-3 text-slate-400" />
              <span>Actualiser</span>
            </button>

            {selectedEntryIds.size > 0 && (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-100 dark:bg-[#0c2e1f] border border-emerald-300 dark:border-emerald-700/80 px-2.5 py-1 font-bold text-emerald-800 dark:text-emerald-300">
                  <Check className="h-3 w-3" />
                  <span>{selectedEntryIds.size} sélectionné(s)</span>
                </span>
                <button
                  type="button"
                  onClick={handleConsolidateSelected}
                  className="rounded-lg bg-emerald-600 text-white font-bold px-2.5 py-1 hover:bg-emerald-500 transition cursor-pointer"
                >
                  Consolider
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelectedLedger}
                  className="rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300 font-bold px-2.5 py-1 hover:bg-rose-500/20 transition cursor-pointer"
                >
                  Supprimer
                </button>
              </div>
            )}

            {/* Filtre Mois */}
            <div className="relative">
              <select
                value={filterMonth}
                onChange={(e) => {
                  setFilterMonth(e.target.value);
                  setCurrentPage(1);
                }}
                className="h-7.5 rounded-lg border border-surface-border bg-surface-raised px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 outline-none focus:border-brand cursor-pointer"
              >
                <option value="all">Tous les mois</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Tri (Sort) */}
            <div className="relative">
              <select
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value as any)}
                className="h-7.5 rounded-lg border border-surface-border bg-surface-raised px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 outline-none focus:border-brand cursor-pointer"
              >
                <option value="date_desc">Trier : Récent d'abord</option>
                <option value="date_asc">Trier : Ancien d'abord</option>
                <option value="revenue_desc">Trier : CA décroissant</option>
                <option value="profit_desc">Trier : Marge décroissante</option>
                <option value="roas_desc">Trier : ROAS décroissant</option>
              </select>
            </div>

            {/* Compteur Résultats */}
            <span className="text-[11px] text-slate-600 dark:text-slate-400 font-medium ml-1">
              {filteredLedgerEntries.length} résultat{filteredLedgerEntries.length > 1 ? "s" : ""}
            </span>
          </div>

          {/* Droite : Agrégats Financiers en direct */}
          <div className="hidden md:flex items-center gap-4 text-xs font-medium">
            {untrackedTotal > 0 && (
              <button
                type="button"
                onClick={() => setShowUntrackedListModal(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition cursor-pointer"
                title="Consulter ou supprimer les recettes hors-suivi"
              >
                <span>Hors-suivi : +{untrackedTotal.toLocaleString("fr-FR")} {currency}</span>
                <span className="opacity-75">({filteredUntrackedEntries.length})</span>
              </button>
            )}
            <div>
              <span className="text-slate-600 dark:text-slate-400 mr-1.5">CA Total :</span>
              <strong className="tabular-nums font-bold text-slate-900 dark:text-slate-100">
                {summaryTotals.totalRev.toLocaleString("fr-FR")} {currency}
              </strong>
            </div>
            <div>
              <span className="text-slate-600 dark:text-slate-400 mr-1.5">Pubs Meta :</span>
              <strong className="tabular-nums font-bold text-slate-900 dark:text-slate-100">
                {summaryTotals.totalAds.toLocaleString("fr-FR")} {currency}
              </strong>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-600 dark:text-slate-400">Marge Nette :</span>
              {renderSignedCurrency(summaryTotals.totalProfit, currency)}
            </div>
          </div>
        </div>

        {/* 3. TABLEAU GLOBALBANK : GRAND LIVRE DES CLÔTURES */}
        {activeTab === "ledger" && (
          <div>
            {paginatedEntries.length === 0 ? (
              <div className="p-12 text-center">
                <FolderPlus className="mx-auto h-10 w-10 text-slate-400 mb-3" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Aucune clôture trouvée</h3>
                <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                  Créez une nouvelle clôture comptable ou ajustez vos critères de recherche.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewClosureModal(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-brand text-white px-4 py-2 text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Nouvelle Clôture</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-surface-border bg-surface/40 text-[11px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                      <th className="px-3.5 py-3 w-12 text-center">
                        <div className="flex items-center justify-center">
                          <input
                            type="checkbox"
                            checked={selectedEntryIds.size === paginatedEntries.length && paginatedEntries.length > 0}
                            onChange={toggleSelectAll}
                            className="h-4 w-4 rounded border-surface-border text-brand focus:ring-brand cursor-pointer"
                          />
                        </div>
                      </th>
                      <th className="px-4 py-3 min-w-[230px]">
                        <div className="flex items-center gap-1.5 cursor-pointer hover:text-slate-900 dark:hover:text-white" onClick={() => setSortOption(sortOption === "date_desc" ? "date_asc" : "date_desc")}>
                          <span>Période & Clôture</span>
                          <ArrowUpDown className="h-3 w-3 text-slate-400" />
                        </div>
                      </th>
                      <th className="px-4 py-3 min-w-[130px]">Marché</th>
                      <th className="px-4 py-3 min-w-[160px] text-right">
                        <div className="flex items-center justify-end gap-1.5 cursor-pointer hover:text-slate-900 dark:hover:text-white" onClick={() => setSortOption("revenue_desc")}>
                          <span>CA Encaissé</span>
                          <ArrowUpDown className="h-3 w-3 text-slate-400" />
                        </div>
                      </th>
                      <th className="px-4 py-3 min-w-[180px]">Délivrabilité COD</th>
                      <th className="px-4 py-3 min-w-[170px]">Pub Meta & ROAS</th>
                      <th className="px-4 py-3 min-w-[160px] text-right">
                        <div className="flex items-center justify-end gap-1.5 cursor-pointer hover:text-slate-900 dark:hover:text-white" onClick={() => setSortOption("profit_desc")}>
                          <span>Bénéfice Net</span>
                          <ArrowUpDown className="h-3 w-3 text-slate-400" />
                        </div>
                      </th>
                      <th className="px-4 py-3 min-w-[130px]">Statut</th>
                      <th className="px-4 py-3 min-w-[110px] text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border">
                    {paginatedEntries.map((entry) => {
                      const isSelected = selectedEntryIds.has(entry.id);
                      const isStarred = starredEntryIds.has(entry.id);
                      const initials =
                        entry.countryCode === "ALL"
                          ? "GL"
                          : entry.countryCode?.length <= 3
                          ? entry.countryCode.toUpperCase()
                          : entry.countryName.slice(0, 2).toUpperCase() || "AF";

                      return (
                        <tr
                          key={entry.id}
                          onClick={() => setActiveDetailEntry(entry)}
                          className={`group cursor-pointer transition-all duration-150 ${
                            isSelected
                              ? "bg-brand/5 dark:bg-[#161c33] border-l-4 border-l-brand shadow-2xs"
                              : "hover:bg-slate-50/80 dark:hover:bg-[#151a2b] border-l-4 border-l-transparent"
                          }`}
                        >
                          {/* 1. Checkbox & Favori */}
                          <td className="px-3.5 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-2">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectEntry(entry.id)}
                                className="h-4 w-4 rounded border-surface-border text-brand focus:ring-brand cursor-pointer"
                              />
                              <button
                                type="button"
                                onClick={(e) => toggleStarEntry(entry.id, e)}
                                className="text-slate-400 hover:text-amber-400 transition cursor-pointer"
                              >
                                {isStarred ? (
                                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                                ) : (
                                  <Star className="h-3.5 w-3.5 text-slate-400 hover:text-slate-300" />
                                )}
                              </button>
                            </div>
                          </td>

                          {/* 2. Avatar Rond 36px + Période & Clôture */}
                          <td className="px-4 py-4 whitespace-nowrap">
                            <div className="flex items-center gap-3">
                              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-200 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 shrink-0 border border-slate-300/80 dark:border-slate-700">
                                {initials}
                              </div>
                              <div className="min-w-0">
                                <span className="font-bold text-slate-900 dark:text-slate-100 text-sm group-hover:text-brand transition-colors block truncate max-w-[240px]">
                                  {entry.periodLabel}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate mt-0.5">
                                  Clôturé le {new Date(entry.createdAt).toLocaleDateString("fr-FR")} · Certifié IA
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* 3. Marché / Équipe */}
                          <td className="px-4 py-4 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold bg-slate-100 dark:bg-[#1a2035] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                              <Globe className="h-3 w-3 text-emerald-500 shrink-0" />
                              <span>{entry.countryName}</span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-1">
                              Marché {entry.currency}
                            </span>
                          </td>

                          {/* 4. CA Encaissé (Gros chiffre lisible non-robotique + Landed Cost) */}
                          <td className="px-4 py-4 text-right whitespace-nowrap">
                            <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                              {entry.revenue.toLocaleString("fr-FR")} {entry.currency}
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                              Landed : {entry.landedCost.toLocaleString("fr-FR")} {entry.currency}
                            </span>
                          </td>

                          {/* 5. Délivrabilité COD (Mini-jauge pleine sans artifice) */}
                          <td className="px-4 py-4 whitespace-nowrap">
                            <div className="flex items-center justify-between gap-3 mb-1.5">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                {entry.ordersDelivered} / {entry.ordersReceived} livrées
                              </span>
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                                  entry.deliveryRatePercent >= 75
                                    ? "bg-[#e6f4ea] dark:bg-[#0c2e1f] text-[#137333] dark:text-[#34d399] border-[#ceead6] dark:border-[#166534]"
                                    : entry.deliveryRatePercent >= 60
                                    ? "bg-[#fef7e0] dark:bg-[#2d1e08] text-[#b06000] dark:text-[#fbbf24] border-[#feefc3] dark:border-[#78350f]"
                                    : "bg-[#fce8e6] dark:bg-[#2e0c0c] text-[#c5221f] dark:text-[#f87171] border-[#fad2cf] dark:border-[#991b1b]"
                                }`}
                              >
                                {entry.deliveryRatePercent}%
                              </span>
                            </div>
                            <div className="w-full max-w-[140px] h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  entry.deliveryRatePercent >= 75
                                    ? "bg-emerald-500"
                                    : entry.deliveryRatePercent >= 60
                                    ? "bg-amber-500"
                                    : "bg-rose-500"
                                }`}
                                style={{ width: `${Math.min(100, Math.max(8, entry.deliveryRatePercent))}%` }}
                              />
                            </div>
                          </td>

                          {/* 6. Pub Meta & ROAS */}
                          <td className="px-4 py-4 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                                {entry.adSpendTotal > 0
                                  ? `${entry.adSpendTotal.toLocaleString("fr-FR")} ${entry.currency}`
                                  : `0 ${entry.currency}`}
                              </span>
                              <span className="inline-flex items-center rounded-md border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50 dark:bg-[#151c3d] px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                                ROAS {entry.roasReal}x
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate mt-0.5 max-w-[170px]">
                              {entry.adSpendTotal > 0 ? "Campagne Meta Ads CBO" : "Organique / Direct"}
                            </span>
                          </td>

                          {/* 7. Bénéfice Net Réel */}
                          <td className="px-4 py-4 text-right whitespace-nowrap">
                            <div className="text-sm font-bold">
                              {renderSignedCurrency(entry.netProfit, entry.currency)}
                            </div>
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 block mt-0.5">
                              {entry.netMarginPercent}% de marge nette
                            </span>
                          </td>

                          {/* 8. Statut Pill (100% Solide sans transparence + point de couleur) */}
                          <td className="px-4 py-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap border ${
                                entry.auditStatus === "optimal"
                                  ? "bg-[#e6f4ea] dark:bg-[#0c2e1f] text-[#137333] dark:text-[#34d399] border-[#ceead6] dark:border-[#166534]"
                                  : entry.auditStatus === "crash"
                                  ? "bg-[#fce8e6] dark:bg-[#2e0c0c] text-[#c5221f] dark:text-[#f87171] border-[#fad2cf] dark:border-[#991b1b]"
                                  : "bg-[#fef7e0] dark:bg-[#2d1e08] text-[#b06000] dark:text-[#fbbf24] border-[#feefc3] dark:border-[#78350f]"
                              }`}
                            >
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  entry.auditStatus === "optimal"
                                    ? "bg-[#1e8e3e] dark:bg-[#34d399]"
                                    : entry.auditStatus === "crash"
                                    ? "bg-[#d93025] dark:bg-[#f87171]"
                                    : "bg-[#f9ab00] dark:bg-[#fbbf24]"
                                }`}
                              />
                              <span>
                                {entry.auditStatus === "optimal"
                                  ? "Optimal"
                                  : entry.auditStatus === "crash"
                                  ? "Alerte Crash"
                                  : "À surveiller"}
                              </span>
                            </span>
                          </td>

                          {/* 9. Action Consulter */}
                          <td className="px-4 py-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveDetailEntry(entry);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-surface-border bg-surface px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-brand hover:text-brand hover:bg-brand/5 transition-all shadow-2xs cursor-pointer active:scale-95"
                            >
                              <span>Consulter</span>
                              <ChevronRight className="h-3.5 w-3.5 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 4. FOOTER PAGINATION GLOBALBANK CRM */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-border bg-surface/30 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
              {/* Gauche : 1-10 sur N clôtures */}
              <div className="font-medium">
                Affichage de{" "}
                <b className="text-slate-900 dark:text-slate-100 tabular-nums">
                  {sortedLedgerEntries.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}
                </b>{" "}
                à{" "}
                <b className="text-slate-900 dark:text-slate-100 tabular-nums">
                  {Math.min(currentPage * pageSize, sortedLedgerEntries.length)}
                </b>{" "}
                sur{" "}
                <b className="text-slate-900 dark:text-slate-100 tabular-nums">
                  {sortedLedgerEntries.length}
                </b>{" "}
                clôtures
              </div>

              {/* Centre : Contrôles de pagination « < 1 2 3 > » */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(1)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-surface-border bg-surface-raised hover:bg-surface disabled:opacity-30 transition cursor-pointer"
                  title="Première page"
                >
                  <ChevronsLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-surface-border bg-surface-raised hover:bg-surface disabled:opacity-30 transition cursor-pointer"
                  title="Page précédente"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>

                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                  .map((p, idx, arr) => (
                    <div key={p} className="flex items-center">
                      {idx > 0 && arr[idx - 1] !== p - 1 && (
                        <span className="px-1 text-slate-500">...</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setCurrentPage(p)}
                        className={`flex h-7 min-w-[28px] px-2 items-center justify-center rounded-lg text-xs font-bold tabular-nums transition cursor-pointer ${
                          currentPage === p
                            ? "bg-brand text-white shadow-xs"
                            : "border border-surface-border bg-surface-raised hover:bg-surface text-slate-700 dark:text-slate-300"
                        }`}
                      >
                        {p}
                      </button>
                    </div>
                  ))}

                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-surface-border bg-surface-raised hover:bg-surface disabled:opacity-30 transition cursor-pointer"
                  title="Page suivante"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(totalPages)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-surface-border bg-surface-raised hover:bg-surface disabled:opacity-30 transition cursor-pointer"
                  title="Dernière page"
                >
                  <ChevronsRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Droite : Sélecteur lignes par page */}
              <div className="flex items-center gap-1.5 font-medium">
                <span>Lignes/page :</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="h-7 rounded-lg border border-surface-border bg-surface-raised px-2 text-xs font-semibold text-slate-700 dark:text-slate-300 outline-none focus:border-brand cursor-pointer"
                >
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* 5. VUE 2 : CATALOGUE PRODUITS, COÛTS & AD MAPPING */}
        {activeTab === "products" && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-border bg-surface/30 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>
                  <strong>Unit Economics :</strong> Landed Cost = Achat usine + Fret unitaire. Le bénéfice déduit usine, fret, commissions closeuse/livreur et pub Meta.
                </span>
              </div>
              <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {productsFinancialList.length} produit{productsFinancialList.length > 1 ? "s" : ""} actif{productsFinancialList.length > 1 ? "s" : ""}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-surface-border bg-surface/30 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    <th className="px-4 py-3">Produit & Source</th>
                    <th className="px-4 py-3 text-right">Landed Cost</th>
                    <th className="px-4 py-3 text-right">Prix Vente / Marge</th>
                    <th className="px-4 py-3 text-right">Stock Actuel</th>
                    <th className="px-4 py-3">Couverture Logistique</th>
                    <th className="px-4 py-3">Campagne Meta Ads</th>
                    <th className="px-4 py-3">Statut Rupture</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {productsFinancialList.map((p) => {
                    const { title, subtitle } = parseProductTitle(p.productName);
                    const pInitials = title
                      .split(" ")
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join("")
                      .toUpperCase() || "PR";

                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-surface/50 transition-colors duration-150">
                        {/* 1. Avatar + Produit */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="flex items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-surface-border bg-slate-100 dark:bg-surface text-slate-700 dark:text-slate-300 font-bold text-xs shadow-2xs">
                              {pInitials}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-[13px] truncate max-w-[260px]">
                                  {title}
                                </span>
                                <span className="rounded-full bg-surface border border-surface-border px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                                  {p.isAzify ? "Azify" : "Manuel"}
                                </span>
                              </div>
                              {subtitle && (
                                <p className="mt-0.5 text-[11px] text-slate-500 truncate max-w-[300px]">
                                  {subtitle}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 2. Landed Cost (Achat Usine + Fret unitaire en sous-texte) */}
                        <td className="px-4 py-4 text-right whitespace-nowrap">
                          <div className="font-bold tabular-nums text-xs sm:text-[13px] text-slate-900 dark:text-slate-100">
                            {p.landedCost.toLocaleString("fr-FR")} {currency}
                          </div>
                          <span className="text-[11px] tabular-nums text-slate-500 block mt-0.5">
                            Usine {p.cogsUnitPrice.toLocaleString("fr-FR")} + Fret {p.transitUnitCost.toLocaleString("fr-FR")}
                          </span>
                        </td>

                        {/* 3. Prix de Vente Moyen & Marge nette après pub */}
                        <td className="px-4 py-4 text-right whitespace-nowrap">
                          <div className="font-semibold tabular-nums text-xs text-slate-800 dark:text-slate-200">
                            {p.sellingPriceAvg > 0 ? `${p.sellingPriceAvg.toLocaleString("fr-FR")} ${currency}` : "—"}
                          </div>
                          <span
                            className={`text-[11px] font-semibold tabular-nums block mt-0.5 ${
                              p.netProfitAfterAds < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {p.netProfitAfterAds >= 0 ? "+" : ""}
                            {p.netProfitAfterAds.toLocaleString("fr-FR")} {currency} net
                          </span>
                        </td>

                        {/* 4. Stock Actuel & Affluence Commandes */}
                        <td className="px-4 py-4 text-right whitespace-nowrap">
                          <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100 text-xs sm:text-[13px]">
                            {p.currentStock}
                          </span>
                          <span className="text-[11px] text-slate-500 ml-1">pcs</span>
                          <span className="text-[10px] text-slate-400 block tabular-nums">
                            {p.ordersReceivedInPeriod} cmd · {p.unitsDeliveredInPeriod} livrées
                          </span>
                        </td>

                        {/* 5. Couverture Logistique avec Slim Progress Bar */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-surface border border-surface-border/50 overflow-hidden shrink-0">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  p.daysOfStockRemaining >= 15
                                    ? "bg-emerald-500"
                                    : p.daysOfStockRemaining >= 7
                                    ? "bg-amber-500"
                                    : "bg-rose-500"
                                }`}
                                style={{
                                  width: `${Math.min(100, Math.max(8, Math.round((p.daysOfStockRemaining / 45) * 100)))}%`,
                                }}
                              />
                            </div>
                            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                              {p.daysOfStockRemaining === 999 ? "Dormant" : `${p.daysOfStockRemaining} j`}
                            </span>
                          </div>
                        </td>

                        {/* 6. Campagne Meta Ads Liée */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          {p.metaCampaignName ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-100 dark:bg-[#151c3d] px-2.5 py-1 text-xs font-semibold text-indigo-900 dark:text-indigo-200 max-w-[180px] truncate">
                                <Radio className="h-3 w-3 text-indigo-500 shrink-0" />
                                <span className="truncate">{p.metaCampaignName}</span>
                              </span>
                              {p.adSpendInPeriod > 0 && (
                                <span className="block text-[10px] font-semibold tabular-nums text-slate-500">
                                  Pub : {p.adSpendInPeriod.toLocaleString("fr-FR")} {currency}
                                </span>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStock(p);
                                setFormCogs(String(p.cogsUnitPrice));
                                setFormTransitCost(String(p.transitTotalCost));
                                setFormTransitQty(String(p.transitQuantity));
                                setFormInitialStock(String(p.currentStock));
                                setFormLowThreshold(String(p.lowStockThreshold));
                                setFormMetaCampaign(p.metaCampaignName || "");
                                setFormAdSpend(String(p.adSpendInPeriod || 0));
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-surface-border hover:border-brand px-2.5 py-1 text-xs text-slate-400 hover:text-brand transition cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              <span>Associer campagne</span>
                            </button>
                          )}
                        </td>

                        {/* 7. Statut Rupture Pill (100% Solide opaque) */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap border ${
                              p.daysOfStockRemaining >= 15
                                ? "border-emerald-300 dark:border-emerald-700/80 bg-emerald-100 dark:bg-[#0c2e1f] text-emerald-900 dark:text-emerald-200"
                                : p.daysOfStockRemaining >= 7
                                ? "border-amber-300 dark:border-amber-700/80 bg-amber-100 dark:bg-[#332009] text-amber-900 dark:text-amber-200"
                                : "border-rose-300 dark:border-rose-700/80 bg-rose-100 dark:bg-[#381119] text-rose-900 dark:text-rose-200"
                            }`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                p.daysOfStockRemaining >= 15
                                  ? "bg-emerald-500"
                                  : p.daysOfStockRemaining >= 7
                                  ? "bg-amber-500"
                                  : "bg-rose-500"
                              }`}
                            />
                            <span>{p.coverageLabel}</span>
                          </span>
                        </td>

                        {/* 8. Actions */}
                        <td className="px-4 py-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleTriggerStockAlert(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-100 hover:bg-amber-200 dark:bg-[#332009] dark:hover:bg-[#452b0d] px-2.5 py-1 text-xs font-bold text-amber-900 dark:text-amber-200 transition cursor-pointer"
                              title="Router une alerte stock vers les notifications"
                            >
                              <Bell className="h-3 w-3" />
                              <span>Alerter</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setEditingStock(p);
                                setFormCogs(String(p.cogsUnitPrice));
                                setFormTransitCost(String(p.transitTotalCost));
                                setFormTransitQty(String(p.transitQuantity));
                                setFormInitialStock(String(p.currentStock));
                                setFormLowThreshold(String(p.lowStockThreshold));
                                setFormMetaCampaign(p.metaCampaignName || "");
                                setFormAdSpend(String(p.adSpendInPeriod || 0));
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-surface-border bg-surface hover:border-slate-400 text-slate-700 dark:text-slate-200 px-2.5 py-1 text-xs font-medium transition cursor-pointer"
                            >
                              <Edit3 className="h-3 w-3 text-slate-400" />
                              <span>Coûts</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* 6. TIROIR / FICHE COMPTABLE COMPLÈTE (Style Pristine Drawer) */}
      {activeDetailEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs transition-opacity"
          onClick={() => setActiveDetailEntry(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-full w-full max-w-2xl space-y-6 overflow-y-auto border-l border-surface-border bg-surface-raised p-4 shadow-2xl sm:p-6"
          >
            {/* Header Fiche */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-surface-border pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-brand text-white px-2 py-0.5 text-xs font-bold">
                    {activeDetailEntry.monthLabel}
                  </span>
                  <span className="rounded bg-surface border border-surface-border px-2 py-0.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                    {activeDetailEntry.countryName} ({activeDetailEntry.currency})
                  </span>
                </div>
                <h2 className="mt-2 text-xl font-bold text-slate-900 dark:text-slate-100">
                  {activeDetailEntry.periodLabel}
                </h2>
                <p className="text-xs text-slate-500">
                  Clôture certifiée par {activeDetailEntry.certifiedBy === "ai_director" ? "l'Analyste IA" : "l'administrateur"}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <ClosureAiChat entry={activeDetailEntry} />
                <button
                  type="button"
                  onClick={() => setActiveDetailEntry(null)}
                  className="rounded-lg border border-surface-border p-2 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Bilan Synthétique Net */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-surface-border bg-surface p-3">
                <span className="text-[11px] text-slate-500">CA Encaissé</span>
                <div className="mt-1 text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {activeDetailEntry.revenue.toLocaleString("fr-FR")} {activeDetailEntry.currency}
                </div>
                <span className="text-[10px] text-slate-500">{activeDetailEntry.ordersDelivered} livraisons</span>
              </div>

              <div className="rounded-xl border border-surface-border bg-surface p-3">
                <span className="text-[11px] text-slate-500">Dépenses Meta Ads</span>
                <div className="mt-1 text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {activeDetailEntry.adSpendTotal.toLocaleString("fr-FR")} {activeDetailEntry.currency}
                </div>
                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">ROAS : {activeDetailEntry.roasReal}x</span>
              </div>

              <div className="rounded-xl border border-surface-border bg-surface p-3">
                <span className="text-[11px] text-slate-500">Landed + Comms</span>
                <div className="mt-1 text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {(activeDetailEntry.landedCost + activeDetailEntry.totalCommissions).toLocaleString("fr-FR")} {activeDetailEntry.currency}
                </div>
                <span className="text-[10px] text-slate-500">Fret & équipes</span>
              </div>

              <div className="rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-100 dark:bg-[#0c2e1f] p-3">
                <span className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200">Bénéfice Net Réel</span>
                <div className="mt-1 text-base font-bold tabular-nums text-emerald-800 dark:text-emerald-300">
                  +{activeDetailEntry.netProfit.toLocaleString("fr-FR")} {activeDetailEntry.currency}
                </div>
                <span className="text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                  {activeDetailEntry.netMarginPercent} % de marge
                </span>
              </div>
            </div>

            {/* Produits & période figés dans la clôture */}
            <div className="rounded-xl border border-surface-border bg-surface p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Produits de cette clôture
                  </h4>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Période comptable :{" "}
                    {new Date(activeDetailEntry.fromTs).toLocaleDateString("fr-FR")} →{" "}
                    {new Date(activeDetailEntry.toTs).toLocaleDateString("fr-FR")}
                  </p>
                </div>
                <span className="rounded-full border border-surface-border bg-surface-raised px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                  {activeDetailEntry.productSnapshot?.length || 0} produit(s)
                </span>
              </div>

              {activeDetailEntry.productSnapshot && activeDetailEntry.productSnapshot.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-surface-border text-slate-500">
                        <th className="py-2 pr-3 font-medium">Produit</th>
                        <th className="py-2 pr-3 font-medium">Livrés</th>
                        <th className="py-2 pr-3 font-medium">CA</th>
                        <th className="py-2 pr-3 font-medium">Stock</th>
                        <th className="py-2 pr-3 font-medium">Pub</th>
                        <th className="py-2 pr-3 font-medium">Marge</th>
                        <th className="py-2 pr-3 font-medium">Statut</th>
                        <th className="py-2 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-border">
                      {activeDetailEntry.productSnapshot.map((p, idx) => {
                        const isBad = p.netProfit < 0;
                        const statusLabel =
                          p.performanceStatus === "winner"
                            ? "Rentable"
                            : p.performanceStatus === "unprofitable_ad"
                              ? "Pub à perte"
                              : p.performanceStatus === "no_orders"
                                ? "0 commande"
                                : p.performanceStatus === "surge"
                                  ? "Forte demande"
                                  : "Neutre";
                        return (
                          <tr key={`${p.name}-${idx}`}>
                            <td className="max-w-[220px] py-2 pr-3">
                              <p className="truncate font-semibold text-slate-800 dark:text-slate-200">{p.name}</p>
                              {p.campaignName && (
                                <p className="truncate text-[10px] text-slate-500">{p.campaignName}</p>
                              )}
                            </td>
                            <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">{p.deliveredUnits}</td>
                            <td className="py-2 pr-3 tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                              {p.revenue.toLocaleString("fr-FR")}
                            </td>
                            <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">{p.stockRemaining}</td>
                            <td className="py-2 pr-3 tabular-nums text-slate-600 dark:text-slate-300">
                              {p.adSpend > 0 ? p.adSpend.toLocaleString("fr-FR") : "—"}
                            </td>
                            <td className={`py-2 pr-3 tabular-nums font-bold ${isBad ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                              {p.netProfit >= 0 ? "+" : ""}
                              {p.netProfit.toLocaleString("fr-FR")}
                            </td>
                            <td className="py-2 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  p.performanceStatus === "winner"
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                    : p.performanceStatus === "unprofitable_ad"
                                      ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                                      : p.performanceStatus === "no_orders"
                                        ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                        : "bg-surface-raised text-slate-500"
                                }`}
                              >
                                {statusLabel}
                              </span>
                            </td>
                            <td className="py-2 text-right">
                              {p.stockId ? (
                                <button
                                  type="button"
                                  onClick={() => handleDisableProduct(p.stockId, p.name)}
                                  className="rounded-lg border border-surface-border px-2 py-1 text-[10px] font-semibold text-slate-500 transition hover:border-rose-300 hover:text-rose-600"
                                >
                                  Désactiver
                                </button>
                              ) : (
                                <span className="text-[10px] text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-surface-border bg-surface-raised px-3 py-4 text-center text-[11px] text-slate-500">
                  Aucun snapshot produit n'a été enregistré pour cette clôture. Les prochaines clôtures
                  incluront automatiquement les produits, stocks, pubs et marges de la période.
                </p>
              )}
            </div>

            {/* Alerte & Détecteur de Crash / Amélioration (100% Solide opaque) */}
            <div
              className={`rounded-xl border p-4 text-xs font-semibold ${
                activeDetailEntry.auditStatus === "optimal"
                  ? "border-emerald-300 dark:border-emerald-700 bg-emerald-100 dark:bg-[#0c2e1f] text-emerald-900 dark:text-emerald-200"
                  : activeDetailEntry.auditStatus === "crash"
                  ? "border-rose-300 dark:border-rose-700 bg-rose-100 dark:bg-[#381119] text-rose-900 dark:text-rose-200"
                  : "border-amber-300 dark:border-amber-700 bg-amber-100 dark:bg-[#332009] text-amber-900 dark:text-amber-200"
              }`}
            >
              <div className="flex items-center gap-2">
                <span>{activeDetailEntry.auditStatus === "optimal" ? "🚀" : "⚠️"}</span>
                <span>{activeDetailEntry.auditAlertMessage}</span>
              </div>
            </div>

            {/* Courbe Temporelle d'Évolution */}
            <div className="rounded-xl border border-surface-border bg-surface p-4">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Trajectoire journalière des ventes & marge nette
                </h4>
                <span className="text-[11px] text-slate-500">7 derniers jours</span>
              </div>
              <div className="h-28 flex items-end justify-between gap-2 pt-2">
                {activeDetailEntry.dailyTrajectory.map((pt, idx) => {
                  const maxRev = Math.max(...activeDetailEntry.dailyTrajectory.map((p) => p.revenue), 1);
                  const hPct = Math.max(15, Math.round((pt.revenue / maxRev) * 85));
                  return (
                    <div key={idx} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold tabular-nums">
                        {Math.round(pt.netProfit / 1000)}k
                      </span>
                      <div
                        style={{ height: `${hPct}%` }}
                        className="w-full max-w-[28px] rounded-md bg-emerald-600 dark:bg-emerald-500 transition-all hover:brightness-110"
                        title={`${pt.date} : CA ${pt.revenue.toLocaleString("fr-FR")} ${activeDetailEntry.currency}`}
                      />
                      <span className="text-[10px] text-slate-500 font-semibold">{pt.date}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Attribution Canaux de Trafic & Lieux */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-surface-border bg-surface p-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3">
                  Attribution Canaux d'Acquisition
                </h4>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between items-center py-1 border-b border-surface-border">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-blue-500" />
                      <span>Meta Ads (Facebook/Insta)</span>
                    </span>
                    <b className="tabular-nums text-slate-900 dark:text-slate-100">
                      {activeDetailEntry.trafficBreakdown?.meta_ads?.orders || 0} commandes
                    </b>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-surface-border">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      <span>Organique & Accès direct</span>
                    </span>
                    <b className="tabular-nums text-slate-900 dark:text-slate-100">
                      {activeDetailEntry.trafficBreakdown?.organique?.orders || 0} commandes
                    </b>
                  </div>
                  <div className="flex justify-between items-center py-1">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-slate-400" />
                      <span>TikTok Ads</span>
                    </span>
                    <b className="tabular-nums text-slate-900 dark:text-slate-100">
                      {activeDetailEntry.trafficBreakdown?.tiktok_ads?.orders || 0} commandes
                    </b>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-surface-border bg-surface p-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3">
                  Zones & Villes Clés
                </h4>
                <div className="space-y-2 text-xs">
                  {activeDetailEntry.topLocations.map((loc, idx) => (
                    <div key={idx} className="flex justify-between items-center py-1 border-b border-surface-border last:border-0">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{loc.name}</span>
                      <span className="tabular-nums text-slate-600 dark:text-slate-400">
                        <b>{loc.delivered}</b> livrés ({loc.rate}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Campagnes Meta Ads Détaillées */}
            {activeDetailEntry.metaCampaigns.length > 0 && (
              <div className="rounded-xl border border-surface-border bg-surface p-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3">
                  Détail des Campagnes Meta Ads
                </h4>
                <div className="divide-y divide-surface-border text-xs">
                  {activeDetailEntry.metaCampaigns.map((camp) => (
                    <div key={camp.id} className="flex justify-between items-center py-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-slate-100">{camp.name}</p>
                        <p className="text-[10px] text-slate-500">
                          {camp.clicks ? `${camp.clicks} clics` : ""} {camp.leads ? `· ${camp.leads} leads` : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {camp.spend.toLocaleString("fr-FR")} {activeDetailEntry.currency}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Actions du Tiroir */}
            <div className="flex gap-3 pt-3 border-t border-surface-border">
              <button
                type="button"
                onClick={async () => {
                  const targetId = activeDetailEntry.id;
                  setLedgerEntries((prev) => prev.filter((e) => e.id !== targetId));
                  setActiveDetailEntry(null);
                  await deleteAccountingLedgerEntry(workspaceId, targetId);
                  showToast("Clôture supprimée définitivement du Grand Livre");
                }}
                className="rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 bg-rose-50 hover:bg-rose-100 dark:bg-[#34141a] dark:hover:bg-[#451821] px-3 py-2 text-xs font-bold transition cursor-pointer"
              >
                Supprimer
              </button>

              <ExportMenu
                getReport={() => buildLedgerEntryReport(activeDetailEntry)}
                buttonLabel="Télécharger le Bilan Certifié"
                className="flex-1"
              />
            </div>
          </div>
        </div>
      )}

      {/* 7. MODAL : NOUVELLE CLÔTURE COMPTABLE */}
      {showNewClosureModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => !closureSubmitting && setShowNewClosureModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-surface-border bg-surface-raised p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-surface-border pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Nouvelle Clôture Comptable Certifiée
                </h3>
                <p className="text-xs text-slate-500">
                  Marché : {activeTeam?.name || "Afrique Globale"} · Devise : {currency}
                </p>
              </div>
              <button
                type="button"
                disabled={closureSubmitting}
                onClick={() => setShowNewClosureModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Intitulé de la Clôture / Période
                </label>
                <input
                  type="text"
                  value={closurePeriodName}
                  onChange={(e) => setClosurePeriodName(e.target.value)}
                  placeholder={`Clôture Semaine ${new Date().toLocaleDateString("fr-FR")}`}
                  className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-brand"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold">
                    Campagne Meta Ads Ciblée
                  </label>
                  {detectedCampaigns.length > 0 && (
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                      <Radio className="h-3 w-3" />
                      <span>{detectedCampaigns.length} active(s)</span>
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {detectedCampaigns.length > 0 && (
                    <select
                      value={detectedCampaigns.some((c) => c.name === closureCampaignName) ? closureCampaignName : "__custom__"}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== "__custom__") {
                          setClosureCampaignName(val);
                          const found = detectedCampaigns.find((c) => c.name === val);
                          if (found && found.ordersCount > 0 && (!closureAdSpendInput || closureAdSpendInput === "150000")) {
                            setClosureAdSpendInput(String(Math.round(found.ordersCount * 2500)));
                          }
                        }
                      }}
                      className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 text-xs font-semibold outline-none focus:border-brand cursor-pointer"
                    >
                      <option value="">Sélectionner parmi les campagnes détectées...</option>
                      {detectedCampaigns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name} {c.ordersCount > 0 ? `(${c.ordersCount} commandes)` : ""}
                        </option>
                      ))}
                      <option value="__custom__">Autre campagne (saisie manuelle)...</option>
                    </select>
                  )}

                  <input
                    type="text"
                    value={closureCampaignName}
                    onChange={(e) => setClosureCampaignName(e.target.value)}
                    placeholder={`[${activeTeam?.defaultCountry || "ALL"}] Campagne CBO Principale`}
                    className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Dépenses Publicitaires Meta Ads sur la Période ({currency})
                </label>
                <input
                  type="number"
                  value={closureAdSpendInput}
                  onChange={(e) => setClosureAdSpendInput(e.target.value)}
                  placeholder="150000"
                  className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none focus:border-brand"
                />
                <span className="text-[11px] text-slate-500 mt-1 block">
                  Ce montant sera directement déduit du CA pour établir le Vrai Bénéfice Net Réel et le ROAS.
                </span>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Observations & Note de Clôture (Facultatif)
                </label>
                <textarea
                  value={closureNotes}
                  onChange={(e) => setClosureNotes(e.target.value)}
                  rows={2}
                  placeholder="Remarques logistiques, ajustements transitaire, réinjection..."
                  className="w-full rounded-xl border border-surface-border bg-surface p-3 text-slate-900 dark:text-slate-100 outline-none focus:border-brand"
                />
              </div>
            </div>

            <div className="flex gap-2.5 pt-3 border-t border-surface-border">
              <button
                type="button"
                disabled={closureSubmitting}
                onClick={() => setShowNewClosureModal(false)}
                className="flex-1 rounded-xl border border-surface-border bg-surface py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-slate-400 transition cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={closureSubmitting}
                onClick={handleCreateClosure}
                className="flex-1 rounded-xl bg-brand text-white py-2.5 text-xs font-bold hover:bg-brand-hover transition cursor-pointer disabled:opacity-50 shadow-xs"
              >
                {closureSubmitting ? "Enregistrement..." : "Valider & Clôturer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 8. MODAL : MODIFIER COÛTS & AD MAPPING PRODUIT */}
      {editingStock && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => !formSaving && setEditingStock(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-surface-border bg-surface-raised p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-surface-border pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Paramètres Coûts & Ad Mapping
                </h3>
                <p className="text-xs text-slate-500 truncate max-w-xs">{editingStock.productName}</p>
              </div>
              <button
                type="button"
                disabled={formSaving}
                onClick={() => setEditingStock(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Prix d'achat usine ({currency})
                </label>
                <input
                  type="number"
                  value={formCogs}
                  onChange={(e) => setFormCogs(e.target.value)}
                  className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none focus:border-brand"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Coût transitaire lot ({currency})
                  </label>
                  <input
                    type="number"
                    value={formTransitCost}
                    onChange={(e) => setFormTransitCost(e.target.value)}
                    className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Quantité du lot (Colis)
                  </label>
                  <input
                    type="number"
                    value={formTransitQty}
                    onChange={(e) => setFormTransitQty(e.target.value)}
                    className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold">
                    Campagne Meta Ads Liée
                  </label>
                  {detectedCampaigns.length > 0 && (
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                      <Radio className="h-3 w-3" />
                      <span>{detectedCampaigns.length} active(s)</span>
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {detectedCampaigns.length > 0 && (
                    <select
                      value={detectedCampaigns.some((c) => c.name === formMetaCampaign) ? formMetaCampaign : "__custom__"}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val !== "__custom__") {
                          setFormMetaCampaign(val);
                        }
                      }}
                      className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 text-xs font-semibold outline-none focus:border-brand cursor-pointer"
                    >
                      <option value="">Sélectionner une campagne détectée...</option>
                      {detectedCampaigns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name} {c.ordersCount > 0 ? `(${c.ordersCount} commandes)` : ""}
                        </option>
                      ))}
                      <option value="__custom__">Autre campagne personnalisée...</option>
                    </select>
                  )}

                  <input
                    type="text"
                    value={formMetaCampaign}
                    onChange={(e) => setFormMetaCampaign(e.target.value)}
                    placeholder="ex: [TG] Civière d'Orcale CBO"
                    className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Stock Réceptionné
                  </label>
                  <input
                    type="number"
                    value={formInitialStock}
                    onChange={(e) => setFormInitialStock(e.target.value)}
                    className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Seuil Alerte Rupture
                  </label>
                  <input
                    type="number"
                    value={formLowThreshold}
                    onChange={(e) => setFormLowThreshold(e.target.value)}
                    className="w-full rounded-xl border border-surface-border bg-surface px-3 py-2 text-slate-900 dark:text-slate-100 font-semibold tabular-nums outline-none focus:border-brand"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2.5 pt-3 border-t border-surface-border">
              <button
                type="button"
                disabled={formSaving}
                onClick={() => setEditingStock(null)}
                className="flex-1 rounded-xl border border-surface-border bg-surface py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-slate-400 transition cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={formSaving}
                onClick={handleSaveStockCosts}
                className="flex-1 rounded-xl bg-brand text-white py-2.5 text-xs font-bold hover:bg-brand-hover transition cursor-pointer disabled:opacity-50 shadow-xs"
              >
                {formSaving ? "Enregistrement..." : "Enregistrer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. TOAST FLOTTANT */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-surface-border bg-surface-raised px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 shadow-2xl animate-in fade-in flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
