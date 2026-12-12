"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isTruthyFlag = isTruthyFlag;
exports.resolveMetaEventOwner = resolveMetaEventOwner;
exports.detectEarlyAzifyPurchase = detectEarlyAzifyPurchase;
exports.resolveTeamMetaEventOwner = resolveTeamMetaEventOwner;
/** Accepte true, 1, "true", "1", "yes", "oui" (payloads Azify hétérogènes). */
function isTruthyFlag(value) {
    if (value === true || value === 1)
        return true;
    const normalized = String(value ?? "").trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "oui";
}
/**
 * Résolution pure, sans I/O. Utilisée partout où l'on doit savoir qui envoie.
 * Rétrocompatibilité : sans champ explicite, un pixel actif signifie que
 * WariTrack était l'émetteur historique ; sinon aucun envoi.
 */
function resolveMetaEventOwner(config) {
    const explicit = config?.eventOwner;
    if (explicit === "waritrack" || explicit === "azify" || explicit === "none") {
        return explicit;
    }
    if (config?.enabled && config?.pixelId)
        return "waritrack";
    return "none";
}
/**
 * Vrai si la commande prouve qu'Azify a déjà envoyé Purchase.
 *
 * Preuve directe : capiSentBy = "azify".
 * Preuve historique : capiSent=true AVANT livraison. WariTrack n'écrit
 * capiSent qu'au moment de la livraison ; une commande encore en cours
 * avec capiSent=true ne peut donc venir que d'Azify.
 */
function detectEarlyAzifyPurchase(order) {
    if (!order)
        return false;
    if (order.capiSentBy === "azify")
        return true;
    if (order.capiSentBy === "waritrack")
        return false;
    const metaEvent = String(order.metaEventSent || order.meta_event_sent || "").toLowerCase();
    if (metaEvent === "purchase")
        return true;
    const sent = isTruthyFlag(order.capiSent) || isTruthyFlag(order.capi_sent);
    if (!sent)
        return false;
    const delivered = Boolean(order?.timestamps?.delivered ||
        order?.deliveredAt ||
        order?.statutLivreur === "livre" ||
        order?.statutCloseuse === "livre");
    return !delivered;
}
const NO_EVIDENCE_TTL_MS = 10 * 60 * 1000;
const noEvidenceCache = new Map();
// Évite d'écrire le mode "azify" plusieurs fois dans un même batch.
const detectedTeams = new Set();
/**
 * Résout le propriétaire d'une équipe, avec protection automatique :
 * si Azify a déjà envoyé Purchase (commande courante ou historique récent),
 * l'équipe est verrouillée en "azify" pour empêcher tout double envoi.
 *
 * Une fois le champ eventOwner écrit, les appels suivants sont purement
 * locaux (aucune lecture Firestore). Sans preuve, un cache de 10 minutes
 * évite de rescanner les commandes à chaque livraison.
 */
async function resolveTeamMetaEventOwner(db, workspaceId, teamId, teamData, currentOrder) {
    const config = teamData?.metaCapiConfig || {};
    const explicit = config?.eventOwner;
    if (explicit === "waritrack" || explicit === "azify" || explicit === "none") {
        return explicit;
    }
    const detectionKey = `${workspaceId}/${teamId}`;
    let detected = detectEarlyAzifyPurchase(currentOrder) || detectedTeams.has(detectionKey);
    if (!detected && workspaceId && teamId) {
        const cacheKey = `${workspaceId}/${teamId}`;
        const lastScan = noEvidenceCache.get(cacheKey) || 0;
        if (Date.now() - lastScan > NO_EVIDENCE_TTL_MS) {
            try {
                // Requête mono-champ (aucun index composite requis), puis filtre en
                // mémoire : on cherche une preuve d'envoi Azify avant livraison.
                const snap = await db
                    .collection("workspaces")
                    .doc(workspaceId)
                    .collection("orders")
                    .where("teamId", "==", teamId)
                    .limit(250)
                    .get();
                detected = snap.docs.some((d) => detectEarlyAzifyPurchase(d.data()));
                if (!detected)
                    noEvidenceCache.set(cacheKey, Date.now());
            }
            catch (err) {
                console.warn("resolveTeamMetaEventOwner: détection Azify ignorée (non bloquant):", err);
            }
        }
    }
    if (detected) {
        if (!detectedTeams.has(detectionKey)) {
            detectedTeams.add(detectionKey);
            try {
                await db
                    .collection("workspaces")
                    .doc(workspaceId)
                    .collection("teams")
                    .doc(teamId)
                    .set({
                    metaCapiConfig: {
                        ...config,
                        eventOwner: "azify",
                        eventOwnerSource: "detected",
                        eventOwnerUpdatedAt: Date.now(),
                    },
                }, { merge: true });
                noEvidenceCache.delete(detectionKey);
                console.log(`resolveTeamMetaEventOwner: Azify détecté comme émetteur Purchase pour l'équipe ${teamId}. WariTrack n'enverra plus d'événement.`);
            }
            catch (err) {
                console.warn("resolveTeamMetaEventOwner: persistance du mode Azify impossible:", err);
            }
        }
        return "azify";
    }
    return resolveMetaEventOwner(config);
}
