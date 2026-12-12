import type { MetaCapiConfig, MetaEventOwner, Order } from "@ecomcod/shared";

/**
 * Propriétaire unique des événements Meta d'une équipe.
 * Rétrocompatibilité : sans champ explicite, un pixel actif signifie WariTrack.
 */
export function resolveMetaEventOwner(config?: MetaCapiConfig | null): MetaEventOwner {
  const explicit = config?.eventOwner;
  if (explicit === "waritrack" || explicit === "azify" || explicit === "none") return explicit;
  if (config?.enabled && config?.pixelId) return "waritrack";
  return "none";
}

/** Accepte true, 1, "true", "1", "yes", "oui" (payloads Azify hétérogènes). */
export function isTruthyFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "oui";
}

/**
 * Vrai si la commande prouve qu'Azify a déjà envoyé Purchase.
 * Une commande avec capiSent=true mais pas encore livrée ne peut venir que
 * d'Azify : WariTrack n'écrit capiSent qu'au moment de la livraison.
 */
export function detectAzifyPurchaseEvidence(order: any): boolean {
  if (!order) return false;
  if (order.capiSentBy === "azify") return true;
  if (order.capiSentBy === "waritrack") return false;

  const metaEvent = String(order.metaEventSent || order.meta_event_sent || "").toLowerCase();
  if (metaEvent === "purchase") return true;

  const sent = isTruthyFlag(order.capiSent) || isTruthyFlag(order.capi_sent);
  if (!sent) return false;

  const delivered = Boolean(
    order?.timestamps?.delivered ||
      order?.deliveredAt ||
      order?.statutLivreur === "livre" ||
      order?.statutCloseuse === "livre"
  );
  return !delivered;
}

/** Nombre de commandes de l'équipe qui prouvent un envoi Purchase par Azify. */
export function countAzifyPurchaseEvidence(
  orders: Order[] | undefined,
  teamId: string,
  sinceMs: number
): number {
  if (!orders?.length) return 0;
  return orders.filter(
    (o) => o.teamId === teamId && (o.timestamps?.received || 0) >= sinceMs && detectAzifyPurchaseEvidence(o)
  ).length;
}
