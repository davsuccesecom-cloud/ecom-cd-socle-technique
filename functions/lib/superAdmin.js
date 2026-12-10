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
exports.superAdminOverview = void 0;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const DEFAULT_SUPER_ADMIN_EMAILS = [
    "davsuccesecom@gmail.com",
    "davidmike44326@gmail.com",
];
function allowedSuperAdminEmails() {
    const raw = process.env.SUPER_ADMIN_EMAILS || DEFAULT_SUPER_ADMIN_EMAILS.join(",");
    return raw
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
}
function assertSuperAdmin(request) {
    const auth = request.auth;
    if (!auth) {
        throw new https_1.HttpsError("unauthenticated", "Connexion requise.");
    }
    const email = String(auth.token.email || "").toLowerCase();
    const isClaim = auth.token.superAdmin === true;
    if (!isClaim && !allowedSuperAdminEmails().includes(email)) {
        throw new https_1.HttpsError("permission-denied", "Accès réservé au super-administrateur.");
    }
    return email;
}
async function loadWorkspaceHealth(wsDoc) {
    const wsId = wsDoc.id;
    const ws = wsDoc.data() || {};
    const ref = wsDoc.ref;
    const ordersRef = ref.collection("orders");
    const usersRef = ref.collection("users");
    const connectionsRef = ref.collection("shopifyConnections");
    const [ordersCount, deliveredCount, metaAdsCount, capiSentCount] = await Promise.all([
        ordersRef.count().get().then((r) => r.data().count).catch(() => 0),
        ordersRef.where("statutLivreur", "==", "livre").count().get().then((r) => r.data().count).catch(() => 0),
        ordersRef.where("trafficSource", "==", "meta_ads").count().get().then((r) => r.data().count).catch(() => 0),
        ordersRef.where("capiSent", "==", true).count().get().then((r) => r.data().count).catch(() => 0),
    ]);
    const [usersSnap, connectionsSnap, inTransitSnap] = await Promise.all([
        usersRef.limit(500).get().catch(() => null),
        connectionsRef.limit(100).get().catch(() => null),
        ordersRef.where("statutLivreur", "==", "en_route").limit(100).get().catch(() => null),
    ]);
    let employees = 0;
    let admins = 0;
    let usersWithoutPush = 0;
    let pushDenied = 0;
    let lastActivityAt = null;
    usersSnap?.docs.forEach((d) => {
        const u = d.data() || {};
        if (u.active === false || u.status === "disabled" || u.disabledAt)
            return;
        if (u.role === "closeuse" || u.role === "livreur")
            employees += 1;
        if (u.role === "admin" || u.role === "owner")
            admins += 1;
        const tokens = Array.isArray(u.fcmTokens) ? u.fcmTokens : [];
        if ((u.role === "closeuse" || u.role === "livreur") && tokens.length === 0) {
            usersWithoutPush += 1;
        }
        if (u.fcmPermission === "denied")
            pushDenied += 1;
        if (typeof u.lastLoginAt === "number" && (!lastActivityAt || u.lastLoginAt > lastActivityAt)) {
            lastActivityAt = u.lastLoginAt;
        }
    });
    let connections = 0;
    let connectionsActive = 0;
    connectionsSnap?.docs.forEach((d) => {
        const c = d.data() || {};
        connections += 1;
        if (c.status !== "disconnected" && c.status !== "inactive")
            connectionsActive += 1;
    });
    const now = Date.now();
    let stuckOrders = 0;
    inTransitSnap?.docs.forEach((d) => {
        const o = d.data() || {};
        const refTs = o.timestamps?.livreurRespondedAt ||
            o.timestamps?.assignedToLivreur ||
            o.timestamps?.received ||
            0;
        if (refTs > 0 && now - refTs >= 3 * 3600 * 1000)
            stuckOrders += 1;
    });
    return {
        id: wsId,
        name: String(ws.name || ws.brandName || ws.companyName || wsId),
        createdAt: typeof ws.createdAt === "number" ? ws.createdAt : null,
        users: usersSnap?.size || 0,
        employees,
        admins,
        usersWithoutPush,
        pushDenied,
        orders: ordersCount,
        delivered: deliveredCount,
        metaAdsOrders: metaAdsCount,
        capiSent: capiSentCount,
        connections,
        connectionsActive,
        stuckOrders,
        lastActivityAt,
    };
}
/**
 * Vue agrégée multi-tenant réservée au super-administrateur.
 * Aucune donnée client nominative n'est renvoyée : uniquement des volumes,
 * des états de santé et des compteurs.
 */
exports.superAdminOverview = (0, https_1.onCall)(async (request) => {
    const actor = assertSuperAdmin(request);
    const db = admin.firestore();
    const workspacesSnap = await db.collection("workspaces").limit(100).get();
    const workspaces = await Promise.all(workspacesSnap.docs.map((doc) => loadWorkspaceHealth(doc)));
    const totals = workspaces.reduce((acc, w) => {
        acc.workspaces += 1;
        acc.users += w.users;
        acc.employees += w.employees;
        acc.orders += w.orders;
        acc.delivered += w.delivered;
        acc.usersWithoutPush += w.usersWithoutPush;
        acc.pushDenied += w.pushDenied;
        acc.connections += w.connections;
        acc.connectionsActive += w.connectionsActive;
        acc.stuckOrders += w.stuckOrders;
        return acc;
    }, {
        workspaces: 0,
        users: 0,
        employees: 0,
        orders: 0,
        delivered: 0,
        usersWithoutPush: 0,
        pushDenied: 0,
        connections: 0,
        connectionsActive: 0,
        stuckOrders: 0,
    });
    try {
        await db.collection("platformAuditLogs").add({
            action: "superAdminOverview",
            actor,
            workspaceCount: workspaces.length,
            createdAt: Date.now(),
        });
    }
    catch (err) {
        console.warn("superAdminOverview: audit log:", err);
    }
    return {
        generatedAt: Date.now(),
        actor,
        totals,
        workspaces: workspaces.sort((a, b) => b.orders - a.orders),
    };
});
