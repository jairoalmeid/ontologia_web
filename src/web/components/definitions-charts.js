import { el, formatInt } from "../utils.js";

function renderHorizontalBarChart({
  title,
  subtitle,
  items,
  maxValue,
  barClass = "bar-fill-primary",
  onSelectItem,
  renderMeta = null,
}) {
  const safeMax = Math.max(1, maxValue || 1);

  return el(
    "article",
    { className: "panel chart-card" },
    el("h3", { className: "chart-title" }, title),
    subtitle ? el("p", { className: "section-subtitle" }, subtitle) : null,
    el(
      "ul",
      { className: "bar-chart-list" },
      ...items.map((item) => {
        const pct = Math.max(2, Math.round((item.value / safeMax) * 100));
        const labelNode = onSelectItem
          ? el(
              "button",
              {
                type: "button",
                className: "bar-label-btn",
                onClick: () => onSelectItem(item),
                title: item.fullLabel || item.label,
              },
              item.label
            )
          : el("span", { className: "bar-label-text", title: item.fullLabel || item.label }, item.label);

        return el(
          "li",
          { className: "bar-chart-row" },
          el(
            "div",
            { className: "bar-row-head" },
            labelNode,
            el("span", { className: "bar-value-text" }, item.valueLabel ?? formatInt(item.value))
          ),
          el(
            "div",
            { className: "bar-track", role: "presentation" },
            el("div", {
              className: `bar-fill ${barClass}`,
              style: `width: ${pct}%`,
            })
          ),
          renderMeta ? renderMeta(item) : null
        );
      })
    )
  );
}

/**
 * Renders the 5 interactive analytical visualizations for Definicoes_Vulnerabilidade_IJDRR.owl:
 *  1. Distribuição das definições por frequência
 *  2. Definições com maior número de ocorrências
 *  3. Definições presentes no maior número de documentos
 *  4. Expressões conceituais mais recorrentes
 *  5. Distribuição das definições por documento
 */
export function createDefinitionsChartsView({
  vizData,
  onSelectDefinitionId,
  onFilterByExpression,
  onFilterByMinOcorrencias,
  onFilterByDocument,
  onOpenMainConcept,
}) {
  const root = el("div", { className: "definitions-charts-grid" });

  // 1. Distribuição das definições por frequência (agrupa >= 5 para leitura limpa, mantendo valores exatos)
  const freqRows = vizData.distribuicaoFrequencia || [];
  const freqItems = freqRows.map((r) => ({
    label: r.ocorrencias === 1 ? "1 ocorrência" : `${formatInt(r.ocorrencias)} ocorrências`,
    value: r.quantidadeDefinicoes,
    valueLabel: `${formatInt(r.quantidadeDefinicoes)} ${r.quantidadeDefinicoes === 1 ? "definição" : "definições"}`,
    raw: r,
  }));
  const maxFreqCount = Math.max(1, ...freqItems.map((x) => x.value));

  const chartFreq = renderHorizontalBarChart({
    title: "Distribuição das definições por frequência",
    subtitle:
      "Quantidade de trechos definidores distintos por número de ocorrências. Clique em uma faixa para filtrar a lista.",
    items: freqItems,
    maxValue: maxFreqCount,
    barClass: "bar-fill-primary",
    onSelectItem: (item) => onFilterByMinOcorrencias(item.raw.ocorrencias),
  });

  // 2. Definições com maior número de ocorrências
  const topOcorr = (vizData.topOcorrencias || []).slice(0, 15);
  const maxOcorr = Math.max(1, ...topOcorr.map((d) => d.ocorrencias));
  const chartTopOcorr = renderHorizontalBarChart({
    title: "Definições com maior número de ocorrências",
    subtitle:
      "Trechos originais preservados integralmente (frequência textual não implica consenso científico). Clique para inspecionar evidências.",
    items: topOcorr.map((d) => ({
      label: d.textoDefinicao,
      value: d.ocorrencias,
      valueLabel: `${formatInt(d.ocorrencias)} ocorr. · ${formatInt(d.documentos)} docs`,
      raw: d,
    })),
    maxValue: maxOcorr,
    barClass: "bar-fill-teal",
    onSelectItem: (item) => onSelectDefinitionId(item.raw.id),
  });

  // 3. Definições presentes no maior número de documentos
  const topDocs = (vizData.topDocumentos || []).slice(0, 15);
  const maxDocs = Math.max(1, ...topDocs.map((d) => d.documentos));
  const chartTopDocs = renderHorizontalBarChart({
    title: "Definições presentes no maior número de documentos",
    subtitle: "Ordenadas pela quantidade de documentos distintos associados a cada trecho.",
    items: topDocs.map((d) => ({
      label: d.textoDefinicao,
      value: d.documentos,
      valueLabel: `${formatInt(d.documentos)} docs · ${formatInt(d.ocorrencias)} ocorr.`,
      raw: d,
    })),
    maxValue: maxDocs,
    barClass: "bar-fill-amber",
    onSelectItem: (item) => onSelectDefinitionId(item.raw.id),
  });

  // 4. Expressões conceituais mais recorrentes
  const topExpr = (vizData.topExpressoes || []).slice(0, 20);
  const maxExpr = Math.max(1, ...topExpr.map((e) => e.evidencias));
  const chartTopExpr = renderHorizontalBarChart({
    title: "Expressões conceituais mais recorrentes",
    subtitle:
      "Valores de conceitoExtraido nas evidências. Clique na expressão para filtrar definições ou abra o termo relacionado no vocabulário principal.",
    items: topExpr.map((e) => ({
      label: e.expressao,
      value: e.evidencias,
      valueLabel: `${formatInt(e.evidencias)} evid. · ${formatInt(e.definicoes)} defs. · ${formatInt(e.documentos)} docs`,
      raw: e,
    })),
    maxValue: maxExpr,
    barClass: "bar-fill-purple",
    onSelectItem: (item) => onFilterByExpression(item.raw.expressao),
    renderMeta: (item) => {
      const assoc = item.raw.associacao;
      if (!assoc) return null;
      return el(
        "div",
        { className: "bar-row-meta" },
        "Associação de navegação: ",
        el(
          "a",
          {
            href: `#/conceito/${assoc.id}`,
            className: "inline-link",
            onClick: (ev) => {
              if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                ev.preventDefault();
                onOpenMainConcept(assoc.id);
              }
            },
          },
          assoc.rotulo
        )
      );
    },
  });

  // 5. Distribuição das definições por documento + documentos com mais trechos definidores
  const docDist = vizData.distribuicaoPorDocumento || [];
  const maxDocDist = Math.max(1, ...docDist.map((r) => r.quantidadeDocumentos));
  const chartDocDist = renderHorizontalBarChart({
    title: "Distribuição das definições por documento",
    subtitle: `Distribuição entre os ${formatInt(vizData.indicadores?.documentosDistintos)} documentos científicos distintos (identificados por documentoId único).`,
    items: docDist.map((r) => ({
      label:
        r.definicoesNoDocumento === 1
          ? "1 definição no documento"
          : `${formatInt(r.definicoesNoDocumento)} definições no documento`,
      value: r.quantidadeDocumentos,
      valueLabel: `${formatInt(r.quantidadeDocumentos)} ${r.quantidadeDocumentos === 1 ? "documento" : "documentos"}`,
      raw: r,
    })),
    maxValue: maxDocDist,
    barClass: "bar-fill-slate",
  });

  const topDocsWithDefs = (vizData.topDocumentosComMaisDefinicoes || []).slice(0, 15);
  const topDocsTableCard = el(
    "article",
    { className: "panel chart-card" },
    el("h3", { className: "chart-title" }, "Documentos com maior número de definições candidatas"),
    el(
      "p",
      { className: "section-subtitle" },
      "Clique em um identificador para filtrar na aba Explorar todas as definições extraídas daquele documento."
    ),
    el(
      "ul",
      { className: "doc-ranking-list" },
      ...topDocsWithDefs.map((d) =>
        el(
          "li",
          { className: "doc-ranking-item" },
          el(
            "button",
            {
              type: "button",
              className: "doc-ranking-btn",
              onClick: () => onFilterByDocument(d.documentoId),
            },
            el("code", { className: "evidence-doc-id" }, d.documentoId)
          ),
          el(
            "span",
            { className: "badge badge-muted" },
            `${formatInt(d.definicoes)} definições · ${formatInt(d.evidencias)} evidências`
          )
        )
      )
    )
  );

  root.append(chartFreq, chartDocDist, chartTopOcorr, chartTopDocs, chartTopExpr, topDocsTableCard);
  return { element: root };
}
