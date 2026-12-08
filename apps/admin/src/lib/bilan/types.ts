export type Tone = 'good' | 'warn' | 'bad' | 'neutral';

export interface BilanKpi {
  label: string;
  value: string;
  hint?: string;
  tone?: Tone;
  /** Valeur numérique brute (pour Excel) et son unité */
  num?: number;
  unit?: string;
}

export interface BilanEmployee {
  name: string;
  role: 'closeuse' | 'livreur';
  /** commandes réussies (confirmées pour une closeuse, livrées pour un livreur) */
  done: number;
  /** commandes traitées au total */
  total: number;
  /** délai moyen avant traitement, en minutes (closeuses) */
  avgDelayMin?: number | null;
}

export type ProductPerfStatus = 'winner' | 'unprofitable_ad' | 'surge' | 'no_orders' | 'neutral';

export interface BilanProduct {
  name: string;
  sales: number;
  totalOrders?: number;
  rejectedOrders?: number;
  deliveryRate?: number;
  sellingPriceAvg?: number;
  cogsUnitPrice?: number;
  transitUnitCost?: number;
  landedCost?: number;
  revenue?: number;
  commissionsPerUnit?: number;
  totalCost?: number;
  adSpend?: number;
  adCampaignName?: string;
  netMargin?: number;
  netMarginAfterAds?: number;
  netMarginUnit?: number;
  marginRate?: number;
  roas?: number;
  performanceStatus?: ProductPerfStatus;
  currentStock?: number;
  dailyVelocity?: number;
  daysOfStock?: number;
  stockStatus?: 'rupture' | 'urgent' | 'optimal' | 'dormant' | 'surstock';
  reorderQuantity30d?: number;
}

export interface BilanProductAdAuditItem {
  name: string;
  totalOrders: number;
  deliveredUnits: number;
  deliveryRate: number;
  revenue: number;
  totalDirectCost: number;
  adSpend: number;
  netAfterAds: number;
  roas: number;
  campaignName?: string;
  reason: string;
}

export interface BilanProductInsights {
  /** Produits à forte affluence de commandes */
  highDemand: BilanProductAdAuditItem[];
  /** Produits rentables qui ont fonctionné */
  winners: BilanProductAdAuditItem[];
  /** Produits avec dépenses pub non rentables (chiffres réels) */
  unprofitableAds: BilanProductAdAuditItem[];
  /** Produits enregistrés ayant fait 0 commande sur la période */
  zeroOrderProducts: { name: string; currentStock: number; adSpend: number; campaignName?: string }[];
  /** Synthèse chiffrée pour soutenir la vision et les décisions de direction */
  visionNotes: string[];
}

export interface BilanUntrackedSummary {
  totalAmount: number;
  count: number;
  sharePercent: number;
  entries: { source: string; product?: string; amount: number; date: string }[];
}

export interface BilanStockAlert {
  productName: string;
  currentStock: number;
  dailyVelocity: number;
  daysOfStock: number;
  status: 'rupture' | 'urgent' | 'warning' | 'optimal';
  reorderQuantity30d: number;
  recommendation: string;
}

export interface BilanTreasurySplit {
  totalRevenue: number;
  totalExpenses: number;
  netMargin: number;
  reinvestmentRate: number; // ex: 65 (%)
  reinvestmentAmount: number;
  reinvestmentLabel: string;
  dividendRate: number; // ex: 35 (%)
  dividendAmount: number;
  dividendLabel: string;
}

export interface BilanSectionsConfig {
  showKpis: boolean;
  showProductProfitability: boolean;
  showProductAdAudit: boolean;
  showStockAlerts: boolean;
  showTreasurySplit: boolean;
  showEmployees: boolean;
  showCharts: boolean;
  showDailyTrends: boolean;
  showAiAnalysis: boolean;
}

export const DEFAULT_BILAN_SECTIONS: BilanSectionsConfig = {
  showKpis: true,
  showProductProfitability: true,
  showProductAdAudit: true,
  showStockAlerts: true,
  showTreasurySplit: true,
  showEmployees: true,
  showCharts: true,
  showDailyTrends: true,
  showAiAnalysis: false,
};

export interface BilanDay {
  /** YYYY-MM-DD */
  date: string;
  dayLabel?: string;
  ca: number;
  livraisons: number;
  rejetees: number;
  injoignables: number;
}

/** Tout ce qui est chiffré vient du code (mêmes fonctions que les pages). */
export interface BilanReport {
  title: string;
  team: string;
  periodLabel: string;
  /** ISO */
  generatedAt: string;
  currency: string;
  /** Question posée à l'IA (facultatif) */
  question?: string;
  kpis: BilanKpi[];
  funnel: { label: string; value: number }[];
  employees: BilanEmployee[];
  products: BilanProduct[];
  productInsights?: BilanProductInsights;
  untrackedSummary?: BilanUntrackedSummary;
  stockAlerts?: BilanStockAlert[];
  treasurySplit?: BilanTreasurySplit;
  days?: BilanDay[];
  analysisMarkdown: string;
  sectionsConfig?: BilanSectionsConfig;
}

export interface ChartImage {
  title: string;
  png: Uint8Array;
  width: number;
  height: number;
}

export interface ChartSvg {
  title: string;
  svg: string;
  width: number;
  height: number;
}

/** Calcule les KPI avec les bons dénominateurs, écrits noir sur blanc. */
export function makeKpis(t: {
  ca: number;
  recues: number;
  confirmees: number;
  livrees: number;
  injoignables: number;
  rejetees: number;
  currency: string;
}): BilanKpi[] {
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
  const fmt = (n: number) => n.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ');
  const conf = pct(t.confirmees, t.recues);
  const liv = pct(t.livrees, t.confirmees);
  const inj = pct(t.injoignables, t.recues);
  return [
    { label: 'Chiffre d’affaires livré', value: `${fmt(t.ca)} ${t.currency}`, num: t.ca, unit: t.currency, tone: 'neutral' },
    { label: 'Commandes reçues', value: fmt(t.recues), num: t.recues, tone: 'neutral' },
    { label: 'Confirmées', value: fmt(t.confirmees), num: t.confirmees, hint: conf === null ? undefined : `${conf} % des commandes reçues`, tone: 'neutral' },
    { label: 'Livrées et encaissées', value: fmt(t.livrees), num: t.livrees, hint: liv === null ? undefined : `${liv} % des confirmées`, tone: 'neutral' },
    { label: 'Injoignables', value: fmt(t.injoignables), num: t.injoignables, hint: inj === null ? undefined : `${inj} % des commandes reçues`, tone: t.injoignables > 0 ? 'warn' : 'neutral' },
    { label: 'Rejetées / annulées', value: fmt(t.rejetees), num: t.rejetees, tone: t.rejetees > 0 ? 'bad' : 'good' },
  ];
}
