import { useState, useEffect, useMemo } from "react";
import { doc, onSnapshot, updateDoc, deleteDoc, setDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { getDb, ConfirmDialog } from "@ecomcod/shared";
import type { Team, MetaCapiConfig, MetaEventOwner, Order } from "@ecomcod/shared";
import { Share2, Link2, Copy, Check, RefreshCw, Sparkles, X, Activity, ShieldCheck } from "lucide-react";
import { formatFirebaseError } from "../lib/firebaseErrors";
import { resolveMetaEventOwner, countAzifyPurchaseEvidence } from "../lib/metaOwnership";

declare global {
  interface Window {
    FB?: any;
    fbAsyncInit?: () => void;
  }
}

const FB_APP_ID = (import.meta.env.VITE_META_APP_ID as string) || "27919549707704174";

interface MetaCapiConnectorProps {
  workspaceId: string;
  team: Team;
  allTeams?: Team[];
  orders?: Order[];
  onConfigSaved?: (newConfig: MetaCapiConfig) => void;
}

interface MetaPixel {
  id: string;
  name: string;
}

interface MetaAdAccount {
  id: string;
  accountId: string;
  name: string;
  currency?: string;
  business?: { id: string; name: string };
  pixels: MetaPixel[];
}

async function fetchDirectMetaPixels(
  token: string,
  baseAdAccounts: MetaAdAccount[],
  baseBusinesses: { id: string; name: string }[]
): Promise<MetaAdAccount[]> {
  const allDiscovered = new Map<string, MetaPixel>();

  const safeQuery = async (url: string) => {
    try {
      const res = await fetch(`${url}&access_token=${encodeURIComponent(token)}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data?.data)) {
        for (const item of data.data) {
          if (item?.id && !allDiscovered.has(item.id)) {
            allDiscovered.set(item.id, { id: item.id, name: item.name || `Pixel ${item.id}` });
          }
        }
      }
    } catch (_) {}
  };

  // 1. Profil utilisateur /me/adspixels
  const pUser = safeQuery("https://graph.facebook.com/v19.0/me/adspixels?fields=id,name");

  // 2. Business Managers (datasets, adspixels, owned_pixels)
  const pBiz = Promise.all(
    baseBusinesses.map(async (b) => {
      await Promise.all([
        safeQuery(`https://graph.facebook.com/v19.0/${b.id}/datasets?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${b.id}/adspixels?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${b.id}/owned_pixels?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${b.id}/client_pixels?fields=id,name`),
      ]);
    })
  );

  // 3. Comptes publicitaires (act_ et sans act_)
  const pAcc = Promise.all(
    baseAdAccounts.map(async (acc) => {
      const cleanId = (acc.accountId || acc.id || "").replace("act_", "");
      const fullId = `act_${cleanId}`;
      await Promise.all([
        safeQuery(`https://graph.facebook.com/v19.0/${fullId}/adspixels?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${fullId}/datasets?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${fullId}/customconversions?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${cleanId}/adspixels?fields=id,name`),
        safeQuery(`https://graph.facebook.com/v19.0/${cleanId}/datasets?fields=id,name`),
      ]);
    })
  );

  await Promise.all([pUser, pBiz, pAcc]);

  // Si on a découvert des pixels, on les fusionne dans chaque compte pub
  return baseAdAccounts.map((acc) => {
    const pMap = new Map<string, MetaPixel>();
    (acc.pixels || []).forEach((p) => pMap.set(p.id, p));
    for (const [id, pix] of allDiscovered.entries()) {
      if (!pMap.has(id)) {
        pMap.set(id, pix);
      }
    }
    return {
      ...acc,
      pixels: Array.from(pMap.values()),
    };
  });
}

export default function MetaCapiConnector({ workspaceId, team, allTeams = [], orders = [], onConfigSaved }: MetaCapiConnectorProps) {
  const [fbSdkLoaded, setFbSdkLoaded] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [userToken, setUserToken] = useState<string | null>(null);
  const [fbUser, setFbUser] = useState<{ id: string; name: string; picture?: string } | null>(null);
  const [adAccounts, setAdAccounts] = useState<MetaAdAccount[]>([]);
  const [businesses, setBusinesses] = useState<{ id: string; name: string }[]>([]);

  // External OAuth Bridge state (Incognito / Other Browser / Multi-Profile)
  const [bridgeSession, setBridgeSession] = useState<{
    sessionId: string;
    secret: string;
    expiresAt: number;
  } | null>(null);
  const [creatingBridge, setCreatingBridge] = useState(false);
  const [copiedBridgeLink, setCopiedBridgeLink] = useState(false);

  const [refreshingPixels, setRefreshingPixels] = useState(false);

  const handleRefreshPixels = async () => {
    if (!userToken) return;
    setRefreshingPixels(true);
    setError(null);
    try {
      let accounts: MetaAdAccount[] = [];
      let bizList = businesses;

      try {
        const functions = getFunctions();
        const fetchFn = httpsCallable(functions, "getMetaAccountsAndPixels");
        const res = (await fetchFn({ userAccessToken: userToken })) as any;
        if (res.data?.adAccounts) accounts = res.data.adAccounts;
        if (res.data?.businesses) bizList = res.data.businesses;
      } catch (cfErr) {
        console.warn("Cloud function fallback vers direct Meta Graph:", cfErr);
      }

      const baseAccounts = accounts.length > 0 ? accounts : adAccounts;
      const enriched = await fetchDirectMetaPixels(userToken, baseAccounts, bizList);

      setAdAccounts(enriched);
      setBusinesses(bizList);

      const currentAcc = enriched.find((a) => a.id === selectedAdAccountId) || enriched[0];
      if (currentAcc) {
        if (!selectedAdAccountId) setSelectedAdAccountId(currentAcc.id);
        if (currentAcc.currency) setCurrency(currentAcc.currency);
        if (currentAcc.pixels && currentAcc.pixels.length > 0) {
          if (!selectedPixelId || !currentAcc.pixels.some((p) => p.id === selectedPixelId)) {
            setSelectedPixelId(currentAcc.pixels[0].id);
          }
          setIsManualPixelMode(false);
        }
      }

      const totalFound = enriched.reduce((sum, a) => sum + (a.pixels?.length || 0), 0);
      setSuccessMsg(
        totalFound > 0
          ? `✓ Synchronisation réussie ! ${totalFound} Pixel(s) & Dataset(s) détectés et prêts à l'emploi.`
          : "✓ Synchronisation terminée. Aucun Pixel n'a été trouvé automatiquement."
      );
    } catch (err: any) {
      setError(err?.message || "Impossible de rafraîchir les pixels.");
    } finally {
      setRefreshingPixels(false);
    }
  };

  // Selection state
  const [selectedAdAccountId, setSelectedAdAccountId] = useState<string>("");
  const [selectedPixelId, setSelectedPixelId] = useState<string>("");
  const [isManualPixelMode, setIsManualPixelMode] = useState(false);
  const [currency, setCurrency] = useState(team.metaCapiConfig?.currency || team.currency || "XOF");
  const [testCode, setTestCode] = useState(() => {
    try {
      return team.metaCapiConfig?.testEventCode || localStorage.getItem(`meta_capi_test_code_${team.id}`) || "TEST69630";
    } catch {
      return team.metaCapiConfig?.testEventCode || "TEST69630";
    }
  });

  // Status
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; testedAt?: number; pixelId?: string } | null>(() => {
    try {
      const saved = localStorage.getItem(`meta_capi_test_${team.id}`);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(!team.metaCapiConfig?.enabled);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  // Manual fallback state
  const [manualPixelId, setManualPixelId] = useState(team.metaCapiConfig?.pixelId || "");
  const [manualToken, setManualToken] = useState("");

  // Propriétaire des événements Meta (waritrack / azify / none)
  const [savingOwner, setSavingOwner] = useState<MetaEventOwner | null>(null);

  // Sync state whenever team changes (per-team isolation)
  useEffect(() => {
    setCurrency(team.metaCapiConfig?.currency || team.currency || "XOF");
    const storedCode = (() => {
      try {
        return localStorage.getItem(`meta_capi_test_code_${team.id}`) || "TEST69630";
      } catch {
        return "TEST69630";
      }
    })();
    setTestCode(team.metaCapiConfig?.testEventCode || storedCode);
    setManualPixelId(team.metaCapiConfig?.pixelId || "");
    setManualToken("");
    // L'accordéon manuel doit suivre l'état réel du pixel : si la config de
    // l'équipe arrive après le premier rendu (ou change), on évite de laisser
    // affiché « connecter un pixel » alors que le pixel est déjà actif.
    setShowManual(!team.metaCapiConfig?.enabled);
    setBridgeSession(null);
    try {
      const saved = localStorage.getItem(`meta_capi_test_${team.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        // Ne restaurer que les tests réussis récents (< 24h) pour éviter tout message d'erreur obsolète figé
        if (parsed?.success && Date.now() - (parsed.testedAt || 0) < 24 * 3600 * 1000) {
          setTestResult(parsed);
        } else {
          localStorage.removeItem(`meta_capi_test_${team.id}`);
          setTestResult(null);
        }
      }
    } catch {
      setTestResult(null);
    }
    setError(null);
    setSuccessMsg(null);
  }, [team.id, team.metaCapiConfig?.pixelId, team.metaCapiConfig?.enabled]);

  // Listen in real time to External Bridge Session when active
  useEffect(() => {
    if (!bridgeSession?.sessionId || !workspaceId) return;
    const db = getDb();
    const sessionRef = doc(db, "workspaces", workspaceId, "metaOAuthSessions", bridgeSession.sessionId);

    const unsubscribe = onSnapshot(
      sessionRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        if (data?.status === "authorized" && data?.userAccessToken) {
          setUserToken(data.userAccessToken as string);
          setFbUser(data.user || { id: "external", name: "Compte Facebook Externe" });
          const bizList = Array.isArray(data.businesses) ? data.businesses : [];
          const accList: MetaAdAccount[] = Array.isArray(data.adAccounts) ? data.adAccounts : [];
          setBusinesses(bizList);
          setAdAccounts(accList);

          if (accList.length > 0) {
            const firstAcc = accList[0];
            setSelectedAdAccountId(firstAcc.id);
            if (firstAcc.currency) setCurrency(firstAcc.currency);
            if (firstAcc.pixels && firstAcc.pixels.length > 0) {
              setSelectedPixelId(firstAcc.pixels[0].id);
            } else {
              setSelectedPixelId("");
            }
          }

          setBridgeSession(null);
          setError(null);
          setSuccessMsg(
            `✓ Connexion externe reçue en direct (${data.user?.name || "Compte Facebook"}) ! Sélectionnez maintenant le compte publicitaire et le Pixel ci-dessous.`
          );

          // Nettoyage de la session éphémère après réception
          deleteDoc(sessionRef).catch(() => {});
        }
      },
      () => {}
    );

    return () => unsubscribe();
  }, [bridgeSession?.sessionId, workspaceId]);

  const handleProcessAccessToken = async (token: string) => {
    setUserToken(token);
    setLoggingIn(true);
    setError(null);
    try {
      let accounts: MetaAdAccount[] = [];
      let bizList: { id: string; name: string }[] = [];
      let userProfile = { id: "me", name: "Compte Facebook" };

      try {
        const functions = getFunctions();
        const fetchFn = httpsCallable(functions, "getMetaAccountsAndPixels");
        const res = (await fetchFn({ userAccessToken: token })) as any;
        if (res.data?.user) userProfile = res.data.user;
        if (res.data?.businesses) bizList = res.data.businesses;
        if (res.data?.adAccounts) accounts = res.data.adAccounts;
      } catch (cfErr) {
        console.warn("Cloud function fallback vers direct Meta Graph:", cfErr);
      }

      const enriched = await fetchDirectMetaPixels(token, accounts, bizList);

      setFbUser(userProfile);
      setBusinesses(bizList);
      setAdAccounts(enriched);

      if (enriched.length > 0) {
        const firstAcc = enriched[0];
        setSelectedAdAccountId(firstAcc.id);
        if (firstAcc.currency) setCurrency(firstAcc.currency);
        if (firstAcc.pixels && firstAcc.pixels.length > 0) {
          setSelectedPixelId(firstAcc.pixels[0].id);
          setIsManualPixelMode(false);
        }
      }
      setSuccessMsg(`✓ Compte Facebook connecté (${userProfile.name}) ! Sélectionnez votre compte publicitaire et votre Pixel ci-dessous.`);
    } catch (err: any) {
      setError(err?.message || "Impossible de récupérer les comptes Meta.");
    } finally {
      setLoggingIn(false);
    }
  };

  // Écoute du message de la popup OAuth Facebook directe
  useEffect(() => {
    const handleMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === "META_OAUTH_TOKEN" && e.data?.token) {
        void handleProcessAccessToken(e.data.token);
      }
    };
    window.addEventListener("message", handleMsg);
    return () => window.removeEventListener("message", handleMsg);
  }, []);

  // Détection du retour d'authentification direct sur la même fenêtre (si la popup était bloquée)
  useEffect(() => {
    if (window.location.hash && window.location.hash.includes("access_token=")) {
      try {
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const token = hashParams.get("access_token");
        if (token) {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
          void handleProcessAccessToken(token);
        }
      } catch (e) {
        console.warn("Erreur lecture token OAuth direct:", e);
      }
    }
  }, []);

  // Load Facebook JS SDK dynamically
  useEffect(() => {
    if (window.FB) {
      setFbSdkLoaded(true);
      return;
    }

    window.fbAsyncInit = function () {
      window.FB.init({
        appId: FB_APP_ID,
        cookie: true,
        xfbml: true,
        version: "v19.0",
      });
      setFbSdkLoaded(true);
    };

    const id = "facebook-jssdk";
    if (!document.getElementById(id)) {
      const js = document.createElement("script");
      js.id = id;
      js.src = "https://connect.facebook.net/fr_FR/sdk.js";
      js.async = true;
      js.defer = true;
      document.body.appendChild(js);
    }
  }, []);

  // Update pixels list when selected ad account changes
  const currentAdAccount = adAccounts.find((a) => a.id === selectedAdAccountId);
  const availablePixels = currentAdAccount?.pixels || [];

  const otherConfiguredTeams = allTeams.filter(
    (t) =>
      t.id !== team.id &&
      t.metaCapiConfig?.enabled &&
      t.metaCapiConfig?.pixelId &&
      t.metaCapiConfig?.hasAccessToken &&
      t.metaCapiConfig.pixelId !== team.metaCapiConfig?.pixelId
  );

  const handleFbLogin = (forceReauth = false) => {
    setError(null);
    setSuccessMsg(null);
    setLoggingIn(true);

    try {
      const redirectUri = `${window.location.origin}/`;
      let authUrl = `https://www.facebook.com/v19.0/dialog/oauth?client_id=${FB_APP_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=ads_read,ads_management,business_management&response_type=token`;
      if (forceReauth) {
        authUrl += "&auth_type=reauthenticate";
      }

      const width = 650;
      const height = 750;
      const left = Math.max(0, (window.screen.width - width) / 2);
      const top = Math.max(0, (window.screen.height - height) / 2);

      const popup = window.open(
        authUrl,
        "waritrack_meta_oauth",
        `width=${width},height=${height},top=${top},left=${left},toolbar=no,menubar=no,scrollbars=yes,resizable=yes`
      );

      if (!popup || popup.closed || typeof popup.closed === "undefined") {
        // Si le navigateur bloque la popup, redirection pleine page fluide
        window.location.href = authUrl;
      }
    } catch (err: any) {
      setLoggingIn(false);
      setError(err?.message || "Erreur ouverture fenêtre Facebook.");
    }
  };

  const handleCreateExternalBridgeLink = async () => {
    setCreatingBridge(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const functions = getFunctions();
      const createBridgeFn = httpsCallable(functions, "createMetaOAuthBridgeSession");
      const res = (await createBridgeFn({
        teamId: team.id,
        teamName: team.name,
      })) as {
        data: { sessionId: string; secret: string; expiresAt: number };
      };
      setBridgeSession(res.data);
      const url = `${window.location.origin}/?metaBridge=${workspaceId}:${res.data.sessionId}:${res.data.secret}`;
      navigator.clipboard.writeText(url).catch(() => {});
      setCopiedBridgeLink(true);
      setTimeout(() => setCopiedBridgeLink(false), 3000);
    } catch (err: any) {
      setError(err?.message || "Impossible de générer le lien de connexion externe.");
    } finally {
      setCreatingBridge(false);
    }
  };

  const handleReuseTeamPixel = async (sourceTeam: Team) => {
    const sourceCfg = sourceTeam.metaCapiConfig;
    if (!sourceCfg || !sourceCfg.pixelId || !sourceCfg.hasAccessToken) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const db = getDb();
      // Ne recopie jamais un éventuel ancien jeton présent dans le document.
      const publicSourceCfg = { ...(sourceCfg as unknown as Record<string, unknown>) };
      delete publicSourceCfg.accessToken;
      const sharedConfig: MetaCapiConfig = {
        ...(publicSourceCfg as unknown as MetaCapiConfig),
        enabled: true,
        currency: team.currency || sourceCfg.currency || "XOF",
        connectedAt: Date.now(),
      };
      await updateDoc(doc(db, "workspaces", workspaceId, "teams", team.id), {
        metaCapiConfig: sharedConfig,
      });
      setSuccessMsg(
        `✓ Pixel « ${sourceCfg.pixelName || sourceCfg.pixelId} » partagé depuis ${sourceTeam.name} avec succès !`
      );
      if (onConfigSaved) {
        onConfigSaved(sharedConfig);
      }
    } catch (err: any) {
      const f = formatFirebaseError(err);
      setError(`${f.title} : ${f.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleConnectSystemUser = async () => {
    if (!selectedAdAccountId || !selectedPixelId || !userToken) {
      setError("Veuillez sélectionner un compte publicitaire et un pixel.");
      return;
    }

    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    const chosenAccount = adAccounts.find((a) => a.id === selectedAdAccountId);
    const chosenPixel = chosenAccount?.pixels.find((p) => p.id === selectedPixelId);
    const biz = chosenAccount?.business || (businesses.length > 0 ? businesses[0] : undefined);

    try {
      const functions = getFunctions();
      const connectFn = httpsCallable(functions, "connectMetaSystemUser");
      const res = (await connectFn({
        teamId: team.id,
        userAccessToken: userToken,
        businessId: biz?.id,
        businessName: biz?.name,
        adAccountId: selectedAdAccountId,
        adAccountName: chosenAccount?.name,
        pixelId: selectedPixelId,
        pixelName: chosenPixel?.name,
        currency,
        connectedUserName: fbUser?.name,
      })) as { data: { success: boolean; isSystemUser: boolean; message: string; metaCapiConfig: MetaCapiConfig } };

      setSuccessMsg(res.data.message || "✓ Pixel Meta connecté avec succès !");
      if (onConfigSaved && res.data.metaCapiConfig) {
        onConfigSaved(res.data.metaCapiConfig);
      }
    } catch (err: any) {
      setError(err?.message || "Erreur lors de la configuration automatique Meta.");
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    // Si on est dans le panneau de sélection Facebook, tester le pixel sélectionné en priorité
    const pId = (fbUser ? selectedPixelId : null) || selectedPixelId || team.metaCapiConfig?.pixelId || manualPixelId;
    // Si aucun jeton n'est saisi, le serveur utilisera le secret Meta de l'équipe.
    const token = userToken || manualToken;

    if (!pId && !team.metaCapiConfig?.pixelId) {
      setTestResult({ success: false, message: "Aucun pixel sélectionné à tester." });
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const functions = getFunctions();
      const testFn = httpsCallable(functions, "testMetaCapiConnection");
      const res = (await testFn({
        teamId: team.id,
        pixelId: pId ? pId.trim() : undefined,
        accessToken: token ? token.trim() : undefined,
        testEventCode: testCode.trim() || undefined,
        currency: currency.trim() || "XOF",
      })) as { data?: { success?: boolean; error?: string; pixelId?: string } };

      if (res.data && res.data.success === false) {
        throw new Error(res.data.error || "Échec rejeté par Meta Graph API");
      }

      const finalRes = {
        success: true,
        message: '✓ Parfait ! Événement de test reçu par Meta avec succès' + (testCode.trim() ? ' (Code: ' + testCode.trim() + ')' : '') + '. Regardez l\'onglet « Tester les événements » dans votre Gestionnaire d\'événements Meta.',
        testedAt: Date.now(),
        pixelId: res.data?.pixelId || pId,
      };
      setTestResult(finalRes);
      try {
        localStorage.setItem(`meta_capi_test_${team.id}`, JSON.stringify(finalRes));
        if (testCode.trim()) {
          localStorage.setItem(`meta_capi_test_code_${team.id}`, testCode.trim());
          const db = getDb();
          await updateDoc(doc(db, "workspaces", workspaceId, "teams", team.id), {
            "metaCapiConfig.testEventCode": testCode.trim(),
          });
        }
      } catch {}
    } catch (err: any) {
      const errRes = {
        success: false,
        message: err?.message || "Échec test Meta CAPI. Vérifiez que le Pixel et le compte publicitaire sont actifs.",
        testedAt: Date.now(),
      };
      setTestResult(errRes);
      // Ne JAMAIS persister les erreurs de test dans localStorage pour ne pas polluer l'interface
      try {
        localStorage.removeItem(`meta_capi_test_${team.id}`);
      } catch {}
    } finally {
      setTesting(false);
    }
  };

  const [renewingToken, setRenewingToken] = useState(false);

  const handleRenewToken = async () => {
    setRenewingToken(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const functions = getFunctions();
      const renewFn = httpsCallable(functions, "renewMetaCapiToken");
      const res = (await renewFn({ teamId: team.id })) as { data: { success: boolean; message: string; expiresAt?: number } };
      setSuccessMsg(res.data.message || "✓ Jeton renouvelé avec succès pour 60 jours supplémentaires !");
    } catch (err: any) {
      setError(err?.message || "Échec renouvellement du jeton.");
    } finally {
      setRenewingToken(false);
    }
  };

  const handleSaveManual = async () => {
    if (!manualPixelId.trim() || !manualToken.trim()) {
      setError("Veuillez renseigner un Pixel ID et un jeton d'accès Meta (EAAG...).");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const functions = getFunctions();
      const connectFn = httpsCallable<
        {
          teamId: string;
          pixelId: string;
          accessToken: string;
          currency?: string;
          testEventCode?: string;
        },
        { success: boolean; metaCapiConfig: MetaCapiConfig }
      >(functions, "connectMetaManual");

      const res = await connectFn({
        teamId: team.id,
        pixelId: manualPixelId.trim(),
        accessToken: manualToken.trim(),
        currency: currency.trim() || "XOF",
        testEventCode: testCode.trim() || undefined,
      });

      const newConfig = res.data.metaCapiConfig;
      setManualToken("");
      setSuccessMsg(`✓ Pixel Meta « ${newConfig.pixelId} » activé et enregistré avec succès pour l'équipe ${team.name} !`);
      if (onConfigSaved) {
        onConfigSaved(newConfig);
      }
    } catch (err: any) {
      const f = formatFirebaseError(err);
      setError(`${f.title} : ${f.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setSaving(true);
    try {
      const functions = getFunctions();
      const disconnFn = httpsCallable(functions, "disconnectMetaCapi");
      await disconnFn({ teamId: team.id });
      setUserToken(null);
      setFbUser(null);
      setConfirmDisconnectOpen(false);
      setSuccessMsg("Meta CAPI déconnecté.");
      if (onConfigSaved) {
        onConfigSaved({
          enabled: false,
          pixelId: "",
          hasAccessToken: false,
        });
      }
    } catch (err: any) {
      const f = formatFirebaseError(err);
      setError(`${f.title} : ${f.message}`);
    } finally {
      setSaving(false);
    }
  };

  const isAlreadyConfigured = Boolean(team.metaCapiConfig?.enabled && team.metaCapiConfig?.pixelId);

  const currentOwner = resolveMetaEventOwner(team.metaCapiConfig);
  const azifyEvidence = useMemo(
    () => countAzifyPurchaseEvidence(orders, team.id, Date.now() - 30 * 24 * 3600 * 1000),
    [orders, team.id]
  );
  const ownerConfigured = Boolean(team.metaCapiConfig?.eventOwner);

  const handleSaveEventOwner = async (owner: MetaEventOwner) => {
    setSavingOwner(owner);
    setError(null);
    setSuccessMsg(null);
    try {
      const baseConfig: MetaCapiConfig = {
        enabled: false,
        pixelId: "",
        ...(team.metaCapiConfig || {}),
      };
      delete (baseConfig as any).accessToken;
      const nextConfig: MetaCapiConfig = {
        ...baseConfig,
        eventOwner: owner,
        eventOwnerSource: "manual",
        eventOwnerUpdatedAt: Date.now(),
      };
      await setDoc(
        doc(getDb(), "workspaces", workspaceId, "teams", team.id),
        { metaCapiConfig: nextConfig },
        { merge: true }
      );
      setSuccessMsg(
        owner === "azify"
          ? "✓ Azify est propriétaire des événements Meta. WariTrack n'enverra plus rien."
          : owner === "waritrack"
            ? "✓ WariTrack envoie Purchase à la livraison et Confirmé au closing."
            : "✓ Aucun événement Meta ne sera envoyé par WariTrack."
      );
      if (onConfigSaved) onConfigSaved(nextConfig);
    } catch (err: any) {
      const f = formatFirebaseError(err);
      setError(`${f.title} : ${f.message}`);
    } finally {
      setSavingOwner(null);
    }
  };

  const ownerLabel =
    currentOwner === "azify"
      ? "Azify"
      : currentOwner === "waritrack"
        ? "WariTrack"
        : "Aucun envoi";

  const ownerOptions: Array<{
    value: MetaEventOwner;
    title: string;
    desc: string;
    icon: string;
  }> = [
    {
      value: "waritrack",
      title: "WariTrack",
      desc: "Purchase à la livraison + Confirmé au closing. Azify doit rester en Lead uniquement.",
      icon: "🛡️",
    },
    {
      value: "azify",
      title: "Azify",
      desc: "Azify envoie tout. WariTrack n'envoie rien et transmet le signal de livraison.",
      icon: "🎯",
    },
    {
      value: "none",
      title: "Aucun",
      desc: "Aucun événement Meta. Utile en pause ou en test sans pixel.",
      icon: "⏸️",
    },
  ];

  return (
    <div className="space-y-4 rounded-xl border border-surface-border bg-surface p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-brand" />
            <h4 className="text-sm font-semibold text-slate-200">Meta Conversions API (CAPI) Automatique</h4>
            {isAlreadyConfigured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400 border border-emerald-500/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {currentOwner === "azify" ? "Pixel connecté · non utilisé" : "Actif"}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {currentOwner === "waritrack"
              ? "WariTrack envoie automatiquement Purchase à la livraison réelle et Confirmé au closing."
              : currentOwner === "azify"
                ? "Azify est propriétaire des événements Meta : WariTrack n'envoie aucun Purchase ni Confirmé."
                : "Aucun événement Meta n'est envoyé pour cette équipe, même si un pixel reste connecté."}
          </p>
        </div>
      </div>

      {/* Propriétaire unique des événements Meta : anti-double envoi */}
      <div className="rounded-xl border border-surface-border bg-surface-raised p-3.5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-brand" />
              <p className="text-xs font-semibold text-slate-200">Qui envoie les événements Meta ?</p>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  currentOwner === "azify"
                    ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                    : currentOwner === "waritrack"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-slate-500/30 bg-slate-500/10 text-slate-300"
                }`}
              >
                {ownerLabel}
                {!ownerConfigured ? " · à confirmer" : ""}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Un seul émetteur par équipe. C'est ce réglage qui garantit l'absence de double Purchase.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {ownerOptions.map((opt) => {
            const active = currentOwner === opt.value;
            const busy = savingOwner === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={Boolean(savingOwner)}
                onClick={() => handleSaveEventOwner(opt.value)}
                className={`relative rounded-lg border p-3 text-left transition-all disabled:opacity-60 cursor-pointer ${
                  active
                    ? "border-brand bg-brand/10"
                    : "border-surface-border bg-surface hover:border-slate-500"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-200">
                    {opt.icon} {opt.title}
                  </span>
                  {active ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-brand" />
                  ) : busy ? (
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-400">{opt.desc}</p>
              </button>
            );
          })}
        </div>

        {currentOwner === "waritrack" && azifyEvidence > 0 && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
            ⚠️ <strong>{azifyEvidence} commande(s) récente(s)</strong> portent la preuve qu'Azify a déjà
            envoyé Purchase. En mode WariTrack, un double envoi reste possible. Passez Azify en{" "}
            <strong>Lead uniquement</strong> ou choisissez le mode Azify.
            <button
              type="button"
              onClick={() => handleSaveEventOwner("azify")}
              className="ml-1 font-bold underline"
            >
              Corriger
            </button>
          </div>
        )}
        {currentOwner === "azify" && azifyEvidence > 0 && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200">
            ✓ Cohérent : Azify envoie Purchase, WariTrack reste muet.
          </div>
        )}
        {currentOwner === "azify" && isAlreadyConfigured && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
            Le pixel reste connecté à WariTrack, mais <strong>aucun événement ne sera envoyé</strong>.
            Vous pouvez le déconnecter pour éviter toute confusion.
          </div>
        )}
        {currentOwner === "waritrack" && !isAlreadyConfigured && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
            Mode WariTrack sélectionné, mais aucun pixel actif : aucun événement ne partira.
            Connectez un pixel ci-dessous.
          </div>
        )}
        {currentOwner === "none" && (
          <div className="rounded-lg border border-slate-500/30 bg-slate-500/10 p-2.5 text-[11px] text-slate-300">
            Aucun événement Meta ne sera envoyé. Vérifiez qu'Azify est également désactivé pour cette équipe.
          </div>
        )}
      </div>

      {/* ÉTAT 1 : Déjà connecté et actif */}
      {isAlreadyConfigured && !fbUser && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-emerald-300">
                Pixel connecté : {team.metaCapiConfig?.pixelName || team.metaCapiConfig?.pixelId}
              </p>
              <p className="text-[11px] text-slate-400 font-mono">
                ID : {team.metaCapiConfig?.pixelId} {team.metaCapiConfig?.adAccountName ? `• Compte : ${team.metaCapiConfig?.adAccountName}` : ""}
              </p>
            </div>
            {team.metaCapiConfig?.isSystemUser ? (
              <span className="rounded-md bg-slate-800 px-2.5 py-1 text-[10px] font-mono text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Jeton permanent (Bot)
              </span>
            ) : (
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-slate-800 px-2.5 py-1 text-[10px] font-mono text-blue-300 border border-blue-500/30 flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-pulse" />
                  Jeton 60j • {team.metaCapiConfig?.tokenExpiresAt ? `${Math.max(0, Math.ceil((Number(team.metaCapiConfig.tokenExpiresAt) - Date.now()) / (86400 * 1000)))}j restants (Auto-renouvelé)` : "Renouvellement auto quotidien actif"}
                </span>
                <button
                  type="button"
                  disabled={renewingToken}
                  onClick={handleRenewToken}
                  className="rounded-md border border-blue-500/40 bg-blue-500/10 px-2 py-1 text-[10px] font-semibold text-blue-300 hover:bg-blue-500/20 disabled:opacity-50 transition-colors cursor-pointer"
                  title="Prolonger le jeton de 60 jours dès maintenant"
                >
                  {renewingToken ? "Renouvellement..." : "🔄 Renouveler"}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={testCode}
                onChange={(e) => setTestCode(e.target.value)}
                placeholder="Code test (ex: TEST12345)"
                className="w-44 rounded-lg border border-surface-border bg-surface px-2.5 py-1.5 text-xs text-slate-100 font-mono outline-none focus:border-brand"
              />
              <button
                type="button"
                disabled={testing}
                onClick={handleTestConnection}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-600/30 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {testing ? "Test en cours..." : "🧪 Tester l'événement Meta"}
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setUserToken(null);
                setFbUser(null);
                handleFbLogin(false);
              }}
              className="rounded-lg border border-surface-border bg-surface-raised px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 transition-colors"
            >
              Changer de Pixel
            </button>

            <button
              type="button"
              disabled={creatingBridge}
              onClick={() => {
                setUserToken(null);
                setFbUser(null);
                void handleCreateExternalBridgeLink();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-500/20 transition-colors"
            >
              <Link2 className="h-3.5 w-3.5" />
              {creatingBridge ? "Génération..." : "Lien externe (Incognito / Autre navigateur)"}
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmDisconnectOpen(true)}
              className="rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/10 transition-colors ml-auto"
            >
              Désactiver
            </button>
          </div>

          {testResult && (
            <div
              className={`rounded-lg border p-3 text-xs flex items-start justify-between gap-3 ${
                testResult.success
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-red-500/30 bg-red-500/10 text-red-400"
              }`}
            >
              <div>
                <p className="font-medium">{testResult.message}</p>
                {testResult.testedAt && (
                  <p className="text-[10px] text-slate-400 mt-1">
                    Dernière vérification enregistrée : {new Date(testResult.testedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTestResult(null)}
                className="text-slate-400 hover:text-slate-200 text-xs shrink-0 cursor-pointer"
                title="Masquer"
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      {/* ÉTAT 2 : Formulaire de connexion automatique + Lien Externe Multi-Navigateur */}
      {!isAlreadyConfigured && !fbUser && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-500/20 bg-blue-50/50 dark:bg-blue-950/20 p-5 text-center space-y-3.5">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-blue-600/20 text-blue-600 dark:text-blue-400">
            <svg className="h-5 w-5 fill-current" viewBox="0 0 24 24">
              <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
            </svg>
          </div>
          <div>
            <h5 className="text-sm font-bold text-slate-900 dark:text-slate-100">Connexion Meta en 1 clic</h5>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-md mx-auto">
              Connectez votre compte Facebook ici, ou générez un lien externe pour vous connecter depuis une fenêtre Incognito, un autre navigateur (Brave, Firefox, AdsPower) ou un autre profil Chrome.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={loggingIn}
              onClick={() => handleFbLogin(false)}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition-all disabled:opacity-50"
            >
              <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
              </svg>
              {loggingIn ? "Connexion Facebook en cours..." : "Se connecter avec Facebook"}
            </button>

            <button
              type="button"
              disabled={creatingBridge}
              onClick={handleCreateExternalBridgeLink}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-blue-500/40 bg-white dark:bg-surface/80 hover:bg-slate-50 dark:hover:bg-surface px-3.5 py-2.5 text-xs font-bold text-slate-800 dark:text-blue-300 transition-all disabled:opacity-50 shadow-2xs"
            >
              <Link2 className="h-4 w-4" />
              {creatingBridge ? "Création du lien..." : "Générer un lien de connexion externe"}
            </button>
          </div>

          <div className="pt-0.5">
            <button
              type="button"
              disabled={loggingIn}
              onClick={() => handleFbLogin(true)}
              className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2 transition-colors"
            >
              <RefreshCw className="h-3 w-3" />
              Forcer la reconnexion d'un autre compte Facebook sur ce navigateur
            </button>
          </div>
        </div>
      )}

      {/* PANNEAU PASSERELLE EXTERNE EN ATTENTE (Incognito / Autre Navigateur) */}
      {bridgeSession && (
        <div className="rounded-xl border border-blue-500/40 bg-surface-raised p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-500" />
              </span>
              <p className="text-xs font-semibold text-blue-300">
                En attente de connexion Facebook depuis l'autre navigateur…
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBridgeSession(null)}
              className="rounded-lg p-1 text-slate-400 hover:bg-surface hover:text-slate-200"
              title="Fermer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Copiez ce lien à usage unique et collez-le dans une <strong>fenêtre de navigation privée (Incognito)</strong>, un <strong>autre navigateur</strong> (Brave, Firefox, Edge, AdsPower) ou un <strong>autre profil Chrome</strong>. Dès que vous y autoriserez Facebook, vos comptes publicitaires et Pixels s'afficheront <strong>automatiquement ici en temps réel</strong>.
          </p>

          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={`${window.location.origin}/?metaBridge=${workspaceId}:${bridgeSession.sessionId}:${bridgeSession.secret}`}
              onClick={(e) => (e.target as HTMLInputElement).select()}
              className="flex-1 rounded-lg border border-surface-border bg-surface px-3 py-2 font-mono text-[11px] text-slate-200 outline-none"
            />
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/?metaBridge=${workspaceId}:${bridgeSession.sessionId}:${bridgeSession.secret}`;
                navigator.clipboard.writeText(url).catch(() => {});
                setCopiedBridgeLink(true);
                setTimeout(() => setCopiedBridgeLink(false), 2500);
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-hover transition-colors"
            >
              {copiedBridgeLink ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copié !
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copier le lien
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* PARTAGE MULTI-ÉQUIPES EN 1 CLIC (Si une autre équipe a déjà un Pixel actif) */}
      {otherConfiguredTeams.length > 0 && !fbUser && (
        <div className="rounded-xl border border-surface-border bg-surface-raised p-3.5 space-y-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-brand" />
            <p className="text-xs font-semibold text-slate-200">
              Partager / Réutiliser un Pixel déjà connecté sur une autre équipe
            </p>
          </div>
          <p className="text-[11px] text-slate-400">
            Si plusieurs équipes utilisent le même Business Manager ou le même Pixel, activez-le en 1 clic sur {team.name} sans vous reconnecter :
          </p>
          <div className="flex flex-wrap gap-2">
            {otherConfiguredTeams.map((otherTeam) => (
              <button
                key={otherTeam.id}
                type="button"
                disabled={saving}
                onClick={() => handleReuseTeamPixel(otherTeam)}
                className="inline-flex items-center gap-2 rounded-lg border border-brand/30 bg-brand/10 hover:bg-brand/20 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors disabled:opacity-50"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>
                  Utiliser le Pixel de <strong>{otherTeam.name}</strong> ({otherTeam.metaCapiConfig?.pixelName || otherTeam.metaCapiConfig?.pixelId})
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ÉTAT 3 : Connecté à Facebook, sélection du Compte et du Pixel */}
      {fbUser && (
        <div className="space-y-4 rounded-xl border border-surface-border bg-surface-raised p-4">
          {isAlreadyConfigured && (
            <div className="flex items-center justify-between rounded-lg border border-blue-500/20 bg-blue-500/5 px-3 py-2 text-xs text-blue-300">
              <span>Pixel actuellement actif : <strong>{team.metaCapiConfig?.pixelName || team.metaCapiConfig?.pixelId}</strong></span>
              <button
                type="button"
                onClick={() => {
                  setFbUser(null);
                  setUserToken(null);
                }}
                className="text-[11px] underline hover:text-white cursor-pointer"
              >
                ✕ Conserver le Pixel actuel
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-border pb-3">
            <div className="flex items-center gap-2.5">
              {fbUser.picture && (
                <img src={fbUser.picture} alt="" className="h-8 w-8 rounded-full border border-surface-border" />
              )}
              <div>
                <p className="text-xs font-semibold text-slate-100">{fbUser.name}</p>
                <p className="text-[10px] text-emerald-400">✓ Authentifié Facebook — Sélectionnez le compte pub & Pixel</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setFbUser(null);
                  setUserToken(null);
                  void handleCreateExternalBridgeLink();
                }}
                className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                <Link2 className="h-3.5 w-3.5" />
                Lien externe
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    if (window.FB && window.FB.getAccessToken && window.FB.getAccessToken()) {
                      window.FB.logout();
                    }
                  } catch (e) {}
                  setFbUser(null);
                  setUserToken(null);
                }}
                className="text-xs text-slate-400 hover:text-slate-200 transition-colors"
              >
                Changer de compte Facebook
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {/* 1. Compte Publicitaire */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-200">
                  1. Compte Publicitaire ({adAccounts.length} détecté{adAccounts.length > 1 ? "s" : ""})
                </label>
                <button
                  type="button"
                  disabled={refreshingPixels}
                  onClick={handleRefreshPixels}
                  className="text-[11px] text-blue-400 hover:text-blue-300 transition-colors inline-flex items-center gap-1"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingPixels ? "animate-spin" : ""}`} />
                  Actualiser les Pixels
                </button>
              </div>

              {adAccounts.length === 0 ? (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-300">
                  Aucun compte publicitaire n'est rattaché à ce profil Facebook. Vérifiez que votre profil a les droits Admin dans le Business Manager.
                </div>
              ) : (
                <select
                  value={selectedAdAccountId}
                  onChange={(e) => {
                    const accId = e.target.value;
                    setSelectedAdAccountId(accId);
                    const acc = adAccounts.find((a) => a.id === accId);
                    if (acc?.currency) setCurrency(acc.currency);
                    if (acc?.pixels && acc.pixels.length > 0) {
                      setSelectedPixelId(acc.pixels[0].id);
                    } else {
                      setSelectedPixelId("");
                    }
                  }}
                  className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2.5 text-sm font-medium text-slate-100 outline-none focus:border-brand shadow-sm"
                >
                  {adAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} (act_{acc.accountId}) {acc.business ? `• ${acc.business.name}` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 2. Pixel Meta ou Dataset */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                  <span>2. Pixel Meta / Jeu de données (Dataset)</span>
                  {availablePixels.length > 0 && (
                    <span className="text-[10px] text-emerald-400 font-semibold bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                      ✓ {availablePixels.length} Pixel{availablePixels.length > 1 ? "s" : ""} détecté{availablePixels.length > 1 ? "s" : ""}
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  disabled={refreshingPixels}
                  onClick={handleRefreshPixels}
                  className="text-[11px] font-semibold text-blue-400 hover:text-blue-300 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  title="Interroge Meta en temps réel pour synchroniser les nouveaux Pixels créés"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingPixels ? "animate-spin" : ""}`} />
                  <span>{refreshingPixels ? "Synchronisation..." : "🔄 Synchroniser les nouveaux Pixels"}</span>
                </button>
              </div>

              {availablePixels.length > 0 && !isManualPixelMode ? (
                <div className="space-y-2.5">
                  <select
                    value={selectedPixelId}
                    onChange={(e) => {
                      setTestResult(null);
                      setError(null);
                      if (e.target.value === "__custom__") {
                        setIsManualPixelMode(true);
                        setSelectedPixelId("");
                      } else {
                        setSelectedPixelId(e.target.value);
                      }
                    }}
                    className="w-full rounded-xl border border-surface-border bg-surface px-3.5 py-2.5 text-sm font-semibold text-slate-100 outline-none focus:border-brand shadow-sm font-mono cursor-pointer"
                  >
                    {availablePixels.map((pix) => (
                      <option key={pix.id} value={pix.id}>
                        {pix.name} (ID: {pix.id})
                      </option>
                    ))}
                    <option value="__custom__">➕ Saisir un autre ID de Pixel manuellement...</option>
                  </select>

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <button
                      type="button"
                      onClick={() => {
                        setIsManualPixelMode(true);
                        setSelectedPixelId("");
                      }}
                      className="text-blue-400 hover:underline hover:text-blue-300 transition-colors cursor-pointer"
                    >
                      Vous ne trouvez pas votre Pixel ? ➕ Saisir l&apos;ID manuellement
                    </button>
                    <a
                      href="https://business.facebook.com/events_manager2/list/dataset/create"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-slate-400 hover:text-slate-200 underline transition-colors"
                    >
                      Créer un Pixel sur Meta Events Manager ↗
                    </a>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-200">
                      Entrez l&apos;ID de votre Pixel ou Dataset Facebook :
                    </p>
                    {/^d{14,17}$/.test(selectedPixelId.trim()) ? (
                      <span className="text-[11px] font-bold text-emerald-400">✓ Format valide (15-16 chiffres)</span>
                    ) : selectedPixelId.trim().length > 0 ? (
                      <span className="text-[11px] text-amber-400">Format attendu : 15 à 16 chiffres</span>
                    ) : null}
                  </div>

                  <input
                    type="text"
                    placeholder="ex: 1055198566876012"
                    value={selectedPixelId}
                    onChange={(e) => setSelectedPixelId(e.target.value.replace(/\D/g, ""))}
                    className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2.5 font-mono text-sm font-semibold text-slate-100 outline-none focus:border-brand"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-surface-border/60 text-[11px]">
                    <div className="flex items-center gap-2">
                      <a
                        href="https://business.facebook.com/events_manager2/list/dataset/create"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400 hover:underline hover:text-blue-300 font-medium"
                      >
                        Créer un Pixel sur Meta Events Manager ↗
                      </a>
                      <span className="text-slate-600">·</span>
                      <button
                        type="button"
                        disabled={refreshingPixels}
                        onClick={handleRefreshPixels}
                        className="text-slate-300 hover:text-white underline cursor-pointer"
                      >
                        {refreshingPixels ? "Recherche en cours..." : "Actualiser dès création"}
                      </button>
                    </div>

                    {availablePixels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsManualPixelMode(false);
                          if (availablePixels.length > 0) {
                            setSelectedPixelId(availablePixels[0].id);
                          }
                        }}
                        className="text-emerald-400 hover:underline font-semibold cursor-pointer"
                      >
                        ← Revenir à la sélection dans la liste ({availablePixels.length} disponible{availablePixels.length > 1 ? "s" : ""})
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 3. Devise & Code de test */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Devise de suivi COD</label>
                <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                  {["XOF", "XAF", "GNF", "EUR", "USD"].map((curr) => (
                    <button
                      key={curr}
                      type="button"
                      onClick={() => setCurrency(curr)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                        currency === curr
                          ? "bg-brand text-white shadow-sm"
                          : "border border-surface-border bg-surface text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {curr}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  placeholder="XOF"
                  className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2 text-sm text-slate-100 uppercase font-mono outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Code de test Events Manager (optionnel)</label>
                <p className="text-[10px] text-slate-400 mb-1.5">Pour tester en temps réel dans l'onglet « Tester les évènements »</p>
                <input
                  type="text"
                  value={testCode}
                  onChange={(e) => setTestCode(e.target.value)}
                  placeholder="ex: TEST12345"
                  className="w-full rounded-lg border border-surface-border bg-surface px-3 py-2 text-sm text-slate-100 font-mono outline-none focus:border-brand"
                />
              </div>
            </div>

            {/* Boutons d'action pour le Pixel sélectionné */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                disabled={testing || !selectedPixelId || selectedPixelId === "__custom__"}
                onClick={handleTestConnection}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 py-2.5 text-xs font-bold text-emerald-300 disabled:opacity-50 transition-all cursor-pointer"
              >
                <Activity className="h-4 w-4 text-emerald-400" />
                <span>{testing ? "Test en cours..." : "🧪 Tester ce Pixel d'abord"}</span>
              </button>
              <button
                type="button"
                disabled={saving || !selectedAdAccountId || !selectedPixelId || selectedPixelId === "__custom__"}
                onClick={handleConnectSystemUser}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand hover:bg-brand-hover py-2.5 text-xs font-bold text-white shadow-lg shadow-brand/20 disabled:opacity-50 transition-all cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                <span>{saving ? "Liaison en cours..." : "🚀 Activer et lier ce Pixel"}</span>
              </button>
            </div>
            {testResult && (
              <div
                className={`rounded-lg border p-3 text-xs flex items-start justify-between gap-3 ${
                  testResult.success
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-red-500/30 bg-red-500/10 text-red-400"
                }`}
              >
                <div>
                  <p className="font-medium">{testResult.message}</p>
                  {testResult.testedAt && (
                    <p className="text-[10px] text-slate-400 mt-1">
                      Vérifié à : {new Date(testResult.testedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setTestResult(null)}
                  className="text-slate-400 hover:text-slate-200 text-xs shrink-0 cursor-pointer"
                  title="Masquer"
                >
                  ✕
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Messages d'erreur et succès */}
      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">
          ⚠️ {error}
        </div>
      )}

      {successMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
          {successMsg}
        </div>
      )}

      {/* Accordéon Mode Manuel (Avancé) */}
      <div className="border-t border-surface-border pt-3">
        <button
          type="button"
          onClick={() => setShowManual(!showManual)}
          className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1"
        >
          <span>{showManual ? "▾" : "▸"}</span>
          <span>Configuration manuelle (avancée)</span>
        </button>

        {showManual && (
          <div className="mt-3 space-y-3 rounded-lg border border-surface-border bg-surface p-3 text-xs">
            <div>
              <label className="mb-1 block text-slate-400">Meta Pixel ID</label>
              <input
                type="text"
                placeholder="123456789012345"
                value={manualPixelId}
                onChange={(e) => setManualPixelId(e.target.value)}
                className="w-full rounded-md border border-surface-border bg-surface-raised px-2.5 py-1.5 text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Jeton d'accès (EAAG...)</label>
              <input
                type="password"
                placeholder="EAAG..."
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                className="w-full rounded-md border border-surface-border bg-surface-raised px-2.5 py-1.5 font-mono text-slate-100 outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={testing || !manualPixelId || !manualToken}
                onClick={handleTestConnection}
                className="rounded-md border border-surface-border py-2 text-xs font-medium text-slate-200 hover:bg-surface-raised transition-colors disabled:opacity-50"
              >
                {testing ? "Test en cours..." : "🧪 Tester d'abord"}
              </button>
              <button
                type="button"
                disabled={saving || !manualPixelId || !manualToken}
                onClick={handleSaveManual}
                className="rounded-md bg-brand py-2 text-xs font-semibold text-white hover:bg-brand-hover transition-colors disabled:opacity-50 shadow-sm"
              >
                {saving ? "Enregistrement..." : "💾 Enregistrer & Activer"}
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmDisconnectOpen}
        title="Désactiver Meta CAPI"
        message="Voulez-vous vraiment déconnecter le Pixel Meta pour cette équipe ?"
        confirmLabel="Désactiver"
        danger
        loading={saving}
        onConfirm={handleDisconnect}
        onCancel={() => setConfirmDisconnectOpen(false)}
      />
    </div>
  );
}
