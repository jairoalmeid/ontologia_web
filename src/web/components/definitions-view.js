import { searchDefinitions } from "../search-engine.js";
import { clearNode, el, formatInt } from "../utils.js";
import { createDefinitionsChartsView } from "./definitions-charts.js";

const DEFS_PAGE_SIZE = 20;

async function copyId(text, btn) {
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  const orig = btn.dataset.orig || btn.textContent;
  btn.dataset.orig = orig;
  btn.textContent = ok ? "Copiado" : "Selecione o texto";
  setTimeout(() => {
    btn.textContent = orig;
  }, 1800);
}

/**
 * Main section: "Definições de vulnerabilidade"
 * Integrates:
 *  - Paginated searchable/filterable/sortable definitions list with expandable evidences & sources
 *  - Interactive analytical visualizations
 */
export function createDefinitionsView({
  store,
  defIndexData,
  initialSubTab = "explorar",
  highlightDefId = null,
  onOpenMainConcept,
  onSubTabChange,
}) {
  const highlightEntry = highlightDefId
    ? defIndexData.entries.find((e) => e.id === highlightDefId) || null
    : null;

  const state = {
    subTab: initialSubTab === "visualizacoes" ? "visualizacoes" : "explorar",
    query: "",
    minOcorrencias: 1,
    minDocumentos: 1,
    onlyLinked: false,
    sortBy: "ocorrencias",
    docFilter: "",
    page: 1,
  };

  let lastResult = null;
  let searchSeq = 0;
  let debounceTimer = null;
  let chartsMounted = false;

  const root = el("section", {
    className: "definitions-page",
    "aria-labelledby": "definicoes-titulo",
  });

  // Header + Sub-tabs
  const tabExplorarBtn = el(
    "button",
    {
      type: "button",
      role: "tab",
      id: "def-tab-explorar",
      className: `tab-btn ${state.subTab === "explorar" ? "is-active" : ""}`,
      "aria-selected": state.subTab === "explorar" ? "true" : "false",
      onClick: () => switchSubTab("explorar"),
    },
    "Explorar definições"
  );
  const tabVizBtn = el(
    "button",
    {
      type: "button",
      role: "tab",
      id: "def-tab-viz",
      className: `tab-btn ${state.subTab === "visualizacoes" ? "is-active" : ""}`,
      "aria-selected": state.subTab === "visualizacoes" ? "true" : "false",
      onClick: () => switchSubTab("visualizacoes"),
    },
    "Visualizações analíticas"
  );

  const headerCard = el(
    "header",
    { className: "panel concept-header-card" },
    el("p", { className: "concept-kicker" }, "Ontologia complementar · https://disasterlens.com.br/ontologia/definicoes#"),
    el("h1", { id: "definicoes-titulo", className: "concept-title" }, "Definições de vulnerabilidade"),
    el(
      "p",
      { className: "section-subtitle" },
      "Trechos candidatos a definições extraídos computacionalmente da literatura científica (IJDRR), com expressões conceituais e rastreabilidade até documentos e parágrafos de origem."
    ),
    el(
      "div",
      { className: "concept-tabs", role: "tablist", "aria-label": "Subseções de definições" },
      tabExplorarBtn,
      tabVizBtn
    )
  );

  // Panels
  const explorarPanel = el("div", { className: "definitions-subpanel", role: "tabpanel", "aria-labelledby": "def-tab-explorar" });
  const vizPanel = el("div", { className: "definitions-subpanel", role: "tabpanel", "aria-labelledby": "def-tab-viz" });

  // --- Sub-tab 1: Explorer Controls & Paginated List ---
  const searchInput = el("input", {
    id: "campo-busca-definicoes",
    type: "search",
    className: "search-input",
    placeholder: "Buscar em trechos originais ou expressões conceituais extraídas (ex.: susceptibility, social vulnerability, fragilidade)…",
    autocomplete: "off",
  });

  const sortSelect = el(
    "select",
    { id: "def-ordenacao", className: "filter-select" },
    el("option", { value: "ocorrencias" }, "Mais ocorrências"),
    el("option", { value: "documentos" }, "Mais documentos"),
    el("option", { value: "alfabetica" }, "Ordem alfabética (A–Z)")
  );

  const minFreqSelect = el(
    "select",
    { id: "def-min-freq", className: "filter-select" },
    el("option", { value: "1" }, "Todas (≥ 1 ocorrência)"),
    el("option", { value: "2" }, "≥ 2 ocorrências"),
    el("option", { value: "3" }, "≥ 3 ocorrências"),
    el("option", { value: "5" }, "≥ 5 ocorrências")
  );

  const minDocsSelect = el(
    "select",
    { id: "def-min-docs", className: "filter-select" },
    el("option", { value: "1" }, "Todos (≥ 1 documento)"),
    el("option", { value: "2" }, "≥ 2 documentos"),
    el("option", { value: "3" }, "≥ 3 documentos"),
    el("option", { value: "5" }, "≥ 5 documentos")
  );

  const onlyLinkedCheckbox = el("input", {
    id: "def-only-linked",
    type: "checkbox",
  });

  const docFilterBanner = el("div", { className: "doc-filter-banner", hidden: true });

  const clearBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-secondary btn-sm",
      onClick: () => {
        state.query = "";
        state.minOcorrencias = 1;
        state.minDocumentos = 1;
        state.onlyLinked = false;
        state.sortBy = "ocorrencias";
        state.docFilter = "";
        state.page = 1;
        syncControls();
        runFilter();
      },
    },
    "Limpar filtros"
  );

  function syncControls() {
    searchInput.value = state.query;
    sortSelect.value = state.sortBy;
    minFreqSelect.value = String(state.minOcorrencias);
    minDocsSelect.value = String(state.minDocumentos);
    onlyLinkedCheckbox.checked = state.onlyLinked;
    clearNode(docFilterBanner);
    if (state.docFilter) {
      docFilterBanner.hidden = false;
      docFilterBanner.append(
        el("span", null, "Filtrando pelo documento: ", el("code", { className: "inline-code-wrap" }, state.docFilter)),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs",
            onClick: () => {
              state.docFilter = "";
              state.page = 1;
              syncControls();
              runFilter();
            },
          },
          "Remover filtro de documento"
        )
      );
    } else {
      docFilterBanner.hidden = true;
    }
  }

  const filterBox = el(
    "div",
    { className: "panel search-panel" },
    el(
      "div",
      null,
      el("label", { htmlFor: "campo-busca-definicoes", className: "search-label" }, "Buscar definições ou expressões conceituais"),
      el(
        "p",
        { className: "search-helper" },
        "Pesquisa simultaneamente nos trechos originais (textoDefinicao) e nas expressões conceituais extraídas (conceitoExtraido)."
      ),
      searchInput
    ),
    el(
      "div",
      { className: "filters-grid def-filters-grid" },
      el("div", { className: "filter-field" }, el("label", { htmlFor: "def-ordenacao", className: "filter-label" }, "Ordenar por"), sortSelect),
      el("div", { className: "filter-field" }, el("label", { htmlFor: "def-min-freq", className: "filter-label" }, "Frequência mínima"), minFreqSelect),
      el("div", { className: "filter-field" }, el("label", { htmlFor: "def-min-docs", className: "filter-label" }, "Documentos mínimos"), minDocsSelect),
      el(
        "div",
        { className: "filter-field filter-checkbox-field" },
        el("label", { htmlFor: "def-only-linked", className: "checkbox-label" }, onlyLinkedCheckbox, " Com associação ao vocabulário principal")
      )
    ),
    docFilterBanner,
    el("div", { className: "filters-actions" }, clearBtn)
  );

  // Highlighted definition banner (when arriving via #/definicao/<id>)
  const highlightSlot = el("div", { className: "highlight-def-slot" });
  const statusBar = el("div", { className: "results-status", role: "status", "aria-live": "polite" });
  const paginationTop = el("nav", { className: "pagination-bar", "aria-label": "Paginação superior de definições" });
  const listEl = el("ul", { className: "results-list def-results-list", "aria-label": "Lista de definições de vulnerabilidade" });
  const paginationBottom = el("nav", { className: "pagination-bar", "aria-label": "Paginação inferior de definições" });

  explorarPanel.append(highlightSlot, filterBox, statusBar, paginationTop, listEl, paginationBottom);

  function renderDefinitionCard(entry, { matchedExpressoes = [], autoExpand = false } = {}) {
    let isOpen = Boolean(autoExpand);
    let loadedDetail = null;
    const evContainer = el("div", { className: "evidence-panel-body", hidden: !isOpen });

    async function loadEvidences() {
      clearNode(evContainer);
      evContainer.append(el("p", { className: "loading-inline" }, "Carregando evidências e fontes…"));
      loadedDetail = await store.getDefinitionDetail(entry.idx);
      clearNode(evContainer);
      if (!loadedDetail || !loadedDetail.evidencias?.length) {
        evContainer.append(el("p", { className: "evidence-empty-note" }, "Nenhuma evidência registrada."));
        return;
      }

      evContainer.append(
        el(
          "p",
          { className: "def-iri-line" },
          el("strong", null, "ID / IRI: "),
          el("code", { className: "inline-code-wrap" }, loadedDetail.iri)
        ),
        el(
          "ul",
          { className: "evidence-list", "aria-label": "Evidências e fontes desta definição" },
          ...loadedDetail.evidencias.map((ev) => {
            const docCopyBtn = el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-xs evidence-copy-btn",
                onClick: () => copyId(ev.documentoId, docCopyBtn),
              },
              "Copiar"
            );
            const parCopyBtn = el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-xs evidence-copy-btn",
                onClick: () => copyId(ev.paragrafoId, parCopyBtn),
              },
              "Copiar"
            );
            return el(
              "li",
              {
                className: "evidence-item",
                dataset: { documentoId: ev.documentoId, paragrafoId: ev.paragrafoId },
              },
              el(
                "p",
                { className: "def-ev-expr" },
                el("strong", null, "Expressão conceitual extraída: "),
                ev.conceitoExtraido || "—"
              ),
              el(
                "div",
                { className: "evidence-origin" },
                el("span", { className: "evidence-origin-label" }, "Documento de origem (documentoId)"),
                el(
                  "div",
                  { className: "evidence-doc-row" },
                  el("code", { className: "evidence-doc-id" }, ev.documentoId),
                  docCopyBtn
                )
              ),
              el(
                "div",
                { className: "evidence-origin" },
                el("span", { className: "evidence-origin-label" }, "Parágrafo de origem (paragrafoId)"),
                el(
                  "div",
                  { className: "evidence-doc-row" },
                  el("code", { className: "evidence-doc-id" }, ev.paragrafoId),
                  parCopyBtn
                )
              )
            );
          })
        )
      );
    }

    const toggleEvBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-xs obs-evidence-toggle",
        "aria-expanded": isOpen ? "true" : "false",
        onClick: () => {
          isOpen = !isOpen;
          evContainer.hidden = !isOpen;
          toggleEvBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
          toggleEvBtn.textContent = isOpen
            ? `Ocultar evidências e fontes (${formatInt(entry.evidenciasCount)})`
            : `Ver evidências e fontes (${formatInt(entry.evidenciasCount)})`;
          if (isOpen && !loadedDetail) loadEvidences();
        },
      },
      isOpen
        ? `Ocultar evidências e fontes (${formatInt(entry.evidenciasCount)})`
        : `Ver evidências e fontes (${formatInt(entry.evidenciasCount)})`
    );

    if (isOpen) loadEvidences();

    const assocMap = new Map(entry.associacoes.map((a) => [a.expressao, a]));

    const exprBadges = entry.expressoes.map((expr) => {
      const assoc = assocMap.get(expr);
      if (assoc) {
        return el(
          "span",
          { className: "expr-chip expr-chip-linked" },
          expr,
          " → ",
          el(
            "a",
            {
              href: `#/conceito/${assoc.id}`,
              className: "inline-link",
              title: "Associação de navegação ao vocabulário principal (não constitui owl:sameAs)",
              onClick: (ev) => {
                if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                  ev.preventDefault();
                  onOpenMainConcept(assoc.id);
                }
              },
            },
            `ver termo “${assoc.rotulo}”`
          )
        );
      }
      return el("span", { className: "expr-chip" }, expr);
    });

    return el(
      "li",
      {
        className: `result-card def-card ${autoExpand ? "obs-card-highlighted" : ""}`,
        dataset: { defId: entry.id, defIdx: entry.idx },
      },
      el(
        "div",
        { className: "def-card-body" },
        el(
          "div",
          { className: "def-card-top" },
          el("blockquote", { className: "def-quote" }, entry.textoDefinicao)
        ),
        matchedExpressoes.length > 0
          ? el(
              "p",
              { className: "result-variants result-variants-matched" },
              el("strong", null, "Expressão correspondente: "),
              matchedExpressoes.join(" · ")
            )
          : null,
        el(
          "div",
          { className: "badge-row" },
          el("span", { className: "badge badge-definicao" }, `${formatInt(entry.ocorrencias)} ${entry.ocorrencias === 1 ? "ocorrência" : "ocorrências"}`),
          el("span", { className: "badge badge-ameaca" }, `${formatInt(entry.documentos)} ${entry.documentos === 1 ? "documento" : "documentos"}`),
          el("span", { className: "badge badge-grupo" }, `${formatInt(entry.paragrafos)} ${entry.paragrafos === 1 ? "parágrafo" : "parágrafos"}`)
        ),
        entry.expressoes.length > 0
          ? el(
              "div",
              { className: "def-exprs-wrap" },
              el("span", { className: "def-exprs-label" }, "Expressões conceituais extraídas:"),
              el("div", { className: "def-exprs-row" }, exprBadges),
              entry.associacoes.length > 0
                ? el(
                    "p",
                    { className: "nav-assoc-note" },
                    "Links para o vocabulário principal representam associações de navegação, não equivalência ontológica (owl:sameAs)."
                  )
                : null
            )
          : null,
        el("div", { className: "obs-evidence-section" }, toggleEvBtn, evContainer)
      )
    );
  }

  if (highlightEntry) {
    highlightSlot.append(
      el(
        "div",
        { className: "highlight-def-box" },
        el("p", { className: "highlight-def-kicker" }, "Definição selecionada"),
        el("ul", { className: "results-list" }, renderDefinitionCard(highlightEntry, { autoExpand: true }))
      )
    );
  }

  function renderPagination(navEl, total) {
    clearNode(navEl);
    const totalPages = Math.max(1, Math.ceil(total / DEFS_PAGE_SIZE));
    if (totalPages <= 1) {
      navEl.hidden = true;
      return;
    }
    navEl.hidden = false;
    navEl.append(
      el(
        "button",
        {
          type: "button",
          className: "btn btn-secondary btn-sm",
          disabled: state.page <= 1,
          onClick: () => {
            state.page = Math.max(1, state.page - 1);
            renderPage();
            explorarPanel.scrollIntoView({ behavior: "smooth", block: "start" });
          },
        },
        "← Anterior"
      ),
      el("span", { className: "pagination-info" }, `Página ${formatInt(state.page)} de ${formatInt(totalPages)}`),
      el(
        "button",
        {
          type: "button",
          className: "btn btn-secondary btn-sm",
          disabled: state.page >= totalPages,
          onClick: () => {
            state.page = Math.min(totalPages, state.page + 1);
            renderPage();
            explorarPanel.scrollIntoView({ behavior: "smooth", block: "start" });
          },
        },
        "Próxima →"
      )
    );
  }

  function renderPage() {
    clearNode(listEl);
    if (!lastResult) return;

    const { items, totalDefinitions } = lastResult;
    const totalPages = Math.max(1, Math.ceil(totalDefinitions / DEFS_PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    statusBar.textContent =
      totalDefinitions === 1
        ? "1 trecho definidor encontrado"
        : `${formatInt(totalDefinitions)} trechos definidores encontrados`;

    renderPagination(paginationTop, totalDefinitions);
    renderPagination(paginationBottom, totalDefinitions);

    if (items.length === 0) {
      listEl.append(
        el(
          "li",
          { className: "empty-state" },
          el("p", { className: "empty-state-title" }, "Nenhuma definição corresponde aos filtros atuais."),
          el("p", { className: "empty-state-text" }, "Tente reduzir a frequência mínima ou limpar a busca.")
        )
      );
      return;
    }

    const start = (state.page - 1) * DEFS_PAGE_SIZE;
    for (const item of items.slice(start, start + DEFS_PAGE_SIZE)) {
      listEl.append(
        renderDefinitionCard(item.entry, { matchedExpressoes: item.matchedExpressoes })
      );
    }
  }

  async function runFilter() {
    const seq = ++searchSeq;
    statusBar.textContent = "Filtrando definições…";
    const res = await searchDefinitions(store, state);
    if (seq !== searchSeq) return;
    lastResult = res;
    renderPage();
  }

  async function ensureChartsMounted() {
    if (chartsMounted) return;
    chartsMounted = true;
    clearNode(vizPanel);
    vizPanel.append(el("p", { className: "loading-inline" }, "Carregando visualizações…"));
    const vizData = await store.getDefinitionsVisualizations();
    clearNode(vizPanel);
    vizPanel.append(
      createDefinitionsChartsView({
        vizData,
        onSelectDefinitionId: (defId) => {
          const found = defIndexData.entries.find((e) => e.id === defId);
          if (found) {
            clearNode(highlightSlot);
            highlightSlot.append(
              el(
                "div",
                { className: "highlight-def-box" },
                el("p", { className: "highlight-def-kicker" }, "Definição selecionada pela visualização"),
                el("ul", { className: "results-list" }, renderDefinitionCard(found, { autoExpand: true }))
              )
            );
            switchSubTab("explorar");
          }
        },
        onFilterByExpression: (expr) => {
          state.query = expr;
          state.docFilter = "";
          state.page = 1;
          syncControls();
          runFilter();
          switchSubTab("explorar");
        },
        onFilterByMinOcorrencias: (minOc) => {
          state.minOcorrencias = minOc;
          state.page = 1;
          syncControls();
          runFilter();
          switchSubTab("explorar");
        },
        onFilterByDocument: (docId) => {
          state.docFilter = docId;
          state.query = "";
          state.page = 1;
          syncControls();
          runFilter();
          switchSubTab("explorar");
        },
        onOpenMainConcept,
      }).element
    );
  }

  function switchSubTab(nextTab) {
    const resolvedTab = nextTab === "visualizacoes" ? "visualizacoes" : "explorar";
    state.subTab = resolvedTab;
    tabExplorarBtn.classList.toggle("is-active", resolvedTab === "explorar");
    tabExplorarBtn.setAttribute("aria-selected", resolvedTab === "explorar" ? "true" : "false");
    tabVizBtn.classList.toggle("is-active", resolvedTab === "visualizacoes");
    tabVizBtn.setAttribute("aria-selected", resolvedTab === "visualizacoes" ? "true" : "false");

    explorarPanel.hidden = resolvedTab !== "explorar";
    vizPanel.hidden = resolvedTab !== "visualizacoes";

    if (resolvedTab === "visualizacoes") ensureChartsMounted();
    if (onSubTabChange) onSubTabChange(resolvedTab);
  }

  // Bind control events
  searchInput.addEventListener("input", () => {
    state.query = searchInput.value;
    state.page = 1;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runFilter, 120);
  });

  const onSelectChange = () => {
    state.sortBy = sortSelect.value;
    state.minOcorrencias = Number(minFreqSelect.value) || 1;
    state.minDocumentos = Number(minDocsSelect.value) || 1;
    state.onlyLinked = onlyLinkedCheckbox.checked;
    state.page = 1;
    runFilter();
  };

  sortSelect.addEventListener("change", onSelectChange);
  minFreqSelect.addEventListener("change", onSelectChange);
  minDocsSelect.addEventListener("change", onSelectChange);
  onlyLinkedCheckbox.addEventListener("change", onSelectChange);

  root.append(headerCard, explorarPanel, vizPanel);

  syncControls();
  runFilter();
  switchSubTab(state.subTab);

  return {
    element: root,
    setSubTab(next) {
      switchSubTab(next);
    },
  };
}
