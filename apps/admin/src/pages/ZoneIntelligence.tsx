import { useEffect, useMemo, useRef, useState } from "react";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "firebase/functions";
import { RefreshCw, WifiOff } from "lucide-react";
import type { AppUser, Order, Team } from "@ecomcod/shared";
import { useTheme } from "../hooks/useTheme";

interface ZoneIntelligenceProps {
  workspaceId: string;
  teams: Team[];
  orders: Order[];
  closeuses: AppUser[];
  livreurs: AppUser[];
  onInvestigate?: (zone: ZoneData) => void;
}

interface Hotspot {
  lat: number;
  lng: number;
  label: string;
  failures: number;
  total: number;
}

interface TreatmentPoint {
  lat: number;
  lng: number;
  status: "delivered" | "inprogress" | "rejected" | "cancelled";
  orderId: string;
}

interface ZoneCluster {
  lat: number;
  lng: number;
  label: string;
  orders: number;
  failed: number;
}

export interface ZoneAnomaly {
  label: string;
  lat: number;
  lng: number;
  orders: number;
  delivered: number;
  failed: number;
  failRate: number;
  severity: "critical" | "watch";
  reason: string;
  hasGps?: boolean;
}

export interface ZoneData {
  id: string;
  name: string;
  country: string;
  team: string;
  teamId?: string;
  couriers: number;
  status: "active" | "cut";
  lat: number;
  lng: number;
  gpsOrders?: number;
  gpsCoverage?: number;
  query: string;
  bounds: [[number, number], [number, number]];
  seed: number;
  flow: number;
  delivered: number;
  cancelled: number;
  failed: number;
  totalFailed: number;
  cash: number;
  cellBoost: number;
  hotspots: Hotspot[];
  cause: string;
  action: string;
  topReason?: string;
  neighborhoods?: Array<{ name: string; lat: number; lng: number }>;
  treatment?: TreatmentPoint[];
  clusters?: ZoneCluster[];
  anomalies?: ZoneAnomaly[];
}

const functions = getFunctions(getApp());

const COUNTRY_CENTERS: Record<string, [number, number]> = {
  TG: [6.1319, 1.2228],
  BJ: [6.3703, 2.3912],
  CI: [5.3599, -4.0083],
  BF: [12.3714, -1.5197],
  SN: [14.7167, -17.4677],
  ML: [12.6392, -8.0029],
  NE: [13.5116, 2.1254],
  GH: [5.6037, -0.187],
  CM: [4.0511, 9.7679],
  NG: [6.5244, 3.3792],
};

const COUNTRY_NAMES: Record<string, string> = {
  TG: "Togo",
  BJ: "Bénin",
  CI: "Côte d'Ivoire",
  BF: "Burkina Faso",
  SN: "Sénégal",
  ML: "Mali",
  NE: "Niger",
  GH: "Ghana",
  CM: "Cameroun",
  NG: "Nigeria",
};

function hashString(value: string) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function isDelivered(order: Order) {
  const o = order as any;
  return o.statutLivreur === "livre" || o.statutCloseuse === "livre";
}

/** Refus / injoignable au closing : catégorie distincte des échecs terrain. */
function isCancelled(order: Order) {
  const status = (order as any).statutCloseuse;
  return status === "rejete" || status === "injoignable";
}

/** Échec de livraison terrain : injoignable ou motif de rejet du livreur. */
function isDeliveryFailed(order: Order) {
  const o = order as any;
  return o.statutLivreur === "injoignable" || Boolean(cleanReason(o.deliveryFailureReason));
}

function cleanReason(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const low = raw.toLowerCase();
  if (["undefined", "null", "nan", "n/a", "-", "—", "non renseigné", "non renseigne"].includes(low)) {
    return "";
  }
  return raw;
}

function coordsFromText(value: unknown): [number, number] | null {
  if (typeof value !== "string") return null;
  const m = value.match(/([+-]?\d{1,3}\.\d{3,})\s*,\s*([+-]?\d{1,3}\.\d{3,})/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) return [lat, lng];
  return null;
}

function orderCoords(order: Order): [number, number] | null {
  const o = order as any;
  const lat = Number(o.latitude ?? o.shopifyData?.latitude);
  const lng = Number(o.longitude ?? o.shopifyData?.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) return [lat, lng];
  const rawGps = o.gpsCoordinates ?? o.shopifyData?.gpsCoordinates;
  if (typeof rawGps === "string") {
    const [gpsLat, gpsLng] = rawGps.split(",").map((part: string) => Number(part.trim()));
    if (Number.isFinite(gpsLat) && Number.isFinite(gpsLng) && gpsLat !== 0 && gpsLng !== 0) {
      return [gpsLat, gpsLng];
    }
  }
  // Lien Google Maps envoyé par Azify (?q=lat,lng, @lat,lng, ll=…)
  const fromUrl =
    coordsFromText(o.googleMapsUrl) ?? coordsFromText(o.shopifyData?.googleMapsUrl);
  if (fromUrl) return fromUrl;
  // Attributs de note (position_gps / google_maps_url) sur les anciennes commandes
  const attrs = o.shopifyData?.noteAttributes;
  if (Array.isArray(attrs)) {
    for (const attr of attrs) {
      if (!/gps|coord|maps/i.test(String(attr?.name || ""))) continue;
      const found = coordsFromText(attr?.value);
      if (found) return found;
    }
  }
  return null;
}

function buildZones(teams: Team[], orders: Order[], livreurs: AppUser[]): ZoneData[] {
  const groups = new Map<string, any>();

  orders.forEach((order) => {
    const o = order as any;
    const key = String(o.teamId || o.teamName || o.city || "zone");
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        teamId: o.teamId,
        teamName: o.teamName,
        orders: [],
        cities: new Map<string, any>(),
        reasons: new Map<string, number>(),
        treatment: [] as TreatmentPoint[],
        latSum: 0,
        lngSum: 0,
        coordCount: 0,
      });
    }
    const g = groups.get(key);
    g.orders.push(order);

    const city = String(o.city || "").trim();
    if (city) {
      if (!g.cities.has(city)) {
        g.cities.set(city, {
          city,
          count: 0,
          delivered: 0,
          cancelled: 0,
          failed: 0,
          latSum: 0,
          lngSum: 0,
          coordCount: 0,
        });
      }
      const c = g.cities.get(city);
      c.count += 1;
      if (isDelivered(order)) {
        c.delivered += 1;
      } else if (isCancelled(order)) {
        c.cancelled += 1;
      } else if (isDeliveryFailed(order)) {
        c.failed += 1;
      }
      const coords = orderCoords(order);
      if (coords) {
        c.latSum += coords[0];
        c.lngSum += coords[1];
        c.coordCount += 1;
      }
    }

    const reason = cleanReason(
      o.deliveryFailureReason ||
        o.rejectionReason ||
        (o.statutLivreur === "injoignable" ? "Client injoignable" : "")
    );
    if (reason) g.reasons.set(reason, (g.reasons.get(reason) || 0) + 1);

    const coords = orderCoords(order);
    if (coords) {
      g.latSum += coords[0];
      g.lngSum += coords[1];
      g.coordCount += 1;
      const status: TreatmentPoint["status"] = isDelivered(order)
        ? "delivered"
        : isCancelled(order)
          ? "cancelled"
          : isDeliveryFailed(order)
            ? "rejected"
            : "inprogress";
      g.treatment.push({
        lat: coords[0],
        lng: coords[1],
        status,
        orderId: String(order.id || "").slice(-6).toUpperCase(),
      });
    }
  });

  const result: ZoneData[] = [];

  groups.forEach((g) => {
    const team = teams.find((t) => t.id === g.teamId);
    const first = g.orders[0] as any;
    const country = String(team?.defaultCountry || first?.countryCode || first?.country || "TG").toUpperCase();
    const center = COUNTRY_CENTERS[country] || COUNTRY_CENTERS.TG;
    const lat = g.coordCount ? g.latSum / g.coordCount : center[0];
    const lng = g.coordCount ? g.lngSum / g.coordCount : center[1];

    const flow = g.orders.length;
    if (flow === 0) return;
    const delivered = g.orders.filter(isDelivered).length;
    // Catégories disjointes et exclusives : une commande livrée n'est jamais
    // comptée en annulation ni en échec, même si un ancien statut traîne.
    const cancelled = g.orders.filter((o: Order) => !isDelivered(o) && isCancelled(o)).length;
    const failed = g.orders.filter(
      (o: Order) => !isDelivered(o) && !isCancelled(o) && isDeliveryFailed(o)
    ).length;
    const totalFailed = cancelled + failed;
    const cash = g.orders
      .filter(isDelivered)
      .reduce((sum: number, o: Order) => sum + (Number(o.amount) || 0), 0);

    const cities = Array.from(g.cities.values()).sort(
      (a: any, b: any) =>
        b.cancelled + b.failed - (a.cancelled + a.failed) || b.count - a.count
    );
    const topCity = cities[0] as any;
    const topCityByCount = [...cities].sort((a: any, b: any) => b.count - a.count)[0] as any;
    const zoneName = team?.name || g.teamName || topCityByCount?.city || "Zone";
    const cityName = topCityByCount?.city || zoneName;

    // Points chauds cartographiques : uniquement des quartiers qui ont
    // réellement des échecs ET un GPS réel. Avant, les 2 premiers quartiers
    // étaient marqués « chauds » même avec 0 échec, et une position était
    // inventée quand le GPS manquait : une seule cellule pouvait donc
    // s'afficher en rouge sur toute une zone sans aucun rejet réel.
    const hotspots: Hotspot[] = cities
      .filter((c: any) => c.coordCount > 0 && c.cancelled + c.failed > 0)
      .sort(
        (a: any, b: any) =>
          b.cancelled + b.failed - (a.cancelled + a.failed) || b.count - a.count
      )
      .slice(0, 2)
      .map((c: any) => ({
        lat: c.latSum / c.coordCount,
        lng: c.lngSum / c.coordCount,
        label: c.city,
        failures: c.cancelled + c.failed,
        total: c.count,
      }));

    // Emprise réelle des points GPS : la carte ne s'appuie plus sur un
    // rectangle arbitraire ni sur une ville mal géocodée.
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of g.treatment) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
      minLng = Math.min(minLng, p.lng);
      maxLng = Math.max(maxLng, p.lng);
    }
    const hasGpsBounds = Number.isFinite(minLat) && Number.isFinite(maxLat);
    const padLat = hasGpsBounds ? Math.max(0.008, (maxLat - minLat) * 0.18) : 0.06;
    const padLng = hasGpsBounds ? Math.max(0.008, (maxLng - minLng) * 0.18) : 0.06;
    const gpsBounds: [[number, number], [number, number]] = hasGpsBounds
      ? [
          [minLat - padLat, minLng - padLng],
          [maxLat + padLat, maxLng + padLng],
        ]
      : [
          [lat - 0.06, lng - 0.06],
          [lat + 0.06, lng + 0.06],
        ];

    const reasonEntries = Array.from(g.reasons.entries()) as Array<[string, number]>;
    const topReason = reasonEntries.sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    let cause = "Pression logistique sur la zone.";
    let action = "Renforcer la couverture livreur sur le créneau de pointe.";
    if (/adresse|gps|repère|repere/i.test(topReason)) {
      cause = "Adresse imprécise sur les cellules critiques.";
      action = "Repère GPS obligatoire + appel de confirmation avant expédition.";
    } else if (/injoignable/i.test(topReason)) {
      cause = "Client injoignable sur une part élevée des colis.";
      action = "Rappel avant expédition + créneau confirmé.";
    } else if (/refus/i.test(topReason)) {
      cause = "Refus à la livraison concentré sur la zone.";
      action = "Contrôle produit + argumentaire livreur.";
    } else if (totalFailed > 0) {
      cause = `${totalFailed} colis en échec sur ${flow}, avec ${topCity?.city || "la zone"} comme point le plus dense.`;
      action = "Vérifier les motifs de rejet et renforcer le suivi terrain.";
    }

    // Anomalies de terrain : un quartier qui cumule 20 rejets, plus de 40 % d'échec
    // ou zéro livraison sur un volume significatif doit être enquêté physiquement.
    const anomalies: ZoneAnomaly[] = cities
      .filter((c: any) => c.count >= 3)
      .map((c: any) => {
        const cityFailed = c.cancelled + c.failed;
        const failRate = Math.round((cityFailed / Math.max(1, c.count)) * 100);
        // « Volume significatif » : pas d'alarme zéro-livraison sur 3 colis.
        const noDelivery = c.delivered === 0 && c.count >= 5;
        let severity: "critical" | "watch" | null = null;
        if (cityFailed >= 20 || failRate >= 40 || noDelivery) severity = "critical";
        else if (failRate >= 25 && cityFailed >= 3) severity = "watch";
        if (!severity) return null;
        const reason = noDelivery
          ? `Aucune livraison sur ${c.count} colis et ${cityFailed} échec(s)`
          : `${cityFailed} échec(s) sur ${c.count} colis (${failRate} % d'échec)`;
        return {
          label: c.city,
          lat: c.coordCount ? c.latSum / c.coordCount : lat,
          lng: c.coordCount ? c.lngSum / c.coordCount : lng,
          orders: c.count,
          delivered: c.delivered,
          failed: cityFailed,
          failRate,
          severity,
          reason,
          hasGps: c.coordCount > 0,
        } as ZoneAnomaly;
      })
      .filter((a: ZoneAnomaly | null): a is ZoneAnomaly => Boolean(a))
      .sort((a: ZoneAnomaly, b: ZoneAnomaly) => {
        if (a.severity !== b.severity) return a.severity === "critical" ? -1 : 1;
        return b.failed - a.failed;
      })
      .slice(0, 6);

    const couriers = livreurs.filter(
      (u) => u.teamId === team?.id || (u.allocatedTeamIds || []).includes(team?.id || "")
    ).length;
    const gpsOrdersCount = g.orders.filter((o: Order) => Boolean(orderCoords(o))).length;
    const gpsCoverage = flow > 0 ? Math.round((gpsOrdersCount / flow) * 100) : 0;

    result.push({
      id: `zone_${hashString(zoneName).toString(36)}`,
      name: zoneName,
      country,
      team: team?.name || zoneName,
      teamId: team?.id || g.teamId || "",
      couriers,
      status: "active",
      lat,
      lng,
      gpsOrders: gpsOrdersCount,
      gpsCoverage,
      query: `${cityName}, ${COUNTRY_NAMES[country] || country}`,
      bounds: gpsBounds,
      seed: hashString(zoneName) % 997,
      flow,
      delivered,
      cancelled,
      failed,
      totalFailed,
      cash,
      cellBoost: 0,
      hotspots,
      cause,
      action,
      topReason: topReason || undefined,
      neighborhoods: hotspots.map((h) => ({ name: h.label, lat: h.lat, lng: h.lng })),
      anomalies,
      treatment: g.treatment,
      clusters: cities
        .filter((c: any) => c.coordCount > 0)
        .slice(0, 8)
        .map((c: any) => ({
          lat: c.latSum / c.coordCount,
          lng: c.lngSum / c.coordCount,
          label: c.city,
          orders: c.count,
          failed: c.cancelled + c.failed,
        })),
    });
  });

  return result.sort((a, b) => b.flow - a.flow).slice(0, 6);
}

function fallbackAnalysis(zone: ZoneData, question: string) {
  const q = question.toLowerCase();
  const rate = Math.round((zone.delivered / Math.max(1, zone.flow)) * 100);
  const top = zone.hotspots?.[0] || {
    label: zone.name,
    failures: zone.totalFailed,
    total: zone.flow,
  };
  if (/motif|rejet|pourquoi|cause/i.test(q)) {
    return `Le motif dominant sur ${zone.name} est : ${zone.topReason || zone.cause}. Le point critique est ${top.label} (${top.failures}/${top.total}).\n\nCroise ce motif avec les notes de livraison, le créneau et le livreur affecté. Si le motif est “client injoignable”, le problème est souvent un créneau ou un numéro mal saisi. Si c'est “adresse”, c'est un repère GPS ou une qualité d'adresse.`;
  }
  if (/adresse|gps|repère|repere/i.test(q)) {
    return `Les rejets de ${zone.name} se concentrent sur ${top.label} (${top.failures}/${top.total}). La cause la plus probable est l'adresse : repère incomplet ou point GPS absent.\n\nPlan : appel de confirmation avant expédition, repère GPS obligatoire, puis contrôle des 10 derniers motifs de rejet.`;
  }
  if (/rapid|délai|delai|temps|vitesse/i.test(q)) {
    return `Le taux de livraison de ${zone.name} est de ${rate} %. La rapidité ne se lit pas seulement au taux : il faut comparer le délai entre l'assignation et la livraison, puis entre la commande et le premier appel. Si les rejets montent sur les colis traités rapidement, le problème est probablement un manque de confirmation ou une adresse non vérifiée. Si les rejets montent sur les colis lents, c'est plutôt la couverture livreur ou le créneau.`;
  }
  if (/livreur|couverture|charge/i.test(q)) {
    if (zone.couriers <= 0) {
      return `${zone.name} n'a aucun livreur affecté dans le cockpit. C'est une incohérence opérationnelle à corriger avant toute analyse de charge : les colis ne peuvent pas être livrés sans affectation.`;
    }
    const perCourier = Math.round(zone.flow / Math.max(1, zone.couriers));
    return `${zone.name} traite ${zone.flow} colis pour ${zone.couriers} livreurs, soit ${perCourier} colis par livreur. ${perCourier > 20 ? "La charge est élevée : un renfort sur le créneau de pointe est justifié." : "La charge moyenne est contenue, mais probablement inégale selon les cellules."}`;
  }
  if (/closer|closeuse|conseiller/i.test(q)) {
    return `Côté closing sur ${zone.name}, le sujet n'est pas seulement le volume : il faut regarder les motifs de rejet par closeuse et par créneau. Si une closeuse confirme puis que le colis est rejeté sur le terrain, le problème est plutôt l'adresse ou la promesse de livraison. Si les rejets arrivent avant l'assignation, c'est la qualification du client qui est en cause.`;
  }
  if (/créneau|creneau|heure|moment/i.test(q)) {
    return `Compare les rejets par créneau sur ${zone.name}. Si la densité monte sur 15h–18h, décale la promesse de livraison ou ajoute un livreur sur ce créneau.`;
  }
  if (/campagne|flux|coup/i.test(q)) {
    return `Le flux de ${zone.name} est ${zone.status === "cut" ? "coupé" : "actif"}. Réactive par vagues de 20 colis en surveillant ${top.label}.`;
  }
  if (/cash|argent|encaiss/i.test(q)) {
    return `Le cash en circulation sur ${zone.name} est d'environ ${Math.round(zone.cash / 1000)}k. Le risque principal n'est pas le montant, mais l'écart entre les colis livrés, les annulations et les versements.`;
  }
  if (/solution|plan|améliorer|ameliorer|corriger|action/i.test(q)) {
    return `Plan d'action pour ${zone.name} :\n1. ${zone.action}\n2. Contrôler les repères GPS et les notes des cellules rouges.\n3. Suivre le taux de rejet sur 7 jours.\n4. Réaffecter un livreur si la densité de rejet reste supérieure à 20 %.\n5. Revalider les adresses des clients avant la prochaine vague.`;
  }
  return `${zone.name} : ${zone.flow} colis, ${zone.delivered} livrés, ${zone.failed} échecs terrain, ${zone.cancelled} annulés (${rate}% de livraison). Point critique : ${top.label} (${top.failures}/${top.total}). ${zone.cause}\n\nAction recommandée : ${zone.action}`;
}

export default function ZoneIntelligence({
  workspaceId,
  teams,
  orders,
  livreurs,
  onInvestigate,
}: ZoneIntelligenceProps) {
  const { theme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const [online, setOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const zones = useMemo(() => buildZones(teams, orders, livreurs), [teams, orders, livreurs]);

  useEffect(() => {
    try {
      localStorage.setItem(
        "waritrack_live_zones",
        JSON.stringify({ ts: Date.now(), workspaceId, source: "live", zones })
      );
      localStorage.setItem("waritrack_zones_theme", theme === "light" ? "light" : "dark");
    } catch {}
    setReady(true);
    setFrameKey((k) => k + 1);
  }, [zones, theme, workspaceId]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data) return;
      if (data.type === "WARITRACK_OPEN_AI" && data.zone) {
        onInvestigate?.(data.zone as ZoneData);
        return;
      }
      if (data.type !== "WARITRACK_AI_ASK") return;
      const zone =
        (data.zone as ZoneData | undefined) ||
        zones.find((z) => z.id === data.zoneId);
      const post = (text: string) => {
        iframeRef.current?.contentWindow?.postMessage(
          { type: "WARITRACK_AI_ANSWER", zoneId: data.zoneId, text },
          window.location.origin
        );
      };
      if (!zone) {
        post("Zone introuvable.");
        return;
      }
      const hotspots = Array.isArray(zone.hotspots) ? zone.hotspots : [];

      const context = [
        `Zone : ${zone.name} (${zone.country})`,
        `Équipe : ${zone.team} · ${zone.couriers > 0 ? `${zone.couriers} livreurs` : "aucun livreur affecté"}`,
        `Colis : ${zone.flow} · livrés : ${zone.delivered} · échecs terrain : ${zone.failed} · annulés closing : ${zone.cancelled} · échecs totaux : ${zone.totalFailed}`,
        `Cash : ${zone.cash}`,
        `Points chauds : ${hotspots.map((h) => `${h.label} ${h.failures}/${h.total}`).join(" · ") || "non disponibles"}`,
        `Motif dominant : ${zone.topReason || "non renseigné"}`,
        `Cause probable : ${zone.cause}`,
        `Action recommandée : ${zone.action}`,
      ].join("\n");

      try {
        const call = httpsCallable(functions, "aiChatProxy");
        const res = await call({
          messages: [
            {
              role: "system",
              content:
                "Tu es l'analyste logistique WariTrack. Tu enquêtes sur une zone d'opération à partir des données agrégées fournies. Tu ne fabriques jamais de chiffres. Tu identifies les causes racines, tu expliques l'impact logistique et tu proposes un plan d'action priorisé, en français, de façon structurée et concise.",
            },
            {
              role: "user",
              content: `Contexte de la zone :\n${context}\n\nQuestion : ${data.question}`,
            },
          ],
          temperature: 0.2,
          maxTokens: 900,
        });
        const text = (res.data as { text?: string }).text;
        post(text || fallbackAnalysis(zone, data.question));
      } catch {
        post(fallbackAnalysis(zone, data.question));
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [zones, onInvestigate]);

  if (!online) {
    return (
      <div className="h-full overflow-y-auto bg-surface p-4 md:p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-surface-border pb-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-500">
              <WifiOff className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Zone Intelligence hors ligne
              </p>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Les cartes et les tuiles nécessitent une connexion. Les données déjà chargées
                restent consultables ci-dessous. Les actions et les commandes continuent d’être
                enregistrées puis synchronisées au retour du réseau.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOnline(navigator.onLine)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border bg-surface-raised px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-surface dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Réessayer
          </button>
        </div>

        {zones.length === 0 ? (
          <div className="rounded-2xl border border-surface-border bg-surface-raised p-6 text-sm text-slate-500">
            Aucune donnée de zone en cache. Reconnectez-vous pour charger les zones.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {zones.map((zone) => {
              const rate = Math.round((zone.delivered / Math.max(1, zone.flow)) * 100);
              return (
                <div
                  key={zone.id}
                  className="rounded-2xl border border-surface-border bg-surface-raised p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                        {zone.name}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {zone.country} · {zone.team}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        rate >= 78
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                          : "bg-amber-500/10 text-amber-600 dark:text-amber-300"
                      }`}
                    >
                      {rate}%
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2 text-[11px]">
                    <div>
                      <span className="text-slate-500">Flux</span>
                      <b className="block text-sm text-slate-900 dark:text-slate-100">{zone.flow}</b>
                    </div>
                    <div>
                      <span className="text-slate-500">Livrées</span>
                      <b className="block text-sm text-emerald-600 dark:text-emerald-300">
                        {zone.delivered}
                      </b>
                    </div>
                    <div>
                      <span className="text-slate-500">Échecs</span>
                      <b className="block text-sm text-rose-600 dark:text-rose-300">
                        {zone.failed}
                      </b>
                    </div>
                    <div>
                      <span className="text-slate-500">Annulées</span>
                      <b className="block text-sm text-amber-600 dark:text-amber-300">
                        {zone.cancelled}
                      </b>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {zone.hotspots.slice(0, 2).map((h) => (
                      <span
                        key={h.label}
                        className="inline-flex items-center rounded-md border border-rose-500/25 bg-rose-500/5 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300"
                      >
                        {h.label} · {h.failures}/{h.total}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="flex h-full min-h-[400px] items-center justify-center bg-surface text-sm text-slate-400">
        Préparation des zones et des limites réelles…
      </div>
    );
  }

  return (
    <div className="h-full w-full overflow-hidden">
      <iframe
        key={frameKey}
        ref={iframeRef}
        src="/zone-intelligence.html"
        title="Zone Intelligence — WariTrack"
        className="h-full w-full border-0"
        loading="eager"
      />
    </div>
  );
}
