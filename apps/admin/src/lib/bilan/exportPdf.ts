import { parseMarkdown, type Block, type Run } from './markdown';
import type { BilanReport, ChartImage } from './types';
import { NOTE, b64, dateFr, nf, rateOf } from './util';

const INK = '#1e293b';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const CONTENT_W = 515; // A4 (595 pt) - marges 40 + 40

const runs = (rs: Run[]) => rs.map((r) => ({ text: r.text, bold: r.bold, italics: r.italic }));

const tableLayout = {
  hLineWidth: (i: number) => (i === 0 ? 0 : 0.6),
  vLineWidth: () => 0,
  hLineColor: () => LINE,
  paddingTop: () => 5,
  paddingBottom: () => 5,
  paddingLeft: () => 6,
  paddingRight: () => 6,
};

function widthsFor(header: Run[][], rows: Run[][][]): number[] {
  const n = header.length;
  const weight = Array.from({ length: n }, (_, c) => {
    const lens = [header[c], ...rows.map((r) => r[c])].map((cell) =>
      Math.max(...cell.map((x) => x.text).join('').split('\n').map((l) => l.length), 1),
    );
    return Math.min(Math.max(Math.max(...lens), 8), 60);
  });
  const sum = weight.reduce((a, b) => a + b, 0);
  return weight.map((w) => Math.round((CONTENT_W * w) / sum));
}

function dataTable(head: string[], body: (string | number)[][], widths?: (number | string)[], align?: ('left' | 'right')[]) {
  return {
    table: {
      headerRows: 1,
      widths: widths ?? head.map(() => '*'),
      body: [
        head.map((h, i) => ({ text: h, bold: true, fontSize: 8.5, fillColor: '#eef2f7', alignment: align?.[i] ?? 'left' })),
        ...body.map((r) => r.map((c, i) => ({ text: String(c), fontSize: 9, alignment: align?.[i] ?? 'left' }))),
      ],
    },
    layout: tableLayout,
    margin: [0, 2, 0, 12],
  };
}

function blockToPdf(b: Block): unknown {
  switch (b.t) {
    case 'h':
      return { text: runs(b.runs), style: b.level === 1 ? 'h2' : b.level === 2 ? 'h2' : 'h3', margin: [0, 10, 0, 4] };
    case 'p':
      return { text: runs(b.runs), margin: [0, 0, 0, 6] };
    case 'ul':
      return { ul: b.items.map((it) => ({ text: runs(it) })), margin: [8, 0, 0, 8] };
    case 'ol':
      return { ol: b.items.map((it) => ({ text: runs(it) })), margin: [8, 0, 0, 8] };
    case 'hr':
      return { canvas: [{ type: 'line', x1: 0, y1: 0, x2: CONTENT_W, y2: 0, lineWidth: 0.6, lineColor: LINE }], margin: [0, 6, 0, 6] };
    case 'table': {
      const widths = widthsFor(b.header, b.rows);
      return {
        table: {
          headerRows: 1,
          widths,
          body: [
            b.header.map((h) => ({ text: runs(h.map((r) => ({ ...r, bold: true }))), fontSize: 9, fillColor: '#eef2f7' })),
            ...b.rows.map((r) => r.map((c) => ({ text: runs(c), fontSize: 9 }))),
          ],
        },
        layout: tableLayout,
        margin: [0, 2, 0, 12],
      };
    }
  }
}

const section = (text: string) => ({ text, style: 'h2', margin: [0, 14, 0, 6] });

export function buildPdfDefinition(report: BilanReport, charts: ChartImage[]) {
  const content: unknown[] = [];
  const cfg = report.sectionsConfig ?? {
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

  content.push({
    table: {
      widths: ['*'],
      body: [
        [
          {
            stack: [
              { text: report.title, fontSize: 18, bold: true, color: '#ffffff' },
              { text: `${report.team}  ·  ${report.periodLabel}`, fontSize: 11, color: '#cbd5e1', margin: [0, 4, 0, 0] },
              { text: `Généré le ${dateFr(report.generatedAt)}  ·  Devise : ${report.currency}`, fontSize: 8.5, color: '#94a3b8', margin: [0, 5, 0, 0] },
            ],
            fillColor: '#0f172a',
            margin: [16, 14, 16, 14],
          },
        ],
      ],
    },
    layout: 'noBorders',
    margin: [0, 0, 0, 10],
  });

  if (report.question) {
    content.push({
      table: { widths: ['*'], body: [[{ text: [{ text: 'Question posée : ', bold: true }, { text: report.question, italics: true }], fontSize: 9.5, fillColor: '#f1f5f9', margin: [10, 7, 10, 7] }]] },
      layout: { hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 3 : 0), vLineColor: () => '#059669' },
      margin: [0, 0, 0, 4],
    });
  }

  // 1. Chiffres clés (KPIs)
  if (cfg.showKpis && report.kpis.length > 0) {
    content.push(section('1. Chiffres Clés & Performance COD'));
    const cells: any[] = report.kpis.map((k) => ({
      stack: [
        { text: k.label, fontSize: 8.5, color: MUTED },
        { text: k.value, fontSize: 14, bold: true, color: k.tone === 'bad' ? '#b91c1c' : k.tone === 'warn' ? '#b45309' : k.tone === 'good' ? '#047857' : INK, margin: [0, 3, 0, 1] },
        { text: k.hint ?? ' ', fontSize: 8, color: MUTED },
      ],
      fillColor: '#f8fafc',
      margin: [8, 6, 8, 6],
    }));
    while (cells.length % 3 !== 0) cells.push({ stack: [{ text: ' ' }], fillColor: '#ffffff', margin: [8, 6, 8, 6] });
    const kpiRows: unknown[][] = [];
    for (let i = 0; i < cells.length; i += 3) kpiRows.push(cells.slice(i, i + 3));
    content.push({
      table: { widths: ['*', '*', '*'], body: kpiRows },
      layout: { hLineWidth: () => 4, vLineWidth: () => 4, hLineColor: () => '#ffffff', vLineColor: () => '#ffffff' },
      margin: [-4, 0, -4, 6],
    });
  }

  // Encart Recettes Hors-Suivi (Non Trackées) s'il y en a
  if (report.untrackedSummary && report.untrackedSummary.totalAmount > 0) {
    const u = report.untrackedSummary;
    content.push({
      table: {
        widths: ['*'],
        body: [
          [
            {
              stack: [
                {
                  text: `RECETTES HORS-SUIVI DÉCLARÉES (${u.count} entrée${u.count > 1 ? 's' : ''} · ${u.sharePercent} % du CA total)`,
                  fontSize: 8.5,
                  bold: true,
                  color: '#92400e',
                },
                {
                  text: `+${nf(u.totalAmount)} ${report.currency} ajoutés manuellement (ventes directes / hors tracking commandes)`,
                  fontSize: 11,
                  bold: true,
                  color: '#78350f',
                  margin: [0, 3, 0, 2],
                },
                {
                  text: u.entries.slice(0, 5).map((e) => `${e.source}${e.product ? ` (${e.product})` : ''} : +${nf(e.amount)} ${report.currency}`).join('  ·  '),
                  fontSize: 8,
                  color: '#a16207',
                },
              ],
              fillColor: '#fffbeb',
              margin: [10, 8, 10, 8],
            },
          ],
        ],
      },
      layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => '#fcd34d', vLineColor: () => '#fcd34d' },
      margin: [0, 2, 0, 8],
    });
  }

  // 2. Ventilation de Trésorerie (Règle d'or COD 65% / 35%)
  if (cfg.showTreasurySplit && report.treasurySplit) {
    const ts = report.treasurySplit;
    content.push(section(`2. Trésorerie Stratégique COD (Règle ${ts.reinvestmentRate}% / ${ts.dividendRate}%)`));
    content.push({
      table: {
        widths: ['*', '*'],
        body: [
          [
            {
              stack: [
                { text: `RÉINVESTISSEMENT RECOMMANDÉ (${ts.reinvestmentRate} %)`, fontSize: 8.5, bold: true, color: '#1e40af' },
                { text: `${nf(ts.reinvestmentAmount)} ${report.currency}`, fontSize: 15, bold: true, color: '#1e3a8a', margin: [0, 4, 0, 2] },
                { text: ts.reinvestmentLabel || 'Stock usine, budget Ads Meta/TikTok et fonds de roulement sécurité.', fontSize: 8, color: '#3b82f6' },
              ],
              fillColor: '#eff6ff',
              margin: [10, 8, 10, 8],
            },
            {
              stack: [
                { text: `DIVIDENDES SÉCURISÉS (${ts.dividendRate} %)`, fontSize: 8.5, bold: true, color: '#065f46' },
                { text: `${nf(ts.dividendAmount)} ${report.currency}`, fontSize: 15, bold: true, color: '#064e3b', margin: [0, 4, 0, 2] },
                { text: ts.dividendLabel || 'Bénéfice net distribuable sans mettre en péril le cashflow.', fontSize: 8, color: '#10b981' },
              ],
              fillColor: '#f0fdf4',
              margin: [10, 8, 10, 8],
            },
          ],
        ],
      },
      layout: { hLineWidth: () => 2, vLineWidth: () => 2, hLineColor: () => '#ffffff', vLineColor: () => '#ffffff' },
      margin: [0, 0, 0, 8],
    });
  }

  // 3. Bilan Comptable & Marges Nettes par Produit (inclut Reçues, Livrées, Pub & Net Après Pub)
  if (cfg.showProductProfitability && report.products.length > 0) {
    content.push(section('3. Bilan Comptable & Marges Réelles par Produit'));
    const hasDetailedMetrics = report.products.some((p) => p.netMargin !== undefined || p.landedCost !== undefined);
    if (hasDetailedMetrics) {
      content.push(
        dataTable(
          ['Produit', 'Cmd Reçues', 'Livrées (Nb)', 'CA Livré', 'Coût Rendu', 'Pub Réelle', 'Net Réel'],
          report.products.map((p) => {
            const netFinal = p.netMarginAfterAds ?? ((p.netMargin ?? 0) - (p.adSpend ?? 0));
            const marginStr = `${netFinal > 0 ? '+' : ''}${nf(netFinal)} ${report.currency}`;
            return [
              p.name,
              p.totalOrders !== undefined ? nf(p.totalOrders) : nf(p.sales),
              nf(p.sales),
              p.revenue ? `${nf(p.revenue)} ${report.currency}` : `0 ${report.currency}`,
              p.landedCost ? `${nf(p.landedCost)} ${report.currency}` : '–',
              p.adSpend ? `${nf(p.adSpend)} ${report.currency}` : `0 ${report.currency}`,
              marginStr,
            ];
          }),
          ['*', 48, 48, 65, 58, 60, 68],
          ['left', 'right', 'right', 'right', 'right', 'right', 'right']
        )
      );
    } else {
      content.push(
        dataTable(
          ['Produit', 'Livrées (Nb)'],
          report.products.map((p) => [p.name, nf(p.sales)]),
          ['*', 90],
          ['left', 'right']
        )
      );
    }
  }

  // 3.b Audit Produits, Affluence, Pubs Non Rentables & Support Vision
  if (cfg.showProductAdAudit && report.productInsights) {
    const pi = report.productInsights;
    const hasAnything =
      pi.highDemand.length > 0 ||
      pi.winners.length > 0 ||
      pi.unprofitableAds.length > 0 ||
      pi.zeroOrderProducts.length > 0 ||
      pi.visionNotes.length > 0;

    if (hasAnything) {
      content.push(section('4. Audit Produits, Pubs Non Rentables & Cap Stratégique'));

      if (pi.highDemand.length > 0) {
        content.push({ text: 'Produits à forte affluence de commandes', fontSize: 10, bold: true, color: '#0f172a', margin: [0, 4, 0, 3] });
        content.push(
          dataTable(
            ['Produit', 'Cmd Reçues', 'Produits Livrés', 'Taux Livraison', 'CA Généré'],
            pi.highDemand.map((item) => [
              item.name,
              nf(item.totalOrders),
              `${nf(item.deliveredUnits)} pcs`,
              `${item.deliveryRate} %`,
              `${nf(item.revenue)} ${report.currency}`,
            ]),
            ['*', 58, 65, 62, 85],
            ['left', 'right', 'right', 'right', 'right']
          )
        );
      }

      if (pi.winners.length > 0) {
        content.push({ text: 'Produits qui ont marché (Rentables après Pub & Coûts)', fontSize: 10, bold: true, color: '#065f46', margin: [0, 2, 0, 3] });
        content.push(
          dataTable(
            ['Produit Gagnant', 'Livrés', 'CA Réel', 'Dépense Pub', 'Bénéfice Net Réel', 'ROAS'],
            pi.winners.map((item) => [
              item.name,
              `${nf(item.deliveredUnits)} pcs`,
              `${nf(item.revenue)} ${report.currency}`,
              `${nf(item.adSpend)} ${report.currency}`,
              `+${nf(item.netAfterAds)} ${report.currency}`,
              item.adSpend > 0 ? `${item.roas.toFixed(2)}x` : 'Organique',
            ]),
            ['*', 45, 70, 65, 75, 48],
            ['left', 'right', 'right', 'right', 'right', 'right']
          )
        );
      }

      if (pi.unprofitableAds.length > 0) {
        content.push({ text: 'ALERTE : Dépenses Pub sur Produits Non Rentables (Chiffres Réels)', fontSize: 10, bold: true, color: '#b91c1c', margin: [0, 2, 0, 3] });
        content.push(
          dataTable(
            ['Produit en Perte', 'Cmd / Livrés', 'CA Réel', 'Dépense Pub', 'Résultat Net Réel', 'Diagnostic'],
            pi.unprofitableAds.map((item) => [
              item.name,
              `${nf(item.totalOrders)} / ${nf(item.deliveredUnits)}`,
              `${nf(item.revenue)} ${report.currency}`,
              `${nf(item.adSpend)} ${report.currency}`,
              `${item.netAfterAds > 0 ? '+' : ''}${nf(item.netAfterAds)} ${report.currency}`,
              item.reason,
            ]),
            ['*', 55, 62, 62, 68, 95],
            ['left', 'right', 'right', 'right', 'right', 'left']
          )
        );
      }

      if (pi.zeroOrderProducts.length > 0) {
        content.push({ text: 'Produits enregistrés avec 0 commande sur la période', fontSize: 10, bold: true, color: '#b45309', margin: [0, 2, 0, 3] });
        content.push(
          dataTable(
            ['Produit sans commande', 'Stock dormant', 'Pub engagée', 'Action recommandée'],
            pi.zeroOrderProducts.map((z) => [
              z.name,
              `${nf(z.currentStock)} pcs`,
              z.adSpend > 0 ? `${nf(z.adSpend)} ${report.currency}` : `0 ${report.currency}`,
              z.adSpend > 0 ? 'Couper la pub immédiatement' : 'Relancer offre / visuels ou déstocker',
            ]),
            ['*', 65, 70, 145],
            ['left', 'right', 'right', 'left']
          )
        );
      }

      if (pi.visionNotes.length > 0) {
        content.push({
          table: {
            widths: ['*'],
            body: [
              [
                {
                  stack: [
                    { text: 'CAP STRATÉGIQUE & SUPPORT À LA VISION DIRECTION', fontSize: 9, bold: true, color: '#0f172a', margin: [0, 0, 0, 4] },
                    { ul: pi.visionNotes.map((n) => ({ text: n, fontSize: 8.5, color: '#334155' })), margin: [4, 0, 0, 0] },
                  ],
                  fillColor: '#f8fafc',
                  margin: [10, 8, 10, 8],
                },
              ],
            ],
          },
          layout: { hLineWidth: () => 0.6, vLineWidth: (i: number) => (i === 0 ? 3 : 0.6), hLineColor: () => LINE, vLineColor: (i: number) => (i === 0 ? '#059669' : LINE) },
          margin: [0, 2, 0, 10],
        });
      }
    }
  }

  // 5. Vigilance Stocks & Alertes Réapprovisionnement
  if (cfg.showStockAlerts) {
    const alerts = report.stockAlerts ?? report.products
      .filter((p) => p.currentStock !== undefined)
      .map((p) => {
        const stock = p.currentStock ?? 0;
        const vel = p.dailyVelocity ?? 0;
        const days = p.daysOfStock ?? (vel > 0 ? Math.round(stock / vel) : stock > 0 ? 999 : 0);
        const status: 'rupture' | 'urgent' | 'warning' | 'optimal' =
          stock <= 0 ? 'rupture' : days < 7 ? 'urgent' : days <= 14 ? 'warning' : 'optimal';
        const reorder = p.reorderQuantity30d ?? Math.max(0, Math.ceil(vel * 30 - stock));
        return {
          productName: p.name,
          currentStock: stock,
          dailyVelocity: vel,
          daysOfStock: days,
          status,
          reorderQuantity30d: reorder,
          recommendation: stock <= 0 ? 'Rupture immédiate' : days < 7 ? 'Commander d’urgence' : days <= 14 ? 'Surveiller réassort' : 'Stock optimal',
        };
      });

    if (alerts.length > 0) {
      content.push(section('5. Stocks à Prévenir & Alertes Rupture'));
      content.push(
        dataTable(
          ['Produit', 'Stock Dispo', 'Vente/Jour', 'Autonomie', 'Statut Alerte', 'Besoin Réappro 30j'],
          alerts.map((a) => {
            const statusLabel =
              a.status === 'rupture'
                ? 'RUPTURE'
                : a.status === 'urgent'
                ? 'Moins de 7j'
                : a.status === 'warning'
                ? 'Réappro 14j'
                : 'Stock sain';
            return [
              a.productName,
              `${nf(a.currentStock)} pcs`,
              `${a.dailyVelocity.toFixed(1)} /j`,
              a.daysOfStock >= 999 ? '> 90 j' : `${a.daysOfStock} j`,
              statusLabel,
              a.reorderQuantity30d > 0 ? `+${nf(a.reorderQuantity30d)} pcs` : '0 (couvert)',
            ];
          }),
          ['*', 60, 55, 55, 75, 75],
          ['left', 'right', 'right', 'right', 'left', 'right']
        )
      );
    }
  }

  // 6. Graphiques & Courbes
  if (cfg.showCharts && charts.length > 0) {
    content.push(section('6. Graphiques & Courbes'));
    for (const c of charts) {
      content.push({
        unbreakable: true,
        stack: [{ image: `data:image/png;base64,${b64(c.png)}`, width: CONTENT_W, alignment: 'center' }],
        margin: [0, 0, 0, 10],
      });
    }
  }

  // 7. Performance Équipes Terrain (Closeuses & Livreurs)
  if (cfg.showEmployees && report.employees.length > 0) {
    const closeuses = report.employees.filter((e) => e.role === 'closeuse');
    const livreurs = report.employees.filter((e) => e.role === 'livreur');
    const pct = (e: (typeof report.employees)[number]) => {
      const r = rateOf(e);
      return r === null ? '–' : `${Math.round(r * 100)} %`;
    };
    if (closeuses.length || livreurs.length) {
      content.push(section('7. Performance Équipe Terrain'));
    }
    if (closeuses.length) {
      content.push({ text: 'Closeuses (Confirmation)', fontSize: 10, bold: true, color: '#334155', margin: [0, 4, 0, 2] });
      content.push(
        dataTable(
          ['Nom', 'Confirmées', 'Traitées', 'Taux', 'Délai moyen'],
          closeuses.map((e) => [e.name, e.done, e.total, pct(e), e.avgDelayMin == null ? '–' : `${Math.round(e.avgDelayMin)} min`]),
          ['*', 70, 70, 60, 80],
          ['left', 'right', 'right', 'right', 'right']
        )
      );
    }
    if (livreurs.length) {
      content.push({ text: 'Livreurs (Remise & Encaissement)', fontSize: 10, bold: true, color: '#334155', margin: [0, 4, 0, 2] });
      content.push(
        dataTable(
          ['Nom', 'Livrées', 'Tentatives', 'Taux'],
          livreurs.map((e) => [e.name, e.done, e.total, pct(e)]),
          ['*', 80, 80, 70],
          ['left', 'right', 'right', 'right']
        )
      );
    }
  }

  // 8. Évolution Chronologique Journalière
  if (cfg.showDailyTrends && report.days && report.days.length > 0) {
    content.push(section('8. Évolution Journalière'));
    content.push(
      dataTable(
        ['Date', 'CA Livré', 'Livrées', 'Rejetées', 'Injoignables'],
        report.days.map((d) => [
          d.dayLabel || d.date,
          `${nf(d.ca)} ${report.currency}`,
          nf(d.livraisons),
          nf(d.rejetees),
          nf(d.injoignables),
        ]),
        ['*', 85, 55, 55, 60],
        ['left', 'right', 'right', 'right', 'right']
      )
    );
  }

  // 9. Analyse & Notes Comptables (optionnel)
  if (cfg.showAiAnalysis && report.analysisMarkdown) {
    content.push(section('9. Notes Comptables & Audit'));
    content.push(...parseMarkdown(report.analysisMarkdown).map(blockToPdf));
  }

  content.push({ text: NOTE, fontSize: 8, color: MUTED, italics: true, margin: [0, 16, 0, 0] });

  return {
    pageSize: 'A4',
    pageMargins: [40, 44, 40, 52],
    defaultStyle: { font: 'Roboto', fontSize: 10, color: INK, lineHeight: 1.25 },
    styles: {
      h2: { fontSize: 12.5, bold: true, color: '#0f172a' },
      h3: { fontSize: 10.5, bold: true, color: '#334155' },
    },
    footer: (current: number, total: number) => ({
      columns: [
        { text: `WariTrack  ·  ${report.team}  ·  ${report.periodLabel}`, fontSize: 8, color: MUTED },
        { text: `${current} / ${total}`, fontSize: 8, color: MUTED, alignment: 'right' },
      ],
      margin: [40, 18, 40, 0],
    }),
    content,
    info: { title: `${report.title} - ${report.team} - ${report.periodLabel}`, author: 'WariTrack' },
  };
}

/** Navigateur : charge pdfmake 0.3.x à la demande et gère getBlob() Promesse OU callback sans jamais bloquer. */
export async function exportPdf(report: BilanReport, charts: ChartImage[]): Promise<Blob> {
  const pm: any = await import('pdfmake/build/pdfmake');
  const fonts: any = await import('pdfmake/build/vfs_fonts');
  const pdfMake = pm.default ?? pm;
  const rawVfs = fonts.default?.pdfMake?.vfs ?? fonts.pdfMake?.vfs ?? fonts.default ?? fonts;
  const vfs =
    rawVfs && typeof rawVfs === 'object' && 'Roboto-Regular.ttf' in rawVfs
      ? rawVfs
      : rawVfs?.default && 'Roboto-Regular.ttf' in rawVfs.default
        ? rawVfs.default
        : rawVfs;

  if (typeof pdfMake.addVirtualFileSystem === 'function') {
    pdfMake.addVirtualFileSystem(vfs);
  } else {
    pdfMake.vfs = vfs;
  }

  const def = buildPdfDefinition(report, charts);
  const doc = pdfMake.createPdf(def);

  // pdfmake 0.3.x retourne directement une Promise<Blob> sur getBlob() (ou getBuffer())
  if (typeof doc.getBlob === 'function') {
    const res = doc.getBlob();
    if (res && typeof res.then === 'function') {
      return await res;
    }
    return await new Promise<Blob>((resolve) => doc.getBlob((b: Blob) => resolve(b)));
  }

  const buffer = await doc.getBuffer();
  return new Blob([buffer], { type: 'application/pdf' });
}
