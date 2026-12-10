import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  MapPin,
  MessageSquare,
  MessageSquareText,
  Phone,
  RefreshCw,
  Truck,
  X,
} from "lucide-react";
import {
  AutoResizeTextarea,
  buildTelLink,
  buildWhatsAppLink,
  cleanAddressLandmark,
  cleanClientName,
  cleanCustomerNote,
  cleanOrderNumber,
  CLOSEUSE_STATUS_LABELS,
  ConfirmDialog,
  formatCurrency,
  formatOrderProductDisplay,
  stripGpsInfo,
  type AppUser,
  type CloseuseStatus,
  type CloseuseUpdateExtras,
  type Order,
  type Team,
} from "@ecomcod/shared";
import CallBar from "./CallBar";

interface OrderCardProps {
  order: Order;
  team?: Team | null;
  livreurs: AppUser[];
  activeDeliveriesByLivreur?: Record<string, number>;
  onCall: () => void;
  onEndCall: () => void;
  onChangeStatus: (status: CloseuseStatus, extras?: CloseuseUpdateExtras) => void;
  onAssignLivreur: (livreurId: string, instructions?: string | null) => void;
}

const STATUS_BADGE_CLASS: Record<CloseuseStatus, string> = {
  nouveau: "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400",
  programme: "bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400",
  en_cours: "bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400",
  livre: "bg-green-50 dark:bg-green-950/40 text-green-600 dark:text-green-400",
  rejete: "bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400",
  injoignable: "bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400",
  indisponible: "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300",
};

const ACTIONS_BY_STATUS: Partial<
  Record<
    CloseuseStatus,
    {
      label: string;
      shortLabel?: string;
      target: CloseuseStatus;
      style: string;
    }[]
  >
> = {
  nouveau: [
    { label: "Confirmer", target: "en_cours", style: "bg-green-600 text-white hover:bg-green-700" },
    { label: "Programmer", target: "programme", style: "bg-amber-500 text-white hover:bg-amber-600" },
    { label: "Rejeter", target: "rejete", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
    { label: "Injoignable", target: "injoignable", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
  ],
  programme: [
    { label: "Confirmer", target: "en_cours", style: "bg-green-600 text-white hover:bg-green-700" },
    { label: "Rejeter", target: "rejete", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
    { label: "Injoignable", target: "injoignable", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
  ],
  en_cours: [
    { label: "Rejeter", target: "rejete", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
    { label: "Injoignable", target: "injoignable", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
  ],
  injoignable: [
    { label: "Rappeler (reprogrammer)", shortLabel: "Rappeler", target: "programme", style: "bg-amber-500 text-white hover:bg-amber-600" },
    { label: "Confirmer", target: "en_cours", style: "bg-green-600 text-white hover:bg-green-700" },
    { label: "Rejeter", target: "rejete", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
  ],
  indisponible: [
    { label: "Rappeler (reprogrammer)", shortLabel: "Rappeler", target: "programme", style: "bg-amber-500 text-white hover:bg-amber-600" },
    { label: "Confirmer", target: "en_cours", style: "bg-green-600 text-white hover:bg-green-700" },
    { label: "Rejeter", target: "rejete", style: "border border-red-100 bg-red-50 text-red-600 dark:border-red-900/40 dark:bg-red-950/40 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60" },
  ],
};

const REJECTION_REASONS = [
  "Client a annulé / changé d'avis",
  "Prix ou frais jugés trop élevés",
  "Numéro erroné / Faux client",
  "Doublon de commande",
  "Hors zone de livraison",
  "Autre motif (préciser)",
];

const RESCHEDULE_REASONS = [
  "Client en déplacement",
  "Attente de paie / budget",
  "Demande rappel en fin de journée",
  "Doit confirmer avec un proche",
];

function useNativeDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      if (!el.open) {
        try {
          el.showModal();
        } catch {
          // Ignore si non supporté
        }
      }
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  const isOutside = (e: React.PointerEvent<HTMLDialogElement>, el: HTMLDialogElement) => {
    const r = el.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  return {
    ref,
    dialogProps: {
      ...({ closedby: "any" } as Record<string, unknown>),
      onCancel: (e: React.SyntheticEvent<HTMLDialogElement>) => {
        e.preventDefault();
        onClose();
      },
      onPointerDown: (e: React.PointerEvent<HTMLDialogElement>) => {
        const el = ref.current;
        if (!el) return;
        if (!("closedBy" in HTMLDialogElement.prototype)) {
          pressedOutsideRef.current = isOutside(e, el);
        }
      },
      onPointerUp: (e: React.PointerEvent<HTMLDialogElement>) => {
        const el = ref.current;
        if (!el) return;
        if (!("closedBy" in HTMLDialogElement.prototype) && pressedOutsideRef.current && isOutside(e, el)) {
          pressedOutsideRef.current = false;
          onClose();
        } else {
          pressedOutsideRef.current = false;
        }
      },
    },
  };
}

export default function OrderCard({
  order,
  team,
  livreurs,
  activeDeliveriesByLivreur = {},
  onCall,
  onEndCall,
  onChangeStatus,
  onAssignLivreur,
}: OrderCardProps) {
  const currency = team?.currency || "XOF";
  const displayName = cleanClientName(order.clientName);
  const cleanNum = cleanOrderNumber(order.orderNumber);
  const orderCode = cleanNum ? `#${cleanNum}` : `#${order.id.slice(-6).toUpperCase()}`;
  const formattedAmount = formatCurrency(order.amount, currency);
  const displayProduct = formatOrderProductDisplay(order.product, order.quantity);

  const cityClean = stripGpsInfo(order.city);
  const clientNoteClean = cleanCustomerNote(order.notes);
  const noteClean = cleanAddressLandmark(order.addressNote, {
    city: cityClean,
    clientNote: clientNoteClean,
  });
  const distinctAddressNote =
    noteClean && noteClean.toLowerCase() !== cityClean.toLowerCase() ? noteClean : "";

  const actions = ACTIONS_BY_STATUS[order.statutCloseuse] ?? [];
  const [localCallActive, setLocalCallActive] = useState(false);
  const isCallActive = localCallActive || Boolean(order.callInProgress?.active);

  const handleStartCall = () => {
    setLocalCallActive(true);
    onCall();
  };

  const handleEndCall = () => {
    setLocalCallActive(false);
    onEndCall();
  };

  const activeLivreurs = useMemo(
    () =>
      livreurs
        .filter((l) => l.status === "active")
        .sort((a, b) => {
          const loadA = activeDeliveriesByLivreur[a.id] || 0;
          const loadB = activeDeliveriesByLivreur[b.id] || 0;
          return loadA - loadB;
        }),
    [livreurs, activeDeliveriesByLivreur]
  );
  const assignedLivreur = useMemo(
    () => (order.livreurId ? livreurs.find((l) => l.id === order.livreurId) : undefined),
    [livreurs, order.livreurId]
  );

  // Dialog states
  const [livreurDialogMode, setLivreurDialogMode] = useState<"confirm" | "reassign" | null>(null);
  const [modalLivreurId, setModalLivreurId] = useState("");
  const [instructionsLivreur, setInstructionsLivreur] = useState(order.instructionsLivreur || order.fieldNote || "");
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [customDateTime, setCustomDateTime] = useState("");
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [scheduleNote, setScheduleNote] = useState("");

  const [pendingFinalStatus, setPendingFinalStatus] = useState<"rejete" | "injoignable" | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionNote, setRejectionNote] = useState("");
  const [rejectionError, setRejectionError] = useState("");
  const [injoignableNote, setInjoignableNote] = useState("");

  const livreurDialog = useNativeDialog(livreurDialogMode !== null, () => {
    setLivreurDialogMode(null);
    setModalLivreurId("");
  });

  const scheduleDialog = useNativeDialog(showScheduleModal, () => {
    setShowScheduleModal(false);
  });

  const rejectDialog = useNativeDialog(pendingFinalStatus === "rejete", () => {
    setPendingFinalStatus(null);
    setRejectionReason("");
    setRejectionNote("");
    setRejectionError("");
  });

  const openLivreurPicker = (mode: "confirm" | "reassign") => {
    const initial =
      mode === "reassign" && order.livreurId && activeLivreurs.some((l) => l.id === order.livreurId)
        ? order.livreurId
        : activeLivreurs.length === 1
        ? activeLivreurs[0].id
        : "";
    setModalLivreurId(initial);
    setInstructionsLivreur(order.instructionsLivreur || order.fieldNote || "");
    setLivreurDialogMode(mode);
  };

  const commitLivreurPicker = () => {
    if (!modalLivreurId) return;
    const cleanInstructions = instructionsLivreur.trim();
    if (livreurDialogMode === "confirm") {
      onChangeStatus("en_cours", {
        livreurId: modalLivreurId,
        instructionsLivreur: cleanInstructions || null,
        fieldNote: cleanInstructions || undefined,
      });
    } else if (livreurDialogMode === "reassign") {
      onAssignLivreur(modalLivreurId, cleanInstructions || null);
    }
    setLivreurDialogMode(null);
    setModalLivreurId("");
  };

  const commitSchedule = (reminderAt: number) => {
    onChangeStatus("programme", {
      reminderAt,
      rescheduleReason: rescheduleReason || null,
      fieldNote: scheduleNote.trim() || null,
    });
    setShowScheduleModal(false);
    setRescheduleReason("");
    setScheduleNote("");
    setCustomDateTime("");
  };

  const handleCustomSchedule = () => {
    if (!customDateTime) return;
    const timestamp = new Date(customDateTime).getTime();
    if (!Number.isNaN(timestamp)) {
      commitSchedule(timestamp);
    }
  };

  const whatsAppMessage =
    order.statutCloseuse === "injoignable"
      ? `Bonjour ${displayName}, nous avons essayé de vous joindre par téléphone concernant votre commande ${orderCode} (${displayProduct} — ${formattedAmount}). À quelle heure pouvons-nous vous livrer ?`
      : order.statutCloseuse === "programme"
      ? `Bonjour ${displayName}, comme convenu nous revenons vers vous pour votre livraison ${orderCode} (${displayProduct} — ${formattedAmount}). Êtes-vous disponible pour recevoir le livreur ?`
      : order.isDuplicatePhone
      ? `Bonjour ${displayName}, nous avons bien reçu votre commande (${displayProduct} — ${formattedAmount}). Votre numéro apparaissant deux fois, souhaitez-vous recevoir 1 seul ou 2 articles ?`
      : `Bonjour ${displayName}, je vous contacte pour confirmer votre commande ${orderCode} (${displayProduct}) d'un montant de ${formattedAmount} payable en espèces à la livraison.`;

  const actionsGridClass =
    actions.length >= 4 ? "grid-cols-4" : actions.length === 3 ? "grid-cols-3" : "grid-cols-2";

  return (
    <article
      id={`order-${order.id}`}
      className={`rounded-2xl border transition-all ${
        isCallActive
          ? "border-slate-300 dark:border-slate-600 ring-1 ring-slate-200 dark:ring-slate-700 bg-white dark:bg-slate-800 shadow-md"
          : "border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm"
      } p-3`}
    >
      {isCallActive && <CallBar onEndCall={handleEndCall} />}

      {team && order.teamId && order.teamId !== team.id && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-300">
            🤝 Prêt d'équipe{order.teamName ? ` · ${order.teamName}` : ""}
          </span>
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_BADGE_CLASS[order.statutCloseuse]}`}>
          {CLOSEUSE_STATUS_LABELS[order.statutCloseuse]}
        </span>

        {order.statutLivreur === "en_route" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 dark:bg-sky-950/40 px-2.5 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
            <Truck className="h-3 w-3" />
            En tournée
          </span>
        )}
        {order.statutLivreur === "livre" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-green-50 dark:bg-green-950/40 px-2.5 py-0.5 text-[11px] font-medium text-green-600 dark:text-green-400">
            <Check className="h-3 w-3" />
            Livrée
          </span>
        )}
        {order.statutLivreur === "injoignable" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 dark:bg-red-950/40 px-2.5 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400">
            <AlertTriangle className="h-3 w-3" />
            Échec terrain livreur
          </span>
        )}
        {order.statutLivreur === "recu" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-700 px-2.5 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-300">
            Assignée au livreur
          </span>
        )}
      </div>

      {order.isDuplicatePhone && (
        <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <p>
            <strong>Doublon détecté ({(order.previousOrdersCount ?? 1) + 1}x) :</strong> vérifiez avec le client s'il souhaite 1 ou 2 colis.
          </p>
        </div>
      )}

      {/* Client + Actions circulaires compactes WhatsApp & Téléphone */}
      <div className="mb-2 flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-light text-xs font-semibold text-brand">
          {displayName.slice(0, 2).toUpperCase()}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{displayName}</p>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            {displayProduct}
          </p>
        </div>

        <a
          href={buildWhatsAppLink(order.clientPhoneFormatted, whatsAppMessage)}
          onClick={handleStartCall}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#25D366] shadow-xs transition-transform hover:scale-105"
          aria-label={`Contacter ${displayName} sur WhatsApp`}
        >
          <svg
            viewBox="0 0 32 32"
            className="h-6 w-6"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              fill="#FFFFFF"
              fillRule="evenodd"
              clipRule="evenodd"
              d="M16.004 3.2C8.944 3.2 3.2 8.94 3.2 15.996c0 2.256.59 4.458 1.71 6.398L3.09 29l6.774-1.776a12.74 12.74 0 0 0 6.136 1.564h.004c7.056 0 12.8-5.74 12.8-12.796 0-3.418-1.332-6.632-3.75-9.048A12.716 12.716 0 0 0 16.004 3.2Zm0 23.428h-.004a10.61 10.61 0 0 1-5.41-1.482l-.388-.23-4.02 1.054 1.074-3.918-.252-.402a10.585 10.585 0 0 1-1.63-5.654c0-5.862 4.772-10.632 10.636-10.632 2.84 0 5.51 1.106 7.516 3.116a10.562 10.562 0 0 1 3.112 7.52c0 5.862-4.772 10.628-10.624 10.628Zm5.832-7.96c-.32-.16-1.89-.934-2.184-1.04-.292-.108-.506-.16-.718.16-.214.32-.826 1.04-1.012 1.254-.186.214-.374.24-.694.08-.32-.16-1.35-.498-2.572-1.586-.95-.848-1.592-1.896-1.78-2.216-.186-.32-.02-.494.14-.652.144-.144.32-.374.48-.56.16-.186.212-.32.32-.534.106-.214.054-.4-.026-.56-.08-.16-.72-1.734-.986-2.374-.26-.624-.524-.54-.72-.55-.186-.01-.4-.012-.612-.012-.214 0-.56.08-.852.4-.294.32-1.12 1.094-1.12 2.668s1.146 3.096 1.306 3.31c.16.214 2.256 3.446 5.466 4.832.764.33 1.36.526 1.824.674.766.244 1.464.21 2.016.128.616-.092 1.89-.774 2.158-1.52.266-.748.266-1.388.186-1.522-.08-.132-.292-.212-.612-.372Z"
            />
          </svg>
        </a>

        <a
          href={buildTelLink(order.clientPhoneFormatted)}
          onClick={handleStartCall}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-light text-brand hover:opacity-90 transition-opacity"
          aria-label={`Appeler ${displayName}`}
        >
          <Phone className="h-4 w-4" />
        </a>
      </div>

      {/* Bloc métadonnées compact */}
      <div className="mb-2 space-y-1 rounded-xl bg-slate-50 dark:bg-slate-700/50 p-2.5 text-[11px] text-slate-600 dark:text-slate-300">
        <div className="flex items-center justify-between gap-2">
          <span>
            Commande <strong className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">{orderCode}</strong>
          </span>
          {order.clientPhoneFormatted && (
            <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {order.clientPhoneFormatted}
            </span>
          )}
        </div>

        {(cityClean || distinctAddressNote) && (
          <p className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-400" />
            <span className="font-semibold text-slate-800 dark:text-slate-100">{cityClean || distinctAddressNote}</span>
            {cityClean && distinctAddressNote && (
              <span className="truncate text-slate-500 dark:text-slate-400">— {distinctAddressNote}</span>
            )}
          </p>
        )}


        {clientNoteClean && (
          <div className="rounded-lg bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 p-2 text-[11px] text-amber-900 dark:text-amber-200">
            <span className="font-bold">Note de commande client :</span> « {clientNoteClean} »
          </div>
        )}

        {order.reminderAt && (
          <p className="flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>
              Rappel prévu :{" "}
              {new Date(order.reminderAt).toLocaleString("fr-FR", {
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </p>
        )}
      </div>

      {/* Notes / motifs terrain enregistrés */}
      {(order.rejectionReason || order.fieldNote || order.rescheduleReason || order.deliveryFailureReason || order.deliveryFieldNote) && (
        <div className="mb-2 rounded-xl border border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
          {(order.rejectionReason || order.rescheduleReason || order.deliveryFailureReason) && (
            <p className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
              <MessageSquareText className="h-3 w-3 shrink-0 text-slate-400" />
              <span>{order.deliveryFailureReason || order.rejectionReason || order.rescheduleReason}</span>
            </p>
          )}
          {(order.fieldNote || order.deliveryFieldNote) && (
            <p className="pl-4.5 text-slate-500 dark:text-slate-400 italic">
              « {order.deliveryFieldNote || order.fieldNote} »
            </p>
          )}
        </div>
      )}

      {/* Prix net en tabular-nums avec prise en compte immédiate code promo */}
      <div className="mb-2 flex items-baseline justify-between">
        <div>
          <div className="flex items-baseline gap-2">
            <p className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
              {formattedAmount}
            </p>
            {order.originalAmount && order.originalAmount > order.amount && (
              <span className="text-xs line-through text-slate-400 tabular-nums">
                {formatCurrency(order.originalAmount, currency)}
              </span>
            )}
          </div>
          {order.promoCode && (
            <p className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
              🏷️ Code promo {order.promoCode} {order.discountAmount ? `(-${formatCurrency(order.discountAmount, currency)})` : "appliqué"}
            </p>
          )}
        </div>
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Cash à la livraison
        </span>
      </div>

      {/* Bloc livreur assigné / réassignation compact */}
      {order.statutCloseuse === "en_cours" && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-700/50 px-2.5 py-1.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Truck className={`h-3.5 w-3.5 shrink-0 ${order.livreurId ? "text-sky-600 dark:text-sky-400" : "text-amber-600 dark:text-amber-400"}`} />
            <div className="min-w-0">
              {order.livreurId ? (
                <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                  {assignedLivreur ? assignedLivreur.name : "Livreur archivé"}
                  {assignedLivreur && assignedLivreur.status !== "active" && (
                    <span className="ml-1.5 text-[11px] font-normal text-amber-600 dark:text-amber-400">
                      (désactivé)
                    </span>
                  )}
                </p>
              ) : (
                <p className="font-semibold text-amber-700 dark:text-amber-300">
                  Aucun livreur assigné
                </p>
              )}
            </div>
          </div>

          {order.statutLivreur !== "livre" && (
            <button
              type="button"
              onClick={() => openLivreurPicker("reassign")}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              <RefreshCw className="h-3 w-3" />
              <span>{order.livreurId ? "Réassigner" : "Assigner"}</span>
            </button>
          )}
        </div>
      )}

      {/* Boutons d'action alignés sur 1 seule ligne */}
      {actions.length > 0 && (
        <div className={`grid ${actionsGridClass} gap-1.5`}>
          {actions.map((action) => (
            <button
              key={action.target}
              type="button"
              title={action.label}
              onClick={() => {
                if (action.target === "en_cours") {
                  openLivreurPicker("confirm");
                } else if (action.target === "programme") {
                  setShowScheduleModal(true);
                } else if (action.target === "rejete" || action.target === "injoignable") {
                  setPendingFinalStatus(action.target);
                } else {
                  onChangeStatus(action.target);
                }
              }}
              className={`min-h-[44px] rounded-xl px-2 py-2 text-[11px] sm:text-xs font-bold truncate transition-colors active:scale-98 cursor-pointer flex items-center justify-center ${action.style}`}
            >
              {action.shortLabel || action.label}
            </button>
          ))}
        </div>
      )}

      {/* Dialog natif 1 : Choix obligatoire / Réassignation du livreur */}
      <dialog
        ref={livreurDialog.ref}
        {...livreurDialog.dialogProps}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 text-slate-900 dark:text-slate-100 shadow-2xl open:block"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">
              {livreurDialogMode === "confirm" ? "Confirmer & assigner un livreur" : "Réassigner la livraison"}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {displayName} · {cityClean || "Adresse client"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLivreurDialogMode(null)}
            aria-label="Fermer"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-600 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-2 max-h-64 overflow-y-auto pr-0.5">
          {activeLivreurs.length === 0 ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
              Aucun livreur actif dans cette équipe. Demandez à votre responsable d'activer un livreur avant de confirmer.
            </div>
          ) : (
            activeLivreurs.map((livreur) => {
              const selected = modalLivreurId === livreur.id;
              const load = activeDeliveriesByLivreur[livreur.id] || 0;
              const isSaturated = load >= 15;
              return (
                <button
                  key={livreur.id}
                  type="button"
                  onClick={() => setModalLivreurId(livreur.id)}
                  className={`flex min-h-[48px] w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    selected
                      ? "border-brand bg-indigo-50 text-indigo-950 dark:bg-indigo-950/60 dark:text-slate-100"
                      : "border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="truncate text-sm font-semibold">{livreur.name}</p>
                      {isSaturated ? (
                        <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.2 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          ⚠️ Saturé ({load} colis)
                        </span>
                      ) : (
                        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          🟢 Dispo ({load} colis)
                        </span>
                      )}
                      {team && livreur.teamId && livreur.teamId !== team.id && (
                        <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.2 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                          Prêté
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {load} colis en cours{livreur.phone ? ` · ${livreur.phone}` : ""}
                    </p>
                  </div>
                  <div
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      selected ? "border-brand bg-brand text-white" : "border-slate-300 dark:border-slate-500"
                    }`}
                  >
                    {selected && <Check className="h-3 w-3" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Champ d'instructions d'appel directes pour le livreur */}
        <div className="mt-3.5 space-y-2 border-t border-slate-100 dark:border-slate-700/60 pt-3">
          {clientNoteClean && (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-[11px] text-amber-950 dark:text-amber-100 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-900 dark:text-amber-200">
                  📝 Note laissée par le client :
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setInstructionsLivreur((prev) => {
                      const trimmed = prev.trim();
                      if (!trimmed) return clientNoteClean;
                      if (trimmed.includes(clientNoteClean)) return trimmed;
                      return `${trimmed} · ${clientNoteClean}`;
                    });
                  }}
                  className="shrink-0 rounded-md border border-amber-400/70 bg-white dark:bg-amber-900/60 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-100 hover:bg-amber-100 transition-colors"
                >
                  + Reprendre
                </button>
              </div>
              <p className="font-medium leading-snug">« {clientNoteClean} »</p>
            </div>
          )}

          <label className="flex items-center justify-between text-xs font-bold text-slate-800 dark:text-slate-200">
            <span className="flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-brand" />
              <span>Instructions pour le livreur (convenues au téléphone) :</span>
            </span>
            <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">📢 Transmis au livreur</span>
          </label>

          <textarea
            value={instructionsLivreur}
            onChange={(e) => setInstructionsLivreur(e.target.value)}
            placeholder="Ex: Le client est disponible à 14h pile devant la pharmacie. Prévoir la monnaie sur 20.000 F..."
            rows={2}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 p-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-brand focus:outline-none"
          />

          <div className="flex flex-wrap gap-1.5">
            {[
              "💰 Prévoir monnaie",
              "🕒 Heure convenue au tél",
              "📍 Appeler devant repère",
              "🏢 Livrer au bureau",
              "📦 Vérifier colis devant client",
            ].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => {
                  setInstructionsLivreur((prev) => {
                    const trimmed = prev.trim();
                    if (!trimmed) return chip;
                    if (trimmed.includes(chip)) return trimmed;
                    return `${trimmed} · ${chip}`;
                  });
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                + {chip}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={() => setLivreurDialogMode(null)}
            className="min-h-[48px] flex-1 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={!modalLivreurId || activeLivreurs.length === 0}
            onClick={commitLivreurPicker}
            className="min-h-[48px] flex-1 rounded-xl bg-green-600 px-3 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
          >
            {livreurDialogMode === "confirm" ? "Confirmer & envoyer" : "Valider le livreur"}
          </button>
        </div>
      </dialog>

      {/* Dialog natif 2 : Programmer un rappel */}
      <dialog
        ref={scheduleDialog.ref}
        {...scheduleDialog.dialogProps}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 text-slate-900 dark:text-slate-100 shadow-2xl open:block"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-amber-500" />
            <h3 className="text-base font-semibold">Programmer un rappel</h3>
          </div>
          <button
            type="button"
            onClick={() => setShowScheduleModal(false)}
            aria-label="Fermer"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-600 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 space-y-3.5">
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Raison du report (optionnel)</p>
            <div className="flex flex-wrap gap-1.5">
              {RESCHEDULE_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRescheduleReason(rescheduleReason === r ? "" : r)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    rescheduleReason === r
                      ? "border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <AutoResizeTextarea
            label="Note terrain (optionnel)"
            value={scheduleNote}
            onChange={setScheduleNote}
            placeholder="Ex : Rappeler après 17h30 sur son second numéro..."
            maxLength={400}
          />

          <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
            <button
              type="button"
              onClick={() => commitSchedule(Date.now() + 60 * 60 * 1000)}
              className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 px-3 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Dans 1 heure
            </button>
            <button
              type="button"
              onClick={() => commitSchedule(Date.now() + 120 * 60 * 1000)}
              className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 px-3 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Dans 2 heures
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                d.setHours(15, 0, 0, 0);
                if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
                commitSchedule(d.getTime());
              }}
              className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 px-3 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Cet après-midi (15h)
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(10, 0, 0, 0);
                commitSchedule(d.getTime());
              }}
              className="min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 px-3 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Demain matin (10h)
            </button>
          </div>

          <div className="border-t border-slate-100 dark:border-slate-700 pt-3">
            <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Date et heure précise
            </label>
            <input
              type="datetime-local"
              value={customDateTime}
              onChange={(e) => setCustomDateTime(e.target.value)}
              className="min-h-[48px] w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-brand"
            />
            <button
              type="button"
              disabled={!customDateTime}
              onClick={handleCustomSchedule}
              className="mt-2.5 min-h-[48px] w-full rounded-xl bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              Confirmer l'heure personnalisée
            </button>
          </div>
        </div>
      </dialog>

      {/* Dialog natif 3 : Rejet avec raison + note extensible IA */}
      <dialog
        ref={rejectDialog.ref}
        {...rejectDialog.dialogProps}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 text-slate-900 dark:text-slate-100 shadow-2xl open:block"
      >
        <h3 className="text-base font-semibold">Rejeter la commande de {displayName} ?</h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Choisissez le motif exact pour améliorer vos analyses COD :
        </p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {REJECTION_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setRejectionReason(r);
                setRejectionError("");
              }}
              className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                rejectionReason === r
                  ? "border-red-500 bg-red-500/15 text-red-700 dark:text-red-300"
                  : "border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="mt-3.5">
          <AutoResizeTextarea
            label="Précision terrain (alimente l'IA logistique)"
            value={rejectionNote}
            onChange={(val) => {
              setRejectionNote(val);
              if (val.trim()) setRejectionError("");
            }}
            placeholder="Ex : Client trouve les frais de livraison trop chers, ou préfère commander le mois prochain..."
            maxLength={500}
            error={rejectionError}
          />
        </div>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={() => {
              setPendingFinalStatus(null);
              setRejectionReason("");
              setRejectionNote("");
              setRejectionError("");
            }}
            className="min-h-[48px] flex-1 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => {
              if (rejectionReason === "Autre motif (préciser)" && !rejectionNote.trim()) {
                setRejectionError("Merci de préciser le motif dans le champ ci-dessus.");
                return;
              }
              onChangeStatus("rejete", {
                rejectionReason: rejectionReason || "Rejeté à l'appel",
                fieldNote: rejectionNote.trim() || null,
              });
              setPendingFinalStatus(null);
              setRejectionReason("");
              setRejectionNote("");
              setRejectionError("");
            }}
            className="min-h-[48px] flex-1 rounded-xl bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
          >
            Confirmer le rejet
          </button>
        </div>
      </dialog>

      {/* Dialog natif 4 : Injoignable avec note d'appel extensible */}
      <ConfirmDialog
        open={pendingFinalStatus === "injoignable"}
        title={`Marquer ${displayName} injoignable ?`}
        message="La commande sera classée en injoignable tout en restant relançable."
        confirmLabel="Confirmer injoignable"
        danger={false}
        onConfirm={() => {
          onChangeStatus("injoignable", {
            fieldNote: injoignableNote.trim() || null,
          });
          setPendingFinalStatus(null);
          setInjoignableNote("");
        }}
        onCancel={() => {
          setPendingFinalStatus(null);
          setInjoignableNote("");
        }}
      >
        <AutoResizeTextarea
          label="Observation d'appel (optionnel)"
          value={injoignableNote}
          onChange={setInjoignableNote}
          placeholder="Ex : Ne décroche pas après 3 appels, numéro éteint sur Moov/Yas..."
          maxLength={400}
        />
      </ConfirmDialog>
    </article>
  );
}
