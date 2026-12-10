import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import {
  Activity,
  AlertTriangle,
  BellOff,
  Building2,
  CheckCircle2,
  Clock3,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Store,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { auth, functions, googleProvider } from "./firebase";

interface WorkspaceHealth {
  id: string;
  name: string;
  createdAt: number | null;
  users: number;
  employees: number;
  admins: number;
  usersWithoutPush: number;
  pushDenied: number;
  orders: number;
  delivered: number;
  metaAdsOrders: number;
  capiSent: number;
  connections: number;
  connectionsActive: number;
  stuckOrders: number;
  lastActivityAt: number | null;
}

interface Overview {
  generatedAt: number;
  actor: string;
  totals: {
    workspaces: number;
    users: number;
    employees: number;
    orders: number;
    delivered: number;
    usersWithoutPush: number;
    pushDenied: number;
    connections: number;
    connectionsActive: number;
    stuckOrders: number;
  };
  workspaces: WorkspaceHealth[];
}

function timeAgo(ts?: number | null) {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

function formatDate(ts?: number | null) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, (next) => {
      setUser(next);
      setAuthLoading(false);
    });
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const call = httpsCallable<Record<string, never>, Overview>(functions, "superAdminOverview");
      const res = await call({});
      setOverview(res.data);
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      if (e.code === "functions/permission-denied") {
        setError("Ce compte Google n'est pas autorisé à ouvrir la console plateforme.");
      } else if (e.code === "functions/unauthenticated") {
        setError("Session expirée. Reconnectez-vous.");
      } else {
        setError(e.message || "Impossible de charger les données de la plateforme.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadOverview();
  }, [user, loadOverview]);

  const login = async () => {
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e.message || "Connexion Google impossible.");
    }
  };

  const logout = async () => {
    setOverview(null);
    await signOut(auth);
  };

  const alerts = useMemo(() => {
    if (!overview) return [];
    const list: { level: "critical" | "warning" | "info"; text: string }[] = [];
    if (overview.totals.pushDenied > 0) {
      list.push({
        level: "critical",
        text: `${overview.totals.pushDenied} employé(s) ont bloqué les notifications sur leur appareil.`,
      });
    }
    if (overview.totals.usersWithoutPush > 0) {
      list.push({
        level: "warning",
        text: `${overview.totals.usersWithoutPush} employé(s) n'ont aucun jeton push actif.`,
      });
    }
    if (overview.totals.stuckOrders > 0) {
      list.push({
        level: "warning",
        text: `${overview.totals.stuckOrders} colis sont en cours depuis plus de 3 h.`,
      });
    }
    if (overview.totals.connectionsActive < overview.totals.connections) {
      list.push({
        level: "warning",
        text: `${overview.totals.connections - overview.totals.connectionsActive} connexion(s) boutique sont suspendues.`,
      });
    }
    if (list.length === 0) {
      list.push({ level: "info", text: "Aucune anomalie détectée sur les indicateurs surveillés." });
    }
    return list;
  }, [overview]);

  if (authLoading) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="center-screen">
        <div className="login-card">
          <div className="login-badge">
            <ShieldCheck size={26} />
          </div>
          <h1>Console Plateforme</h1>
          <p className="muted">
            Accès réservé au super-administrateur WariTrack. Cette console pilote tous les
            espaces clients sans exposer les données personnelles.
          </p>
          <button className="btn-primary" onClick={login}>
            Se connecter avec Google
          </button>
          {error && <p className="error">{error}</p>}
          <p className="legal">
            Chaque connexion ou tentative d'accès est journalisée.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Activity size={20} />
          </div>
          <div>
            <h1>Console Plateforme</h1>
            <p className="muted small">WariTrack · control plane</p>
          </div>
        </div>
        <div className="topbar-actions">
          <span className="actor">{user.email}</span>
          <button className="btn-ghost" onClick={() => void loadOverview()} disabled={loading}>
            <RefreshCw size={15} className={loading ? "spin" : ""} />
            Actualiser
          </button>
          <button className="btn-ghost" onClick={() => void logout()}>
            <LogOut size={15} />
            Quitter
          </button>
        </div>
      </header>

      <main className="content">
        {error && (
          <div className="alert critical">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {loading && !overview && (
          <div className="center-screen">
            <div className="spinner" />
            <p className="muted">Chargement des espaces clients…</p>
          </div>
        )}

        {overview && (
          <>
            <section className="kpi-grid">
              <Kpi label="Espaces clients" value={overview.totals.workspaces} icon={<Building2 size={16} />} />
              <Kpi label="Utilisateurs" value={overview.totals.users} icon={<Users size={16} />} />
              <Kpi label="Employés" value={overview.totals.employees} icon={<Users size={16} />} />
              <Kpi label="Commandes" value={overview.totals.orders} icon={<Store size={16} />} />
              <Kpi label="Livrées" value={overview.totals.delivered} icon={<CheckCircle2 size={16} />} tone="ok" />
              <Kpi label="Push manquants" value={overview.totals.usersWithoutPush} icon={<WifiOff size={16} />} tone={overview.totals.usersWithoutPush > 0 ? "warn" : "ok"} />
              <Kpi label="Notifications bloquées" value={overview.totals.pushDenied} icon={<BellOff size={16} />} tone={overview.totals.pushDenied > 0 ? "bad" : "ok"} />
              <Kpi label="Colis > 3 h" value={overview.totals.stuckOrders} icon={<Clock3 size={16} />} tone={overview.totals.stuckOrders > 0 ? "warn" : "ok"} />
            </section>

            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>Alertes plateforme</h2>
                  <p className="muted small">
                    Générées le {formatDate(overview.generatedAt)} · lecture seule
                  </p>
                </div>
                <span className="pill">
                  <Wifi size={13} /> {overview.totals.connectionsActive}/{overview.totals.connections} flux actifs
                </span>
              </div>
              <ul className="alerts">
                {alerts.map((a) => (
                  <li key={a.text} className={`alert ${a.level}`}>
                    {a.level === "critical" ? (
                      <AlertTriangle size={16} />
                    ) : a.level === "warning" ? (
                      <AlertTriangle size={16} />
                    ) : (
                      <CheckCircle2 size={16} />
                    )}
                    <span>{a.text}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="panel">
              <div className="panel-head">
                <h2>Espaces clients</h2>
                <p className="muted small">
                  {overview.workspaces.length} espace(s) · triés par volume de commandes
                </p>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Espace</th>
                      <th>Utilisateurs</th>
                      <th>Employés</th>
                      <th>Commandes</th>
                      <th>Livrées</th>
                      <th>Push manquants</th>
                      <th>Flux</th>
                      <th>Colis &gt; 3 h</th>
                      <th>Dernière activité</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.workspaces.map((w) => (
                      <tr key={w.id}>
                        <td>
                          <div className="ws-name">{w.name}</div>
                          <div className="muted tiny">{w.id}</div>
                        </td>
                        <td>{w.users}</td>
                        <td>{w.employees}</td>
                        <td className="strong">{w.orders}</td>
                        <td>{w.delivered}</td>
                        <td className={w.usersWithoutPush > 0 ? "bad-text" : "ok-text"}>
                          {w.usersWithoutPush}
                        </td>
                        <td>
                          <span className={`dot ${w.connectionsActive === w.connections ? "ok" : "warn"}`} />
                          {w.connectionsActive}/{w.connections}
                        </td>
                        <td className={w.stuckOrders > 0 ? "warn-text" : "ok-text"}>{w.stuckOrders}</td>
                        <td className="muted">{timeAgo(w.lastActivityAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <footer className="footer">
              <ShieldCheck size={14} />
              <span>
                Console en lecture seule. Aucune donnée nominative client n'est affichée. Chaque
                accès est enregistré dans le journal plateforme.
              </span>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}

function Kpi({
  label,
  value,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: number;
  icon: ReactNode;
  tone?: "neutral" | "ok" | "warn" | "bad";
}) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-head">
        <span>{label}</span>
        {icon}
      </div>
      <div className="kpi-value">{value.toLocaleString("fr-FR")}</div>
    </div>
  );
}
