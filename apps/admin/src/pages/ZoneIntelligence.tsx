import { useEffect, useMemo, useRef, useState } from "react";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "firebase/functions";
import type { AppUser, Order, Team } from "@ecomcod/shared";
import { useTheme } from "../hooks/useTheme";
import NotificationBell from "../components/NotificationBell";

interface ZoneIntelligenceProps {
  workspaceId: string;
  teams: Team[];
  orders: Order[];
  closeuses: AppUser[];
  livreurs: AppUser[];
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

interface ZoneData {
  id: string;
  name: string;
  country: string;
  team: string;
  couriers: number;
  status: "active" | "cut";
  lat: number;
  lng: number;
  query: string;
  bounds: [[number, number], [number, number]];
  seed: number;
  flow: number;
  delivered: number;
  cancelled: number;
  failed: number;
  cash: number;
  cellBoost: number;
  hotspots: Hotspot[];
  cause: string;
  action: string;
  treatment?: TreatmentPoint[];
  clusters?: ZoneCluster[];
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
  return (order as any).statutLivreur === "livre";
}

function isFailed(order: Order) {
  const o = order as any;
  return o.statutCloseuse === "rejete" || o.statutLivreur === "injoignable" || Boolean(o.deliveryFailureReason);
}

function orderCoords(order: Order): [number, number] | null {
  const o = order as any;
  const lat = Number(o.latitude ?? o.shopifyData?.latitude);
  const lng = Number(o.longitude ?? o.shopifyData?.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) return [lat, lng];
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
        g.cities.set(city, { city, count: 0, failed: 0, latSum: 0, lngSum: 0, coordCount: 0 });
      }
      const c = g.cities.get(city);
      c.count += 1;
      if (isFailed(order)) c.failed += 1;
      const coords = orderCoords(order);
      if (coords) {
        c.latSum += coords[0];
        c.lngSum += coords[1];
        c.coordCount += 1;
      }
    }

    const reason = String(o.deliveryFailureReason || o.rejectionReason || (o.statutLivreur === "injoignable" ? "Client injoignable" : "")).trim();
    if (reason) g.reasons.set(reason, (g.reasons.get(reason) || 0) + 1);

    const coords = orderCoords(order);
    if (coords) {
      g.latSum += coords[0];
      g.lngSum += coords[1];
      g.coordCount += 1;
      const status: TreatmentPoint["status"] = isDelivered(order)
        ? "delivered"
        : (o.statutCloseuse === "rejete" || o.statutLivreur === "injoignable")
          ? "cancelled"
          : o.deliveryFailureReason
            ? "rejected"
            : "inprogress";
      if (g.treatment.length < 60) {
        g.treatment.push({
          lat: coords[0],
          lng: coords[1],
          status,
          orderId: String(order.id || "").slice(-6).toUpperCase(),
        });
      }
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
    const cancelled = g.orders.filter((o: Order) => {
      const x = o as any;
      return x.statutCloseuse === "rejete" || x.statutLivreur === "injoignable";
    }).length;
    const failed = Math.max(cancelled, g.orders.filter(isFailed).length);
    const cash = g.orders.filter(isDelivered).reduce((sum: number, o: Order) => sum + (Number(o.amount) || 0), 0);

    const cities = Array.from(g.cities.values()).sort(
      (a: any, b: any) => b.failed - a.failed || b.count - a.count
    );
    const topCity = cities[0] as any;
    const zoneName = team?.name || g.teamName || topCity?.city || "Zone";
    const cityName = topCity?.city || zoneName;

    const hotspots: Hotspot[] = cities.slice(0, 2).map((c: any, i: number) => ({
      lat: c.coordCount ? c.latSum / c.coordCount : lat + (i === 0 ? 0.02 : -0.015),
      lng: c.coordCount ? c.lngSum / c.coordCount : lng + (i === 0 ? 0.02 : -0.015),
      label: c.city,
      failures: Math.max(1, c.failed || Math.round(Math.max(1, failed) / (i + 1))),
      total: Math.max(1, c.count),
    }));
    if (hotspots.length === 0) {
      hotspots.push({
        lat,
        lng,
        label: cityName,
        failures: Math.max(1, failed),
        total: flow,
      });
    }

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
    } else if (failed > 0) {
      cause = `${failed} colis en échec sur ${flow}, avec ${topCity?.city || "la zone"} comme point le plus dense.`;
      action = "Vérifier les motifs de rejet et renforcer le suivi terrain.";
    }

    const couriers = livreurs.filter(
      (u) => u.teamId === team?.id || (u.allocatedTeamIds || []).includes(team?.id || "")
    ).length;

    result.push({
      id: `zone_${hashString(zoneName).toString(36)}`,
      name: zoneName,
      country,
      team: team?.name || zoneName,
      couriers: Math.max(1, couriers),
      status: "active",
      lat,
      lng,
      query: `${cityName}, ${COUNTRY_NAMES[country] || country}`,
      bounds: [
        [lat - 0.12, lng - 0.12],
        [lat + 0.12, lng + 0.12],
      ],
      seed: hashString(zoneName) % 997,
      flow,
      delivered,
      cancelled,
      failed,
      cash,
      cellBoost: 0,
      hotspots,
      cause,
      action,
      treatment: g.treatment,
      clusters: cities
        .filter((c: any) => c.coordCount > 0)
        .slice(0, 8)
        .map((c: any) => ({
          lat: c.latSum / c.coordCount,
          lng: c.lngSum / c.coordCount,
          label: c.city,
          orders: c.count,
          failed: c.failed,
        })),
    });
  });

  return result.sort((a, b) => b.flow - a.flow).slice(0, 6);
}

function fallbackAnalysis(zone: ZoneData, question: string) {
  const q = question.toLowerCase();
  const rate = Math.round((zone.delivered / Math.max(1, zone.flow)) * 100);
  const top = zone.hotspots[0];
  if (/adresse|gps|repère|repere/i.test(q)) {
    return `Les rejets de ${zone.name} se concentrent sur ${top.label} (${top.failures}/${top.total}). La cause la plus probable est l'adresse : repère incomplet ou point GPS absent.\n\nPlan : appel de confirmation avant expédition, repère GPS obligatoire, puis contrôle des 10 derniers motifs de rejet.`;
  }
  if (/livreur|couverture|charge/i.test(q)) {
    const perCourier = Math.round(zone.flow / Math.max(1, zone.couriers));
    return `${zone.name} traite ${zone.flow} colis pour ${zone.couriers} livreurs, soit ${perCourier} colis par livreur. ${perCourier > 20 ? "La charge est élevée : un renfort sur le créneau de pointe est justifié." : "La charge moyenne est contenue, mais probablement inégale selon les cellules."}`;
  }
  if (/créneau|creneau|heure/i.test(q)) {
    return `Compare les rejets par créneau sur ${zone.name}. Si la densité monte sur 15h–18h, décale la promesse de livraison ou ajoute un livreur sur ce créneau.`;
  }
  if (/campagne|flux|coup/i.test(q)) {
    return `Le flux de ${zone.name} est ${zone.status === "cut" ? "coupé" : "actif"}. Réactive par vagues de 20 colis en surveillant ${top.label}.`;
  }
  return `${zone.name} : ${zone.flow} colis, ${zone.delivered} livrés, ${zone.failed} rejets (${rate}% de taux). Point critique : ${top.label} (${top.failures}/${top.total}). ${zone.cause}\n\nAction recommandée : ${zone.action}`;
}

export default function ZoneIntelligence({
  workspaceId,
  teams,
  orders,
  livreurs,
}: ZoneIntelligenceProps) {
  const { theme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [frameKey, setFrameKey] = useState(0);

  const zones = useMemo(() => buildZones(teams, orders, livreurs), [teams, orders, livreurs]);

  useEffect(() => {
    try {
      if (zones.length >= 2) {
        localStorage.setItem(
          "waritrack_live_zones",
          JSON.stringify({ ts: Date.now(), workspaceId, zones })
        );
      } else {
        localStorage.removeItem("waritrack_live_zones");
      }
      localStorage.setItem("waritrack_zones_theme", theme === "light" ? "light" : "dark");
    } catch {}
    setReady(true);
    setFrameKey((k) => k + 1);
  }, [zones, theme, workspaceId]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || data.type !== "WARITRACK_AI_ASK") return;
      const zone = zones.find((z) => z.id === data.zoneId);
      const post = (text: string) => {
        iframeRef.current?.contentWindow?.postMessage(
          { type: "WARITRACK_AI_ANSWER", text },
          window.location.origin
        );
      };
      if (!zone) {
        post("Zone introuvable.");
        return;
      }

      const context = [
        `Zone : ${zone.name} (${zone.country})`,
        `Équipe : ${zone.team} · ${zone.couriers} livreurs`,
        `Colis : ${zone.flow} · livrés : ${zone.delivered} · rejets : ${zone.failed} · annulés : ${zone.cancelled}`,
        `Cash : ${zone.cash}`,
        `Points chauds : ${zone.hotspots.map((h) => `${h.label} ${h.failures}/${h.total}`).join(" · ")}`,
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
  }, [zones]);

  if (!ready) {
    return (
      <div className="flex h-full min-h-[400px] items-center justify-center bg-surface text-sm text-slate-400">
        Préparation des zones et des limites réelles…
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      <iframe
        key={frameKey}
        ref={iframeRef}
        src="/zone-intelligence.html"
        title="Zone Intelligence — WariTrack"
        className="h-full w-full border-0"
        loading="eager"
      />
      <div className="pointer-events-none absolute right-3 top-3 z-30">
        <div className="pointer-events-auto rounded-xl border border-surface-border bg-surface-raised p-1 shadow-lg">
          <NotificationBell workspaceId={workspaceId} />
        </div>
      </div>
    </div>
  );
}
