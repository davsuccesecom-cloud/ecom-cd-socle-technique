import { useEffect, useMemo, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import type { AppUser, CashSettlementEntry, Order, Team, UserRole } from "@ecomcod/shared";
import { getDb, useRemunerationTotals, ConfirmDialog } from "@ecomcod/shared";
import { Landmark, AlertTriangle, CheckCircle2 } from "lucide-react";
import StatCard from "../components/StatCard";
import { formatFirebaseError } from "../lib/firebaseErrors";

interface RemunerationProps {
  team: Team | null;
  closeuses: AppUser[];
  livreurs: AppUser[];
  orders: Order[];
  onOpenCaisse?: () => void;
}

interface EmployeeRow {
  user: AppUser;
  livraisons: number;
  remuneration: number;
  remunDeductions: number;
  remunDeductionNotes: string[];
  unsettledCash: number;
}

const callMarkPaid = httpsCallable(getFunctions(), "markRemunerationPaid");
const callCancelPaid = httpsCallable(getFunctions(), "cancelRemunerationPayment");

export default function Remuneration({ team, closeuses, livreurs, orders, onOpenCaisse }: RemunerationProps) {
  const [role, setRole] = useState<UserRole>("closeuse");
  const [confirmTarget, setConfirmTarget] = useState<{
    userId: string;
    name: string;
    amount: number;
    unsettledCash?: number;
  } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{ userId: string; name: string } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [settlementEntries, setSettlementEntries] = useState<CashSettlementEntry[]>([]);

  useEffect(() => {
    const wsId = team?.workspaceId;
    const tId = team?.id;
    if (!wsId || !tId) {
      setSettlementEntries([]);
      return;
    }
    const q = query(
      collection(getDb(), `workspaces/${wsId}/cashSettlements`),
      where("teamId", "==", tId)
    );
    const unsub = onSnapshot(q, (snap) => {
      const list: CashSettlementEntry[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CashSettlementEntry, "id">),
      }));
      setSettlementEntries(list);
    });
    return () => unsub();
  }, [team?.workspaceId, team?.id]);

  const currency = team?.currency || "XOF";
  const remunCloseuse = team?.remunerationCloseusePerOrder ?? 0;
  const remunLivreur = team?.remunerationLivreurPerOrder ?? 0;

  const { totals: closeuseTotals } = useRemunerationTotals(team?.workspaceId ?? null, "closeuse");
  const { totals: livreurTotals } = useRemunerationTotals(team?.workspaceId ?? null, "livreur");
  const totals = role === "closeuse" ? closeuseTotals : livreurTotals;

  const delivered = useMemo(
    () => orders.filter((o) => o.statutLivreur === "livre" || o.statutCloseuse === "livre"),
    [orders]
  );

  const caTotal = useMemo(() => delivered.reduce((sum, o) => sum + (o.amount || 0), 0), [delivered]);

  const rows: EmployeeRow[] = useMemo(() => {
    const users = role === "closeuse" ? closeuses : livreurs;
    const remunPerOrder = role === "closeuse" ? remunCloseuse : remunLivreur;
    return users.map((user) => {
      const mine = delivered.filter((o) =>
        role === "closeuse" ? o.closeuseId === user.id : o.livreurId === user.id
      );
      const userEntries = settlementEntries.filter((e) => e.livreurId === user.id);
      const remunDeductionEntries = userEntries.filter(
        (e) => e.type === "deduction" && e.impact === "remuneration"
      );
      const remunDeductions = remunDeductionEntries.reduce((s, e) => s + (e.amount || 0), 0);
      const remunDeductionNotes = remunDeductionEntries.map(
        (e) => `-${e.amount.toLocaleString("fr-FR")} F (${e.note})`
      );

      const expectedCash =
        role === "livreur" ? mine.reduce((s, o) => s + (o.amount || 0), 0) : 0;
      const remittedCash =
        role === "livreur"
          ? userEntries
              .filter((e) => e.type === "remittance")
              .reduce((s, e) => s + (e.amount || 0), 0)
          : 0;
      const caisseDeductions =
        role === "livreur"
          ? userEntries
              .filter((e) => e.type === "deduction" && e.impact === "caisse")
              .reduce((s, e) => s + (e.amount || 0), 0)
          : 0;
      // Solde signé : une avance / un trop-versé ne doit pas être masqué.
      const unsettledCash = expectedCash - caisseDeductions - remittedCash;

      return {
        user,
        livraisons: mine.length,
        remuneration: mine.length * remunPerOrder,
        remunDeductions,
        remunDeductionNotes,
        unsettledCash,
      };
    });
  }, [role, closeuses, livreurs, delivered, remunCloseuse, remunLivreur, settlementEntries]);

  // Commissions calculees par role : la carte "Commissions Générées" doit
  // rester coherente avec le tableau de l'onglet actif (ex. 88 500 closeuses
  // + 67 000 livreurs = 155 500 au total).
  const commissionsParRole = useMemo(() => {
    const closeuse = closeuses.reduce((sum, u) => {
      const mine = delivered.filter((o) => o.closeuseId === u.id);
      return sum + mine.length * remunCloseuse;
    }, 0);
    const livreur = livreurs.reduce((sum, u) => {
      const mine = delivered.filter((o) => o.livreurId === u.id);
      return sum + mine.length * remunLivreur;
    }, 0);
    return { closeuse, livreur, total: closeuse + livreur };
  }, [closeuses, livreurs, delivered, remunCloseuse, remunLivreur]);

  // Reste a payer par role (toutes periodes confondues) -- somme des soldes
  // reels issus de la collection "remunerations", pas du calcul par periode
  // ci-dessus (un paiement solde un cumul, pas une plage de dates).
  const resteAPayerParRole = useMemo(() => {
    const closeuse = Object.values(closeuseTotals).reduce((s, t) => s + t.resteAPayer, 0);
    const livreur = Object.values(livreurTotals).reduce((s, t) => s + t.resteAPayer, 0);
    return { closeuse, livreur, total: closeuse + livreur };
  }, [closeuseTotals, livreurTotals]);

  const remunPerOrderConfigured = role === "closeuse" ? remunCloseuse > 0 : remunLivreur > 0;

  const handleConfirmPay = async () => {
    if (!confirmTarget) return;
    setActionLoading(true);
    setErrorMsg(null);
    try {
      await callMarkPaid({ userId: confirmTarget.userId });
      setConfirmTarget(null);
    } catch (err) {
      const f = formatFirebaseError(err);
      setErrorMsg(`${f.title} : ${f.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setActionLoading(true);
    setErrorMsg(null);
    try {
      await callCancelPaid({ userId: cancelTarget.userId });
      setCancelTarget(null);
    } catch (err) {
      const f = formatFirebaseError(err);
      setErrorMsg(`${f.title} : ${f.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Chiffre d'Affaires Livré"
          value={`${caTotal.toLocaleString("fr-FR")} ${currency}`}
          icon={<CaIcon />}
          accent="blue"
        />
        <StatCard
          label="Colis Livrés & Encaissés"
          value={`${delivered.length.toLocaleString("fr-FR")}`}
          subtitle="Taux réel sur période"
          icon={<TruckIcon />}
          accent="green"
        />
        <StatCard
          label="Commissions Générées"
          value={`${commissionsParRole.total.toLocaleString("fr-FR")} ${currency}`}
          subtitle={`Closeuses ${commissionsParRole.closeuse.toLocaleString("fr-FR")} · Livreurs ${commissionsParRole.livreur.toLocaleString("fr-FR")}`}
          icon={<CoinIcon />}
          accent="purple"
        />
        <StatCard
          label="Solde Net à Régler"
          value={`${resteAPayerParRole.total.toLocaleString("fr-FR")} ${currency}`}
          subtitle={`Closeuses ${resteAPayerParRole.closeuse.toLocaleString("fr-FR")} · Livreurs ${resteAPayerParRole.livreur.toLocaleString("fr-FR")}`}
          icon={<ClockIcon />}
          accent="orange"
        />
      </div>

      <div className="rounded-2xl border border-surface-border bg-surface-raised p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex rounded-xl border border-surface-border bg-surface p-1">
            {(["closeuse", "livreur"] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRole(r)}
                className={`rounded-lg px-4 py-1.5 text-sm capitalize transition-colors ${
                  role === r ? "bg-brand text-white font-medium" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {r === "closeuse" ? `Closeuses (${closeuses.length})` : `Livreurs (${livreurs.length})`}
              </button>
            ))}
          </div>

          {role === "livreur" && onOpenCaisse && (
            <button
              type="button"
              onClick={onOpenCaisse}
              className="inline-flex items-center gap-1.5 rounded-xl border border-surface-border bg-surface px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-surface-raised hover:text-white transition"
            >
              <Landmark className="h-4 w-4 text-brand" />
              <span>Pointage de caisse</span>
            </button>
          )}
        </div>

        {errorMsg && (
          <p className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {errorMsg}
          </p>
        )}

        {!remunPerOrderConfigured && (
          <p className="mb-3 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300">
            Tarif de commission par commande non configuré pour les {role === "closeuse" ? "closeuses" : "livreurs"} —
            à ajuster dans Paramètres pour que les montants se calculent automatiquement.
          </p>
        )}

        {rows.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">Aucun opérateur assigné à cette équipe.</p>
        ) : (
          <>
            {/* Tableau Desktop */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-surface-border text-xs text-slate-500 font-normal">
                    <th className="px-4 py-3 font-normal">{role === "closeuse" ? "Closeuse" : "Livreur"}</th>
                    <th className="px-4 py-3 font-normal">Colis livrés</th>
                    {role === "livreur" && <th className="px-4 py-3 font-normal">Caisse terrain</th>}
                    <th className="px-4 py-3 font-normal">Commissions</th>
                    {role === "livreur" && <th className="px-4 py-3 font-normal">Retenues</th>}
                    <th className="px-4 py-3 font-normal">Net à régler</th>
                    <th className="px-4 py-3 font-normal text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {rows.map((r) => {
                    const total = totals[r.user.id];
                    const baseReste = total?.resteAPayer ?? r.remuneration;
                    const netAPayer = Math.max(0, baseReste - r.remunDeductions);
                    const isPaid = baseReste <= 0 && (total?.totalAmount ?? 0) > 0;
                    return (
                      <tr key={r.user.id} className="transition-colors hover:bg-surface/30">
                        <td className="px-4 py-3 font-medium text-slate-200">{r.user.name}</td>
                        <td className="px-4 py-3 text-slate-300 tabular-nums">{r.livraisons} colis</td>
                        {role === "livreur" && (
                          <td className="px-4 py-3">
                            {r.livraisons === 0 ? (
                              <span className="text-xs text-slate-500">—</span>
                            ) : r.unsettledCash < -0.5 ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-0.5 text-xs font-medium tabular-nums text-sky-400">
                                <Landmark className="h-3 w-3" />
                                Avance {Math.abs(r.unsettledCash).toLocaleString("fr-FR")} {currency}
                              </span>
                            ) : r.unsettledCash <= 0.5 ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                                <CheckCircle2 className="h-3 w-3" />
                                Caisse soldée
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={onOpenCaisse}
                                title="Ouvrir le pointage de caisse pour vérifier ce livreur"
                                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium tabular-nums text-amber-400 transition hover:bg-amber-500/20"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                {r.unsettledCash.toLocaleString("fr-FR")} {currency} à verser
                              </button>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3 font-medium tabular-nums text-slate-200">
                          {r.remuneration.toLocaleString("fr-FR")} {currency}
                        </td>
                        {role === "livreur" && (
                          <td className="px-4 py-3">
                            {r.remunDeductions > 0 ? (
                              <div className="space-y-0.5">
                                <span className="text-xs font-medium tabular-nums text-rose-400">
                                  −{r.remunDeductions.toLocaleString("fr-FR")} {currency}
                                </span>
                                <p
                                  className="max-w-[220px] truncate text-[11px] text-slate-500"
                                  title={r.remunDeductionNotes.join(" • ")}
                                >
                                  {r.remunDeductionNotes.join(" • ")}
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-500">—</span>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3">
                          {isPaid ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                              <CheckIcon /> Réglé
                            </span>
                          ) : netAPayer > 0 ? (
                            <span className="text-sm font-semibold tabular-nums text-slate-100">
                              {netAPayer.toLocaleString("fr-FR")} {currency}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">0 {currency}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isPaid ? (
                            <button
                              onClick={() => setCancelTarget({ userId: r.user.id, name: r.user.name })}
                              className="rounded-lg border border-surface-border px-2.5 py-1 text-xs text-slate-400 transition hover:border-rose-500/30 hover:text-rose-400"
                            >
                              Annuler
                            </button>
                          ) : netAPayer > 0 ? (
                            <button
                              onClick={() =>
                                setConfirmTarget({
                                  userId: r.user.id,
                                  name: r.user.name,
                                  amount: netAPayer,
                                  unsettledCash: role === "livreur" ? r.unsettledCash : 0,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1 text-xs font-medium text-white transition hover:bg-brand-hover active:scale-[0.98]"
                            >
                              Régler
                            </button>
                          ) : (
                            <span className="text-xs text-slate-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Cartes Mobile (format compact et lisible comme Utilisateurs) */}
            <div className="space-y-3 sm:hidden">
              {rows.map((r) => {
                const total = totals[r.user.id];
                const baseReste = total?.resteAPayer ?? r.remuneration;
                const netAPayer = Math.max(0, baseReste - r.remunDeductions);
                const isPaid = baseReste <= 0 && (total?.totalAmount ?? 0) > 0;
                return (
                  <div key={r.user.id} className="rounded-xl border border-surface-border bg-surface p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{r.user.name}</span>
                      <span className="text-xs text-slate-400">{r.livraisons} colis livrés</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs border-y border-surface-border/50 py-2.5">
                      <div>
                        <span className="text-slate-500 text-[11px] block">Commissions</span>
                        <span className="font-medium text-slate-200 tabular-nums">
                          {r.remuneration.toLocaleString("fr-FR")} {currency}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-500 text-[11px] block">Net à régler</span>
                        {isPaid ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-400">
                            <CheckIcon /> Réglé
                          </span>
                        ) : netAPayer > 0 ? (
                          <span className="font-bold text-slate-100 tabular-nums">
                            {netAPayer.toLocaleString("fr-FR")} {currency}
                          </span>
                        ) : (
                          <span className="text-slate-500">0 {currency}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      {role === "livreur" && (
                        <div>
                          {r.unsettledCash < -0.5 ? (
                            <span className="text-[11px] text-sky-400 font-medium">
                              Avance {Math.abs(r.unsettledCash).toLocaleString("fr-FR")} {currency}
                            </span>
                          ) : r.unsettledCash <= 0.5 ? (
                            <span className="text-[11px] text-emerald-400 font-medium">Caisse soldée</span>
                          ) : (
                            <span className="text-[11px] text-amber-400 font-medium">
                              {r.unsettledCash.toLocaleString("fr-FR")} {currency} en caisse
                            </span>
                          )}
                        </div>
                      )}
                      <div className="ml-auto">
                        {isPaid ? (
                          <button
                            onClick={() => setCancelTarget({ userId: r.user.id, name: r.user.name })}
                            className="rounded-lg border border-surface-border px-3 py-1 text-xs text-slate-400 hover:text-rose-400"
                          >
                            Annuler
                          </button>
                        ) : netAPayer > 0 ? (
                          <button
                            onClick={() =>
                              setConfirmTarget({
                                userId: r.user.id,
                                name: r.user.name,
                                amount: netAPayer,
                                unsettledCash: role === "livreur" ? r.unsettledCash : 0,
                              })
                            }
                            className="rounded-lg bg-brand px-3.5 py-1 text-xs font-medium text-white"
                          >
                            Régler
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={!!confirmTarget}
        title="Validation du règlement"
        message={
          confirmTarget
            ? confirmTarget.unsettledCash && confirmTarget.unsettledCash > 0
              ? `Attention : ${confirmTarget.name} a encore ${confirmTarget.unsettledCash.toLocaleString("fr-FR")} ${currency} de cash terrain non reversé dans le pointage de caisse. Confirmer malgré tout le paiement de sa prime nette (${confirmTarget.amount.toLocaleString("fr-FR")} ${currency}) ?`
              : `Confirmer le règlement de ${confirmTarget.amount.toLocaleString("fr-FR")} ${currency} à ${confirmTarget.name} ?`
            : ""
        }
        confirmLabel="Valider le règlement"
        danger={!!(confirmTarget?.unsettledCash && confirmTarget.unsettledCash > 0)}
        loading={actionLoading}
        onConfirm={handleConfirmPay}
        onCancel={() => setConfirmTarget(null)}
      />

      <ConfirmDialog
        open={!!cancelTarget}
        title="Annulation du règlement"
        message={cancelTarget ? `Remettre le versement de ${cancelTarget.name} en attente ?` : ""}
        confirmLabel="Annuler le paiement"
        danger
        loading={actionLoading}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}

function CaIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 17 9 11l4 4 8-8" />
      <path d="M15 7h6v6" />
    </svg>
  );
}
function TruckIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 3h13v13H1z" />
      <path d="M14 8h4l3 3v5h-7V8Z" />
      <circle cx="5.5" cy="18.5" r="1.5" />
      <circle cx="17.5" cy="18.5" r="1.5" />
    </svg>
  );
}
function CoinIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M9 9.5a2.5 2.5 0 0 1 2.5-2.5h1a2.5 2.5 0 0 1 0 5h-1a2.5 2.5 0 0 0 0 5h1a2.5 2.5 0 0 0 2.5-2.5" />
    </svg>
  );
}
function ClockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}