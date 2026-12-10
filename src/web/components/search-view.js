import { searchIntegrated } from "../search-engine.js";
import { clearNode, el, formatInt } from "../utils.js";
import { createGlossaryDisclosure } from "./glossary-disclosure.js";

const PAGE_SIZE = 25;
const ROLES_EXPLAINER =
  "O mesmo termo entra de três jeitos. Como conceito, ele é o assunto do registro. Como ameaça de referência, outros assuntos citam esse perigo. Como subtipo, ele especifica a ameaça.";

export function createSearchView({
  store,
  onOpenConcept,
  onOpenDefinition,
  getInitialFilters,
  onFiltersChange,
}) {
  const state = {
    query: "",
    source: "todas",
    grupoIdx: "",
    naturezaIdx: "",
    ameacaIdx: "",
    situacao: "",
    page: 1,
    ...(getInitialFilters ? getInitialFilters() : {}),
  };

  let lastResult = null;
  let searchSeq = 0;
  let debounceTimer = null;

  const root = el("section", { className: "search-section", "aria-labelledby": "busca-titulo" });

  // Search box + filters panel
  const searchInput = el("input", {
    id: "campo-busca",
    type: "search",
    className: "search-input",
    value: state.query,
    placeholder: "Ex.: terremoto, terremotos, vulnerabilidade sísmica, inundação, pobreza",
    autocomplete: "off",
    spellcheck: "false",
  });

  const grupoSelect = el(
    "select",
    { id: "filtro-grupo", className: "filter-select", "aria-describedby": "filtro-grupo-ajuda" },
    el("option", { value: "" }, "Todos os grupos"),
    ...store.vocabulario.grupos.map((g) =>
      el("option", { value: String(g.idx) }, `${g.rotulo} (${formatInt(g.totalObservacoes)})`)
    )
  );
  grupoSelect.value = state.grupoIdx;

  const naturezaSelect = el(
    "select",
    { id: "filtro-natureza", className: "filter-select", "aria-describedby": "filtro-natureza-ajuda" },
    el("option", { value: "" }, "Todas as naturezas"),
    ...store.vocabulario.naturezas.map((n) =>
      el("option", { value: String(n.idx) }, `${n.rotulo} (${formatInt(n.totalObservacoes)})`)
    )
  );
  naturezaSelect.value = state.naturezaIdx;

  const ameacaSelect = el(
    "select",
    { id: "filtro-ameaca", className: "filter-select", "aria-describedby": "filtro-ameaca-ajuda" },
    el("option", { value: "" }, "Todas as ameaças de referência"),
    ...store.ameacasResumo.map((a) =>
      el("option", { value: String(a.idx) }, `${a.rotulo} (${formatInt(a.totalObservacoes)})`)
    )
  );
  ameacaSelect.value = state.ameacaIdx;

  const situacaoSelect = el(
    "select",
    { id: "filtro-situacao", className: "filter-select", "aria-describedby": "filtro-situacao-ajuda" },
    el("option", { value: "" }, "Todas as situações"),
    ...store.vocabulario.situacoes.map((s) =>
      el("option", { value: s.rotulo }, `${s.rotulo} (${formatInt(s.totalObservacoes)})`)
    )
  );
  situacaoSelect.value = state.situacao;

  const hasDefs = store.hasDefinitionsOntology();

  const clearBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-secondary",
      onClick: () => {
        state.query = "";
        state.source = "todas";
        state.grupoIdx = "";
        state.naturezaIdx = "";
        state.ameacaIdx = "";
        state.situacao = "";
        state.page = 1;
        syncInputsFromState();
        runSearch(true);
      },
    },
    "Limpar filtros"
  );

  function syncInputsFromState() {
    searchInput.value = state.query;
    grupoSelect.value = state.grupoIdx;
    naturezaSelect.value = state.naturezaIdx;
    ameacaSelect.value = state.ameacaIdx;
    situacaoSelect.value = state.situacao;
  }

  // Quick research examples
  const terremotoAmeaca = store.ameacasResumo.find((a) => a.rotulo === "terremoto");
  const vulnAmeacaNat = store.vocabulario.naturezas.find(
    (n) => n.rotulo === "Vulnerabilidade por ameaça"
  );

  const quickExamples = el(
    "div",
    { className: "quick-examples" },
    el("span", { className: "quick-examples-label" }, "Consultas rápidas:"),
    ...["terremoto", "terremotos", "vulnerabilidade sísmica", "inundação", "pobreza"].map(
      (term) =>
        el(
          "button",
          {
            type: "button",
            className: "chip-btn",
            onClick: () => {
              state.query = term;
              state.grupoIdx = "";
              state.naturezaIdx = "";
              state.ameacaIdx = "";
              state.situacao = "";
              state.page = 1;
              syncInputsFromState();
              runSearch(true);
            },
          },
          term
        )
    ),
    terremotoAmeaca
      ? el(
          "button",
          {
            type: "button",
            className: "chip-btn chip-btn-question",
            onClick: () => {
              state.query = "";
              state.grupoIdx = "";
              state.naturezaIdx = vulnAmeacaNat ? String(vulnAmeacaNat.idx) : "";
              state.ameacaIdx = String(terremotoAmeaca.idx);
              state.situacao = "";
              state.page = 1;
              syncInputsFromState();
              runSearch(true);
            },
          },
          "Vulnerabilidades relacionadas a terremotos"
        )
      : null
  );

  const searchPanel = el(
    "div",
    { className: "panel search-panel" },
    el(
      "div",
      { className: "search-hero-row" },
      el("label", { htmlFor: "campo-busca", id: "busca-titulo", className: "search-label" }, "Busque um termo"),
      el(
        "p",
        { className: "search-helper" },
        hasDefs
          ? "Busca integrada nas duas ontologias (vocabulário de conceitos/variantes e definições de vulnerabilidade), tolerante a maiúsculas, minúsculas e acentos."
          : "A busca tolera maiúsculas, minúsculas e acentos, localizando tanto rótulos preferidos quanto variantes registradas nas observações."
      ),
      el(
        "div",
        { className: "search-input-wrap" },
        searchInput
      ),
      quickExamples
    ),
    createGlossaryDisclosure(),
    el(
      "fieldset",
      { className: "filters-fieldset" },
      el("legend", { className: "filters-legend" }, "Filtrar por atributos das observações"),
      el(
        "p",
        { className: "filters-count-note" },
        "Os números entre parênteses contam observações agregadas, não termos."
      ),
      el(
        "div",
        { className: "filters-grid" },
        el(
          "div",
          { className: "filter-field" },
          el("label", { htmlFor: "filtro-grupo", className: "filter-label" }, "Grupo original"),
          grupoSelect,
          el(
            "p",
            { id: "filtro-grupo-ajuda", className: "filter-help" },
            "Como o termo foi extraído: causa ou fator, tipo ou dimensão."
          )
        ),
        el(
          "div",
          { className: "filter-field" },
          el("label", { htmlFor: "filtro-natureza", className: "filter-label" }, "Natureza do conceito"),
          naturezaSelect,
          el(
            "p",
            { id: "filtro-natureza-ajuda", className: "filter-help" },
            "Classificação daquela observação. O mesmo termo pode ter naturezas diferentes em registros diferentes."
          )
        ),
        el(
          "div",
          { className: "filter-field" },
          el("label", { htmlFor: "filtro-ameaca", className: "filter-label" }, "Ameaça de referência"),
          ameacaSelect,
          el(
            "p",
            { id: "filtro-ameaca-ajuda", className: "filter-help" },
            "Perigo ao qual a observação está ligada."
          )
        ),
        el(
          "div",
          { className: "filter-field" },
          el("label", { htmlFor: "filtro-situacao", className: "filter-label" }, "Situação"),
          situacaoSelect,
          el(
            "p",
            { id: "filtro-situacao-ajuda", className: "filter-help" },
            "Qualidade da classificação automática: definida, não informada ou ambígua. É controle do dado."
          )
        )
      ),
      el(
        "div",
        { className: "filters-actions" },
        clearBtn,
        el(
          "p",
          { className: "filters-note" },
          "Quando múltiplos filtros estão ativos, eles são combinados na mesma observação agregada."
        )
      )
    )
  );

  const statusBar = el("div", {
    className: "results-status",
    role: "status",
    "aria-live": "polite",
  });

  const resultsList = el("ul", { className: "results-list", "aria-label": "Resultados da busca" });
  const paginationTop = el("nav", {
    className: "pagination-bar",
    "aria-label": "Paginação superior",
  });
  const paginationBottom = el("nav", {
    className: "pagination-bar",
    "aria-label": "Paginação inferior",
  });

  root.append(searchPanel, statusBar, paginationTop, resultsList, paginationBottom);

  function hasAnyFilter() {
    return Boolean(
      state.query.trim() ||
        (state.source && state.source !== "todas") ||
        state.grupoIdx !== "" ||
        state.naturezaIdx !== "" ||
        state.ameacaIdx !== "" ||
        state.situacao !== ""
    );
  }

  function renderPagination(navEl, totalItems) {
    clearNode(navEl);
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (totalPages <= 1) {
      navEl.hidden = true;
      return;
    }
    navEl.hidden = false;

    const prevBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        disabled: state.page <= 1,
        onClick: () => {
          state.page = Math.max(1, state.page - 1);
          renderPage();
          root.scrollIntoView({ behavior: "smooth", block: "start" });
        },
      },
      "← Anterior"
    );

    const nextBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        disabled: state.page >= totalPages,
        onClick: () => {
          state.page = Math.min(totalPages, state.page + 1);
          renderPage();
          root.scrollIntoView({ behavior: "smooth", block: "start" });
        },
      },
      "Próxima →"
    );

    const info = el(
      "span",
      { className: "pagination-info" },
      `Página ${formatInt(state.page)} de ${formatInt(totalPages)}`
    );

    navEl.append(prevBtn, info, nextBtn);
  }

  function renderPage() {
    clearNode(resultsList);
    if (!lastResult) return;

    const {
      items,
      totalItems,
      totalConcepts,
      totalDefinitions,
      totalMatchingObservations,
      hasFacet,
      hasQuery,
      definitionsSearched,
      source,
    } = lastResult;
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    clearNode(statusBar);
    const parts = [];
    if (source === "definicoes") {
      parts.push(
        totalDefinitions === 1
          ? "1 definição candidata encontrada"
          : `${formatInt(totalDefinitions)} definições candidatas encontradas`
      );
    } else if (definitionsSearched && totalDefinitions > 0) {
      parts.push(
        `${formatInt(totalItems)} resultados encontrados (${formatInt(totalConcepts)} termos no vocabulário · ${formatInt(totalDefinitions)} definições candidatas)`
      );
    } else {
      parts.push(
        totalConcepts === 1
          ? "1 conceito encontrado"
          : `${formatInt(totalConcepts)} conceitos encontrados`
      );
      if (hasFacet && totalMatchingObservations !== null) {
        parts.push(
          `em ${formatInt(totalMatchingObservations)} observações correspondentes aos filtros`
        );
      } else if (!hasQuery && !hasFacet) {
        parts.push("no vocabulário completo (ordenados por frequência de ocorrências)");
      }
    }
    statusBar.append(
      el("span", { className: "results-status-text" }, parts.join(" "))
    );

    clearBtn.disabled = !hasAnyFilter();

    renderPagination(paginationTop, totalItems);
    renderPagination(paginationBottom, totalItems);

    if (items.length === 0) {
      resultsList.append(
        el(
          "li",
          { className: "empty-state" },
          el("p", { className: "empty-state-title" }, "Nenhum registro corresponde aos critérios atuais."),
          el(
            "p",
            { className: "empty-state-text" },
            "Tente termos mais amplos, verifique a grafia ou limpe parte dos filtros."
          )
        )
      );
      return;
    }

    const start = (state.page - 1) * PAGE_SIZE;
    const pageItems = items.slice(start, start + PAGE_SIZE);

    for (const item of pageItems) {
      if (item.kind === "definicao") {
        const { entry, matchedExpressoes, categoria, ontologiaOrigem } = item;
        const openDef = (aba = "lista") => {
          if (onOpenDefinition) onOpenDefinition(entry.id, { aba });
          else window.location.hash = aba === "grafo" ? `#/definicao/${entry.id}?aba=grafo` : `#/definicao/${entry.id}`;
        };

        const badges = [
          el("span", { className: "badge badge-definicao" }, categoria),
          el("span", { className: "badge badge-ontologia" }, ontologiaOrigem),
          el(
            "span",
            { className: "badge badge-muted" },
            `${formatInt(entry.ocorrencias)} ${entry.ocorrencias === 1 ? "ocorrência" : "ocorrências"} · ${formatInt(entry.documentos)} ${entry.documentos === 1 ? "documento" : "documentos"} · ${formatInt(entry.paragrafos)} ${entry.paragrafos === 1 ? "parágrafo" : "parágrafos"}`
          ),
        ];

        const exprPreview =
          matchedExpressoes && matchedExpressoes.length > 0
            ? el(
                "p",
                { className: "result-variants result-variants-matched" },
                el("strong", null, "Expressão conceitual correspondente: "),
                matchedExpressoes.slice(0, 4).join(" · ")
              )
            : entry.expressoes.length > 0
              ? el(
                  "p",
                  { className: "result-variants" },
                  el("strong", null, "Expressões extraídas: "),
                  entry.expressoes.slice(0, 3).join(" · "),
                  entry.expressoes.length > 3 ? ` (+${entry.expressoes.length - 3})` : ""
                )
              : null;

        const card = el(
          "li",
          { className: "result-card result-card-definicao" },
          el(
            "div",
            { className: "result-card-main" },
            el(
              "a",
              {
                href: `#/definicao/${entry.id}`,
                className: "result-title-link result-def-link",
                onClick: (ev) => {
                  if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                    ev.preventDefault();
                    openDef("lista");
                  }
                },
              },
              entry.textoDefinicao
            ),
            exprPreview,
            el("div", { className: "badge-row" }, badges)
          ),
          el(
            "div",
            { className: "result-card-actions" },
            el(
              "a",
              {
                href: `#/definicao/${entry.id}`,
                className: "btn btn-primary btn-sm",
                onClick: (ev) => {
                  if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                    ev.preventDefault();
                    openDef("lista");
                  }
                },
              },
              "Abrir definição"
            )
          )
        );
        resultsList.append(card);
        continue;
      }

      const { entry, matchedVariants, matchingObsCount, categoria, ontologiaOrigem } = item;

      const badges = [];
      if (hasDefs && (hasQuery || source !== "todas")) {
        badges.push(el("span", { className: "badge badge-muted" }, categoria));
        badges.push(el("span", { className: "badge badge-ontologia" }, ontologiaOrigem));
      }
      if (matchingObsCount !== null) {
        badges.push(
          el(
            "span",
            { className: "badge badge-filter-match" },
            `${formatInt(matchingObsCount)} ${matchingObsCount === 1 ? "observação" : "observações"} nos filtros`
          )
        );
      }
      if (entry.comoConceito > 0) {
        badges.push(
          el(
            "span",
            { className: "badge badge-conceito" },
            `${formatInt(entry.comoConceito)} ${entry.comoConceito === 1 ? "observação" : "observações"} como conceito · ${formatInt(entry.ocorrenciasComoConceito)} ocorrências`
          )
        );
      }
      if (entry.comoAmeaca > 0) {
        badges.push(
          el(
            "span",
            { className: "badge badge-ameaca" },
            `Ameaça de referência em ${formatInt(entry.comoAmeaca)} ${entry.comoAmeaca === 1 ? "observação" : "observações"}`
          )
        );
      }
      if (entry.comoSubtipo > 0) {
        badges.push(
          el(
            "span",
            { className: "badge badge-subtipo" },
            `Subtipo em ${formatInt(entry.comoSubtipo)} ${entry.comoSubtipo === 1 ? "observação" : "observações"}`
          )
        );
      }

      const variantPreview =
        matchedVariants.length > 0
          ? el(
              "p",
              { className: "result-variants result-variants-matched" },
              el("strong", null, "Variante correspondente: "),
              matchedVariants.slice(0, 4).join(" · "),
              matchedVariants.length > 4 ? ` (+${matchedVariants.length - 4})` : ""
            )
          : entry.variantes.length > 0
            ? el(
                "p",
                { className: "result-variants" },
                el("strong", null, "Variantes registradas: "),
                entry.variantes.slice(0, 3).join(" · "),
                entry.variantes.length > 3 ? ` (+${entry.variantes.length - 3})` : ""
              )
            : null;

      const card = el(
        "li",
        { className: "result-card" },
        el(
          "div",
          { className: "result-card-main" },
          el(
            "a",
            {
              href: `#/conceito/${entry.id}`,
              className: "result-title-link",
              onClick: (ev) => {
                if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                  ev.preventDefault();
                  onOpenConcept(entry.id, { aba: "ficha" });
                }
              },
            },
            entry.rotulo
          ),
          variantPreview,
          el("p", { className: "result-roles-help" }, ROLES_EXPLAINER),
          el("div", { className: "badge-row" }, badges)
        ),
        el(
          "div",
          { className: "result-card-actions" },
          el(
            "a",
            {
              href: `#/conceito/${entry.id}`,
              className: "btn btn-primary btn-sm",
              onClick: (ev) => {
                if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                  ev.preventDefault();
                  onOpenConcept(entry.id, { aba: "ficha" });
                }
              },
            },
            "Abrir o termo"
          ),
          el(
            "a",
            {
              href: `#/conceito/${entry.id}?aba=grafo`,
              className: "btn btn-secondary btn-sm",
              onClick: (ev) => {
                if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                  ev.preventDefault();
                  onOpenConcept(entry.id, { aba: "grafo" });
                }
              },
            },
            "Ver grafo"
          )
        )
      );

      resultsList.append(card);
    }
  }

  async function runSearch(notify = false) {
    const seq = ++searchSeq;
    clearNode(statusBar);
    statusBar.append(el("span", { className: "results-status-text" }, "Consultando índice…"));

    if (notify && onFiltersChange) {
      onFiltersChange({ ...state });
    }

    try {
      const res = await searchIntegrated(store, state);
      if (seq !== searchSeq) return;
      lastResult = res;
      renderPage();
    } catch (err) {
      if (seq !== searchSeq) return;
      clearNode(statusBar);
      statusBar.append(
        el("span", { className: "error-inline" }, `Erro ao filtrar: ${err.message}`)
      );
    }
  }

  // Bind input events
  searchInput.addEventListener("input", () => {
    state.query = searchInput.value;
    state.page = 1;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => runSearch(true), 120);
  });

  const handleFacetChange = () => {
    state.grupoIdx = grupoSelect.value;
    state.naturezaIdx = naturezaSelect.value;
    state.ameacaIdx = ameacaSelect.value;
    state.situacao = situacaoSelect.value;
    state.page = 1;
    runSearch(true);
  };

  grupoSelect.addEventListener("change", handleFacetChange);
  naturezaSelect.addEventListener("change", handleFacetChange);
  ameacaSelect.addEventListener("change", handleFacetChange);
  situacaoSelect.addEventListener("change", handleFacetChange);

  // Trigger initial render
  runSearch(false);

  return {
    element: root,
    applyExternalFilters(nextFilters) {
      Object.assign(state, {
        query: "",
        source: "todas",
        grupoIdx: "",
        naturezaIdx: "",
        ameacaIdx: "",
        situacao: "",
        page: 1,
        ...nextFilters,
      });
      syncInputsFromState();
      runSearch(false);
    },
    focusSearch() {
      searchInput.focus();
    },
  };
}
