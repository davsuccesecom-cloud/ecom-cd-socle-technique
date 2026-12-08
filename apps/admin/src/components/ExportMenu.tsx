import { useEffect, useRef, useState } from 'react';
import { chartsFor, svgToPng } from '../lib/bilan/buildCharts';
import type { BilanReport, BilanSectionsConfig } from '../lib/bilan/types';
import { DEFAULT_BILAN_SECTIONS } from '../lib/bilan/types';
import { safeFileName } from '../lib/bilan/util';
import {
  FileText,
  Sliders,
  Check,
  X,
  TrendingUp,
  Package,
  AlertTriangle,
  PieChart,
  Users,
  Calendar,
  Sparkles,
  Download,
  FileSpreadsheet,
  Target,
  Loader2,
  ChevronDown,
} from 'lucide-react';

type Format = 'pdf' | 'docx' | 'xlsx';

const ITEMS: { id: Format; label: string; hint: string }[] = [
  { id: 'pdf', label: 'PDF Certifié', hint: 'Mise en page pro prête à imprimer' },
  { id: 'xlsx', label: 'Excel (.xlsx)', hint: 'Tableaux & formules éditables' },
  { id: 'docx', label: 'Word (.docx)', hint: 'Rapport modifiable pour présentation' },
];

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

interface ExportMenuProps {
  getReport: () => Promise<BilanReport> | BilanReport;
  buttonLabel?: string;
  className?: string;
  showAiSectionOption?: boolean;
}

export default function ExportMenu({
  getReport,
  buttonLabel = 'Exporter le bilan',
  className,
  showAiSectionOption = false,
}: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [busy, setBusy] = useState<Format | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const [sections, setSections] = useState<BilanSectionsConfig>({
    ...DEFAULT_BILAN_SECTIONS,
    showAiAnalysis: showAiSectionOption,
  });
  const [reinvestRate, setReinvestRate] = useState<number>(65);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function run(format: Format, customSections?: BilanSectionsConfig) {
    setBusy(format);
    setError(null);
    try {
      const rawReport = await getReport();
      const activeSections = customSections || sections;

      const report: BilanReport = {
        ...rawReport,
        sectionsConfig: activeSections,
      };

      if (report.treasurySplit) {
        const rev = report.treasurySplit.totalRevenue;
        const reRate = reinvestRate;
        const divRate = Math.max(0, 100 - reRate);
        report.treasurySplit = {
          ...report.treasurySplit,
          reinvestmentRate: reRate,
          reinvestmentAmount: Math.round((rev * reRate) / 100),
          dividendRate: divRate,
          dividendAmount: Math.round((rev * divRate) / 100),
        };
      }

      let charts = [] as Awaited<ReturnType<typeof svgToPng>>[];
      if (activeSections.showCharts) {
        const results = await Promise.allSettled(chartsFor(report).map((c) => svgToPng(c)));
        charts = results
          .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof svgToPng>>> => r.status === 'fulfilled')
          .map((r) => r.value);
      }

      const blob =
        format === 'pdf'
          ? await (await import('../lib/bilan/exportPdf')).exportPdf(report, charts)
          : format === 'docx'
            ? await (await import('../lib/bilan/exportDocx')).exportDocx(report, charts)
            : await (await import('../lib/bilan/exportXlsx')).exportXlsx(report, charts);

      download(blob, safeFileName(report, format));
      setOpen(false);
      setShowConfigModal(false);
    } catch (e) {
      console.error('Export error:', e);
      setError('Export impossible sur cet appareil. Vérifiez vos données et réessayez.');
    } finally {
      setBusy(null);
    }
  }

  const toggleSection = (key: keyof BilanSectionsConfig) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyPreset = (mode: 'essential' | 'full') => {
    if (mode === 'essential') {
      setSections({
        showKpis: true,
        showProductProfitability: true,
        showProductAdAudit: true,
        showStockAlerts: true,
        showTreasurySplit: true,
        showEmployees: false,
        showCharts: false,
        showDailyTrends: false,
        showAiAnalysis: false,
      });
    } else {
      setSections({
        showKpis: true,
        showProductProfitability: true,
        showProductAdAudit: true,
        showStockAlerts: true,
        showTreasurySplit: true,
        showEmployees: true,
        showCharts: true,
        showDailyTrends: true,
        showAiAnalysis: showAiSectionOption,
      });
    }
  };

  const sectionItems: {
    key: keyof BilanSectionsConfig;
    icon: typeof Package;
    accentCls: string;
    title: string;
    desc: string;
    badge?: string;
  }[] = [
    {
      key: 'showProductAdAudit',
      icon: Target,
      accentCls: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
      title: 'Audit Produits, Pubs Non Rentables & 0 Commande',
      desc: 'Forte affluence, nb livrés, produits à 0 commande, pubs en perte avec chiffres réels et cap direction.',
      badge: 'Essentiel',
    },
    {
      key: 'showProductProfitability',
      icon: Package,
      accentCls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
      title: 'Bilan Comptable & Marges Nettes par Produit',
      desc: 'Prix de vente moyen, coût usine + transit, commissions, budget pub réel et bénéfice net par produit.',
    },
    {
      key: 'showTreasurySplit',
      icon: PieChart,
      accentCls: 'bg-sky-500/15 text-sky-500 border-sky-500/30',
      title: `Ventilation Trésorerie Stratégique (Règle ${reinvestRate}% / ${100 - reinvestRate}%)`,
      desc: 'Séparation nette entre fonds de roulement (réassort + pub) et bénéfice distribuable.',
    },
    {
      key: 'showStockAlerts',
      icon: AlertTriangle,
      accentCls: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
      title: 'Stocks à Prévenir & Alertes Rupture',
      desc: 'Stocks disponibles, rythme de vente journalier, autonomie en jours et réassort conseillé à 30j.',
    },
    {
      key: 'showKpis',
      icon: FileText,
      accentCls: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
      title: 'Chiffres Clés, Hors-Suivi & Entonnoir COD',
      desc: 'CA livré, recettes hors-suivi déclarées, commandes reçues, livrées, injoignables et rejetées.',
    },
    {
      key: 'showCharts',
      icon: TrendingUp,
      accentCls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
      title: 'Courbes & Graphiques Visuels',
      desc: 'Histogrammes de CA journalier, moyenne mobile 7 jours et entonnoir visuel.',
    },
    {
      key: 'showEmployees',
      icon: Users,
      accentCls: 'bg-sky-500/15 text-sky-500 border-sky-500/30',
      title: 'Performance Équipes Terrain (Closeuses & Livreurs)',
      desc: 'Taux de confirmation, taux de livraison et délais moyens par membre.',
    },
    {
      key: 'showDailyTrends',
      icon: Calendar,
      accentCls: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
      title: 'Évolution Chronologique Journalière',
      desc: 'Tableau jour par jour : chiffre d’affaires encaissé, livraisons et rejets.',
    },
    ...(showAiSectionOption
      ? [
          {
            key: 'showAiAnalysis' as const,
            icon: Sparkles,
            accentCls: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
            title: 'Notes Comptables & Synthèse de Clôture',
            desc: 'Observations consignées et recommandations associées à la clôture.',
          },
        ]
      : []),
  ];

  const activeCount = sectionItems.filter((item) => sections[item.key]).length;

  return (
    <>
      <div ref={box} className={`relative inline-block text-left ${className || ''}`}>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-surface-border bg-surface-raised px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-600 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-500 shadow-2xs cursor-pointer"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
          ) : (
            <FileText className="h-3.5 w-3.5 text-emerald-500" />
          )}
          <span>{busy ? 'Génération…' : buttonLabel}</span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>

        {open && (
          <div
            role="menu"
            className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-surface-border bg-surface-raised p-1.5 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setShowConfigModal(true);
              }}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Sliders className="h-3.5 w-3.5" />
                <span>Personnaliser le bilan…</span>
              </span>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold">
                Sur mesure
              </span>
            </button>

            <div className="my-1 border-t border-surface-border" />

            {ITEMS.map((it) => (
              <button
                key={it.id}
                role="menuitem"
                type="button"
                disabled={busy !== null}
                onClick={() => run(it.id)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs text-slate-800 dark:text-slate-100 hover:bg-surface disabled:opacity-50 transition-colors cursor-pointer"
              >
                <span className="font-semibold flex items-center gap-1.5">
                  {busy === it.id && <Loader2 className="h-3 w-3 animate-spin text-emerald-500" />}
                  <span>{busy === it.id ? 'Création…' : it.label}</span>
                </span>
                <span className="text-[10px] text-slate-500 truncate max-w-[130px]">{it.hint}</span>
              </button>
            ))}

            {error && (
              <p role="alert" className="mx-1.5 my-1 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-500">
                {error}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Modal de personnalisation épurée & contrastée */}
      {showConfigModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => !busy && setShowConfigModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-surface-border bg-surface-raised shadow-2xl"
          >
            {/* Header net */}
            <div className="flex items-start justify-between gap-3 border-b border-surface-border bg-surface px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-500">
                  <Sliders className="h-4.5 w-4.5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Personnaliser le Bilan Comptable
                    </h3>
                    <span className="rounded-full border border-surface-border bg-surface-raised px-2 py-0.5 text-[10px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                      {activeCount}/{sectionItems.length} sections
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Choisissez les blocs à exporter en PDF, Excel ou Word.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={busy !== null}
                onClick={() => setShowConfigModal(false)}
                aria-label="Fermer"
                className="rounded-lg border border-transparent p-1.5 text-slate-400 hover:border-surface-border hover:bg-surface-raised hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Raccourcis rapides */}
            <div className="flex items-center justify-between gap-2 border-b border-surface-border bg-surface/50 px-5 py-2.5 text-xs">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Pré-réglage rapide :
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => applyPreset('essential')}
                  className="rounded-lg border border-surface-border bg-surface-raised px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500/50 transition cursor-pointer"
                >
                  Essentiel Produits & Pub
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('full')}
                  className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition cursor-pointer"
                >
                  Tout inclure
                </button>
              </div>
            </div>

            {/* Liste scrollable propre (scrollbar discrète) */}
            <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4 [scrollbar-width:thin] [scrollbar-color:rgba(148,163,184,0.35)_transparent]">
              {sectionItems.map((item) => {
                const Icon = item.icon;
                const checked = Boolean(sections[item.key]);
                return (
                  <div
                    key={item.key}
                    className={`rounded-xl border transition-colors ${
                      checked
                        ? 'border-emerald-500/45 bg-surface shadow-2xs'
                        : 'border-surface-border bg-surface/40 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection(item.key)}
                      className="flex w-full items-start gap-3 p-3.5 text-left cursor-pointer"
                    >
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${item.accentCls}`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {item.title}
                          </span>
                          {item.badge && (
                            <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-500">
                              {item.badge}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                          {item.desc}
                        </p>
                      </div>

                      {/* Indicateur tactile net */}
                      <span
                        aria-hidden="true"
                        className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          checked
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-surface-border bg-surface-raised text-transparent'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                      </span>
                    </button>

                    {/* Réglage 65/35 intégré proprement */}
                    {item.key === 'showTreasurySplit' && checked && (
                      <div className="mx-3.5 mb-3 flex items-center justify-between gap-2 border-t border-surface-border pt-2.5 text-xs">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Répartition Réinvestissement / Dividendes :
                        </span>
                        <div className="flex items-center gap-1.5">
                          {[65, 70, 60].map((rate) => (
                            <button
                              key={rate}
                              type="button"
                              onClick={() => setReinvestRate(rate)}
                              className={`rounded-md px-2.5 py-1 text-[11px] font-bold tabular-nums transition cursor-pointer ${
                                reinvestRate === rate
                                  ? 'bg-emerald-600 text-white shadow-2xs'
                                  : 'border border-surface-border bg-surface-raised text-slate-600 dark:text-slate-300 hover:border-slate-400'
                              }`}
                            >
                              {rate}% / {100 - rate}%
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Footer Actions téléchargement */}
            <div className="border-t border-surface-border bg-surface px-5 py-4 space-y-2.5">
              {error && (
                <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-500">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Télécharger le bilan maintenant :
                </span>
                {busy && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-500">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Génération du fichier {busy.toUpperCase()}…</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => run('pdf')}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3 text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {busy === 'pdf' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>{busy === 'pdf' ? 'PDF…' : 'PDF Certifié'}</span>
                </button>

                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => run('xlsx')}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 px-3 text-xs font-bold transition cursor-pointer disabled:opacity-60"
                >
                  {busy === 'xlsx' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                  )}
                  <span>{busy === 'xlsx' ? 'Excel…' : 'Excel (.xlsx)'}</span>
                </button>

                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => run('docx')}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-surface-border bg-surface-raised hover:border-slate-400 text-slate-800 dark:text-slate-100 px-3 text-xs font-bold transition cursor-pointer disabled:opacity-60"
                >
                  {busy === 'docx' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileText className="h-3.5 w-3.5" />
                  )}
                  <span>{busy === 'docx' ? 'Word…' : 'Word (.docx)'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
