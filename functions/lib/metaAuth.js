"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchMetaAdAccountsAndPixels = fetchMetaAdAccountsAndPixels;
exports.setupMetaSystemUserAndPixel = setupMetaSystemUserAndPixel;
exports.disconnectMetaCapiConfig = disconnectMetaCapiConfig;
exports.getMetaAccessToken = getMetaAccessToken;
exports.refreshMetaToken = refreshMetaToken;
exports.renewAllExpiringMetaTokens = renewAllExpiringMetaTokens;
const admin = __importStar(require("firebase-admin"));
const GRAPH_API_VERSION = "v19.0";
// Aucun secret en dur : les valeurs viennent uniquement de l'environnement
// serveur (Firebase secrets / variables d'environnement Vercel).
const FB_APP_ID = (process.env.FB_APP_ID || "").trim();
const FB_APP_SECRET = (process.env.FB_APP_SECRET || "").trim();
function requireFbAppCredentials() {
    if (!FB_APP_ID || !FB_APP_SECRET) {
        throw new Error("FB_APP_ID et FB_APP_SECRET doivent être configurés dans les variables d'environnement serveur.");
    }
}
async function fetchMetaAdAccountsAndPixels(userAccessToken) {
    if (!userAccessToken) {
        throw new Error("Token d'accès utilisateur manquant.");
    }
    // 1. Récupérer le profil utilisateur Facebook
    const meRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/me?fields=id,name,picture&access_token=${encodeURIComponent(userAccessToken)}`);
    const meData = (await meRes.json());
    if (!meRes.ok) {
        throw new Error(meData?.error?.message || "Impossible de récupérer le profil Facebook.");
    }
    // 2. Récupérer les Business Managers
    let businesses = [];
    try {
        const bizRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/me/businesses?fields=id,name&access_token=${encodeURIComponent(userAccessToken)}`);
        const bizData = (await bizRes.json());
        if (bizRes.ok && Array.isArray(bizData?.data)) {
            businesses = bizData.data.map((b) => ({ id: b.id, name: b.name }));
        }
    }
    catch (err) {
        console.warn("Erreur fetch businesses:", err);
    }
    // 3. Récupérer les comptes publicitaires
    const adAccountsRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/me/adaccounts?fields=id,name,account_id,currency,business&access_token=${encodeURIComponent(userAccessToken)}`);
    const adAccountsData = (await adAccountsRes.json());
    if (!adAccountsRes.ok) {
        throw new Error(adAccountsData?.error?.message || "Impossible de récupérer les comptes publicitaires.");
    }
    const rawAccounts = Array.isArray(adAccountsData?.data) ? adAccountsData.data : [];
    // 4a. Récupérer les Pixels et Datasets globaux du profil et de TOUS les Business Managers
    const globalPixelMap = new Map();
    // 4a.1 Profil utilisateur /me/adspixels
    try {
        const mePixRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/me/adspixels?fields=id,name&access_token=${encodeURIComponent(userAccessToken)}`);
        const mePixData = (await mePixRes.json());
        if (mePixRes.ok && Array.isArray(mePixData?.data)) {
            for (const p of mePixData.data) {
                if (p?.id && !globalPixelMap.has(p.id)) {
                    globalPixelMap.set(p.id, { id: p.id, name: p.name || `Pixel ${p.id}` });
                }
            }
        }
    }
    catch (err) {
        console.warn("Erreur fetch /me/adspixels:", err);
    }
    // 4a.2 TOUS les Business Managers (adspixels, datasets, owned_pixels, client_pixels)
    await Promise.all(businesses.map(async (biz) => {
        const bizEndpoints = [
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${biz.id}/datasets?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${biz.id}/adspixels?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${biz.id}/owned_pixels?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${biz.id}/client_pixels?fields=id,name`,
        ];
        await Promise.all(bizEndpoints.map(async (url) => {
            try {
                const r = await fetch(`${url}&access_token=${encodeURIComponent(userAccessToken)}`);
                const d = (await r.json());
                if (r.ok && Array.isArray(d?.data)) {
                    for (const p of d.data) {
                        if (p?.id && !globalPixelMap.has(p.id)) {
                            globalPixelMap.set(p.id, { id: p.id, name: p.name || `Dataset ${p.id}` });
                        }
                    }
                }
            }
            catch (_) { }
        }));
    }));
    // 4b. Pour chaque compte pub, récupérer ses pixels et jeux de données (datasets) associés
    const adAccounts = await Promise.all(rawAccounts.map(async (acc) => {
        const pixelMap = new Map();
        const cleanId = (acc.account_id || acc.id || "").replace("act_", "");
        const fullId = `act_${cleanId}`;
        const endpoints = [
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${fullId}/adspixels?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${fullId}/datasets?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${fullId}/customconversions?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${cleanId}/adspixels?fields=id,name`,
            `https://graph.facebook.com/${GRAPH_API_VERSION}/${cleanId}/datasets?fields=id,name`,
        ];
        if (acc.business?.id) {
            endpoints.push(`https://graph.facebook.com/${GRAPH_API_VERSION}/${acc.business.id}/datasets?fields=id,name`, `https://graph.facebook.com/${GRAPH_API_VERSION}/${acc.business.id}/adspixels?fields=id,name`, `https://graph.facebook.com/${GRAPH_API_VERSION}/${acc.business.id}/owned_pixels?fields=id,name`);
        }
        await Promise.all(endpoints.map(async (url) => {
            try {
                const pixRes = await fetch(`${url}&access_token=${encodeURIComponent(userAccessToken)}`);
                const pixData = (await pixRes.json());
                if (pixRes.ok && Array.isArray(pixData?.data)) {
                    for (const p of pixData.data) {
                        if (p?.id && !pixelMap.has(p.id)) {
                            pixelMap.set(p.id, { id: p.id, name: p.name || `Pixel ${p.id}` });
                        }
                    }
                }
            }
            catch (err) {
                // Ignorer silencieusement si un endpoint spécifique n'est pas applicable
            }
        }));
        // Si le compte n'a pas de pixel propre rattaché, il hérite des pixels / datasets du Business Manager et du profil
        for (const [id, pix] of globalPixelMap.entries()) {
            if (!pixelMap.has(id)) {
                pixelMap.set(id, pix);
            }
        }
        const pixels = Array.from(pixelMap.values());
        return {
            id: fullId,
            accountId: cleanId,
            name: acc.name || `Compte ${cleanId}`,
            currency: acc.currency,
            business: acc.business ? { id: acc.business.id, name: acc.business.name } : undefined,
            pixels,
        };
    }));
    return {
        user: {
            id: meData.id,
            name: meData.name,
            picture: meData.picture?.data?.url,
        },
        businesses,
        adAccounts,
    };
}
async function setupMetaSystemUserAndPixel(params) {
    requireFbAppCredentials();
    const { workspaceId, teamId, userAccessToken, businessId, businessName, adAccountId, adAccountName, pixelId, pixelName, currency = "XOF", connectedUserName, } = params;
    if (!workspaceId || !teamId || !userAccessToken || !adAccountId || !pixelId) {
        throw new Error("Paramètres requis manquants pour la configuration Meta.");
    }
    let finalAccessToken = "";
    let isSystemUser = false;
    let systemUserId = "";
    let tokenExpiresAt = null;
    const cleanAdAccountId = adAccountId.replace("act_", "");
    // =========================================================================
    // CAS A : Tentative de création du Système Utilisateur (Jeton PERMANENT)
    // =========================================================================
    if (businessId) {
        try {
            console.log(`Tentative Système Utilisateur sur Business Manager ${businessId}...`);
            // 1. Vérifier si un Système Utilisateur "Ecom COD Bot" existe déjà
            const listSuRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${businessId}/system_users?access_token=${encodeURIComponent(userAccessToken)}`);
            const listSuData = (await listSuRes.json());
            if (listSuRes.ok && Array.isArray(listSuData?.data)) {
                const existingSu = listSuData.data.find((su) => /Ecom.*COD.*Bot|EcomCOD/i.test(su.name));
                if (existingSu) {
                    systemUserId = existingSu.id;
                    console.log(`Système Utilisateur existant trouvé: ${systemUserId}`);
                }
            }
            // 2. Si non existant, créer le Système Utilisateur
            if (!systemUserId) {
                let createSuRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${businessId}/system_users`, {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                        name: "Ecom COD Bot",
                        role: "ADMIN",
                        access_token: userAccessToken,
                    }),
                });
                let createSuData = (await createSuRes.json());
                if (!createSuRes.ok) {
                    console.warn("Création SU ADMIN échouée, tentative EMPLOYEE:", createSuData?.error?.message);
                    createSuRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${businessId}/system_users`, {
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded" },
                        body: new URLSearchParams({
                            name: "Ecom COD Bot",
                            role: "EMPLOYEE",
                            access_token: userAccessToken,
                        }),
                    });
                    createSuData = await createSuRes.json();
                }
                if (createSuRes.ok && createSuData?.id) {
                    systemUserId = createSuData.id;
                    console.log(`Système Utilisateur créé avec succès: ${systemUserId}`);
                }
                else {
                    console.warn("Échec création Système Utilisateur:", createSuData?.error?.message);
                }
            }
            // 3. Si on a un Système Utilisateur, lui assigner le compte publicitaire
            if (systemUserId) {
                try {
                    const assignRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${businessId}/system_users/${systemUserId}/assigned_ads_accounts`, {
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded" },
                        body: new URLSearchParams({
                            adaccount_id: cleanAdAccountId,
                            tasks: JSON.stringify(["MANAGE"]),
                            access_token: userAccessToken,
                        }),
                    });
                    const assignData = (await assignRes.json());
                    console.log("Résultat assignation compte pub au SU:", assignData);
                }
                catch (err) {
                    console.warn("Erreur assignation compte pub:", err);
                }
                // 4. Générer le jeton permanent du Système Utilisateur
                const tokenRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${systemUserId}/access_tokens`, {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                        client_id: FB_APP_ID,
                        client_secret: FB_APP_SECRET,
                        scope: "ads_management,ads_read",
                        access_token: userAccessToken,
                    }),
                });
                const tokenData = (await tokenRes.json());
                if (tokenRes.ok && tokenData?.access_token) {
                    finalAccessToken = tokenData.access_token;
                    isSystemUser = true;
                    console.log("✓ Jeton Système Utilisateur permanent généré avec succès !");
                }
                else {
                    console.warn("Génération jeton SU échouée:", tokenData?.error?.message);
                }
            }
        }
        catch (suErr) {
            console.warn("Erreur globale flux Système Utilisateur:", suErr);
        }
    }
    // =========================================================================
    // CAS B : Fallback vers jeton étendu 60 jours
    // =========================================================================
    if (!finalAccessToken) {
        console.log("Génération jeton étendu 60 jours en fallback...");
        const exchangeUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token?grant_type=fb_exchange_token&client_id=${FB_APP_ID}&client_secret=${FB_APP_SECRET}&fb_exchange_token=${encodeURIComponent(userAccessToken)}`;
        const exchangeRes = await fetch(exchangeUrl);
        const exchangeData = (await exchangeRes.json());
        if (exchangeRes.ok && exchangeData?.access_token) {
            finalAccessToken = exchangeData.access_token;
            isSystemUser = false;
            const expiresInSec = Number(exchangeData.expires_in) || 60 * 86400;
            tokenExpiresAt = Date.now() + expiresInSec * 1000;
            console.log("✓ Jeton étendu 60 jours obtenu avec succès !");
        }
        else {
            console.warn("Échec token 60 jours, utilisation directe du token utilisateur:", exchangeData?.error?.message);
            finalAccessToken = userAccessToken;
            isSystemUser = false;
        }
    }
    // =========================================================================
    // Sauvegarde sécurisée dans Firestore
    // =========================================================================
    const db = admin.firestore();
    const teamRef = db.collection("workspaces").doc(workspaceId).collection("teams").doc(teamId);
    // 1. Sauvegarde du jeton d'accès dans la sous-collection secrète teams/{teamId}/secrets/metaCapi
    // Protégé par les règles Firestore (accessible uniquement aux admins du workspace, invisible aux employés)
    const secretRef = teamRef.collection("secrets").doc("metaCapi");
    await secretRef.set({
        accessToken: finalAccessToken.trim(),
        updatedAt: Date.now(),
    }, { merge: true });
    // 2. Configuration publique de l'équipe (sans le jeton d'accès pour éviter toute fuite vers les livreurs/closeuses)
    const metaCapiConfig = {
        enabled: true,
        pixelId: pixelId.trim(),
        // Aucun jeton dans le document lisible par les employés : uniquement dans
        // teams/{teamId}/secrets/metaCapi, réservé aux Cloud Functions/admin.
        hasAccessToken: true,
        currency: (currency || "XOF").toUpperCase(),
        adAccountId,
        adAccountName: adAccountName || "",
        pixelName: pixelName || "",
        businessId: businessId || "",
        businessName: businessName || "",
        systemUserId: systemUserId || "",
        isSystemUser,
        tokenExpiresAt,
        connectedAt: Date.now(),
        connectedUserName: connectedUserName || "",
    };
    // Deux écritures distinctes : Firestore refuse de mélanger un objet parent
    // et un chemin enfant dans le même update.
    await teamRef.set({ metaCapiConfig }, { merge: true });
    await teamRef.update({
        "metaCapiConfig.accessToken": admin.firestore.FieldValue.delete(),
    });
    return {
        success: true,
        isSystemUser,
        message: isSystemUser
            ? "✓ Connecté avec succès ! Jeton permanent (Système Utilisateur) actif et sécurisé."
            : "✓ Connecté avec succès ! Jeton sécurisé 60 jours actif.",
        // Le jeton n'est jamais renvoyé au navigateur : il reste côté serveur.
        metaCapiConfig,
    };
}
async function disconnectMetaCapiConfig(workspaceId, teamId) {
    if (!workspaceId || !teamId) {
        throw new Error("workspaceId et teamId requis.");
    }
    const db = admin.firestore();
    const teamRef = db
        .collection("workspaces")
        .doc(workspaceId)
        .collection("teams")
        .doc(teamId);
    await teamRef.update({
        "metaCapiConfig.enabled": false,
        "metaCapiConfig.accessToken": admin.firestore.FieldValue.delete(),
        "metaCapiConfig.hasAccessToken": false,
    });
    // Suppression du jeton secret
    await teamRef.collection("secrets").doc("metaCapi").delete().catch(() => { });
    return { success: true, message: "Meta CAPI désactivé avec succès." };
}
/**
 * Lit le jeton Meta uniquement depuis la sous-collection secrète. À utiliser
 * par tous les traitements serveur (CAPI, Shopify, Azify) : le document team
 * ne doit plus jamais contenir de jeton lisible par les employés.
 */
async function getMetaAccessToken(workspaceId, teamId) {
    if (!workspaceId || !teamId)
        return "";
    const db = admin.firestore();
    const sec = await db
        .collection("workspaces")
        .doc(workspaceId)
        .collection("teams")
        .doc(teamId)
        .collection("secrets")
        .doc("metaCapi")
        .get();
    return String(sec.data()?.accessToken || "").trim();
}
/**
 * Renouvelle un jeton utilisateur Meta longue durée (60 jours) auprès de Meta Graph API.
 */
async function refreshMetaToken(currentToken) {
    requireFbAppCredentials();
    if (!currentToken) {
        return { success: false, error: "Token actuel manquant." };
    }
    try {
        const exchangeUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/oauth/access_token?grant_type=fb_exchange_token&client_id=${FB_APP_ID}&client_secret=${FB_APP_SECRET}&fb_exchange_token=${encodeURIComponent(currentToken)}`;
        const exchangeRes = await fetch(exchangeUrl);
        const exchangeData = (await exchangeRes.json());
        if (exchangeRes.ok && exchangeData?.access_token) {
            const expiresInSec = Number(exchangeData.expires_in) || 60 * 86400;
            const expiresAt = Date.now() + expiresInSec * 1000;
            return {
                success: true,
                newAccessToken: exchangeData.access_token,
                expiresAt,
            };
        }
        else {
            return {
                success: false,
                error: exchangeData?.error?.message || "Échec renouvellement jeton Meta Graph API.",
            };
        }
    }
    catch (err) {
        return {
            success: false,
            error: err?.message || "Erreur réseau lors du renouvellement Meta.",
        };
    }
}
/**
 * Parcourt automatiquement toutes les équipes avec un jeton Meta expirant dans moins de 15 jours
 * et renouvelle leur jeton pour 60 jours supplémentaires.
 */
async function renewAllExpiringMetaTokens() {
    const db = admin.firestore();
    const allTeamsSnap = await db.collectionGroup("teams").get();
    let checked = 0;
    let renewed = 0;
    let permanent = 0;
    let failed = 0;
    const results = [];
    const FIFTEEN_DAYS_MS = 15 * 86400 * 1000;
    const now = Date.now();
    for (const teamDoc of allTeamsSnap.docs) {
        const teamData = teamDoc.data();
        const capiConfig = teamData?.metaCapiConfig;
        if (!capiConfig || !capiConfig.enabled || !capiConfig.pixelId) {
            continue;
        }
        checked++;
        const teamName = teamData.name || teamDoc.id;
        // 1. Si c'est un Système Utilisateur (bot permanent), aucune expiration
        if (capiConfig.isSystemUser) {
            permanent++;
            results.push({
                teamId: teamDoc.id,
                teamName,
                status: "permanent",
                message: "Jeton permanent Système Utilisateur (aucune expiration requise).",
            });
            continue;
        }
        // 2. Pour les jetons 60 jours : vérifier l'échéance
        const expiresAt = capiConfig.tokenExpiresAt ? Number(capiConfig.tokenExpiresAt) : null;
        const isCloseToExpiry = !expiresAt || (expiresAt - now < FIFTEEN_DAYS_MS);
        if (!isCloseToExpiry) {
            results.push({
                teamId: teamDoc.id,
                teamName,
                status: "valid",
                message: `Jeton encore valide jusqu'au ${new Date(expiresAt).toLocaleDateString("fr-FR")}.`,
            });
            continue;
        }
        // 3. Récupérer le jeton actuel dans secrets/metaCapi
        let currentToken = "";
        try {
            const secSnap = await teamDoc.ref.collection("secrets").doc("metaCapi").get();
            if (secSnap.exists) {
                currentToken = String(secSnap.data()?.accessToken || "").trim();
            }
        }
        catch (e) {
            console.warn(`[MetaTokenRenewal] Erreur lecture secret pour équipe ${teamName}:`, e);
        }
        if (!currentToken) {
            failed++;
            results.push({
                teamId: teamDoc.id,
                teamName,
                status: "missing_token",
                message: "Jeton introuvable dans secrets/metaCapi.",
            });
            continue;
        }
        // 4. Appel Meta pour renouveler pour 60 jours
        const res = await refreshMetaToken(currentToken);
        if (res.success && res.newAccessToken) {
            renewed++;
            await teamDoc.ref.collection("secrets").doc("metaCapi").set({
                accessToken: res.newAccessToken.trim(),
                updatedAt: now,
                lastAutoRenewedAt: now,
            }, { merge: true });
            await teamDoc.ref.update({
                "metaCapiConfig.tokenExpiresAt": res.expiresAt,
                "metaCapiConfig.lastRefreshedAt": now,
                "metaCapiConfig.tokenStatus": "active",
            });
            console.log(`[MetaTokenRenewal] ✓ Jeton renouvelé avec succès pour l'équipe ${teamName} (valable jusqu'au ${new Date(res.expiresAt).toLocaleDateString("fr-FR")})`);
            results.push({
                teamId: teamDoc.id,
                teamName,
                status: "renewed",
                message: `✓ Renouvelé avec succès (valable jusqu'au ${new Date(res.expiresAt).toLocaleDateString("fr-FR")}).`,
            });
        }
        else {
            failed++;
            console.warn(`[MetaTokenRenewal] Échec renouvellement jeton pour ${teamName}:`, res.error);
            await teamDoc.ref.update({
                "metaCapiConfig.tokenStatus": "renewal_warning",
                "metaCapiConfig.lastRenewalError": res.error || "Échec renouvellement",
            });
            results.push({
                teamId: teamDoc.id,
                teamName,
                status: "failed",
                message: res.error || "Échec renouvellement",
            });
        }
    }
    return { checked, renewed, permanent, failed, results };
}
