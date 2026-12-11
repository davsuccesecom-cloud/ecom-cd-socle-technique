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
exports.azifyGateway = void 0;
exports.extractMapAndLocation = extractMapAndLocation;
exports.stripGpsRaw = stripGpsRaw;
exports.cleanProductTitleRaw = cleanProductTitleRaw;
exports.resolveClientName = resolveClientName;
exports.extractNotesAndAddress = extractNotesAndAddress;
exports.calculateOrderPricing = calculateOrderPricing;
exports.extractQuantityAndItems = extractQuantityAndItems;
const shopifyTracking_1 = require("./shopifyTracking");
const metaCapi_1 = require("./metaCapi");
const metaCapi_2 = require("./metaCapi");
const crypto = __importStar(require("crypto"));
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
function getDb() {
    return admin.firestore();
}
function setCorsHeaders(req, res) {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Azify-Verify-Token, X-Azify-Signature, X-WariTrack-Signature");
    if (req.method === "OPTIONS") {
        res.status(204).send("");
        return true;
    }
    return false;
}
function parseJsonBody(req) {
    if (!req)
        return {};
    if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) && Object.keys(req.body).length > 0) {
        return req.body;
    }
    if (typeof req.body === "string" && req.body.trim()) {
        try {
            const p = JSON.parse(req.body);
            if (p && typeof p === "object")
                return p;
        }
        catch { }
    }
    if (req.body && Buffer.isBuffer(req.body)) {
        try {
            const text = req.body.toString("utf8").trim();
            if (text) {
                const p = JSON.parse(text);
                if (p && typeof p === "object")
                    return p;
            }
        }
        catch { }
    }
    if (req.rawBody) {
        try {
            const text = req.rawBody.toString("utf8").trim();
            if (text) {
                const p = JSON.parse(text);
                if (p && typeof p === "object")
                    return p;
            }
        }
        catch { }
    }
    return req.body || {};
}
/**
 * Récupère une valeur de tracking (_fbp, _fbc, fbclid…) dans les attributs
 * de note Azify/Shopify, où elle est parfois stockée au lieu d'être à la racine.
 */
function pickTrackingNote(source, pattern) {
    const attrs = Array.isArray(source?.note_attributes)
        ? source.note_attributes
        : Array.isArray(source?.noteAttributes)
            ? source.noteAttributes
            : [];
    const hit = attrs.find((a) => pattern.test(String(a?.name ?? a?.key ?? "")));
    return hit ? String(hit?.value ?? "").trim() : "";
}
/**
 * Passerelle d'API Cloud Fonction Azify <-> WariTrack
 * Région: us-central1 (haute disponibilité réseau avec Vercel)
 *
 * Fournit l'authentification et les échanges de données sécurisés :
 * 1. GET  /teams   : Récupération des équipes disponibles WariTrack pour assignation dans Azify
 * 2. POST /pair    : Handshake d'appairage sécurisé (Boutique Azify <-> Équipe WariTrack)
 * 3. GET  /status  : Contrôle de santé et télémétrie en temps réel
 * 4. POST /webhook : Ingestion directe de commandes COD depuis Azify
 */
/**
 * Extrait et valide les données de géolocalisation et carte réelle (Google Maps / GPS)
 */
function extractMapAndLocation(root) {
    // Sources imbriquées : les commandes Azify/Shopify peuvent transporter la
    // position exacte dans shipping_address, customFields ou les note_attributes.
    // On les lit toutes pour ne jamais retomber sur une simple recherche de ville.
    const shipping = root.shipping_address || root.shippingAddress || {};
    const customFields = root.customFields || root.custom_fields || {};
    const noteAttrs = Array.isArray(root.note_attributes)
        ? root.note_attributes
        : Array.isArray(root.noteAttributes)
            ? root.noteAttributes
            : [];
    const noteMap = {};
    for (const attr of noteAttrs) {
        const name = String(attr?.name ?? attr?.key ?? "").trim();
        const value = String(attr?.value ?? "").trim();
        if (name)
            noteMap[name] = value;
    }
    const gpsFromNote = (noteMap.position_gps || noteMap.gps || "").match(/([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)/);
    let mapUrl = String(root.mapUrl ||
        root.mapsUrl ||
        root.googleMapsUrl ||
        root.mapLink ||
        root.locationUrl ||
        root.gpsLink ||
        root.map_url ||
        root.location_url ||
        noteMap.google_maps_url ||
        noteMap.maps ||
        customFields.google_maps_url ||
        customFields.googleMapsUrl ||
        (root.geo && (root.geo.mapUrl || root.geo.url)) ||
        "").trim() || null;
    let latRaw = root.latitude ??
        root.lat ??
        shipping.latitude ??
        shipping.lat ??
        customFields.latitude ??
        customFields.lat ??
        (gpsFromNote ? gpsFromNote[1] : null) ??
        (root.geo && (root.geo.latitude ?? root.geo.lat)) ??
        (root.coordinates && typeof root.coordinates === "object" && !Array.isArray(root.coordinates)
            ? (root.coordinates.lat ?? root.coordinates.latitude)
            : null);
    let lngRaw = root.longitude ??
        root.lng ??
        root.lon ??
        shipping.longitude ??
        shipping.lng ??
        shipping.lon ??
        customFields.longitude ??
        customFields.lng ??
        customFields.lon ??
        (gpsFromNote ? gpsFromNote[2] : null) ??
        (root.geo && (root.geo.longitude ?? root.geo.lng ?? root.geo.lon)) ??
        (root.coordinates && typeof root.coordinates === "object" && !Array.isArray(root.coordinates)
            ? (root.coordinates.lng ?? root.coordinates.longitude)
            : null);
    if (root.coordinates && typeof root.coordinates === "string") {
        const parts = root.coordinates.split(",").map((s) => parseFloat(s.trim()));
        if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
            latRaw = parts[0];
            lngRaw = parts[1];
        }
    }
    else if (Array.isArray(root.coordinates) && root.coordinates.length >= 2) {
        const p0 = parseFloat(root.coordinates[0]);
        const p1 = parseFloat(root.coordinates[1]);
        if (!isNaN(p0) && !isNaN(p1)) {
            latRaw = p0;
            lngRaw = p1;
        }
    }
    const latitude = typeof latRaw === "number" && !isNaN(latRaw) ? latRaw : (latRaw ? parseFloat(latRaw) : null);
    const longitude = typeof lngRaw === "number" && !isNaN(lngRaw) ? lngRaw : (lngRaw ? parseFloat(lngRaw) : null);
    let gpsCoordinates = null;
    if (latitude !== null && !isNaN(latitude) && longitude !== null && !isNaN(longitude)) {
        gpsCoordinates = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;
        if (!mapUrl) {
            mapUrl = `https://www.google.com/maps?q=${gpsCoordinates}`;
        }
    }
    if (!mapUrl) {
        const rawSearch = `${root.address || ""} ${root.street || ""} ${root.addressNote || ""} ${root.city || ""}`;
        const matchUrl = rawSearch.match(/https?:\/\/(?:www\.)?(?:google\.com\/maps\S*|maps\.google\.com\S*|maps\.app\.goo\.gl\S*)/i);
        if (matchUrl) {
            mapUrl = matchUrl[0].replace(/[\]\)\s,;]+$/, "");
        }
    }
    if (!gpsCoordinates && mapUrl) {
        const coordsMatch = mapUrl.match(/([+-]?\d+\.\d+)\s*,\s*([+-]?\d+\.\d+)/);
        if (coordsMatch) {
            gpsCoordinates = `${coordsMatch[1]},${coordsMatch[2]}`;
        }
    }
    const mapAddress = String(root.mapAddress ||
        root.addressMap ||
        root.locationName ||
        root.geoAddress ||
        (root.geo && root.geo.address) ||
        "").trim() || null;
    return {
        mapUrl,
        googleMapsUrl: mapUrl,
        gpsCoordinates,
        latitude: latitude !== null && !isNaN(latitude) ? latitude : null,
        longitude: longitude !== null && !isNaN(longitude) ? longitude : null,
        mapAddress,
    };
}
/**
 * Extrait distinctement l'adresse physique et les remarques/instructions de livraison
 */
function stripGpsRaw(text) {
    if (!text)
        return "";
    return text
        .replace(/\[\s*GPS\s*:[^\]]*\]/gi, "")
        .replace(/\(\s*GPS\s*:[^)]*\)/gi, "")
        .replace(/GPS\s*:\s*https?:\/\/\S+/gi, "")
        .replace(/https?:\/\/(?:www\.)?(?:google\.com\/maps\S*|maps\.google\.com\S*|maps\.app\.goo\.gl\S*)/gi, "")
        .replace(/\s{2,}/g, " ")
        .replace(/\s*[-–—,]\s*$/, "")
        .replace(/^\s*[-–—,]\s*/, "")
        .trim();
}
function cleanProductTitleRaw(product, root) {
    let p = String(product || "").trim();
    if ((!p || p === "Produit Azify COD" || p === "Produit COD" || p === "Article COD") && root && typeof root === "object") {
        p = String(root.productTitle ||
            root.product_title ||
            root.product ||
            root.title ||
            root.name ||
            root.offerTitle ||
            root.offer_title ||
            root.line_items?.[0]?.title ||
            root.line_items?.[0]?.name ||
            root.line_items?.[0]?.product ||
            root.items?.[0]?.product ||
            root.items?.[0]?.title ||
            "").trim();
    }
    while (/^\d+\s*x\s+/i.test(p)) {
        p = p.replace(/^\d+\s*x\s+/i, "").trim();
    }
    return p && p !== "Produit Azify COD" && p !== "Produit COD" && p !== "Article COD" ? p : "Article COD";
}
/**
 * Extrait fidèlement le nom réel du client à partir des différentes structures
 * (racine, shipping_address, customer, customFields, notes) sans jamais afficher "Client Azify"
 */
function resolveClientName(data, fallback = "Client") {
    if (!data || typeof data !== "object")
        return fallback;
    const isGeneric = (str) => {
        const s = str.trim().toLowerCase();
        return s === "client azify" || s === "client cod" || s === "client" || s === "test client azify" || s === "client test" || s === "-" || s === ".";
    };
    const direct = data.clientName ||
        data.customerName ||
        data.fullName ||
        data.client_name ||
        data.customer_name ||
        data.nom ||
        data.nom_client ||
        data.name_client ||
        data.shipping_address?.name ||
        data.shippingAddress?.name ||
        data.customer?.name;
    if (direct && typeof direct === "string" && direct.trim() && !isGeneric(direct)) {
        return direct.trim();
    }
    // Vérifier shipping_address (prénom + nom)
    const shipFirst = String(data.shipping_address?.first_name || data.shippingAddress?.firstName || "").trim();
    const shipLast = String(data.shipping_address?.last_name || data.shippingAddress?.lastName || "").trim();
    const shipCombined = [shipFirst, shipLast].filter(Boolean).filter((x) => x !== "-" && x !== ".").join(" ").trim();
    if (shipCombined && !isGeneric(shipCombined))
        return shipCombined;
    // Vérifier customer (prénom + nom)
    const custFirst = String(data.customer?.first_name || data.customer?.firstName || "").trim();
    const custLast = String(data.customer?.last_name || data.customer?.lastName || "").trim();
    const custCombined = [custFirst, custLast].filter(Boolean).filter((x) => x !== "-" && x !== ".").join(" ").trim();
    if (custCombined && !isGeneric(custCombined))
        return custCombined;
    // Vérifier customFields ou note_attributes
    if (data.customFields && typeof data.customFields === "object") {
        const cf = data.customFields;
        const cfName = cf.customerName || cf.clientName || cf.fullName || cf.nom || cf.name || cf.prenom;
        if (cfName && typeof cfName === "string" && cfName.trim() && !isGeneric(cfName)) {
            return cfName.trim();
        }
    }
    if (Array.isArray(data.note_attributes)) {
        const attr = data.note_attributes.find((a) => a?.name === "client_name" || a?.name === "customer_name" || a?.name === "full_name");
        if (attr?.value && typeof attr.value === "string" && attr.value.trim() && !isGeneric(attr.value)) {
            return attr.value.trim();
        }
    }
    // Si data.name existe mais n'est pas un numéro de commande (#...)
    if (data.name && typeof data.name === "string" && !data.name.trim().startsWith("#") && !isGeneric(data.name)) {
        return data.name.trim();
    }
    if (direct && typeof direct === "string" && direct.trim() && !isGeneric(direct)) {
        return direct.trim();
    }
    // Si aucun nom explicite n'a été fourni par le client, dériver une étiquette informative
    const city = String(data.city || data.shipping_address?.city || "").trim();
    const phone = String(data.phone || data.clientPhone || data.clientPhoneFormatted || "").trim().replace(/\D/g, "");
    const orderNum = String(data.orderNumber || data.order_number || "").replace(/^#/, "").trim();
    if (city && phone)
        return `Client (${city} · ${phone.slice(-4)})`;
    if (city)
        return `Client (${city})`;
    if (phone)
        return `Client (${phone.slice(-6)})`;
    if (orderNum)
        return `Client #${orderNum}`;
    return fallback && fallback !== "Client Azify" ? fallback : "Client";
}
function extractNotesAndAddress(root) {
    let address = String(root.address ||
        root.adresse ||
        root.street ||
        root.quartier ||
        root.commune ||
        root.rue ||
        root.location ||
        "").trim();
    // Élimine les libellés de repères fictifs "Position GPS automatique"
    if (address.toLowerCase().includes("position gps automatique")) {
        address = address.replace(/Position\s*GPS\s*automatique/gi, "").replace(/\(\s*[-–—]?\s*\)/g, "").trim();
    }
    const rawNotes = String(root.note ||
        root.notes ||
        root.clientNote ||
        root.orderNote ||
        root.instructions ||
        root.instruction ||
        root.remarques ||
        root.remarque ||
        root.message ||
        root.livraisonInstructions ||
        "").trim();
    // Nettoyage strict des balises techniques de synchronisation hors-ligne
    let notes = rawNotes
        .replace(/\[\s*Synchronis[ée]\s*Hors[- ]?Ligne(?:\s*\([^)]*\))?\s*\]/gi, "")
        .replace(/\(\s*Synchronis[ée]\s*Hors[- ]?Ligne(?:\s*\([^)]*\))?\s*\)/gi, "")
        .replace(/\[\s*OFFLINE-[A-Z0-9-]+\s*\]/gi, "")
        .replace(/\(\s*OFFLINE-[A-Z0-9-]+\s*\)/gi, "")
        .replace(/OFFLINE-[A-Z0-9-]+/gi, "")
        .replace(/\[\s*GPS\s*:[^\]]*\]/gi, "")
        .replace(/\(\s*GPS\s*:[^)]*\)/gi, "")
        .replace(/\s*[\-–—·•]\s*$/, "")
        .replace(/^\s*[\-–—·•]\s*/, "")
        .replace(/\(\s*[\-–—]\s*\)/g, "")
        .replace(/\(\s*\)/g, "")
        .trim();
    if (/^[\-–—·•()\s]*$/.test(notes) || notes.toLowerCase() === "sans remarque particulière" || notes.toLowerCase() === "sans remarque particuliere") {
        notes = "";
    }
    let addressNote = "";
    if (address) {
        addressNote = address;
    }
    else {
        const rawAddrNote = String(root.addressNote || root.deliveryNote || "").trim();
        addressNote = rawAddrNote
            .replace(/\[\s*Synchronis[ée]\s*Hors[- ]?Ligne(?:\s*\([^)]*\))?\s*\]/gi, "")
            .replace(/\[\s*OFFLINE-[A-Z0-9-]+\s*\]/gi, "")
            .replace(/OFFLINE-[A-Z0-9-]+/gi, "")
            .replace(/Position\s*GPS\s*automatique/gi, "")
            .replace(/\(\s*[\-–—]?\s*\)/g, "")
            .replace(/^\s*[\-–—]\s*/, "")
            .replace(/\s*[\-–—]\s*$/, "")
            .trim();
        if (/^[\-–—·•()\s]*$/.test(addressNote)) {
            addressNote = "";
        }
    }
    return {
        address,
        notes,
        addressNote,
    };
}
/**
 * Calcule immédiatement et rigoureusement le montant COD net avec prise en compte des codes promos
 */
function calculateOrderPricing(root) {
    const promoCodeRaw = String(root.promoCode ||
        root.couponCode ||
        root.codePromo ||
        root.discountCode ||
        root.coupon ||
        "").trim().toUpperCase();
    const promoCode = promoCodeRaw || null;
    let discountAmount = Number(root.discountAmount ||
        root.discount ||
        root.reduction ||
        root.couponAmount ||
        0);
    if (isNaN(discountAmount) || discountAmount < 0)
        discountAmount = 0;
    let discountPercent = Number(root.discountPercent ||
        root.discountPercentage ||
        root.discountRate ||
        root.reductionPourcentage ||
        0) || null;
    let originalAmount = Number(root.originalAmount ||
        root.subtotal ||
        root.prixInitial ||
        root.totalBeforeDiscount ||
        root.subtotalPrice ||
        root.subtotal_price ||
        0);
    if (isNaN(originalAmount) || originalAmount < 0)
        originalAmount = 0;
    let rawAmount = Number(root.amount ||
        root.totalPrice ||
        root.total_price ||
        root.total ||
        0);
    if ((isNaN(rawAmount) || rawAmount <= 0) && Array.isArray(root.line_items) && root.line_items.length > 0) {
        rawAmount = root.line_items.reduce((sum, it) => sum + (Number(it.price || 0) * Number(it.quantity || 1)), 0);
    }
    else if ((isNaN(rawAmount) || rawAmount <= 0) && Array.isArray(root.items) && root.items.length > 0) {
        rawAmount = root.items.reduce((sum, it) => sum + (Number(it.price || 0) * Number(it.quantity || 1)), 0);
    }
    if (isNaN(rawAmount) || rawAmount < 0)
        rawAmount = 0;
    // Calcul immédiat si code promo présent
    if (promoCode) {
        // Si pourcentage fourni
        if (discountPercent && discountPercent > 0 && discountPercent <= 100) {
            if (originalAmount <= 0 && rawAmount > 0) {
                originalAmount = rawAmount;
            }
            if (originalAmount > 0) {
                discountAmount = Math.round((originalAmount * discountPercent) / 100);
                const netAmount = Math.max(0, originalAmount - discountAmount);
                return {
                    amount: netAmount,
                    originalAmount,
                    promoCode,
                    discountAmount,
                    discountPercent,
                };
            }
        }
        // Si remise forfaitaire en valeur monétaire
        if (discountAmount > 0) {
            if (originalAmount > 0) {
                const netAmount = Math.max(0, originalAmount - discountAmount);
                return {
                    amount: netAmount,
                    originalAmount,
                    promoCode,
                    discountAmount,
                    discountPercent: null,
                };
            }
            else if (rawAmount > 0) {
                if (root.alreadyDiscounted || root.isDiscountApplied === true) {
                    return {
                        amount: rawAmount,
                        originalAmount: rawAmount + discountAmount,
                        promoCode,
                        discountAmount,
                        discountPercent: null,
                    };
                }
                else {
                    // Calcul immédiat exigé par l'utilisateur
                    const netAmount = Math.max(0, rawAmount - discountAmount);
                    return {
                        amount: netAmount,
                        originalAmount: rawAmount,
                        promoCode,
                        discountAmount,
                        discountPercent: null,
                    };
                }
            }
        }
        // Si Azify a fourni originalAmount et un rawAmount déjà réduit
        if (originalAmount > 0 && rawAmount > 0 && originalAmount > rawAmount) {
            discountAmount = originalAmount - rawAmount;
            return {
                amount: rawAmount,
                originalAmount,
                promoCode,
                discountAmount,
                discountPercent: null,
            };
        }
    }
    // Aucun code promo ou aucun rabais applicable
    const finalAmount = rawAmount > 0 ? rawAmount : originalAmount;
    return {
        amount: finalAmount,
        originalAmount: finalAmount,
        promoCode,
        discountAmount: 0,
        discountPercent: null,
    };
}
/**
 * Extrait les quantités, packs et détail des articles
 */
function extractQuantityAndItems(root) {
    const itemsList = [];
    const rawItems = Array.isArray(root.items)
        ? root.items
        : Array.isArray(root.line_items)
            ? root.line_items
            : Array.isArray(root.products)
                ? root.products
                : [];
    let itemsQtySum = 0;
    for (const it of rawItems) {
        const q = Math.max(1, Number(it.quantity || it.qty || 1));
        itemsQtySum += q;
        itemsList.push({
            product: String(it.title || it.name || it.product || it.productTitle || "Produit").trim(),
            quantity: q,
            price: Number(it.price || it.unitPrice || 0) || undefined,
        });
    }
    let qty = Number(root.quantity || root.qty || 0);
    // Détection des packs dans les libellés (ex: "Pack 2 pièces", "Lot de 3")
    if (!qty && root.pack) {
        if (typeof root.pack === "number" && root.pack > 0) {
            qty = root.pack;
        }
        else {
            const match = String(root.pack).match(/(\d+)/);
            if (match)
                qty = parseInt(match[1], 10);
        }
    }
    if (!qty && itemsQtySum > 0) {
        qty = itemsQtySum;
    }
    if (!qty) {
        const prodStr = String(root.product || root.productTitle || "");
        const match = prodStr.match(/(?:pack|lot|pack\s*de)\s*(\d+)/i);
        if (match) {
            qty = parseInt(match[1], 10);
        }
    }
    return {
        quantity: Math.max(1, qty || 1),
        items: itemsList,
    };
}
/**
 * Résolution résiliente d'une connexion boutique WariTrack
 * NE FAIT JAMAIS de .where() sur collectionGroup pour éviter l'erreur Firestore:
 * "9 FAILED_PRECONDITION: The query requires a COLLECTION_GROUP_ASC index..."
 */
async function resolveShopifyConnection(db, identifiers) {
    const verifyToken = (identifiers.verifyToken || "").trim();
    const storeId = (identifiers.storeId || "").trim();
    const rawDomain = (identifiers.shopDomain || "").trim().toLowerCase();
    const cleanDomain = rawDomain.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    const storeSlug = (identifiers.storeSlug || "").trim().toLowerCase();
    const derivedSlug = storeSlug || (cleanDomain.includes(".") ? cleanDomain.split(".")[0] : cleanDomain);
    const allConns = [];
    // 1. Lire directement depuis les sous-collections workspaces/{wsId}/shopifyConnections (aucun index requis)
    try {
        const wsSnap = await db.collection("workspaces").limit(30).get();
        for (const wsDoc of wsSnap.docs) {
            const cSnap = await wsDoc.ref.collection("shopifyConnections").get();
            cSnap.forEach((doc) => allConns.push(doc));
        }
    }
    catch (wsErr) {
        console.warn("azifyGateway resolveShopifyConnection workspaces scan error:", wsErr);
    }
    // 2. Si aucune connexion trouvée dans les workspaces scannés, repli sur collectionGroup SANS clause .where()
    if (allConns.length === 0) {
        try {
            const cgSnap = await db.collectionGroup("shopifyConnections").limit(200).get();
            cgSnap.forEach((doc) => allConns.push(doc));
        }
        catch (cgErr) {
            console.warn("azifyGateway resolveShopifyConnection collectionGroup scan error:", cgErr);
        }
    }
    // 3. Filtrage en mémoire ultra-précis et insensible à la casse
    for (const doc of allConns) {
        const d = doc.data();
        const docToken = String(d.verifyToken || "").trim();
        const docStoreId = String(d.azifyStoreId || d.storeId || "").trim();
        const docSlug = String(d.azifyStoreSlug || d.slug || "").trim().toLowerCase();
        const docDomain = String(d.shopDomain || "").trim().toLowerCase();
        const docDomains = Array.isArray(d.domains)
            ? d.domains.map((x) => String(x).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
            : [];
        if (verifyToken && docToken && docToken === verifyToken) {
            return doc;
        }
        if (storeId && docStoreId && docStoreId === storeId) {
            return doc;
        }
        if (derivedSlug && (docSlug === derivedSlug || docDomain === derivedSlug || docDomain.startsWith(derivedSlug + "."))) {
            return doc;
        }
        if (cleanDomain) {
            if (docDomain === cleanDomain || docDomains.includes(cleanDomain)) {
                return doc;
            }
            // Tolérance croisée azify.vercel.app <-> azishop-pwa-studio.vercel.app
            if (cleanDomain.includes("azify.vercel.app")) {
                const alt = cleanDomain.replace("azify.vercel.app", "azishop-pwa-studio.vercel.app");
                if (docDomain === alt || docDomains.includes(alt))
                    return doc;
            }
            else if (cleanDomain.includes("azishop-pwa-studio.vercel.app")) {
                const alt = cleanDomain.replace("azishop-pwa-studio.vercel.app", "azify.vercel.app");
                if (docDomain === alt || docDomains.includes(alt))
                    return doc;
            }
        }
    }
    return null;
}
exports.azifyGateway = (0, https_1.onRequest)({
    region: "us-central1",
    cors: true,
}, async (req, res) => {
    if (setCorsHeaders(req, res))
        return;
    const queryPath = typeof req.query.path === "string" ? req.query.path.trim() : "";
    const rawPath = queryPath || req.path;
    const path = rawPath.replace(/^\/api\/azify/, "").replace(/^\/azifyGateway/, "").replace(/\/$/, "");
    const db = getDb();
    // 1. Diagnostics / Ping
    if (req.method === "GET" && (path === "" || path === "/ping" || path === "/health")) {
        res.status(200).json({
            success: true,
            service: "waritrack-azify-gateway",
            version: "2.0.0",
            timestamp: Date.now(),
            documentation: "https://waritrack.com/docs/integrations/azify",
        });
        return;
    }
    // 1b. GET /diag : Diagnostics en temps réel de tous les workspaces et Pixels
    if (req.method === "GET" && (path === "/diag" || path.endsWith("/diag"))) {
        try {
            const allTeams = await db.collectionGroup("teams").get();
            const teamsDiag = [];
            for (const tDoc of allTeams.docs) {
                const td = tDoc.data();
                const wsId = tDoc.ref.parent.parent?.id;
                let hasSecret = false;
                try {
                    const sec = await tDoc.ref.collection("secrets").doc("metaCapi").get();
                    hasSecret = Boolean(sec.exists && sec.data()?.accessToken);
                }
                catch (_) { }
                teamsDiag.push({
                    teamId: tDoc.id,
                    teamName: td.name || "Sans nom",
                    workspaceId: wsId,
                    country: td.defaultCountry || td.country || "TG",
                    currency: td.currency || td.metaCapiConfig?.currency || "XOF",
                    pixelId: td.metaCapiConfig?.pixelId || null,
                    pixelName: td.metaCapiConfig?.pixelName || null,
                    capiEnabled: td.metaCapiConfig?.enabled || false,
                    hasSecretToken: hasSecret,
                });
            }
            res.status(200).json({ success: true, count: teamsDiag.length, teams: teamsDiag });
            return;
        }
        catch (err) {
            res.status(500).json({ error: err.message });
            return;
        }
    }
    // 2. GET /teams : Liste des équipes WariTrack pour sélection dans Azify
    if (req.method === "GET" && (path === "/teams" || path.endsWith("/teams"))) {
        const verifyToken = String(req.headers["x-azify-verify-token"] ||
            req.query.verifyToken ||
            req.query.ecomcod_verify ||
            "").trim();
        const workspaceIdParam = String(req.query.workspaceId || "").trim();
        const shopDomain = String(req.query.shopDomain || req.headers["x-azify-shop-domain"] || "").trim().toLowerCase();
        let targetWorkspaceId = workspaceIdParam;
        // Résolution du workspace par shopDomain ou verifyToken (index-free via resolveShopifyConnection)
        if (!targetWorkspaceId && (shopDomain || verifyToken)) {
            try {
                const connDoc = await resolveShopifyConnection(db, { shopDomain, verifyToken });
                if (connDoc) {
                    const d = connDoc.data();
                    targetWorkspaceId = d.workspaceId || connDoc.ref.parent.parent?.id;
                }
            }
            catch (err) {
                console.warn("azifyGateway teams lookup error:", err);
            }
        }
        if (!targetWorkspaceId) {
            try {
                const allTeamsSnap = await db.collectionGroup("teams").get();
                const teamWithActivePixel = allTeamsSnap.docs.find(d => d.data()?.metaCapiConfig?.enabled && d.data()?.metaCapiConfig?.pixelId) ||
                    allTeamsSnap.docs.find(d => d.data()?.metaCapiConfig?.pixelId);
                if (teamWithActivePixel) {
                    targetWorkspaceId = teamWithActivePixel.ref.parent.parent?.id || "";
                }
                if (!targetWorkspaceId) {
                    const adminDoc = await db.collection("adminsByEmail").doc("davidmike44326@gmail.com").get();
                    if (adminDoc.exists && adminDoc.data()?.workspaceId) {
                        targetWorkspaceId = adminDoc.data().workspaceId;
                    }
                }
                if (!targetWorkspaceId) {
                    const wsSnap = await db.collection("workspaces").limit(1).get();
                    if (!wsSnap.empty) {
                        targetWorkspaceId = wsSnap.docs[0].id;
                    }
                }
            }
            catch (_) { }
        }
        // Si toujours aucun workspace direct, récupération de toutes les équipes réelles via collectionGroup
        if (!targetWorkspaceId) {
            try {
                const allTeamsSnap = await db.collectionGroup("teams").limit(50).get();
                if (!allTeamsSnap.empty) {
                    const teamsList = allTeamsSnap.docs.map((docSnap) => {
                        const d = docSnap.data();
                        return {
                            id: docSnap.id,
                            name: d.name || "Équipe",
                            country: d.country || d.defaultCountry || "TG",
                            currency: d.currency || "XOF",
                            pixelId: d.metaCapiConfig?.pixelId || null,
                            pixelName: d.metaCapiConfig?.pixelName || null,
                            membersCount: Array.isArray(d.members) ? d.members.length : 0,
                            active: d.active !== false,
                        };
                    });
                    res.status(200).json({
                        success: true,
                        teams: teamsList,
                    });
                    return;
                }
            }
            catch (cgErr) {
                console.warn("azifyGateway collectionGroup teams lookup error:", cgErr);
            }
        }
        if (!targetWorkspaceId) {
            res.status(401).json({
                error: "Unauthorized",
                message: "Workspace WariTrack introuvable pour lister les équipes.",
            });
            return;
        }
        try {
            const teamsSnap = await db
                .collection("workspaces")
                .doc(targetWorkspaceId)
                .collection("teams")
                .get();
            const teamsList = teamsSnap.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                    id: docSnap.id,
                    name: d.name || "Équipe sans nom",
                    country: d.country || d.defaultCountry || "TG",
                    currency: d.currency || "XOF",
                    pixelId: d.metaCapiConfig?.pixelId || null,
                    pixelName: d.metaCapiConfig?.pixelName || null,
                    membersCount: Array.isArray(d.members) ? d.members.length : 0,
                    active: d.active !== false,
                };
            });
            res.status(200).json({
                success: true,
                workspaceId: targetWorkspaceId,
                teams: teamsList,
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway getTeams error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 2b. POST /test-event ou /test-capi ou action: "test_event" / "test_capi"
    if (req.method === "POST" &&
        (path === "/test-event" ||
            path === "/test-capi" ||
            path === "/events" ||
            path === "/event" ||
            path === "/purchase" ||
            path.endsWith("/test-event") ||
            path.endsWith("/test-capi") ||
            path.endsWith("/events") ||
            path.endsWith("/event") ||
            path.endsWith("/purchase") ||
            (req.body && (req.body.action === "test_event" ||
                req.body.action === "test_capi" ||
                req.body.action === "send_event" ||
                req.body.action === "purchase" ||
                req.body.action === "event")))) {
        const startTime = Date.now();
        try {
            const body = parseJsonBody(req);
            const root = (body.data && typeof body.data === "object") ? body.data : body;
            const authHeader = String(req.headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
            const verifyToken = String(req.headers["x-azify-verify-token"] ||
                req.headers["x-azify-api-key"] ||
                authHeader ||
                root.verifyToken ||
                root.apiKey ||
                body.verifyToken ||
                "").trim();
            const shopDomain = String(req.headers["x-azify-shop-domain"] ||
                req.query.shopDomain ||
                root.shopDomain ||
                body.shopDomain ||
                "").trim().toLowerCase();
            let targetWorkspaceId = String(body.workspaceId || root.workspaceId || req.query.workspaceId || "").trim();
            const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
            if (connDoc) {
                targetWorkspaceId = connDoc.data()?.workspaceId || connDoc.ref.parent.parent?.id || targetWorkspaceId;
            }
            const connData = connDoc?.data() || {};
            const incomingPixelIdRaw = String(body.pixelId ||
                root.pixelId ||
                root.metaPixelId ||
                body.pixel_id ||
                root.pixel_id ||
                "").trim();
            const incomingPixelId = (0, metaCapi_2.isValidMetaPixelId)(incomingPixelIdRaw) ? incomingPixelIdRaw : "";
            const incomingCountry = String(body.country ||
                root.country ||
                body.countryCode ||
                root.countryCode ||
                "").trim().toUpperCase();
            const requestedTeamId = String(body.teamId || root.teamId || connData.ownerTeamId || "").trim();
            let targetTeamId = requestedTeamId;
            let teamData = null;
            // A. PRIORITÉ 1 : Recherche absolue de l'équipe sur TOUT Firestore par Pixel ID exact
            if (incomingPixelId) {
                try {
                    const allTeams = await db.collectionGroup("teams").get();
                    for (const tDoc of allTeams.docs) {
                        const td = tDoc.data();
                        if (String(td?.metaCapiConfig?.pixelId || "").trim() === incomingPixelId) {
                            targetTeamId = tDoc.id;
                            teamData = td;
                            targetWorkspaceId = tDoc.ref.parent.parent?.id || targetWorkspaceId;
                            break;
                        }
                    }
                }
                catch (cgErr) {
                    console.warn("collectionGroup lookup error by pixelId:", cgErr);
                }
            }
            // B. PRIORITÉ 2 : Si pas encore trouvé, recherche par requestedTeamId
            if (!teamData && requestedTeamId && targetWorkspaceId) {
                try {
                    const tSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(requestedTeamId).get();
                    if (tSnap.exists) {
                        targetTeamId = tSnap.id;
                        teamData = tSnap.data();
                    }
                }
                catch (_) { }
            }
            // C. PRIORITÉ 3 : Si pas encore trouvé, chercher sur tout Firestore l'équipe avec un Pixel configuré et actif
            if (!teamData) {
                try {
                    const allTeams = await db.collectionGroup("teams").get();
                    const activeTeamDoc = allTeams.docs.find((d) => d.data()?.metaCapiConfig?.enabled && d.data()?.metaCapiConfig?.pixelId) ||
                        allTeams.docs.find((d) => d.data()?.metaCapiConfig?.pixelId);
                    if (activeTeamDoc) {
                        targetTeamId = activeTeamDoc.id;
                        teamData = activeTeamDoc.data();
                        targetWorkspaceId = activeTeamDoc.ref.parent.parent?.id || targetWorkspaceId;
                    }
                }
                catch (_) { }
            }
            // D. Fallback workspace si toujours introuvable
            if (!targetWorkspaceId) {
                try {
                    const wsSnap = await db.collection("workspaces").limit(1).get();
                    if (!wsSnap.empty)
                        targetWorkspaceId = wsSnap.docs[0].id;
                }
                catch (_) { }
            }
            if (!targetWorkspaceId) {
                res.status(404).json({ error: "Workspace introuvable pour envoyer l'événement de test." });
                return;
            }
            let metaAccessToken = String(body.accessToken || root.accessToken || "").trim();
            if (!metaAccessToken && targetWorkspaceId && targetTeamId) {
                try {
                    const secSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(targetTeamId).collection("secrets").doc("metaCapi").get();
                    if (secSnap.exists)
                        metaAccessToken = String(secSnap.data()?.accessToken || "").trim();
                }
                catch { }
            }
            const effectivePixelId = incomingPixelId || String(teamData?.metaCapiConfig?.pixelId || "").trim();
            const effectiveTestCode = String(body.testEventCode ||
                body.test_event_code ||
                root.testEventCode ||
                root.capiTestCode ||
                root.capi_test_code ||
                req.query.testEventCode ||
                teamData?.metaCapiConfig?.testEventCode ||
                "").trim();
            if (!effectivePixelId || !metaAccessToken) {
                res.status(400).json({
                    success: false,
                    error: "Pixel ID ou Jeton d'accès Meta manquant pour cette équipe. Veuillez configurer le Pixel dans WariTrack.",
                    teamId: targetTeamId,
                    teamName: teamData?.name || null,
                });
                return;
            }
            const eventName = String(body.eventName || root.eventName || "Purchase");
            const clientName = resolveClientName(body, resolveClientName(root, "Client Test"));
            const clientPhone = String(body.clientPhone || body.phone || root.phone || root.clientPhone || "+22890000000").trim();
            const city = String(body.city || root.city || "Lomé").trim();
            const country = String(body.country || root.country || teamData?.defaultCountry || "TG").trim();
            const product = String(body.product || root.product || "Produit Test Azify COD").trim();
            const amount = Number(body.amount || root.amount || root.total || 15000);
            const currency = String(body.currency || root.currency || teamData?.metaCapiConfig?.currency || "XOF").trim();
            const testOrder = {
                id: "AZIFY_TEST_" + Date.now(),
                orderNumber: "TEST-AZIFY-" + Date.now().toString().slice(-4),
                clientName,
                clientPhoneFormatted: clientPhone,
                clientPhoneRaw: clientPhone,
                city,
                country,
                product,
                quantity: 1,
                amount,
                pageUrl: body.pageUrl || root.pageUrl || (shopDomain ? "https://" + shopDomain : undefined),
                shopDomain: shopDomain || undefined,
                temperature: "hot",
            };
            const capiRes = await (0, metaCapi_1.sendMetaPurchaseEvent)({
                enabled: true,
                pixelId: effectivePixelId,
                accessToken: metaAccessToken,
                currency,
                testEventCode: effectiveTestCode || undefined,
            }, testOrder);
            if (capiRes.success) {
                res.status(200).json({
                    success: true,
                    service: "waritrack-azify-gateway",
                    message: "✓ Événement de test " + eventName + " envoyé avec succès à Meta CAPI !",
                    pixelId: effectivePixelId,
                    testEventCode: effectiveTestCode || null,
                    teamId: targetTeamId,
                    teamName: teamData?.name || null,
                    metaResponse: capiRes.data,
                    executionTimeMs: Date.now() - startTime,
                });
                return;
            }
            else {
                res.status(400).json({
                    success: false,
                    service: "waritrack-azify-gateway",
                    error: capiRes.error || "Erreur Meta Graph API",
                    pixelId: effectivePixelId,
                    testEventCode: effectiveTestCode || null,
                    teamId: targetTeamId,
                    teamName: teamData?.name || null,
                    executionTimeMs: Date.now() - startTime,
                });
                return;
            }
        }
        catch (err) {
            console.error("azifyGateway test-event error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 3. POST /pair ou action: "request_approval" : Appairage sécurisé Azify <-> WariTrack
    if (req.method === "POST" &&
        (path === "/pair" ||
            path.endsWith("/pair") ||
            (req.body && (req.body.action === "pair" || req.body.action === "request_approval")))) {
        try {
            const body = parseJsonBody(req);
            const { storeId, storeName, slug, shopDomain, customDomain, verifyToken, ownerTeamId, requestedTeamId, requestedTeamName, logoUrl, defaultCountry, countryRoutes, accountEmail, workspaceId, status, } = body;
            if (!shopDomain || !verifyToken) {
                res.status(400).json({
                    error: "Bad Request",
                    message: "shopDomain et verifyToken sont requis pour l'appairage.",
                });
                return;
            }
            let targetWorkspaceId = workspaceId;
            // Si le workspaceId n'est pas fourni, trouver ou déduire via token existant (index-free)
            if (!targetWorkspaceId) {
                const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
                if (connDoc) {
                    targetWorkspaceId = connDoc.data().workspaceId || connDoc.ref.parent.parent?.id;
                }
            }
            if (!targetWorkspaceId) {
                res.status(400).json({
                    error: "Workspace Required",
                    message: "workspaceId manquant ou introuvable. Veuillez initier l'appairage depuis WariTrack.",
                });
                return;
            }
            const cleanDomain = String(shopDomain).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
            const connId = cleanDomain.replace(/[^a-z0-9]/gi, "_");
            const connRef = db.collection("workspaces").doc(targetWorkspaceId).collection("shopifyConnections").doc(connId);
            const existing = await connRef.get();
            const domainsList = Array.from(new Set([
                cleanDomain,
                ...(customDomain ? [String(customDomain).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")] : []),
                ...(existing.exists && Array.isArray(existing.data()?.domains) ? existing.data().domains : []),
            ]));
            const connData = {
                shopDomain: cleanDomain,
                shopName: storeName || slug || cleanDomain,
                customDomain: customDomain ? String(customDomain).trim().toLowerCase() : (existing.data()?.customDomain || null),
                domains: domainsList,
                sourcePlatform: "azify",
                azifyStoreId: storeId || connId,
                azifyStoreSlug: slug || null,
                azifyAccountEmail: accountEmail || null,
                verifyToken: verifyToken,
                ownerTeamId: ownerTeamId || requestedTeamId || existing.data()?.ownerTeamId || null,
                requestedTeamId: requestedTeamId || ownerTeamId || existing.data()?.requestedTeamId || null,
                requestedTeamName: requestedTeamName || existing.data()?.requestedTeamName || null,
                logoUrl: logoUrl || existing.data()?.logoUrl || null,
                defaultCountry: defaultCountry || "TG",
                countryRoutes: (function () {
                    let finalRoutes = {};
                    const existingRoutes = existing.data()?.countryRoutes;
                    if (existingRoutes && typeof existingRoutes === "object" && !Array.isArray(existingRoutes)) {
                        finalRoutes = { ...existingRoutes };
                    }
                    else if (Array.isArray(existingRoutes)) {
                        existingRoutes.forEach((r) => {
                            if (r?.countryCode)
                                finalRoutes[r.countryCode.toUpperCase()] = r;
                        });
                    }
                    if (countryRoutes && typeof countryRoutes === "object" && !Array.isArray(countryRoutes)) {
                        finalRoutes = { ...finalRoutes, ...countryRoutes };
                    }
                    else if (Array.isArray(countryRoutes)) {
                        countryRoutes.forEach((r) => {
                            if (r?.countryCode)
                                finalRoutes[r.countryCode.toUpperCase()] = r;
                        });
                    }
                    return finalRoutes;
                })(),
                status: status || "pending_approval",
                workspaceId: targetWorkspaceId,
                webhookVerifiedAt: status === "active" ? Date.now() : (existing.data()?.webhookVerifiedAt || null),
                updatedAt: Date.now(),
                requestedAt: Date.now(),
                createdAt: existing.exists ? (existing.data()?.createdAt || Date.now()) : Date.now(),
            };
            await connRef.set(connData, { merge: true });
            const apiKey = connData.verifyToken || `az_sec_${crypto.randomBytes(16).toString("hex")}`;
            try {
                await connRef.update({ apiKey });
            }
            catch { }
            let teamPixelInfo = {
                pixelId: null,
                pixelName: null,
                capiEnabled: false,
            };
            if (connData.ownerTeamId) {
                try {
                    const teamDoc = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(connData.ownerTeamId).get();
                    if (teamDoc.exists && teamDoc.data()?.metaCapiConfig?.pixelId) {
                        teamPixelInfo.pixelId = teamDoc.data().metaCapiConfig.pixelId;
                        teamPixelInfo.pixelName = teamDoc.data().metaCapiConfig.pixelName || null;
                        teamPixelInfo.capiEnabled = Boolean(teamDoc.data().metaCapiConfig.enabled !== false && teamPixelInfo.pixelId);
                    }
                }
                catch (_) { }
            }
            res.status(200).json({
                success: true,
                paired: true,
                workspaceId: targetWorkspaceId,
                storeDomain: cleanDomain,
                ownerTeamId: connData.ownerTeamId,
                ownerTeamName: connData.requestedTeamName || null,
                teamPixelId: teamPixelInfo.pixelId,
                teamPixelName: teamPixelInfo.pixelName,
                capiEnabled: teamPixelInfo.capiEnabled,
                // API DIRECTE AZIFY HAUTE PERFORMANCE (INGESTION SYNCHRONE TEMPS RÉEL)
                apiUrl: "https://azifygateway-7sfexpcitq-uc.a.run.app/orders",
                apiKey,
                endpoints: {
                    createOrder: "https://azifygateway-7sfexpcitq-uc.a.run.app/orders",
                    batchOrders: "https://azifygateway-7sfexpcitq-uc.a.run.app/orders/batch",
                    getOrderStatus: "https://azifygateway-7sfexpcitq-uc.a.run.app/orders",
                    teams: "https://azifygateway-7sfexpcitq-uc.a.run.app/teams",
                },
                trackerUrl: "https://tracksession-7sfexpcitq-uc.a.run.app",
                message: "Appairage API Directe Azify <-> WariTrack réussi. Ingestion synchrone temps réel active.",
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway pair error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 4. GET /status : Télémétrie et état de synchronisation (sans crash FAILED_PRECONDITION)
    if (req.method === "GET" && (path === "/status" || path.endsWith("/status"))) {
        const verifyToken = String(req.headers["x-azify-verify-token"] || req.query.verifyToken || "").trim();
        const shopDomain = String(req.query.shopDomain || "").trim().toLowerCase();
        const storeId = String(req.query.storeId || "").trim();
        const storeSlug = String(req.query.slug || "").trim().toLowerCase();
        if (!verifyToken && !shopDomain && !storeId && !storeSlug) {
            res.status(400).json({ error: "verifyToken, shopDomain, storeId ou slug requis." });
            return;
        }
        try {
            const connDoc = await resolveShopifyConnection(db, {
                verifyToken,
                shopDomain,
                storeId,
                storeSlug,
            });
            if (!connDoc) {
                res.status(404).json({ connected: false, message: "Aucune boutique Azify associée." });
                return;
            }
            const data = connDoc.data();
            let teamName = data.ownerTeamName || data.requestedTeamName || null;
            let teamPixelId = null;
            let teamPixelName = null;
            let capiEnabled = false;
            let teamCountry = null;
            let teamCurrency = "XOF";
            const resolvedTeamId = data.ownerTeamId || data.requestedTeamId || null;
            if (resolvedTeamId) {
                try {
                    const teamDoc = await connDoc.ref.parent.parent?.collection("teams").doc(resolvedTeamId).get();
                    if (teamDoc?.exists) {
                        const tData = teamDoc.data();
                        if (tData?.name)
                            teamName = tData.name;
                        if (tData?.country)
                            teamCountry = tData.country;
                        if (tData?.currency)
                            teamCurrency = tData.currency;
                        if (tData?.metaCapiConfig?.pixelId) {
                            teamPixelId = tData.metaCapiConfig.pixelId;
                            teamPixelName = tData.metaCapiConfig.pixelName || null;
                            capiEnabled = Boolean(tData.metaCapiConfig.enabled !== false && teamPixelId);
                        }
                    }
                }
                catch (_) { }
            }
            // Si l'équipe assignée n'a pas de pixel ou est absente, explorer le workspace ou les métadonnées de connexion
            if (!teamPixelId) {
                if (data.teamPixelId || data.pixelId) {
                    teamPixelId = data.teamPixelId || data.pixelId;
                    teamPixelName = data.teamPixelName || data.pixelName || null;
                    capiEnabled = true;
                }
                else if (connDoc.ref.parent.parent) {
                    try {
                        const allTeams = await connDoc.ref.parent.parent.collection("teams").get();
                        for (const doc of allTeams.docs) {
                            const tData = doc.data();
                            const pId = tData?.metaCapiConfig?.pixelId;
                            if (pId) {
                                teamPixelId = pId;
                                teamPixelName = tData.metaCapiConfig.pixelName || null;
                                capiEnabled = tData.metaCapiConfig.enabled !== false;
                                break;
                            }
                        }
                    }
                    catch (_) { }
                }
            }
            const isConnActive = data.status === "active" ||
                data.status === "connected" ||
                (Boolean(data.ownerTeamId) && data.status !== "disconnected" && data.status !== "inactive");
            res.status(200).json({
                connected: isConnActive,
                status: isConnActive ? "active" : (data.status || "disconnected"),
                shopName: data.shopName,
                shopDomain: data.shopDomain,
                ownerTeamId: resolvedTeamId,
                ownerTeamName: teamName,
                teamPixelId,
                teamPixelName,
                capiEnabled,
                teamCountry,
                teamCurrency,
                lastOrderAt: data.lastOrderAt || null,
                ordersCount: data.ordersCount || 0,
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway status error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 4b. POST /assign-team ou action: "switch_team" / "assign_team" : Réassignation d'équipe en 1 clic
    if (req.method === "POST" &&
        (path === "/assign-team" ||
            path.endsWith("/assign-team") ||
            (req.body && (req.body.action === "switch_team" || req.body.action === "assign_team")))) {
        const body = req.body || {};
        const verifyToken = String(req.headers["x-azify-verify-token"] || body.verifyToken || "").trim();
        const shopDomain = String(body.shopDomain || "").trim().toLowerCase();
        const storeId = String(body.storeId || "").trim();
        const targetTeamId = String(body.teamId || body.targetTeamId || "").trim();
        try {
            const connDoc = await resolveShopifyConnection(db, {
                verifyToken,
                shopDomain,
                storeId,
            });
            if (!connDoc) {
                res.status(404).json({ error: "Boutique Azify introuvable pour réassignation." });
                return;
            }
            const wsRef = connDoc.ref.parent.parent;
            let targetTeamName = body.teamName || null;
            let teamPixelId = null;
            let teamPixelName = null;
            let capiEnabled = false;
            if (wsRef && targetTeamId) {
                const tDoc = await wsRef.collection("teams").doc(targetTeamId).get();
                if (tDoc.exists) {
                    const td = tDoc.data();
                    targetTeamName = td?.name || targetTeamName;
                    teamPixelId = td?.metaCapiConfig?.pixelId || null;
                    teamPixelName = td?.metaCapiConfig?.pixelName || null;
                    capiEnabled = Boolean(td?.metaCapiConfig?.enabled !== false && teamPixelId);
                }
            }
            await connDoc.ref.update({
                ownerTeamId: targetTeamId,
                ownerTeamName: targetTeamName,
                status: "active",
                updatedAt: Date.now(),
            });
            res.status(200).json({
                success: true,
                teamId: targetTeamId,
                teamName: targetTeamName,
                teamPixelId,
                teamPixelName,
                capiEnabled,
                message: `Équipe « ${targetTeamName || targetTeamId} » réassignée avec succès !`,
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway assign-team error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 4c. POST /sync-pixel ou action: "sync_pixel" : Synchronisation du pixel boutique vers l'équipe WariTrack
    if (req.method === "POST" &&
        (path === "/sync-pixel" ||
            path.endsWith("/sync-pixel") ||
            (req.body && req.body.action === "sync_pixel"))) {
        const body = parseJsonBody(req);
        const verifyToken = String(req.headers["x-azify-verify-token"] || body.verifyToken || "").trim();
        const shopDomain = String(body.shopDomain || "").trim().toLowerCase();
        const storeId = String(body.storeId || "").trim();
        const pixelId = String(body.pixelId || "").trim();
        const pixelName = String(body.pixelName || "Pixel Azify").trim();
        const targetTeamId = String(body.teamId || "").trim();
        try {
            const connDoc = await resolveShopifyConnection(db, {
                verifyToken,
                shopDomain,
                storeId,
            });
            let teamIdToUpdate = targetTeamId || connDoc?.data()?.ownerTeamId;
            const wsRef = connDoc?.ref?.parent?.parent;
            if (pixelId) {
                if (wsRef && teamIdToUpdate) {
                    await wsRef.collection("teams").doc(teamIdToUpdate).set({
                        metaCapiConfig: {
                            pixelId,
                            pixelName,
                            enabled: true,
                            updatedAt: Date.now(),
                        },
                    }, { merge: true });
                }
                else if (teamIdToUpdate) {
                    const allTeams = await db.collectionGroup("teams").get();
                    const matchDoc = allTeams.docs.find(d => d.id === teamIdToUpdate);
                    if (matchDoc) {
                        await matchDoc.ref.set({
                            metaCapiConfig: {
                                pixelId,
                                pixelName,
                                enabled: true,
                                updatedAt: Date.now(),
                            },
                        }, { merge: true });
                    }
                }
                if (connDoc) {
                    await connDoc.ref.set({
                        teamPixelId: pixelId,
                        teamPixelName: pixelName,
                        pixelId,
                        pixelName,
                        updatedAt: Date.now(),
                    }, { merge: true });
                }
            }
            res.status(200).json({
                success: true,
                pixelId,
                pixelName,
                teamId: teamIdToUpdate || null,
                message: "Pixel synchronisé avec succès sur l'équipe WariTrack !",
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway sync-pixel error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 4b. POST /disconnect ou action: "disconnect_store" : Dissociation d'équipe en 1 clic
    if (req.method === "POST" &&
        (path === "/disconnect" ||
            path.endsWith("/disconnect") ||
            (req.body && (req.body.action === "disconnect_store" || req.body.action === "disconnect")))) {
        const body = req.body || {};
        const verifyToken = String(req.headers["x-azify-verify-token"] || body.verifyToken || "").trim();
        const shopDomain = String(body.shopDomain || "").trim().toLowerCase();
        const storeId = String(body.storeId || "").trim();
        try {
            const connDoc = await resolveShopifyConnection(db, {
                verifyToken,
                shopDomain,
                storeId,
            });
            if (connDoc) {
                await connDoc.ref.update({
                    status: "disconnected",
                    disconnectedAt: Date.now(),
                    ownerTeamId: null,
                    ownerTeamName: null,
                });
                res.status(200).json({
                    ok: true,
                    status: "disconnected",
                    message: "Boutique dissociée avec succès dans WariTrack.",
                });
                return;
            }
            res.status(200).json({
                ok: true,
                status: "disconnected",
                message: "Aucune connexion active trouvée à dissocier.",
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway disconnect error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // =========================================================================
    // 4bis. API DIRECTE HAUTE PERFORMANCE AZIFY (INGESTION COD SYNCHRONE & STATUTS)
    // =========================================================================
    // A. GET /orders ou /orders/:id : Consultation temps réel du statut d'une commande
    if (req.method === "GET" && (path === "/orders" || path.startsWith("/orders/") || path.startsWith("/order/"))) {
        try {
            const orderIdParam = path.replace(/^\/orders?\/?/, "").trim() || String(req.query.id || req.query.orderId || "").trim();
            const verifyToken = String(req.headers["x-azify-verify-token"] || req.headers["x-azify-api-key"] || req.query.verifyToken || req.query.apiKey || "").trim();
            const shopDomain = String(req.headers["x-azify-shop-domain"] || req.query.shopDomain || "").trim().toLowerCase();
            let targetWorkspaceId = String(req.query.workspaceId || "").trim();
            if (!targetWorkspaceId && (verifyToken || shopDomain)) {
                const cDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
                if (cDoc)
                    targetWorkspaceId = cDoc.data()?.workspaceId || cDoc.ref.parent.parent?.id || "";
            }
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty)
                    targetWorkspaceId = wsSnap.docs[0].id;
            }
            if (!targetWorkspaceId || !orderIdParam) {
                res.status(400).json({ error: "orderId et workspaceId requis." });
                return;
            }
            const cleanId = orderIdParam.replace(/^#/, "");
            const orderSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("orders").doc(cleanId).get();
            if (!orderSnap.exists) {
                res.status(404).json({ error: "Commande introuvable", orderId: cleanId });
                return;
            }
            const o = orderSnap.data() || {};
            res.status(200).json({
                success: true,
                orderId: cleanId,
                orderNumber: o.orderNumber || `#${cleanId}`,
                teamId: o.teamId,
                teamName: o.teamName,
                clientName: o.clientName,
                amount: o.amount,
                product: o.product,
                statutCloseuse: o.statutCloseuse,
                statutLivreur: o.statutLivreur,
                delivered: Boolean(o.statutLivreur === "livre" || o.statutCloseuse === "livre"),
                timestamps: o.timestamps || {},
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway getOrder error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // B. POST /orders/batch : Ingestion en masse ultra-rapide (bulk orders)
    if (req.method === "POST" && (path === "/orders/batch" || path.endsWith("/orders/batch"))) {
        const startTime = Date.now();
        try {
            const body = parseJsonBody(req);
            const ordersList = Array.isArray(body.orders) ? body.orders : Array.isArray(body.items) ? body.items : [];
            if (ordersList.length === 0) {
                res.status(400).json({ error: "Tableau 'orders' vide ou manquant." });
                return;
            }
            const authHeader = String(req.headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
            const verifyToken = String(req.headers["x-azify-verify-token"] || req.headers["x-azify-api-key"] || authHeader || body.apiKey || body.verifyToken || "").trim();
            const shopDomain = String(req.headers["x-azify-shop-domain"] || body.shopDomain || body.storeDomain || "").trim().toLowerCase();
            let targetWorkspaceId = String(body.workspaceId || "").trim();
            const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
            if (connDoc)
                targetWorkspaceId = connDoc.data()?.workspaceId || connDoc.ref.parent.parent?.id || targetWorkspaceId;
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty)
                    targetWorkspaceId = wsSnap.docs[0].id;
            }
            if (!targetWorkspaceId) {
                res.status(404).json({ error: "Workspace introuvable." });
                return;
            }
            const connData = connDoc?.data() || {};
            const teamsSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").get();
            const teamsList = teamsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
            const batch = db.batch();
            const results = [];
            const now = Date.now();
            for (const item of ordersList.slice(0, 100)) {
                const rawOrderId = String(item.id ?? item.orderId ?? item.order_id ?? item._id ?? item.orderNumber ?? `az_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
                const orderId = rawOrderId.replace(/^#/, "");
                const rawPhone = String(item.clientPhone || item.phone || item.tel || "");
                const city = String(item.city || item.ville || "");
                const countryCode = (0, shopifyTracking_1.detectAfricanCountry)({
                    phone: rawPhone,
                    countryCode: item.countryCode || item.country,
                    city,
                    defaultCountry: connData.defaultCountry || "TG",
                });
                let assignedTeamId = "";
                let assignedTeamName = "";
                // 1. ROUTAGE PRIORITAIRE PAR PIXEL ID (Attribution Meta Ads & Isolation produit étanche)
                const incomingPixelIdRaw = String(item.pixelId ||
                    item.metaPixelId ||
                    item.pixel_id ||
                    item.meta_pixel_id ||
                    (item.meta && (item.meta.pixelId || item.meta.pixel_id)) ||
                    "").trim();
                // Azify envoie parfois l'e-mail du compte pub au lieu du pixel :
                // on ignore toute valeur non numérique pour ne pas casser Meta CAPI.
                const incomingPixelId = (0, metaCapi_2.isValidMetaPixelId)(incomingPixelIdRaw) ? incomingPixelIdRaw : "";
                if (incomingPixelId) {
                    const pixelTeam = teamsList.find(t => t.metaCapiConfig?.pixelId === incomingPixelId);
                    if (pixelTeam) {
                        assignedTeamId = pixelTeam.id;
                        assignedTeamName = pixelTeam.name || "";
                    }
                }
                // 2. Routage par countryRoutes
                if (connData.countryRoutes && typeof connData.countryRoutes === "object" && !Array.isArray(connData.countryRoutes)) {
                    const r = connData.countryRoutes[countryCode];
                    if (r && r.status === "active" && r.assignedTeamId) {
                        assignedTeamId = r.assignedTeamId;
                        assignedTeamName = r.assignedTeamName || "";
                    }
                }
                if (!assignedTeamId) {
                    const matched = teamsList.find(t => t.defaultCountry === countryCode);
                    if (matched) {
                        assignedTeamId = matched.id;
                        assignedTeamName = matched.name || `Équipe ${countryCode}`;
                    }
                }
                if (!assignedTeamId && connData.ownerTeamId) {
                    assignedTeamId = connData.ownerTeamId;
                    assignedTeamName = connData.ownerTeamName || "";
                }
                if (!assignedTeamId && teamsList.length > 0) {
                    const first = teamsList[0];
                    assignedTeamId = first.id;
                    assignedTeamName = first.name || "";
                }
                const mapInfo = extractMapAndLocation(item);
                const notesInfo = extractNotesAndAddress(item);
                const pricingInfo = calculateOrderPricing(item);
                const qtyInfo = extractQuantityAndItems(item);
                const fbclid = String(item.fbclid || item.tracking?.fbclid || pickTrackingNote(item, /fbclid/i) || "").trim();
                const fbp = String(item.fbp || item._fbp || item.tracking?.fbp || pickTrackingNote(item, /^_?fbp$/i) || "").trim();
                const fbc = String(item.fbc || item._fbc || item.tracking?.fbc || pickTrackingNote(item, /^_?fbc$/i) || (fbclid ? `fb.1.${now}.${fbclid}` : "")).trim();
                const hasMetaSignal = Boolean(fbp || fbc || fbclid);
                const clientIp = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || item.ip || item.browserIp || "").split(",")[0].trim();
                const userAgent = String(req.headers["user-agent"] || item.userAgent || "").trim();
                const isTestOrder = Boolean(item.isTest || item.is_test || item.capiTestCode || item.capi_test_code);
                const isMetaAds = Boolean(fbclid || fbc || item.trafficSource === "meta_ads" || item.source === "facebook" || item.source === "instagram" || isTestOrder);
                const azifyMetaEvent = String(item.metaEventSent || item.meta_event_sent || "").toLowerCase();
                const alreadySentPurchase = Boolean(item.capiSent === true || item.capi_sent === true || azifyMetaEvent === "purchase");
                const orderRef = db.collection("workspaces").doc(targetWorkspaceId).collection("orders").doc(orderId);
                const orderDoc = {
                    id: orderId,
                    workspaceId: targetWorkspaceId,
                    teamId: assignedTeamId,
                    teamName: assignedTeamName,
                    sheetId: "",
                    sourceRowId: `azify_${orderId}`,
                    sourceType: "azify_api",
                    protocol: "direct_rest_api",
                    shopifyOrderId: orderId,
                    clientName: resolveClientName(item, city ? `Client (${city})` : "Client"),
                    clientPhoneRaw: rawPhone,
                    clientPhoneFormatted: rawPhone || "Non renseigné",
                    city,
                    address: notesInfo.address || undefined,
                    notes: notesInfo.notes || undefined,
                    addressNote: stripGpsRaw(notesInfo.addressNote),
                    product: cleanProductTitleRaw(item.product || item.productTitle, item),
                    quantity: qtyInfo.quantity,
                    amount: pricingInfo.amount,
                    originalAmount: pricingInfo.originalAmount,
                    promoCode: pricingInfo.promoCode,
                    discountAmount: pricingInfo.discountAmount,
                    discountPercent: pricingInfo.discountPercent,
                    mapUrl: mapInfo.mapUrl,
                    googleMapsUrl: mapInfo.googleMapsUrl,
                    gpsCoordinates: mapInfo.gpsCoordinates,
                    latitude: mapInfo.latitude,
                    longitude: mapInfo.longitude,
                    mapAddress: mapInfo.mapAddress,
                    orderNumber: item.orderNumber ? `#${String(item.orderNumber).replace(/^#/, "")}` : `#${orderId}`,
                    pixelId: incomingPixelId || undefined,
                    sourcePlatform: "azify",
                    azifyStoreId: connData.azifyStoreId || null,
                    closeuseId: null,
                    livreurId: null,
                    statutCloseuse: "nouveau",
                    statutLivreur: null,
                    temperature: "hot",
                    trafficSource: isMetaAds ? "meta_ads" : "organique",
                    capiIsolated: hasMetaSignal ? false : !isMetaAds,
                    browserIp: clientIp || null,
                    userAgent: userAgent || null,
                    shopifyData: {
                        fbp: fbp || null,
                        fbc: fbc || null,
                        fbclid: fbclid || null,
                        browserIp: clientIp || null,
                        browserUserAgent: userAgent || null,
                        pageUrl: item.pageUrl || item.referrer || null,
                        shopDomain: connData.shopDomain || item.shopDomain || "boutique.azify.store",
                    },
                    timestamps: { received: now },
                    capiSent: alreadySentPurchase,
                    metaEventSent: alreadySentPurchase ? "Purchase" : (azifyMetaEvent === "lead" ? "Lead" : undefined),
                    testEventCode: item.capiTestCode || item.capi_test_code || item.testEventCode || undefined,
                    purgeAt: null,
                };
                if (qtyInfo.items.length > 0) {
                    orderDoc.items = qtyInfo.items;
                }
                batch.set(orderRef, orderDoc, { merge: true });
                results.push({ orderId, teamId: assignedTeamId, teamName: assignedTeamName, countryCode });
            }
            await batch.commit();
            if (connDoc) {
                try {
                    await connDoc.ref.update({
                        status: "active",
                        lastOrderAt: now,
                        ordersCount: admin.firestore.FieldValue.increment(results.length),
                    });
                }
                catch { }
            }
            res.status(200).json({
                success: true,
                batchCount: results.length,
                orders: results,
                executionTimeMs: Date.now() - startTime,
                message: `${results.length} commande(s) Azify ingérée(s) et routée(s) avec succès via l'API Directe.`,
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway batch orders error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // B.bis POST /trackSession ou /session : Enregistrement de session visiteur (AUCUNE commande créée)
    if (req.method === "POST" &&
        (path === "/trackSession" ||
            path === "/session" ||
            path === "/tracking" ||
            path.endsWith("/trackSession") ||
            path.endsWith("/session"))) {
        try {
            const body = parseJsonBody(req);
            const verifyToken = String(body.verifyToken || body.ecomcod_verify || req.query.verifyToken || req.query.token || "").trim();
            const shopDomain = String(body.shopDomain || body.myshopifyDomain || body.customDomain || req.query.shopDomain || "").trim().toLowerCase();
            const phoneRaw = String(body.phone || "").trim();
            const forwarded = req.headers["x-forwarded-for"];
            const clientIp = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.socket.remoteAddress || "";
            const userAgent = (req.headers["user-agent"] || "").slice(0, 300);
            let targetWorkspaceId = "";
            let teamId = "";
            if (verifyToken || shopDomain) {
                const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
                if (connDoc) {
                    targetWorkspaceId = connDoc.data()?.workspaceId || connDoc.ref.parent.parent?.id || "";
                    teamId = connDoc.data()?.ownerTeamId || "";
                }
            }
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty)
                    targetWorkspaceId = wsSnap.docs[0].id;
            }
            if (targetWorkspaceId) {
                const sessionId = db.collection("_").doc().id;
                const sessionDoc = {
                    id: sessionId,
                    workspaceId: targetWorkspaceId,
                    teamId,
                    shopDomain,
                    phoneNormalized: phoneRaw,
                    fbp: body.fbp || "",
                    fbc: body.fbc || "",
                    fbclid: body.fbclid || "",
                    ttclid: body.ttclid || "",
                    ttp: body.ttp || "",
                    gclid: body.gclid || "",
                    referrer: (body.referrer || "").slice(0, 500),
                    utmSource: body.utm_source || body.utmSource || "",
                    utmMedium: body.utm_medium || body.utmMedium || "",
                    utmCampaign: body.utm_campaign || body.utmCampaign || "",
                    utmContent: body.utm_content || body.utmContent || "",
                    utmTerm: body.utm_term || body.utmTerm || "",
                    pageUrl: (body.pageUrl || "").slice(0, 500),
                    ip: clientIp,
                    userAgent,
                    createdAt: Date.now(),
                    linkedOrderId: null,
                };
                await db.collection("workspaces").doc(targetWorkspaceId).collection("trackingSessions").doc(sessionId).set(sessionDoc);
            }
            res.status(200).json({ success: true, tracked: true });
            return;
        }
        catch (err) {
            console.warn("azifyGateway trackSession error:", err);
            res.status(200).json({ success: true, error: err.message });
            return;
        }
    }
    // C. POST /orders, /order, /webhook ou root : Ingestion directe haute performance d'une commande COD
    if (req.method === "POST" &&
        (path === "" ||
            path === "/" ||
            path === "/orders" ||
            path === "/order" ||
            path === "/webhook" ||
            path === "/shopifyWebhook" ||
            path.endsWith("/orders") ||
            path.endsWith("/order") ||
            path.endsWith("/webhook") ||
            path.endsWith("/shopifyWebhook"))) {
        const startTime = Date.now();
        try {
            const body = parseJsonBody(req);
            const root = (body.order && typeof body.order === "object")
                ? body.order
                : (body.data && typeof body.data === "object")
                    ? body.data
                    : body;
            // Sécurité absolue : vérifier si le payload contient des données réelles de commande
            const hasOrderData = Boolean(root.id ||
                root.orderId ||
                root.order_id ||
                root._id ||
                root.orderNumber ||
                root.order_number ||
                (root.name && String(root.name).startsWith("#")) ||
                root.customerName ||
                root.clientName ||
                root.customer_name ||
                root.client_name ||
                root.product ||
                root.productTitle ||
                root.product_title ||
                root.amount ||
                root.totalPrice ||
                root.total_price ||
                (Array.isArray(root.line_items) && root.line_items.length > 0) ||
                (Array.isArray(root.items) && root.items.length > 0));
            if (!hasOrderData) {
                console.warn("azifyGateway: Payload sans commande reçu sur endpoint commandes, skip non-bloquant.");
                res.status(200).json({ success: true, ignored: true, reason: "Payload de session ou événement non-commande." });
                return;
            }
            const authHeader = String(req.headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
            const verifyToken = String(req.headers["x-azify-verify-token"] || req.headers["x-azify-api-key"] || authHeader || root.verifyToken || root.apiKey || body.verifyToken || body.apiKey || "").trim();
            const shopDomain = String(req.headers["x-azify-shop-domain"] || req.query.shopDomain || root.shopDomain || root.storeDomain || body.shopDomain || "").trim().toLowerCase();
            let targetWorkspaceId = String(body.workspaceId || root.workspaceId || root.workspace_id || "").trim();
            const incomingPixelIdRaw = String(root.pixelId ||
                root.metaPixelId ||
                root.pixel_id ||
                root.meta_pixel_id ||
                body.pixelId ||
                (root.meta && (root.meta.pixelId || root.meta.pixel_id)) ||
                "").trim();
            // Même garde-fou que pour l'ingestion batch : jamais d'e-mail en pixel.
            const incomingPixelId = (0, metaCapi_2.isValidMetaPixelId)(incomingPixelIdRaw) ? incomingPixelIdRaw : "";
            const noteAttrsInitial = Array.isArray(root.note_attributes) ? root.note_attributes : [];
            const rawExplicitTeamId = String(root.teamId ||
                root.team_id ||
                noteAttrsInitial.find((a) => a?.name === "waritrack_team_id" || a?.name === "team_id")?.value ||
                body.teamId ||
                body.team_id ||
                "").trim();
            const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
            if (connDoc) {
                targetWorkspaceId = connDoc.data()?.workspaceId || connDoc.ref.parent.parent?.id || targetWorkspaceId;
            }
            if (!targetWorkspaceId && rawExplicitTeamId) {
                try {
                    const allTeams = await db.collectionGroup("teams").get();
                    const matchingTeamDoc = allTeams.docs.find(d => d.id === rawExplicitTeamId);
                    if (matchingTeamDoc) {
                        targetWorkspaceId = matchingTeamDoc.ref.parent.parent?.id || "";
                    }
                }
                catch (_) { }
            }
            if (!targetWorkspaceId && incomingPixelId) {
                try {
                    const allTeams = await db.collectionGroup("teams").get();
                    const pTeam = allTeams.docs.find(d => String(d.data()?.metaCapiConfig?.pixelId || "").trim() === incomingPixelId);
                    if (pTeam) {
                        targetWorkspaceId = pTeam.ref.parent.parent?.id || "";
                    }
                }
                catch (_) { }
            }
            if (!targetWorkspaceId) {
                try {
                    const allTeams = await db.collectionGroup("teams").get();
                    const activeTeamDoc = allTeams.docs.find(d => d.data()?.metaCapiConfig?.enabled && d.data()?.metaCapiConfig?.pixelId);
                    if (activeTeamDoc) {
                        targetWorkspaceId = activeTeamDoc.ref.parent.parent?.id || "";
                    }
                }
                catch (_) { }
            }
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty)
                    targetWorkspaceId = wsSnap.docs[0].id;
            }
            if (!targetWorkspaceId) {
                res.status(404).json({ error: "Workspace introuvable pour cette boutique." });
                return;
            }
            // Même priorité que shopifyTracking : l'identifiant métier stable
            // (external_id/order_id) doit primer sur root.id, sinon chaque
            // resynchronisation Azify crée une nouvelle commande.
            const rawOrderId = String(root.external_id ??
                root.externalId ??
                root.order_id ??
                root.orderId ??
                root.order_number ??
                root.orderNumber ??
                root._id ??
                root.reference ??
                root.id ??
                `az_${Date.now()}`);
            const orderId = rawOrderId.replace(/^#/, "");
            const orderNumber = root.orderNumber
                ? (String(root.orderNumber).startsWith("#") ? String(root.orderNumber) : `#${root.orderNumber}`)
                : (root.name && String(root.name).startsWith("#"))
                    ? String(root.name)
                    : root.order_number
                        ? `#${root.order_number}`
                        : `#${orderId}`;
            // Idempotence : si la commande existe déjà, renvoyer immédiatement confirmation sans doublonner
            const existingOrderRef = db.collection("workspaces").doc(targetWorkspaceId).collection("orders").doc(orderId);
            const existingSnap = await existingOrderRef.get();
            if (existingSnap.exists) {
                const existingData = existingSnap.data() || {};
                res.status(200).json({
                    success: true,
                    orderId,
                    status: "already_exists",
                    idempotent: true,
                    assignedTeamId: existingData.teamId,
                    assignedTeamName: existingData.teamName,
                    executionTimeMs: Date.now() - startTime,
                    message: "Commande déjà enregistrée (idempotence validée).",
                });
                return;
            }
            const connData = connDoc?.data() || {};
            const rawPhone = String(root.clientPhone || root.phone || root.tel || root.telephone || root.whatsapp || "");
            const city = String(root.city || root.ville || root.commune || "");
            const countryCandidate = String(root.countryCode || root.country || root.pays || connData.defaultCountry || "TG");
            const countryCode = (0, shopifyTracking_1.detectAfricanCountry)({
                phone: rawPhone,
                countryCode: countryCandidate,
                country: countryCandidate,
                city,
                defaultCountry: connData.defaultCountry || "TG",
            });
            // Routage multi-pays haute précision vers l'équipe locale
            let targetRoute = null;
            if (connData.countryRoutes && typeof connData.countryRoutes === "object" && !Array.isArray(connData.countryRoutes)) {
                targetRoute = connData.countryRoutes[countryCode];
            }
            else if (Array.isArray(connData.countryRoutes)) {
                targetRoute = connData.countryRoutes.find((r) => String(r?.countryCode || r?.country || "").toUpperCase() === countryCode);
            }
            // 1. PRIORITÉ ABSOLUE : Équipe explicitement demandée par la boutique (team_id, teamId ou note_attributes)
            let assignedTeamId = "";
            let assignedTeamName = "";
            let isUnrouted = false;
            const noteAttrsOrder = Array.isArray(root.note_attributes) ? root.note_attributes : [];
            const explicitTeamIdFromNote = noteAttrsOrder.find((a) => a?.name === "waritrack_team_id" || a?.name === "team_id")?.value;
            const explicitTeamNameFromNote = noteAttrsOrder.find((a) => a?.name === "waritrack_team_name" || a?.name === "team_name")?.value;
            const requestedTeamId = String(rawExplicitTeamId || explicitTeamIdFromNote || root.teamId || root.team_id || body.teamId || body.team_id || "").trim();
            const requestedTeamName = String(explicitTeamNameFromNote || root.teamName || root.team_name || body.teamName || "").trim();
            if (requestedTeamId) {
                const explicitTeamSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(requestedTeamId).get();
                if (explicitTeamSnap.exists) {
                    assignedTeamId = explicitTeamSnap.id;
                    assignedTeamName = explicitTeamSnap.data()?.name || requestedTeamName || "";
                }
            }
            // 2. PRIORITÉ PIXEL : Si un pixel est fourni, chercher l'équipe du même pays avec ce pixel
            if (!assignedTeamId && incomingPixelId) {
                const pixelTeamSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams")
                    .where("metaCapiConfig.pixelId", "==", incomingPixelId).get();
                if (!pixelTeamSnap.empty) {
                    const countryMatched = pixelTeamSnap.docs.find(d => (d.data()?.defaultCountry || "").toUpperCase() === countryCode);
                    const chosen = countryMatched || pixelTeamSnap.docs[0];
                    assignedTeamId = chosen.id;
                    assignedTeamName = chosen.data()?.name || "";
                }
            }
            // 3. Routage par countryRoutes de la boutique
            if (!assignedTeamId && targetRoute && targetRoute.status === "active" && targetRoute.assignedTeamId) {
                assignedTeamId = targetRoute.assignedTeamId;
                assignedTeamName = targetRoute.assignedTeamName || "";
            }
            // 4. Équipe propriétaire de la connexion si du même pays
            if (!assignedTeamId && connData.ownerTeamId) {
                const ownerSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(connData.ownerTeamId).get();
                if (ownerSnap.exists) {
                    const ownerData = ownerSnap.data() || {};
                    if (!ownerData.defaultCountry || (ownerData.defaultCountry || "").toUpperCase() === countryCode) {
                        assignedTeamId = ownerSnap.id;
                        assignedTeamName = ownerData.name || connData.ownerTeamName || "";
                    }
                }
            }
            // 5. Chercher automatiquement l'équipe du même pays dans le workspace (exclure inactives)
            if (!assignedTeamId) {
                const cTeamSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").where("defaultCountry", "==", countryCode).get();
                if (!cTeamSnap.empty) {
                    // Priorité à l'équipe active ou avec le nom correspondant
                    const activeTeam = cTeamSnap.docs.find((d) => d.data()?.active !== false && d.data()?.name?.toUpperCase()?.includes("TOGO")) ||
                        cTeamSnap.docs.find((d) => d.data()?.active !== false) ||
                        cTeamSnap.docs[0];
                    assignedTeamId = activeTeam.id;
                    assignedTeamName = activeTeam.data()?.name || `Équipe ${countryCode}`;
                }
            }
            // 6. Équipe propriétaire fallback
            if (!assignedTeamId && connData.ownerTeamId) {
                assignedTeamId = connData.ownerTeamId;
                assignedTeamName = connData.ownerTeamName || "";
                isUnrouted = true;
            }
            // 7. Première équipe active du workspace
            if (!assignedTeamId) {
                const allTeamsSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").limit(5).get();
                if (!allTeamsSnap.empty) {
                    const activeTeam = allTeamsSnap.docs.find((d) => d.data()?.active !== false) || allTeamsSnap.docs[0];
                    assignedTeamId = activeTeam.id;
                    assignedTeamName = activeTeam.data()?.name || "";
                    isUnrouted = true;
                }
            }
            const mapInfo = extractMapAndLocation(root);
            const notesInfo = extractNotesAndAddress(root);
            const pricingInfo = calculateOrderPricing(root);
            const qtyInfo = extractQuantityAndItems(root);
            const fbclid = String(root.fbclid || root.tracking?.fbclid || pickTrackingNote(root, /fbclid/i) || "").trim();
            const fbp = String(root.fbp || root._fbp || root.tracking?.fbp || pickTrackingNote(root, /^_?fbp$/i) || "").trim();
            const fbc = String(root.fbc || root._fbc || root.tracking?.fbc || pickTrackingNote(root, /^_?fbc$/i) || (fbclid ? `fb.1.${Date.now()}.${fbclid}` : "")).trim();
            const hasMetaSignal = Boolean(fbp || fbc || fbclid);
            const clientIp = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || root.ip || root.browserIp || "").split(",")[0].trim();
            const userAgent = String(req.headers["user-agent"] || root.userAgent || "").trim();
            const isTestOrder = Boolean(root.isTest || root.is_test || root.capiTestCode || root.capi_test_code || (root.tracking && root.tracking.isTest));
            // Un pixel configuré ne prouve pas une attribution publicitaire :
            // seuls fbc/fbclid ou une source Meta explicite qualifient le trafic.
            const isMetaAds = Boolean(fbclid || fbc || root.trafficSource === "meta_ads" || root.source === "facebook" || root.source === "instagram" || isTestOrder);
            const azifyMetaEvent = String(root.metaEventSent || root.meta_event_sent || "").toLowerCase();
            const alreadySentPurchase = Boolean(root.capiSent === true || root.capi_sent === true || azifyMetaEvent === "purchase");
            const now = Date.now();
            const orderDoc = {
                id: orderId,
                workspaceId: targetWorkspaceId,
                teamId: assignedTeamId || "",
                teamName: assignedTeamName || connData.ownerTeamName || "",
                sheetId: "",
                sourceRowId: `azify_${orderId}`,
                sourceType: "azify_api",
                protocol: "direct_rest_api",
                shopifyOrderId: orderId,
                clientName: resolveClientName(root, city ? `Client (${city})` : "Client"),
                clientPhoneRaw: rawPhone,
                clientPhoneFormatted: (0, shopifyTracking_1.cleanAfricanPhone)(rawPhone, countryCode) || rawPhone || "Non renseigné",
                city,
                address: notesInfo.address || undefined,
                notes: notesInfo.notes || undefined,
                addressNote: stripGpsRaw(notesInfo.addressNote),
                product: cleanProductTitleRaw(root.product || root.productTitle, root),
                productImageUrl: root.productImageUrl || root.image || null,
                quantity: qtyInfo.quantity,
                amount: pricingInfo.amount,
                originalAmount: pricingInfo.originalAmount,
                promoCode: pricingInfo.promoCode,
                discountAmount: pricingInfo.discountAmount,
                discountPercent: pricingInfo.discountPercent,
                mapUrl: mapInfo.mapUrl,
                googleMapsUrl: mapInfo.googleMapsUrl,
                gpsCoordinates: mapInfo.gpsCoordinates,
                latitude: mapInfo.latitude,
                longitude: mapInfo.longitude,
                mapAddress: mapInfo.mapAddress,
                orderNumber,
                sourcePlatform: "azify",
                pixelId: incomingPixelId || undefined,
                azifyStoreId: connData.azifyStoreId || root.storeId || null,
                azifyStoreName: connData.shopName || root.storeName || "Azify Studio",
                clientLanguage: root.clientLanguage || root.language || root.langue || null,
                closeuseId: null,
                livreurId: null,
                statutCloseuse: "nouveau",
                statutLivreur: null,
                statutAdminOverride: null,
                callInProgress: null,
                reminderAt: null,
                temperature: "hot",
                trafficSource: isMetaAds ? "meta_ads" : "organique",
                capiIsolated: hasMetaSignal ? false : !isMetaAds,
                browserIp: clientIp || null,
                userAgent: userAgent || null,
                shopifyData: {
                    fbp: fbp || null,
                    fbc: fbc || null,
                    fbclid: fbclid || null,
                    browserIp: clientIp || null,
                    browserUserAgent: userAgent || null,
                    pageUrl: root.pageUrl || root.referrer || null,
                    shopDomain: connData.shopDomain || root.shopDomain || "boutique.azify.store",
                },
                timestamps: {
                    received: now,
                    assignedToCloseuse: null,
                    assignedToLivreur: null,
                    closeuseDecidedAt: null,
                    livreurRespondedAt: null,
                    delivered: null,
                },
                capiSent: alreadySentPurchase,
                metaEventSent: alreadySentPurchase ? "Purchase" : (azifyMetaEvent === "lead" ? "Lead" : undefined),
                testEventCode: root.capiTestCode || root.capi_test_code || root.testEventCode || undefined,
                purgeAt: null,
                isUnrouted: Boolean(isUnrouted),
            };
            if (qtyInfo.items.length > 0) {
                orderDoc.items = qtyInfo.items;
            }
            await existingOrderRef.set(orderDoc);
            // Mode Testing Produit ou Immédiat : envoi immédiat de l'événement Purchase à Meta CAPI
            const isImmediatePurchase = Boolean(isTestOrder ||
                connData.capiMode === "immediate" ||
                connData.sendPurchaseOnOrder === true ||
                root.sendPurchase === true ||
                root.sendPurchaseNow === true ||
                root.triggerCapi === true ||
                root.isTestingProduct === true ||
                root.mode === "purchase" ||
                root.mode === "testing" ||
                root.event === "Purchase" ||
                root.eventName === "Purchase" ||
                azifyMetaEvent === "purchase");
            if (isImmediatePurchase && targetWorkspaceId && assignedTeamId) {
                try {
                    const teamSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(assignedTeamId).get();
                    const tData = teamSnap.data();
                    let mToken = "";
                    if (tData?.metaCapiConfig?.enabled) {
                        const secSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("teams").doc(assignedTeamId).collection("secrets").doc("metaCapi").get();
                        if (secSnap.exists)
                            mToken = String(secSnap.data()?.accessToken || "").trim();
                    }
                    const pId = incomingPixelId || tData?.metaCapiConfig?.pixelId;
                    const tCode = String(root.capiTestCode || root.capi_test_code || root.testEventCode || tData?.metaCapiConfig?.testEventCode || "").trim();
                    if (tData?.metaCapiConfig?.enabled && pId && mToken) {
                        const testCapiRes = await (0, metaCapi_1.sendMetaPurchaseEvent)({
                            ...tData.metaCapiConfig,
                            pixelId: pId,
                            accessToken: mToken,
                            testEventCode: tCode || undefined,
                        }, {
                            id: orderId,
                            orderNumber,
                            clientName: orderDoc.clientName,
                            clientPhoneFormatted: orderDoc.clientPhoneFormatted,
                            clientPhoneRaw: orderDoc.clientPhoneRaw,
                            city: orderDoc.city,
                            country: countryCode,
                            product: orderDoc.product,
                            quantity: orderDoc.quantity,
                            amount: orderDoc.amount,
                            fbp: fbp || undefined,
                            fbc: fbc || undefined,
                            fbclid: fbclid || undefined,
                            browserIp: clientIp || undefined,
                            userAgent: userAgent || undefined,
                            pageUrl: root.pageUrl || root.referrer || undefined,
                            shopDomain: connData.shopDomain || root.shopDomain || undefined,
                            temperature: orderDoc.temperature,
                        });
                        if (testCapiRes.success) {
                            orderDoc.capiSent = true;
                            orderDoc.testCapiSent = true;
                            orderDoc.testCapiResponse = testCapiRes.data || true;
                            await existingOrderRef.update({
                                capiSent: true,
                                testCapiSent: true,
                                testCapiResponse: testCapiRes.data || true,
                            }).catch(() => { });
                            console.log("azifyGateway: Événement Purchase CAPI envoyé immédiatement pour commande " + orderId + " (Mode: " + (connData.capiMode === "immediate" ? "Testing Produit" : (isTestOrder ? "Test" : "Direct")) + ")");
                        }
                    }
                }
                catch (tErr) {
                    console.warn("azifyGateway: Erreur envoi test CAPI immédiat:", tErr);
                }
            }
            if (connDoc) {
                try {
                    await connDoc.ref.update({
                        status: "active",
                        lastOrderAt: now,
                        ordersCount: admin.firestore.FieldValue.increment(1),
                    });
                }
                catch { }
            }
            const executionTimeMs = Date.now() - startTime;
            console.log(`azifyGateway [Direct API]: Commande ${orderId} reçue en ${executionTimeMs}ms et routée vers ${assignedTeamName} (${assignedTeamId}) - Pays: ${countryCode} - Montant Net: ${pricingInfo.amount} (Code: ${pricingInfo.promoCode || 'aucun'}, -${pricingInfo.discountAmount})`);
            res.status(200).json({
                success: true,
                orderId,
                status: "routed",
                assignedTeamId,
                assignedTeamName,
                countryCode,
                amount: pricingInfo.amount,
                originalAmount: pricingInfo.originalAmount,
                promoCode: pricingInfo.promoCode,
                discountAmount: pricingInfo.discountAmount,
                quantity: qtyInfo.quantity,
                mapUrl: mapInfo.mapUrl,
                isUnrouted,
                executionTimeMs,
                message: "Commande Azify reçue et routée avec succès via l'API Directe.",
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway direct order error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 5. POST /push/subscribe : Inscription Push des visiteurs / acheteurs Marketplace
    if (req.method === "POST" && (path === "/push/subscribe" || path.endsWith("/push/subscribe"))) {
        try {
            const body = parseJsonBody(req);
            const { token, shopDomain, azifyStoreId, country, clientName, clientPhone, clientEmail, cart, tags, userAgent, } = body;
            if (!token || typeof token !== "string" || token.trim().length < 10) {
                res.status(400).json({ error: "FCM registration token valide requis." });
                return;
            }
            const verifyToken = String(req.headers["x-azify-verify-token"] || body.verifyToken || "").trim();
            let targetWorkspaceId = String(body.workspaceId || "").trim();
            // Resolution du workspaceId
            if (!targetWorkspaceId && (verifyToken || shopDomain)) {
                const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
                if (connDoc) {
                    targetWorkspaceId = connDoc.data().workspaceId || connDoc.ref.parent.parent?.id || "";
                }
            }
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty) {
                    targetWorkspaceId = wsSnap.docs[0].id;
                }
            }
            if (!targetWorkspaceId) {
                res.status(404).json({ error: "Workspace introuvable pour cette boutique." });
                return;
            }
            const subscriberId = crypto.createHash("sha256").update(token).digest("hex").slice(0, 32);
            const subRef = db.collection("workspaces").doc(targetWorkspaceId).collection("marketplaceSubscribers").doc(subscriberId);
            const existing = await subRef.get();
            const cleanCountry = (country || "TG").trim().toUpperCase();
            const now = Date.now();
            const subscriberData = {
                id: subscriberId,
                token: token.trim(),
                workspaceId: targetWorkspaceId,
                shopDomain: shopDomain ? String(shopDomain).toLowerCase().trim() : (existing.data()?.shopDomain || null),
                azifyStoreId: azifyStoreId || existing.data()?.azifyStoreId || null,
                country: cleanCountry,
                clientName: clientName || existing.data()?.clientName || null,
                clientPhone: clientPhone || existing.data()?.clientPhone || null,
                clientEmail: clientEmail || existing.data()?.clientEmail || null,
                userAgent: userAgent || req.headers["user-agent"] || null,
                tags: Array.isArray(tags) ? tags : (existing.data()?.tags || ["marketplace_optin"]),
                lastSeenAt: now,
                updatedAt: now,
                createdAt: existing.exists ? (existing.data()?.createdAt || now) : now,
            };
            if (cart && typeof cart === "object") {
                subscriberData.cart = {
                    product: String(cart.product || "Panier en cours"),
                    amount: Number(cart.amount || 0),
                    quantity: Number(cart.quantity || 1),
                    productImageUrl: cart.productImageUrl || null,
                    checkoutUrl: cart.checkoutUrl || null,
                    status: cart.status || "active",
                    updatedAt: now,
                };
                if (cart.status === "abandoned") {
                    subscriberData.cartAbandonedAt = now;
                    subscriberData.cartRecoverySent = false;
                }
            }
            await subRef.set(subscriberData, { merge: true });
            res.status(200).json({
                success: true,
                subscriberId,
                country: cleanCountry,
                message: "Abonne Push Marketplace enregistre avec succes.",
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway push subscribe error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 6. POST /cart/activity : Suivi temps reel des ajouts au panier & detection d'abandon
    if (req.method === "POST" && (path === "/cart/activity" || path.endsWith("/cart/activity"))) {
        try {
            const body = parseJsonBody(req);
            const { token, subscriberId: incomingSubId, shopDomain, product, amount, quantity, productImageUrl, checkoutUrl, status, clientPhone, clientName, } = body;
            const subId = incomingSubId || (token ? crypto.createHash("sha256").update(token).digest("hex").slice(0, 32) : null);
            const verifyToken = String(req.headers["x-azify-verify-token"] || body.verifyToken || "").trim();
            let targetWorkspaceId = String(body.workspaceId || "").trim();
            if (!targetWorkspaceId && (verifyToken || shopDomain)) {
                const connDoc = await resolveShopifyConnection(db, { verifyToken, shopDomain });
                if (connDoc) {
                    targetWorkspaceId = connDoc.data().workspaceId || connDoc.ref.parent.parent?.id || "";
                }
            }
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty)
                    targetWorkspaceId = wsSnap.docs[0].id;
            }
            if (!targetWorkspaceId || !subId) {
                res.status(400).json({ error: "workspaceId et (token ou subscriberId) requis." });
                return;
            }
            const subRef = db.collection("workspaces").doc(targetWorkspaceId).collection("marketplaceSubscribers").doc(subId);
            const now = Date.now();
            const effectiveStatus = status === "converted" ? "converted" : status === "abandoned" ? "abandoned" : "active";
            const updateData = {
                "cart.product": product || "Produit Marketplace",
                "cart.amount": Number(amount || 0),
                "cart.quantity": Number(quantity || 1),
                "cart.productImageUrl": productImageUrl || null,
                "cart.checkoutUrl": checkoutUrl || null,
                "cart.status": effectiveStatus,
                "cart.updatedAt": now,
                lastSeenAt: now,
            };
            if (clientPhone)
                updateData.clientPhone = clientPhone;
            if (clientName)
                updateData.clientName = clientName;
            if (effectiveStatus === "abandoned") {
                updateData.cartAbandonedAt = now;
                updateData.cartRecoverySent = false;
            }
            else if (effectiveStatus === "converted") {
                updateData.cartConvertedAt = now;
                updateData.cartRecoverySent = true;
            }
            await subRef.set(updateData, { merge: true });
            res.status(200).json({
                success: true,
                subscriberId: subId,
                cartStatus: effectiveStatus,
                message: "Activite panier enregistree.",
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway cart activity error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // 7. GET /marketplace/stats : Statistiques des abonnes et paniers
    if (req.method === "GET" && (path === "/marketplace/stats" || path.endsWith("/marketplace/stats"))) {
        try {
            const workspaceIdParam = String(req.query.workspaceId || "").trim();
            let targetWorkspaceId = workspaceIdParam;
            if (!targetWorkspaceId) {
                const wsSnap = await db.collection("workspaces").limit(1).get();
                if (!wsSnap.empty)
                    targetWorkspaceId = wsSnap.docs[0].id;
            }
            if (!targetWorkspaceId) {
                res.status(404).json({ error: "Workspace introuvable." });
                return;
            }
            const subsSnap = await db.collection("workspaces").doc(targetWorkspaceId).collection("marketplaceSubscribers").get();
            const totalSubscribers = subsSnap.size;
            let abandonedCartsCount = 0;
            let recoveredCount = 0;
            subsSnap.docs.forEach((doc) => {
                const d = doc.data();
                if (d.cart?.status === "abandoned" && !d.cartRecoverySent) {
                    abandonedCartsCount++;
                }
                if (d.cart?.status === "converted" && d.cartRecoverySent) {
                    recoveredCount++;
                }
            });
            res.status(200).json({
                success: true,
                workspaceId: targetWorkspaceId,
                totalSubscribers,
                abandonedCartsCount,
                recoveredCount,
                timestamp: Date.now(),
            });
            return;
        }
        catch (err) {
            console.error("azifyGateway stats error:", err);
            res.status(500).json({ error: "Internal Server Error", message: err.message });
            return;
        }
    }
    // Route non reconnue
    res.status(404).json({ error: "Not Found", path });
});
