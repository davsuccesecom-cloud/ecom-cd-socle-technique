import { useMemo, useState, useEffect } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import {
  useOrders,
  useTeams,
  useTeamUsers,
  useRegisterPushNotifications,
  useDailyStats,
  sumDailyStats,
  dailyStatDateToMs,
  getDb,
  useWhiteLabel,
  PushToast,
  PushPermissionPrompt,
  PwaInstallPrompt,
} from "@ecomcod/shared";
import type { CloseuseStatus, CodCountryInsight, Order } from "@ecomcod/shared";
import {
  Truck,
  Ban,
  Sparkles,
  CalendarClock,
  Receipt,
  Globe,
  Keyboard,
} from "lucide-react";
import Sidebar from "../components/Sidebar";
import MobileNav from "../components/MobileNav";
import ControlTower from "../components/ControlTower";
import CreateTeamForm from "../components/CreateTeamForm";
import WariTrackOnboardingWizard from "../components/WariTrackOnboardingWizard";
import MarketSelector from "../components/MarketSelector";
import StatCard from "../components/StatCard";
import StatusDonut from "../components/StatusDonut";
import LivraisonsParLivreur from "../components/LivraisonsParLivreur";
import FluxTempsReel from "../components/FluxTempsReel";
import PerformanceEmployes from "../components/PerformanceEmployes";
import NotificationBell from "../components/NotificationBell";
import WariTrackLogo from "../components/WariTrackLogo";
import CommandPalette from "../components/CommandPalette";
import TabErrorBoundary from "../components/TabErrorBoundary";
import LiveShopifyAnalytics from "../components/LiveShopifyAnalytics";
import OrderReceipt3DModal from "../components/OrderReceipt3DModal";
import WhatsNewModal from "../components/WhatsNewModal";
import KeyboardShortcutsModal from "../components/KeyboardShortcutsModal";
import PendingStoreConnectionModal from "../components/PendingStoreConnectionModal";
import SequenceIndicator from "../components/SequenceIndicator";
import { useGlobalShortcuts } from "../hooks/useGlobalShortcuts";
import { useTheme } from "../hooks/useTheme";
import Utilisateurs from "./Utilisateurs";
import Commandes from "./Commandes";
import EquipesSheets from "./EquipesSheets";
import Parametres from "./Parametres";
import Remuneration from "./Remuneration";
import CaisseLivreurs from "./CaisseLivreurs";
import AiAssistant from "./AiAssistant";
import ComptabiliteStock from "./ComptabiliteStock";
import LandingPage from "./LandingPage";
import SanteSysteme from "./SanteSysteme";
import ZoneIntelligence, { type ZoneData } from "./ZoneIntelligence";
import type { AiInvestigationCard } from "../services/aiService";
import PeriodSelector, { type Period, periodRangeMs, periodLabel } from "../components/PeriodSelector";

interface DashboardProps {
  workspaceId: string;
  onLogout: () => void;
  userEmail: string | null;
  adminId: string;
}

const EMPTY_COUNTS: Record<CloseuseStatus, number> = {
  nouveau: 0,
  programme: 0,
  en_cours: 0,
  livre: 0,
  rejete: 0,
  injoignable: 0,
  indisponible: 0,
};

const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  overview: {
    title: "Poste de Pilotage",
    subtitle: "Cockpit unifié · Suivi en direct des confirmations, livraisons et flux financiers COD",
  },
  ai_assistant: {
    title: "Analyste Direction",
    subtitle: "Diagnostic opérationnel, rentabilité et bilans stratégiques par marché",
  },
  comptabilite: {
    title: "Comptabilité & Stock",
    subtitle: "Marge nette réelle, fret & arbitrage de trésorerie",
  },
  performance: {
    title: "Performance des Opérateurs",
    subtitle: "Taux de closing des closeuses, rapidité d'appel et efficacité des livreurs",
  },
  zone_intelligence: {
    title: "Zone Intelligence",
    subtitle: "Cartographie réelle, flux terrain, traitement et enquête IA par zone",
  },
  users: {
    title: "Utilisateurs & Accès",
    subtitle: "Gestion sécurisée des comptes closeuses et livreurs du marché actif",
  },
  orders: {
    title: "Registre des Commandes",
    subtitle: "Dispatch des colis, impression des bons et traçabilité en temps réel",
  },
  teams: {
    title: "Équipes & Marchés",
    subtitle: "Configuration par pays, connexions Shopify et synchronisation Google Sheets",
  },
  caisse: {
    title: "Caisse & Versements Livreurs",
    subtitle: "Pointage de caisse journalier · Contrôle du cash terrain et rapprochement des versements",
  },
  remuneration: {
    title: "Rémunération & Commissions",
    subtitle: "Commissions opérateurs calculées sur les livraisons confirmées et soldes nets à régler",
  },
  settings: {
    title: "Paramètres Système",
    subtitle: "Boutiques Shopify, règles métiers, Meta CAPI et intégrations",
  },
  health: {
    title: "Santé & Sécurité",
    subtitle: "Notifications réelles, connexions boutiques, tournées bloquées et journal des accès",
  },
};

export default function Dashboard({ workspaceId, onLogout, userEmail, adminId }: DashboardProps) {
  const { permission: pushPermission, requestPushPermission } = useRegisterPushNotifications(
    workspaceId,
    adminId,
    import.meta.env.VITE_FIREBASE_VAPID_KEY
  );
  const whiteLabel = useWhiteLabel(workspaceId, "admin");
  const brandLogoUrl =
    whiteLabel?.customLogoUrl && whiteLabel?.useNativeIcons !== true
      ? whiteLabel.customLogoUrl
      : null;
  const brandTitle = whiteLabel?.brandName;
  const [page, setPage] = useState<string>("overview");
  const [ordersInitialFilter, setOrdersInitialFilter] = useState<string | null>(null);
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string | null>(null);
  const [aiInitialCard, setAiInitialCard] = useState<AiInvestigationCard | null>(null);

  const navigateToOrdersWithFilter = (filter?: string) => {
    setOrdersInitialFilter(filter ?? null);
    setPage("orders");
  };
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const { teams, loading: teamsLoading } = useTeams(workspaceId);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>({ type: "preset", value: "jour" });
  const [showAddMarket, setShowAddMarket] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const { toggleTheme } = useTheme();
  const [codInsights, setCodInsights] = useState<CodCountryInsight[]>([]);

  useEffect(() => {
    if (!workspaceId) return;
    const ref = collection(getDb(), "workspaces", workspaceId, "codInsights");
    const unsub = onSnapshot(
      ref,
      (snap) => {
        setCodInsights(
          snap.docs.map((d) => {
            const raw = d.data() as Partial<CodCountryInsight>;
            return {
              ...(raw as CodCountryInsight),
              countryCode: raw.countryCode || d.id,
            };
          })
        );
      },
      () => {
        setCodInsights([]);
      }
    );
    return () => unsub();
  }, [workspaceId]);

  const CURRENT_APP_VERSION = "3.2";
  const VERSION_STORAGE_KEY = "waritrack_acknowledged_version";
  const [showWhatsNew, setShowWhatsNew] = useState<boolean>(() => {
    try {
      return localStorage.getItem(VERSION_STORAGE_KEY) !== CURRENT_APP_VERSION;
    } catch {
      return false;
    }
  });

  const handleAcknowledgeWhatsNew = () => {
    setShowWhatsNew(false);
    try {
      localStorage.setItem(VERSION_STORAGE_KEY, CURRENT_APP_VERSION);
    } catch {}
  };

  const { pendingSequence } = useGlobalShortcuts({
    onNavigate: setPage,
    onOpenCommandPalette: () => setCommandPaletteOpen(true),
    onOpenShortcutsModal: () => setShowShortcutsModal(true),
    onToggleTheme: toggleTheme,
    onAddMarket: () => setShowAddMarket(true),
    isModalOpen: showShortcutsModal || commandPaletteOpen || showAddMarket || !!receiptOrder || showWhatsNew,
    onCloseModals: () => {
      setShowShortcutsModal(false);
      setCommandPaletteOpen(false);
      setShowAddMarket(false);
      setReceiptOrder(null);
      setShowWhatsNew(false);
    },
  });

  const activeTeamId = teamId ?? teams[0]?.id ?? null;
  const activeTeam = teams.find((t) => t.id === activeTeamId) ?? null;

  const { orders: allOrders, loading: ordersLoading } = useOrders({
    workspaceId,
    teamId: activeTeamId ?? "",
  });

  // Deep-linking automatique lors du clic sur notification OS / FCM
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const orderIdFromUrl = urlParams.get("orderId");
    if (orderIdFromUrl) {
      setPage("orders");
      const matched = allOrders.find((o) => o.id === orderIdFromUrl || o.orderNumber === orderIdFromUrl);
      if (matched) {
        setReceiptOrder(matched);
      }
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === "NAVIGATE_ORDER" && event.data?.orderId) {
        setPage("orders");
        const matched = allOrders.find((o) => o.id === event.data.orderId || o.orderNumber === event.data.orderId);
        if (matched) {
          setReceiptOrder(matched);
        }
      }
    };

    const handleCustomNav = (event: any) => {
      if (event.detail?.orderId) {
        setPage("orders");
        const matched = allOrders.find((o) => o.id === event.detail.orderId || o.orderNumber === event.detail.orderId);
        if (matched) {
          setReceiptOrder(matched);
        }
      }
    };

    window.addEventListener("waritrack-navigate-order", handleCustomNav);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handleMessage);
      return () => {
        navigator.serviceWorker.removeEventListener("message", handleMessage);
        window.removeEventListener("waritrack-navigate-order", handleCustomNav);
      };
    }
    return () => window.removeEventListener("waritrack-navigate-order", handleCustomNav);
  }, [allOrders]);
  const { users: closeuses } = useTeamUsers(workspaceId, activeTeamId, "closeuse");
  const { users: livreurs } = useTeamUsers(workspaceId, activeTeamId, "livreur");

  const getReceivedTs = (o: any): number => {
    if (!o) return 0;
    const r = o.timestamps?.received ?? o.received ?? o.createdAt;
    if (typeof r === "number") return r;
    if (r && typeof r.toMillis === "function") return r.toMillis();
    if (r && typeof r.seconds === "number") return r.seconds * 1000;
    if (typeof r === "string") {
      const parsed = Date.parse(r);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return 0;
  };

  const getDeliveredTs = (o: any): number => {
    if (!o) return 0;
    const d = o.timestamps?.delivered ?? o.deliveredAt ?? o.updatedAt ?? o.timestamps?.received ?? o.received ?? o.createdAt;
    if (typeof d === "number") return d;
    if (d && typeof d.toMillis === "function") return d.toMillis();
    if (d && typeof d.seconds === "number") return d.seconds * 1000;
    if (typeof d === "string") {
      const parsed = Date.parse(d);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return getReceivedTs(o);
  };

  // Anomalies live pour la Control Tower (indépendantes de la période affichée).
  const controlTowerAlerts = useMemo(() => {
    const now = Date.now();
    const staleNew = allOrders.filter(
      (o) => o.statutCloseuse === "nouveau" && now - getReceivedTs(o) > 20 * 60 * 1000
    ).length;
    const overdueReminders = allOrders.filter(
      (o) => o.statutCloseuse === "programme" && o.reminderAt && o.reminderAt <= now
    ).length;
    const unassigned = allOrders.filter(
      (o) =>
        (o.statutCloseuse === "en_cours" || o.statutCloseuse === "programme") &&
        !o.livreurId
    ).length;
    const stuck = allOrders.filter((o) => {
      if (o.statutLivreur !== "recu" && o.statutLivreur !== "en_route") return false;
      const ref = o.timestamps?.assignedToLivreur ?? getReceivedTs(o);
      return now - ref > 3 * 60 * 60 * 1000;
    }).length;
    const duplicates = allOrders.filter(
      (o) => o.isDuplicatePhone && o.statutCloseuse === "nouveau"
    ).length;
    return { staleNew, overdueReminders, unassigned, stuck, duplicates };
  }, [allOrders]);

  const controlTowerCounts = useMemo(() => {
    let enAttente = 0;
    let enCours = 0;
    let livrees = 0;
    let rejetees = 0;
    for (const o of allOrders) {
      if (o.statutCloseuse === "nouveau") enAttente += 1;
      if (o.statutCloseuse === "en_cours" || o.statutCloseuse === "programme") enCours += 1;
      if (o.statutCloseuse === "livre" || o.statutLivreur === "livre") livrees += 1;
      else if (
        o.statutCloseuse === "rejete" ||
        o.statutCloseuse === "injoignable" ||
        o.statutLivreur === "injoignable"
      )
        rejetees += 1;
    }
    return { total: allOrders.length, enAttente, enCours, livrees, rejetees };
  }, [allOrders]);

  const orders = useMemo(() => {
    const { start, end } = periodRangeMs(period);
    return allOrders.filter((o) => {
      const recvTs = getReceivedTs(o);
      const delivTs = getDeliveredTs(o);
      const isDelivered = o.statutLivreur === "livre" || o.statutCloseuse === "livre";
      const inReceived = recvTs >= start && recvTs <= end;
      const inDelivered = isDelivered && delivTs >= start && delivTs <= end;
      return inReceived || inDelivered;
    });
  }, [allOrders, period]);

  const daysBack = useMemo(() => {
    const { start } = periodRangeMs(period);
    if (start <= 0) return 365;
    const diffDays = Math.ceil((Date.now() - start) / (24 * 60 * 60 * 1000));
    return Math.min(Math.max(diffDays + 1, 31), 365);
  }, [period]);

  const { rows: dailyStatRows } = useDailyStats(workspaceId, activeTeamId, daysBack);

  const dailyStatsInPeriod = useMemo(() => {
    const { start, end } = periodRangeMs(period);
    return dailyStatRows.filter((row) => {
      const dayStart = dailyStatDateToMs(row.date);
      const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
      return dayEnd >= start && dayStart <= end;
    });
  }, [dailyStatRows, period]);

  const periodTotals = useMemo(() => sumDailyStats(dailyStatsInPeriod), [dailyStatsInPeriod]);

  const stats = useMemo(() => {
    const statusCounts = { ...EMPTY_COUNTS };
    let closeuseFinal = 0;
    let closeuseConfirmees = 0;
    let livraisonsReussies = 0;
    let caOrders = 0;
    let injoignablesOrders = 0;
    let rejeteesOrders = 0;

    for (const order of orders) {
      if (order.statutCloseuse && order.statutCloseuse in statusCounts) {
        statusCounts[order.statutCloseuse] = (statusCounts[order.statutCloseuse] ?? 0) + 1;
      }

      const isDelivered = order.statutLivreur === "livre" || order.statutCloseuse === "livre";
      const isConfirmed =
        order.statutCloseuse === "en_cours" ||
        order.statutCloseuse === "programme" ||
        isDelivered;
      const isInjoignable =
        !isDelivered && (order.statutLivreur === "injoignable" || order.statutCloseuse === "injoignable");
      const isRejected = !isDelivered && order.statutCloseuse === "rejete";

      if (isDelivered) {
        livraisonsReussies += 1;
        caOrders += Number(order.amount) || 0;
      }
      if (isInjoignable) {
        injoignablesOrders += 1;
      }
      if (isRejected) {
        rejeteesOrders += 1;
      }
      if (
        isConfirmed ||
        isRejected ||
        isInjoignable ||
        order.statutCloseuse === "indisponible"
      ) {
        closeuseFinal += 1;
        if (isConfirmed) closeuseConfirmees += 1;
      }
    }

    const tauxConfirmation = closeuseFinal > 0 ? Math.min(100, Math.round((closeuseConfirmees / closeuseFinal) * 100)) : 0;
    const tauxLivraisonReelle =
      closeuseConfirmees > 0 ? Math.min(100, Math.round((livraisonsReussies / closeuseConfirmees) * 100)) : 0;

    return {
      statusCounts,
      tauxConfirmation,
      tauxLivraisonReelle,
      livraisonsReussies,
      caOrders,
      injoignablesOrders,
      rejeteesOrders,
    };
  }, [orders]);

  const displayTotals = useMemo(() => {
    // Les commandes sont conservées durablement : le registre live est la
    // source de vérité pour les compteurs. Les dailyStats ne servent que de
    // repli quand aucune commande n'est chargée (période ancienne) et pour
    // le CA, car ils peuvent contenir des montants agrégés avant migration.
    // Prendre le maximum sur les compteurs faisait apparaître des totaux
    // fantômes (ex. 79 livraisons pour 71 commandes réellement livrées).
    const hasLiveOrders = orders.length > 0;
    // Une seule source de vérité par période : les commandes live.
    // Les dailyStats ne servent que de repli si aucune commande n'est chargée.
    return {
      ca: hasLiveOrders ? stats.caOrders : periodTotals.ca || 0,
      livraisons: hasLiveOrders
        ? stats.livraisonsReussies
        : periodTotals.livraisons || 0,
      injoignables: hasLiveOrders
        ? stats.injoignablesOrders
        : periodTotals.injoignables || 0,
      rejetees: hasLiveOrders ? stats.rejeteesOrders : periodTotals.rejetees || 0,
      commandes: hasLiveOrders ? orders.length : periodTotals.commandes || 0,
    };
  }, [periodTotals, stats, orders.length]);

  const totalPendingOrders = useMemo(
    () =>
      allOrders.filter(
        (o) =>
          (!o.statutCloseuse || o.statutCloseuse === "nouveau") &&
          o.statutLivreur !== "livre" &&
          o.statutLivreur !== "injoignable"
      ).length,
    [allOrders]
  );

  // Commandes actives non clôturées (tous jours confondus : aujourd'hui, hier, semaine...)
  const activeBacklog = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    let enCoursTotal = 0;
    let enCoursOlder = 0;
    let programmeTotal = 0;
    let programmeOlder = 0;

    for (const o of allOrders) {
      const isFinal =
        o.statutLivreur === "livre" ||
        o.statutLivreur === "injoignable" ||
        o.statutCloseuse === "livre" ||
        o.statutCloseuse === "rejete" ||
        o.statutCloseuse === "injoignable" ||
        o.statutCloseuse === "indisponible";
      if (isFinal) continue;

      const ts = getReceivedTs(o);
      const isOlder = ts > 0 && ts < startOfToday;

      if (o.statutCloseuse === "en_cours" || o.statutLivreur === "recu" || o.statutLivreur === "en_route") {
        enCoursTotal += 1;
        if (isOlder) enCoursOlder += 1;
      } else if (o.statutCloseuse === "programme") {
        programmeTotal += 1;
        if (isOlder) programmeOlder += 1;
      }
    }

    return { enCoursTotal, enCoursOlder, programmeTotal, programmeOlder };
  }, [allOrders]);

  const loading = teamsLoading || ordersLoading;
  const showPeriodFilter = page === "overview" || page === "remuneration" || page === "caisse" || page === "comptabilite";
  const currency = activeTeam?.currency || activeTeam?.metaCapiConfig?.currency || "XOF";
  const headerMeta = PAGE_TITLES[page] ?? PAGE_TITLES.overview;

  const handleZoneInvestigation = (zone: ZoneData) => {
    const zoneRate = Math.round((zone.delivered / Math.max(1, zone.flow)) * 100);
    const hotspots = (zone.hotspots || [])
      .map(
        (h) =>
          `- ${h.label} : ${h.failures} rejets / ${h.total} colis — localisation ${h.lat.toFixed(
            5
          )}, ${h.lng.toFixed(5)}`
      )
      .join("\n");
    const anomalies = (zone.anomalies || [])
      .map(
        (a) =>
          `- [${a.severity === "critical" ? "CRITIQUE" : "À SURVEILLER"}] ${a.label} : ${a.reason} — GPS ${
            a.hasGps === false ? "absent" : `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}`
          }`
      )
      .join("\n");
    const gpsLine =
      zone.gpsOrders !== undefined
        ? `${zone.gpsOrders.toLocaleString("fr-FR")} colis géolocalisés sur ${zone.flow.toLocaleString(
            "fr-FR"
          )} (${zone.gpsCoverage ?? 0} % de couverture GPS)`
        : "couverture GPS non disponible";
    const totalFailed = Number(zone.totalFailed ?? zone.failed + zone.cancelled);
    const prompt = `Analyse les refus et trouvons une solution.
Fais-moi l'enquête des rejets dans les zones à forte densité.
Enquête sur les causes techniques et propose des approches de solution.

OBJECTIF DE L'ENQUÊTE
Ce n'est pas une analyse de tableau : c'est une enquête de terrain physique.
On veut comprendre ce qui se passe réellement dans les rues en croisant les rejets
avec la carte, les coordonnées GPS et les itinéraires de navigation des livreurs.
But : estimer la probabilité qu'un problème de terrain explique les échecs
(adresse introuvable, accès coupé, repère absent, marché, chantier, inondation,
insécurité, créneau ou couverture livreur), puis réduire ou surveiller l'anomalie.

CONTEXTE DE L'ENQUÊTE
- Zone : ${zone.name} (${zone.country})
- Équipe : ${zone.team}
- Période analysée : ${periodLabel(period)}
- Couverture carte : ${gpsLine}

DONNÉES DE LA ZONE
- Colis : ${zone.flow.toLocaleString("fr-FR")}
- Livrés : ${zone.delivered.toLocaleString("fr-FR")}
- Échecs terrain : ${zone.failed.toLocaleString("fr-FR")}
- Annulées closing : ${zone.cancelled.toLocaleString("fr-FR")}
- Échecs totaux : ${totalFailed.toLocaleString("fr-FR")}
- Taux de livraison : ${zoneRate} %
- Cash en circulation : ${zone.cash.toLocaleString("fr-FR")} XOF
- Motif dominant : ${zone.topReason || "non renseigné"}
- Cause probable : ${zone.cause}
- Action recommandée : ${zone.action}

ANOMALIES DE TERRAIN DÉTECTÉES
${anomalies || "- Aucune anomalie au-dessus des seuils sur les quartiers connus."}

ZONES À FORTE DENSITÉ ET LOCALISATIONS
${hotspots || "- non disponibles"}

RÈGLE D'ALERTE TERRAIN
- Un quartier qui cumule 20 échecs totaux ou plus, plus de 40 % d'échec, ou zéro
  livraison sur un volume significatif est une anomalie à enquêter immédiatement.
- Exemple : si Adidogomé n'a aucune livraison et plus de 20 échecs, ce n'est pas
  du hasard : il faut enquêter sur place (accès, adresse, chantier, marché, livreur).
- Les échecs terrain et les annulées closing sont deux catégories distinctes :
  ne les additionne pas deux fois.
- Pour chaque anomalie : nom du quartier, coordonnées GPS, volume, échecs, taux,
  cause terrain la plus probable et niveau de confiance.
- Ne remplace jamais un GPS manquant par une position inventée : dis "GPS absent".

SOURCES À CROISER
Utilise tout le contexte disponible : commandes et statuts, motifs de rejet, notes
terrain des employés, produits, closeuses, livreurs, réactivité (délais de traitement
et de livraison), créneaux horaires, adresses et localisations GPS envoyées par Azify.

MÉTHODE ATTENDUE
1. Cartographie les rejets par quartier et par motif, avec les coordonnées GPS réelles.
2. Classe les anomalies par probabilité de cause terrain, pas par simple volume.
3. Sépare les causes : produit, closing suspecté, réactivité, adresse, accès/chantier,
   couverture livreur, créneau ou client.
4. Cherche les corrélations avec les notes terrain et les motifs saisis par les employés.
5. Donne un diagnostic racine clair et un plan d'action priorisé.
6. Si une donnée manque, dis-le clairement. Ne fabrique aucun chiffre.`;
    const rateTone = zoneRate >= 78 ? "good" : zoneRate >= 50 ? "warn" : "bad";
    setAiInitialPrompt(prompt);
    setAiInitialCard({
      kind: "zone",
      zoneName: zone.name,
      country: zone.country,
      team: zone.team,
      periodLabel: periodLabel(period),
      question:
        "Analyse les refus et trouvons une solution. Enquête sur les zones à forte densité, les causes techniques et les approches de solution.",
      facts: [
        { label: "Colis", value: zone.flow.toLocaleString("fr-FR"), tone: "neutral" },
        { label: "Livrés", value: zone.delivered.toLocaleString("fr-FR"), tone: "good" },
        { label: "Échecs terrain", value: zone.failed.toLocaleString("fr-FR"), tone: "bad" },
        { label: "Annulées closing", value: zone.cancelled.toLocaleString("fr-FR"), tone: zone.cancelled > 0 ? "warn" : "neutral" },
        { label: "Taux", value: `${zoneRate} %`, tone: rateTone },
        { label: "Cash", value: `${zone.cash.toLocaleString("fr-FR")} XOF`, tone: "neutral" },
      ],
      motif: zone.topReason || "non renseigné",
      cause: zone.cause,
      action: zone.action,
      gpsOrders: zone.gpsOrders,
      gpsCoverage: zone.gpsCoverage,
      anomalies: zone.anomalies,
      hotspots: zone.hotspots,
    });
    setPage("ai_assistant");
  };

  return (
    <div className="min-h-screen bg-surface md:flex">
      <PwaInstallPrompt />
      <Sidebar
        active={page}
        userEmail={userEmail}
        collapsed={sidebarCollapsed}
        onToggleCollapse={setSidebarCollapsed}
        onLogout={onLogout}
        onNavigate={setPage}
        pendingOrdersCount={totalPendingOrders}
      />

      {/* Mobile Top Bar */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-surface-border bg-surface/95 px-4 py-2.5 backdrop-blur-md md:hidden">
        <div className="flex items-center gap-2">
          <WariTrackLogo
            size="sm"
            variant="full"
            subtitle={activeTeam ? activeTeam.name : "Cockpit"}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <NotificationBell
            workspaceId={workspaceId}
            onNotificationClick={(notif) => {
              const t = `${notif.title} ${notif.body}`.toLowerCase();
              if (t.includes("stock") || (notif as any).type === "stock_alert") {
                setPage("comptabilite");
              } else if (notif.title.startsWith("🤖") || t.includes("rappel ia") || t.includes("vigie ia")) {
                setPage("ai_assistant");
              } else if (t.includes("caisse") || t.includes("versement")) {
                setPage("caisse");
              } else if (t.includes("rémunération") || t.includes("prime") || t.includes("paie")) {
                setPage("remuneration");
              } else if (notif.orderId || t.includes("commande") || t.includes("colis") || t.includes("rappel") || t.includes("doublon") || t.includes("closeuse")) {
                setPage("orders");
              } else if (t.includes("connexion")) {
                setPage("users");
              }
            }}
          />
        </div>
      </div>

      <main className={`min-w-0 flex-1 ${page === "zone_intelligence" ? "flex h-[calc(100vh-124px)] flex-col overflow-hidden p-0 md:h-screen" : "px-4 py-5 pb-24 md:px-6 md:py-4 md:pb-8"}`}>
        {page !== "zone_intelligence" && (
        <ControlTower
          workspaceId={workspaceId}
          alerts={controlTowerAlerts}
          counts={controlTowerCounts}
          onNavigate={(nextPage) => setPage(nextPage)}
        />
        )}
        {page !== "zone_intelligence" && (pushPermission === "default" || pushPermission === "denied") && (
          <div className="mb-3">
            <PushPermissionPrompt permission={pushPermission} onRequest={requestPushPermission} />
          </div>
        )}
        {/* Global Top Header Bar : Équilibré et structuré, recherche en haut avant raccourcis */}
        <header
          className={`border-b border-surface-border ${
            page === "zone_intelligence"
              ? "mb-3 mx-4 pt-4 pb-3 md:mx-6"
              : page === "ai_assistant"
                ? "mb-2 pb-2.5"
                : "mb-4 pb-3.5 space-y-3"
          }`}
        >
          {/* Ligne 1 : Titre de la page à gauche, Recherche, Utilitaires et Thème à droite */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-lg font-bold leading-tight tracking-tight text-slate-900 dark:text-slate-100 md:text-xl">
                {headerMeta.title}
              </h1>
              <p className="mt-0.5 hidden text-xs text-slate-500 dark:text-slate-400 line-clamp-1 md:block">
                {headerMeta.subtitle}
              </p>
            </div>

            {/* Utilitaires rapides alignés à droite : Recherche en haut uniquement sur Analyste Direction */}
            <div className="flex items-center gap-2 shrink-0">
              {/* Global Search / Command Palette Trigger - UNIQUEMENT EN HAUT SUR LA PAGE ANALYSTE */}
              {page === "ai_assistant" && (
                <CommandPalette
                  orders={allOrders}
                  teams={teams}
                  activeTeamId={activeTeamId}
                  onNavigate={setPage}
                  onSelectTeam={setTeamId}
                  onInspectOrder={(order) => setReceiptOrder(order)}
                  isOpenExternal={commandPaletteOpen}
                  onOpenExternal={() => setCommandPaletteOpen(true)}
                  onCloseExternal={() => setCommandPaletteOpen(false)}
                  onOpenShortcuts={() => setShowShortcutsModal(true)}
                />
              )}

              {/* Période d'analyse : visible sur Zone Intelligence et Analyse Direction */}
              {(page === "zone_intelligence" || page === "ai_assistant") && (
                <div className="flex items-center">
                  <PeriodSelector period={period} onChange={setPeriod} />
                </div>
              )}

              {/* Bouton d'aide Raccourcis Clavier */}
              {page !== "zone_intelligence" && (
              <button
                type="button"
                onClick={() => setShowShortcutsModal(true)}
                title="Raccourcis clavier (? ou ⌘/)"
                className="hidden md:inline-flex h-9 items-center gap-1.5 rounded-xl border border-surface-border bg-surface-raised px-2.5 text-xs text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100 cursor-pointer"
              >
                <Keyboard className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden xl:inline">Raccourcis</span>
                <kbd className="rounded border border-surface-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  ?
                </kbd>
              </button>
              )}

              {/* Notification Bell (Desktop uniquement car présent dans Mobile Top Bar) */}
              <div className="hidden md:flex items-center">
                <NotificationBell
                  workspaceId={workspaceId}
                  onNotificationClick={(notif) => {
                    const t = `${notif.title} ${notif.body}`.toLowerCase();
                    if (t.includes("stock") || (notif as any).type === "stock_alert") {
                      setPage("comptabilite");
                    } else if (notif.title.startsWith("🤖") || t.includes("rappel ia") || t.includes("vigie ia")) {
                      setPage("ai_assistant");
                    } else if (t.includes("caisse") || t.includes("versement")) {
                      setPage("caisse");
                    } else if (t.includes("rémunération") || t.includes("prime") || t.includes("paie")) {
                      setPage("remuneration");
                    } else if (
                      notif.orderId ||
                      t.includes("commande") ||
                      t.includes("colis") ||
                      t.includes("rappel") ||
                      t.includes("doublon") ||
                      t.includes("closeuse")
                    ) {
                      setPage("orders");
                    } else if (t.includes("connexion")) {
                      setPage("users");
                    }
                  }}
                />
              </div>
            </div>
          </div>

          {/* Ligne 2 : Filtres opérationnels & Recherche (remise à sa place normale à droite sur toutes les autres pages) */}
          {page !== "ai_assistant" && page !== "zone_intelligence" && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {teams.length > 0 && page !== "teams" && (
                  <MarketSelector
                    teams={teams}
                    activeTeamId={activeTeamId}
                    onSelectTeam={setTeamId}
                    onAddMarket={() => setShowAddMarket(true)}
                  />
                )}

                {showPeriodFilter && <PeriodSelector period={period} onChange={setPeriod} />}
              </div>

              {/* Global Search / Command Palette Trigger - à sa place normale à droite sur toutes les autres pages */}
              <div className="flex items-center">
                <CommandPalette
                  orders={allOrders}
                  teams={teams}
                  activeTeamId={activeTeamId}
                  onNavigate={setPage}
                  onSelectTeam={setTeamId}
                  onInspectOrder={(order) => setReceiptOrder(order)}
                  isOpenExternal={commandPaletteOpen}
                  onOpenExternal={() => setCommandPaletteOpen(true)}
                  onCloseExternal={() => setCommandPaletteOpen(false)}
                  onOpenShortcuts={() => setShowShortcutsModal(true)}
                />
              </div>
            </div>
          )}
        </header>

        {/* WIZARD ONBOARDING OBLIGATOIRE TANT QU'AUCUNE ÉQUIPE N'EST CRÉÉE (PAS DE SKIP VERS UN COCKPIT VIDE) */}
        {teams.length === 0 && !teamsLoading && (
          <WariTrackOnboardingWizard
            workspaceId={workspaceId}
            adminEmail={userEmail}
            onCompleted={(newTeamId) => {
              setTeamId(newTeamId);
            }}
          />
        )}

        {/* CONTENU PRINCIPAL DE L'ONGLET AVEC PROTECTION ANTI-CRASH ISOLÉE */}
        <div className={page === "zone_intelligence" ? "flex-1 min-h-0" : ""}>
        <TabErrorBoundary key={page} tabName={page}>
          {page === "ai_assistant" ? (
            <AiAssistant
              workspaceId={workspaceId}
              team={activeTeam}
              allTeams={teams}
              activeTeamId={teamId}
              onSelectTeam={setTeamId}
              onAddMarket={() => setShowAddMarket(true)}
              orders={orders}
              closeuses={closeuses}
              livreurs={livreurs}
              codInsights={codInsights}
              onNavigate={setPage}
              initialPrompt={aiInitialPrompt}
              initialCard={aiInitialCard}
              onClearInitialPrompt={() => {
                setAiInitialPrompt(null);
                setAiInitialCard(null);
              }}
            />
          ) : page === "comptabilite" ? (
            <ComptabiliteStock
              workspaceId={workspaceId}
              teams={teams}
              activeTeamId={teamId}
              onSelectTeam={setTeamId}
              orders={orders}
              allOrders={allOrders}
              period={period}
            />
          ) : page === "zone_intelligence" ? (
            <ZoneIntelligence
              workspaceId={workspaceId}
              teams={teams}
              orders={orders}
              closeuses={closeuses}
              livreurs={livreurs}
              onInvestigate={handleZoneInvestigation}
            />
          ) : page === "performance" ? (
            <PerformanceEmployes team={activeTeam} closeuses={closeuses} livreurs={livreurs} orders={allOrders} />
          ) : page === "users" ? (
            <Utilisateurs
              workspaceId={workspaceId}
              team={activeTeam}
              teams={teams}
              closeuses={closeuses}
              livreurs={livreurs}
            />
          ) : page === "orders" ? (
            <Commandes
              workspaceId={workspaceId}
              team={activeTeam}
              orders={allOrders}
              closeuses={closeuses}
              livreurs={livreurs}
              initialFilter={ordersInitialFilter}
              onConsumeInitialFilter={() => setOrdersInitialFilter(null)}
            />
          ) : page === "teams" ? (
            <EquipesSheets workspaceId={workspaceId} teams={teams} />
          ) : page === "caisse" ? (
            <CaisseLivreurs
              workspaceId={workspaceId}
              team={activeTeam}
              livreurs={livreurs}
              orders={orders}
              onNavigateToRemuneration={() => setPage("remuneration")}
            />
          ) : page === "remuneration" ? (
            <Remuneration
              team={activeTeam}
              closeuses={closeuses}
              livreurs={livreurs}
              orders={orders}
              onOpenCaisse={() => setPage("caisse")}
            />
          ) : page === "health" ? (
            <SanteSysteme
              workspaceId={workspaceId}
              orders={allOrders}
              closeuses={closeuses}
              livreurs={livreurs}
              teams={teams}
            />
          ) : page === "settings" ? (
            <Parametres workspaceId={workspaceId} team={activeTeam} teams={teams} orders={allOrders} teamsLoading={teamsLoading} />
          ) : (
            <div className="space-y-4">
              {/* 1. Primary Live Shopify-Style Analytics Deck */}
              <LiveShopifyAnalytics
                dailyStats={dailyStatsInPeriod}
                orders={orders}
                allOrders={allOrders}
                currency={currency}
                periodLabel={periodLabel(period)}
                period={period}
                displayTotals={displayTotals}
                tauxConfirmation={stats.tauxConfirmation}
                tauxLivraisonReelle={stats.tauxLivraisonReelle}
                onNavigateToOrders={(filter) => navigateToOrdersWithFilter(filter)}
                onNavigateToAi={(prompt) => {
                  if (prompt) {
                    setAiInitialPrompt(prompt);
                    setAiInitialCard(null);
                  }
                  setPage("ai_assistant");
                }}
              />

              {/* 2. Operational Companion Grid (immediately visible alongside the chart) */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-2xl border border-surface-border bg-surface-raised p-4 lg:col-span-1">
                  <div className="mb-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Statuts des Commandes
                    </h3>
                  </div>
                  <StatusDonut counts={stats.statusCounts} />
                </div>

                <div className="lg:col-span-1">
                  <LivraisonsParLivreur orders={orders} livreurs={livreurs} />
                </div>

                <div className="lg:col-span-1">
                  <FluxTempsReel orders={orders} />
                </div>
              </div>

              {/* 3. Complementary Non-Redundant Indicators (Rejetées, Terrain & Panier Moyen) */}
              <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
                <StatCard
                  label="Commandes Rejetées"
                  value={String(displayTotals.rejetees)}
                  subtitle="Refus client & annulations"
                  icon={<Ban className="h-4 w-4" />}
                  accent="orange"
                  onClick={() => navigateToOrdersWithFilter("rejete")}
                />
                <StatCard
                  label="En Cours de Livraison"
                  value={String(activeBacklog.enCoursTotal)}
                  subtitle={
                    activeBacklog.enCoursOlder > 0
                      ? `Dont ${activeBacklog.enCoursOlder} des jours préc. à classer`
                      : "Colis sortis sur le terrain"
                  }
                  icon={<Truck className="h-4 w-4" />}
                  accent="blue"
                  onClick={() => navigateToOrdersWithFilter("a_livrer")}
                />
                <StatCard
                  label="Programmées & Relances"
                  value={String(activeBacklog.programmeTotal)}
                  subtitle={
                    activeBacklog.programmeOlder > 0
                      ? `Dont ${activeBacklog.programmeOlder} des jours préc. à traiter`
                      : "Rendez-vous calés avec créneau"
                  }
                  icon={<CalendarClock className="h-4 w-4" />}
                  accent="purple"
                  onClick={() => navigateToOrdersWithFilter("programme")}
                />
                <StatCard
                  label="Panier Moyen Encaissé"
                  value={
                    displayTotals.livraisons > 0
                      ? `${Math.round(displayTotals.ca / displayTotals.livraisons).toLocaleString("fr-FR")} ${currency}`
                      : `0 ${currency}`
                  }
                  subtitle="Moyenne nette par colis livré"
                  icon={<Receipt className="h-4 w-4" />}
                  accent="green"
                />
              </div>

              {loading && <p className="text-center text-xs text-slate-500">Mise à jour en direct…</p>}
            </div>
          )}
        </TabErrorBoundary>
        </div>
      </main>

      <MobileNav
        active={page}
        onNavigate={setPage}
        pendingOrdersCount={totalPendingOrders}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      />

      {/* Indicateur visuel flottant du mode séquence (style Linear/Raycast HUD) */}
      <SequenceIndicator pendingSequence={pendingSequence} />

      {/* Modale d'aide complète des raccourcis clavier (?) */}
      <KeyboardShortcutsModal
        isOpen={showShortcutsModal}
        onClose={() => setShowShortcutsModal(false)}
        onNavigate={setPage}
      />

      {receiptOrder && (
        <OrderReceipt3DModal
          order={receiptOrder}
          team={activeTeam}
          closeuses={closeuses}
          livreurs={livreurs}
          onClose={() => setReceiptOrder(null)}
        />
      )}

      {/* Modal Notes de version & Nouveautés v3.2 (popup automatique sur fond flouté) */}
      <WhatsNewModal
        isOpen={showWhatsNew}
        onClose={handleAcknowledgeWhatsNew}
      />

      {showAddMarket && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
          onClick={() => setShowAddMarket(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md">
            <CreateTeamForm
              workspaceId={workspaceId}
              onCreated={(newTeamId) => {
                setTeamId(newTeamId);
                setShowAddMarket(false);
              }}
              onCancel={() => setShowAddMarket(false)}
            />
          </div>
        </div>
      )}

      {/* Popup automatique d'approbation des connexions boutiques en attente (Logo, Boutique, Équipe) */}
      <PendingStoreConnectionModal
        workspaceId={workspaceId}
        teams={teams}
      />

      <PushToast
        customLogoUrl={brandLogoUrl}
        fallbackIcon="/icons/waritrack-3d-192.png"
        onOpenOrder={() => setPage("orders")}
      />
    </div>
  );
}
