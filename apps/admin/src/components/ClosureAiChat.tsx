import { useEffect, useRef, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import { AlertCircle, Bot, Loader2, MessageCircle, Send, Sparkles, User, X } from "lucide-react";
import type { AccountingLedgerEntry } from "../lib/accountingLedger";
import { formatFirebaseError } from "../lib/firebaseErrors";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

function buildEntryContext(entry: AccountingLedgerEntry): string {
  const products = (entry.productSnapshot || []).map((p) => ({
    produit: p.name,
    commandes: p.ordersReceived,
    livres: p.deliveredUnits,
    ca: p.revenue,
    stock_restant: p.stockRemaining,
    pub: p.adSpend,
    marge_nette: p.netProfit,
    campagne: p.campaignName || null,
    statut: p.performanceStatus || null,
  }));

  return JSON.stringify({
    type: "bilan_comptable_cod",
    periode: entry.periodLabel,
    date_debut: new Date(entry.fromTs).toISOString().slice(0, 10),
    date_fin: new Date(entry.toTs).toISOString().slice(0, 10),
    equipe: entry.countryName,
    devise: entry.currency,
    ca_encaisse: entry.revenue,
    commandes_recues: entry.ordersReceived,
    commandes_livrees: entry.ordersDelivered,
    taux_livraison: entry.deliveryRatePercent,
    pubs_meta: entry.adSpendTotal,
    roas: entry.roasReal,
    landed_cost: entry.landedCost,
    commissions: entry.totalCommissions,
    benefice_net: entry.netProfit,
    marge_nette_pct: entry.netMarginPercent,
    produits: products,
    campagnes: entry.metaCampaigns,
  });
}

function sanitize(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/```[\s\S]*?```/g, "")
    .trim();
}

export default function ClosureAiChat({ entry }: { entry: AccountingLedgerEntry }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, busy]);

  const ask = async (question: string) => {
    const clean = question.trim();
    if (!clean || busy) return;
    setError(null);
    setInput("");
    const nextHistory = [...messages, { role: "user" as const, content: clean }];
    setMessages(nextHistory);
    setBusy(true);
    try {
      const system = `Tu es l'Analyste Direction de WariTrack, spécialiste comptabilité COD.
Tu réponds UNIQUEMENT à partir du bilan ci-dessous. Si une donnée manque, écris "Donnée non disponible".
Aucun emoji. Aucun code. Aucun jargon technique inutile.
Structure obligatoire : 1) Constat 2) Chiffres clés 3) Causes 4) Actions 5) Risque.
BILAN:
${buildEntryContext(entry)}`;

      const fn = httpsCallable<
        { messages: { role: string; content: string }[]; temperature?: number; maxTokens?: number },
        { text: string }
      >(getFunctions(), "aiChatProxy");

      const res = await fn({
        messages: [
          { role: "system", content: system },
          ...nextHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        ],
        temperature: 0.2,
        maxTokens: 1200,
      });

      const text = sanitize(res.data?.text || "Donnée non disponible.");
      setMessages((prev) => [...prev, { role: "assistant", content: text }]);
    } catch (err) {
      const f = formatFirebaseError(err);
      setError(f.message);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `${f.title}. ${f.message}`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const quick = [
    "Explique-moi ce bilan simplement.",
    "Où perd-on de l'argent ?",
    "Quels produits faut-il désactiver ?",
    "Quelle stratégie pour les 7 prochains jours ?",
  ];

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
      >
        <MessageCircle className="h-3.5 w-3.5" />
        Discuter du bilan
      </button>
    );
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="fixed bottom-4 left-4 z-[80] flex h-[520px] w-[calc(100vw-2rem)] max-w-[420px] flex-col overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-2xl dark:border-emerald-900 dark:bg-surface-raised"
    >
      {/* Barre verte légère */}
      <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-50 via-emerald-100/70 to-white px-4 py-3 dark:from-emerald-950 dark:via-emerald-900/40 dark:to-surface-raised">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-emerald-950 dark:text-emerald-100">
              Compta du {new Date(entry.toTs).toLocaleDateString("fr-FR")}
            </p>
            <p className="truncate text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
              Discussion sur ce bilan · {entry.currency}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-lg p-1.5 text-emerald-700 transition hover:bg-emerald-200/60 dark:text-emerald-300 dark:hover:bg-emerald-900"
          aria-label="Fermer la discussion"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-[#FAFAF8] p-3 dark:bg-surface">
        {messages.length === 0 && (
          <div className="rounded-xl border border-[#E3E3E3] bg-white p-3 text-[11px] text-[#616161] dark:border-surface-border dark:bg-surface-raised dark:text-slate-400">
            <div className="flex items-center gap-2 font-semibold text-[#1A1A1A] dark:text-slate-200">
              <Bot className="h-4 w-4 text-emerald-600" />
              Analyse de ce bilan
            </div>
            <p className="mt-1.5 leading-5">
              Pose une question sur les chiffres, les produits, les pubs ou les stocks de cette
              clôture. L'IA ne répond qu'avec les données du bilan affiché.
            </p>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={`${m.role}-${i}`} className={`flex gap-2 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            {m.role === "assistant" && (
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                <Bot className="h-3.5 w-3.5" />
              </span>
            )}
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-[11px] leading-5 ${
                m.role === "user"
                  ? "bg-[#1A1A1A] text-white"
                  : "border border-[#E3E3E3] bg-white text-[#3F3F46] dark:border-surface-border dark:bg-surface-raised dark:text-slate-300"
              }`}
            >
              {m.content}
            </div>
            {m.role === "user" && (
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E3E3E3] text-[#4A4A4A]">
                <User className="h-3.5 w-3.5" />
              </span>
            )}
          </div>
        ))}

        {busy && (
          <div className="flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            L'IA analyse le bilan…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {messages.length === 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-[#EBEBEB] bg-white px-3 py-2 dark:border-surface-border dark:bg-surface-raised">
          {quick.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => ask(q)}
              disabled={busy}
              className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
        className="flex items-center gap-2 border-t border-[#EBEBEB] bg-white p-2.5 dark:border-surface-border dark:bg-surface-raised"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Pose ta question sur ce bilan…"
          className="min-h-[36px] flex-1 rounded-xl border border-[#E3E3E3] bg-[#FAFAF8] px-3 text-[11px] text-[#1A1A1A] outline-none focus:border-emerald-500 dark:border-surface-border dark:bg-surface dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-40"
          aria-label="Envoyer"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}
