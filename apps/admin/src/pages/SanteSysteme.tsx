import { useEffect, useMemo, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import {
  Activity,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock3,
  Database,
  ShieldAlert,
  ShieldCheck,
  Store,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { getDb, type AppUser, type Order, type Team } from "@ecomcod/shared";

interface SanteSystemeProps {
  workspaceId: string;
  orders: Order[];
  closeuses: AppUser[];
  livreurs: AppUser[];
  teams: Team[];
}

interface HealthUser extends AppUser {
  active?: boolean;
  lastLoginAt?: number;
  lastLoginDevice?: string;
  fcmPermissionAt?: number;
  fcmLastSeen?: number;
}

interface HealthConnection {
  id: string;
  shopName?: string;
  shopDomain?: string;
  status?: string;
  lastSeenAt?: number;
  lastSyncAt?: number;
  connectedAt?: number;
  disconnectedAt?: number;
}

interface HealthNotification {
  id: string;
  title?: string;
  body?: string;
  read?: boolean;
  createdAt?: number;
}

function timeAgo(ts?: number) {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

function roleLabel(role?: string) {
  if (role === "admin" || role === "owner") return "Admin";
  if (role === "closeuse") return "Closeuse";
  if (role === "livreur") return "Livreur";
  return "Compte";
}

export default function SanteSysteme({
  workspaceId,
  orders,
  closeuses,
  livreurs,
}: SanteSystemeProps) {
  const [users, setUsers] = useState<HealthUser[]>([]);
  const [connections, setConnections] = useState<HealthConnection[]>([]);
  const [notifications, setNotifications] = useState<HealthNotification[]>([]);

  useEffect(() => {
    if (!workspaceId) return;
    const db = getDb();
    const unsubUsers = onSnapshot(
      collection(db, "workspaces", workspaceId, "users"),
      (snap) => setUsers(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HealthUser)),
      () => setUsers([])
    );
    const unsubConn = onSnapshot(
      collection(db, "workspaces", workspaceId, "shopifyConnections"),
      (snap) =>
        setConnections(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HealthConnection)),
      () => setConnections([])
    );
    const unsubNotif = onSnapshot(
      query(
        collection(db, "workspaces", workspaceId, "notifications"),
        orderBy("createdAt", "desc"),
        limit(60)
      ),
      (snap) =>
        setNotifications(
          snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HealthNotification)
        ),
      () => setNotifications([])
    );
    return () => {
      unsubUsers();
      unsubConn();
      unsubNotif();
    };
  }, [workspaceId]);

  const mergedUsers = useMemo(() => {
    const map = new Map<string, HealthUser>();
    [...closeuses, ...livreurs, ...users].forEach((u) => map.set(u.id, { ...(map.get(u.id) || {}), ...u }));
    return Array.from(map.values());
  }, [closeuses, livreurs, users]);

  const activeUsers = mergedUsers.filter(
    (u) => u.active !== false && u.status !== "disabled" && !(u as { disabledAt?: number }).disabledAt
  );
  const employees = activeUsers.filter((u) => u.role === "closeuse" || u.role === "livreur");
  const admins = activeUsers.filter(
    (u) => u.role === "admin" || (u.role as string) === "owner"
  );

  const pushReady = employees.filter(
    (u) => Array.isArray(u.fcmTokens) && u.fcmTokens.length > 0 && u.fcmPermission !== "denied"
  );
  const pushMissing = employees.filter((u) => !Array.isArray(u.fcmTokens) || u.fcmTokens.length === 0);
  const pushDenied = employees.filter((u) => u.fcmPermission === "denied");

  const connectedShops = connections.filter(
    (c) => c.status !== "disconnected" && c.status !== "inactive"
  );
  const disconnectedShops = connections.filter(
    (c) => c.status === "disconnected" || c.status === "inactive"
  );

  const now = Date.now();
  const stuckOrders = orders.filter((o) => {
    if (o.statutLivreur !== "en_route") return false;
    const ref =
      o.timestamps?.livreurRespondedAt ||
      o.timestamps?.assignedToLivreur ||
      o.timestamps?.received ||
      0;
    return ref > 0 && now - ref >= 3 * 3600 * 1000;
  });

  const metaAdsOrders = orders.filter((o) => o.trafficSource === "meta_ads").length;
  const capiSentOrders = orders.filter((o) => o.capiSent).length;

  const recentLogins = [...mergedUsers]
    .filter((u) => u.lastLoginAt)
    .sort((a, b) => (b.lastLoginAt || 0) - (a.lastLoginAt || 0))
    .slice(0, 8);

  const securityNotifications = notifications.filter((n) => {
    const t = `${n.title || ""} ${n.body || ""}`.toLowerCase();
    return (
      t.includes("connexion") ||
      t.includes("déconnexion") ||
      t.includes("deconnexion") ||
      t.includes("révoqu") ||
      t.includes("revoqu") ||
      t.includes("désactiv") ||
      t.includes("desactiv") ||
      t.includes("accès") ||
      t.includes("acces")
    );
  });

  const alerts = useMemo(() => {
    const list: { level: "critical" | "warning" | "info"; title: string; detail: string }[] = [];
    if (pushDenied.length > 0) {
      list.push({
        level: "critical",
        title: `${pushDenied.length} employé(s) ne reçoivent plus les alertes`,
        detail: "Leur téléphone a coupé les notifications. Réactivez-les pour qu'ils reçoivent les nouvelles commandes.",
      });
    }
    if (pushMissing.length > 0) {
      list.push({
        level: "warning",
        title: `${pushMissing.length} employé(s) n'ont pas encore activé les alertes`,
        detail: "Ils ne reçoivent pas les nouvelles commandes sur leur téléphone. La cloche du cockpit fonctionne, mais pas leur téléphone.",
      });
    }
    if (stuckOrders.length > 0) {
      list.push({
        level: "warning",
        title: `${stuckOrders.length} colis en cours depuis plus de 3 h`,
        detail: "Vérifiez la tournée et relancez le livreur concerné.",
      });
    }
    if (disconnectedShops.length > 0) {
      list.push({
        level: "warning",
        title: `${disconnectedShops.length} connexion(s) boutique suspendue(s)`,
        detail: "Les commandes de ces boutiques ne remontent plus dans le cockpit.",
      });
    }
    if (admins.length <= 1) {
      list.push({
        level: "info",
        title: "Un seul compte administrateur actif",
        detail: "Ajoutez un second admin de secours et une passkey pour éviter tout verrouillage.",
      });
    }
    return list;
  }, [pushDenied.length, pushMissing.length, stuckOrders.length, disconnectedShops.length, admins.length]);

  const kpis = [
    {
      label: "Employés joignables",
      value: `${pushReady.length}/${employees.length}`,
      hint: "Alertes réellement reçues",
      icon: BellRing,
      tone: pushReady.length === employees.length ? "emerald" : "amber",
    },
    {
      label: "Boutiques connectées",
      value: `${connectedShops.length}/${connections.length}`,
      hint: "Envoient bien des commandes",
      icon: Store,
      tone: connectedShops.length === connections.length ? "emerald" : "amber",
    },
    {
      label: "Livraisons en retard",
      value: String(stuckOrders.length),
      hint: "En cours depuis plus de 3 h",
      icon: Clock3,
      tone: stuckOrders.length === 0 ? "emerald" : "rose",
    },
    {
      label: "Accès inhabituels",
      value: String(securityNotifications.length),
      hint: "Connexions à vérifier",
      icon: ShieldAlert,
      tone: securityNotifications.length === 0 ? "emerald" : "amber",
    },
  ] as const;

  const toneClass = (tone: string) =>
    tone === "emerald"
      ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-300"
      : tone === "rose"
        ? "border-rose-500/30 bg-rose-500/5 text-rose-300"
        : "border-amber-500/30 bg-amber-500/5 text-amber-300";

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-surface-border bg-surface-raised p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-100">Santé de l'activité</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Ce qui fonctionne et ce qui bloque : alertes sur les téléphones, boutiques connectées,
              livraisons en retard et accès inhabituels. Aucune donnée client n'est exposée ici.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className={`rounded-2xl border p-3 ${toneClass(kpi.tone)}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
                {kpi.label}
              </span>
              <kpi.icon className="h-4 w-4 shrink-0" />
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-100">{kpi.value}</p>
            <p className="mt-0.5 text-[10px] text-slate-400">{kpi.hint}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-2xl border border-surface-border bg-surface-raised p-4">
          <div className="mb-3 flex items-center gap-2">
            <BellRing className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">Santé des notifications</h3>
          </div>
          {employees.length === 0 ? (
            <p className="text-xs text-slate-500">Aucun employé actif.</p>
          ) : (
            <ul className="space-y-1.5">
              {employees.map((u) => {
                const hasToken = Array.isArray(u.fcmTokens) && u.fcmTokens.length > 0;
                const denied = u.fcmPermission === "denied";
                const ok = hasToken && !denied;
                return (
                  <li
                    key={u.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-surface-border bg-surface px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-200">{u.name}</p>
                      <p className="text-[10px] text-slate-500">
                        {roleLabel(u.role)} · {u.teamId ? "équipe assignée" : "sans équipe"}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ok
                          ? "bg-emerald-500/10 text-emerald-300"
                          : denied
                            ? "bg-rose-500/10 text-rose-300"
                            : "bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {ok ? (
                        <Wifi className="h-3 w-3" />
                      ) : (
                        <WifiOff className="h-3 w-3" />
                      )}
                      {ok ? "Alertes reçues" : denied ? "Téléphone bloqué" : "Pas encore activées"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-surface-border bg-surface-raised p-4">
          <div className="mb-3 flex items-center gap-2">
            <Store className="h-4 w-4 text-brand" />
            <h3 className="text-sm font-semibold text-slate-100">Connexions boutiques</h3>
          </div>
          {connections.length === 0 ? (
            <p className="text-xs text-slate-500">Aucune boutique connectée.</p>
          ) : (
            <ul className="space-y-1.5">
              {connections.map((c) => {
                const ok = c.status !== "disconnected" && c.status !== "inactive";
                return (
                  <li
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-surface-border bg-surface px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-200">
                        {c.shopName || c.shopDomain || c.id}
                      </p>
                      <p className="truncate text-[10px] text-slate-500">
                        {ok
                          ? `Vu ${timeAgo(c.lastSeenAt || c.lastSyncAt || c.connectedAt)}`
                          : `Suspendu ${timeAgo(c.disconnectedAt)}`}
                      </p>
                    </div>
                    {ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-2xl border border-surface-border bg-surface-raised p-4">
        <div className="mb-3 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-slate-100">Alertes & sécurité</h3>
        </div>
        {alerts.length === 0 ? (
          <p className="flex items-center gap-2 text-xs text-emerald-300">
            <ShieldCheck className="h-4 w-4" /> Aucune alerte critique. Système nominal.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {alerts.map((a) => (
              <li
                key={a.title}
                className={`rounded-xl border px-3 py-2 ${
                  a.level === "critical"
                    ? "border-rose-500/30 bg-rose-500/5"
                    : a.level === "warning"
                      ? "border-amber-500/30 bg-amber-500/5"
                      : "border-sky-500/30 bg-sky-500/5"
                }`}
              >
                <p className="text-xs font-semibold text-slate-100">{a.title}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{a.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-2xl border border-surface-border bg-surface-raised p-4">
          <div className="mb-3 flex items-center gap-2">
            <Users className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">Dernières connexions</h3>
          </div>
          {recentLogins.length === 0 ? (
            <p className="text-xs text-slate-500">Aucune connexion enregistrée depuis la mise à jour.</p>
          ) : (
            <ul className="divide-y divide-surface-border">
              {recentLogins.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-200">{u.name}</p>
                    <p className="truncate text-[10px] text-slate-500">
                      {roleLabel(u.role)} · {u.lastLoginDevice || "appareil inconnu"}
                    </p>
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-400">{timeAgo(u.lastLoginAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-surface-border bg-surface-raised p-4">
          <div className="mb-3 flex items-center gap-2">
            <Database className="h-4 w-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-slate-100">Journal des accès</h3>
          </div>
          {securityNotifications.length === 0 ? (
            <p className="text-xs text-slate-500">Aucun événement d'accès récent.</p>
          ) : (
            <ul className="space-y-1.5">
              {securityNotifications.slice(0, 8).map((n) => (
                <li
                  key={n.id}
                  className="rounded-xl border border-surface-border bg-surface px-2.5 py-2"
                >
                  <p className="text-xs font-semibold text-slate-200">{n.title || "Événement"}</p>
                  <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-400">{n.body}</p>
                  <p className="mt-0.5 text-[10px] text-slate-500">{timeAgo(n.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 rounded-lg border border-sky-500/20 bg-sky-500/5 px-2.5 py-2 text-[10px] leading-relaxed text-sky-300">
            {metaAdsOrders} commande(s) Meta Ads · {capiSentOrders} événement(s) CAPI marqué(s)
            envoyé(s). Le journal détaillé des actions admin sera ajouté à l'étape suivante.
          </p>
        </section>
      </div>
    </div>
  );
}
