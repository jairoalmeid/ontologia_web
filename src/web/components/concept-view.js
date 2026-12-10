import {
  clearNode,
  el,
  formatInt,
  situacaoBadgeClass,
} from "../utils.js";
import { createEvidenceListContainer } from "./evidence-panel.js";
import { createGlossaryDisclosure } from "./glossary-disclosure.js";
import { createGraphView } from "./graph-view.js";

const OBS_PAGE_SIZE = 20;

function buildRoleSummarySentence(concept) {
  const label = concept.rotuloPreferido;
  const cAmeaca = concept.papeis?.comoAmeaca || 0;
  const cConceito = concept.papeis?.comoConceito || 0;
  const cSubtipo = concept.papeis?.comoSubtipo || 0;
  const cOcorr = concept.ocorrenciasComoConceito || 0;

  // Tie-break order: ameaça de referência > conceito > subtipo
  const activeRoles = [
    { key: "ameaca", count: cAmeaca },
    { key: "conceito", count: cConceito },
    { key: "subtipo", count: cSubtipo },
  ].filter((r) => r.count > 0);

  if (activeRoles.length === 0) return "";

  const obsWord = (n) => (n === 1 ? "observação" : "observações");
  const ocorrWord = (n) => (n === 1 ? "ocorrência" : "ocorrências");
  const dominant = [...activeRoles].sort((a, b) => b.count - a.count)[0].key;
  const adv = activeRoles.length > 1 ? "sobretudo " : "";
  const sentences = [];

  if (dominant === "ameaca") {
    sentences.push(
      `Neste corpus, ${label} entra ${adv}como ameaça de referência (${formatInt(cAmeaca)} ${obsWord(cAmeaca)}).`
    );
    if (cConceito > 0) {
      sentences.push(
        `Como assunto do registro há ${formatInt(cConceito)} ${obsWord(cConceito)} (${formatInt(cOcorr)} ${ocorrWord(cOcorr)}).`
      );
    }
    if (cSubtipo > 0) {
      sentences.push(`Como subtipo, ${formatInt(cSubtipo)}.`);
    }
  } else if (dominant === "conceito") {
    sentences.push(
      `Neste corpus, ${label} entra ${adv}como assunto do registro (${formatInt(cConceito)} ${obsWord(cConceito)}, ${formatInt(cOcorr)} ${ocorrWord(cOcorr)}).`
    );
    if (cAmeaca > 0) {
      sentences.push(`Como ameaça de referência, ${formatInt(cAmeaca)} ${obsWord(cAmeaca)}.`);
    }
    if (cSubtipo > 0) {
      sentences.push(`Como subtipo, ${formatInt(cSubtipo)}.`);
    }
  } else {
    sentences.push(
      `Neste corpus, ${label} entra ${adv}como subtipo (${formatInt(cSubtipo)} ${obsWord(cSubtipo)}).`
    );
    if (cAmeaca > 0) {
      sentences.push(`Como ameaça de referência, ${formatInt(cAmeaca)} ${obsWord(cAmeaca)}.`);
    }
    if (cConceito > 0) {
      sentences.push(
        `Como assunto do registro há ${formatInt(cConceito)} ${obsWord(cConceito)} (${formatInt(cOcorr)} ${ocorrWord(cOcorr)}).`
      );
    }
  }

  return sentences.join(" ");
}

/**
 * Renders a single aggregated observation card/row showing every required attribute separately:
 * grupo original, natureza atribuída, ameaça de referência, subtipo,
 * ocorrências, parágrafos, documentos, situação, and variantes.
 */
function renderObservationItem({
  obs,
  store,
  showConceptLink,
  autoExpand = false,
  onOpenConcept,
  onInspectInGraph,
}) {
  const conceito = obs.conceitoIdx !== null ? store.getConceptSummaryByIdx(obs.conceitoIdx) : null;
  const ameaca = obs.ameacaIdx !== null ? store.getConceptSummaryByIdx(obs.ameacaIdx) : null;
  const subtipo = obs.subtipoIdx !== null ? store.getConceptSummaryByIdx(obs.subtipoIdx) : null;
  const grupo = store.getGrupo(obs.grupoIdx);
  const natureza = store.getNatureza(obs.naturezaIdx);

  const makeConceptLink = (summary) => {
    if (!summary) return el("span", { className: "muted-dash" }, "—");
    return el(
      "a",
      {
        href: `#/conceito/${summary.id}`,
        className: "inline-link",
        onClick: (ev) => {
          if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
            ev.preventDefault();
            onOpenConcept(summary.id, { aba: "ficha" });
          }
        },
      },
      summary.rotulo
    );
  };

  // Expandable evidence panel (trechos + Documento de origem), loaded on demand
  const evCount = obs.evidenciasCount ?? 0;
  let evidenceSection = null;
  if (evCount > 0) {
    let isOpen = Boolean(autoExpand);
    const evPanel = createEvidenceListContainer({ store, obsIdx: obs.idx });
    evPanel.element.hidden = !isOpen;

    const toggleBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-xs obs-evidence-toggle",
        "aria-expanded": isOpen ? "true" : "false",
        onClick: () => {
          isOpen = !isOpen;
          evPanel.element.hidden = !isOpen;
          toggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
          toggleBtn.textContent = isOpen
            ? `Ocultar trechos e documentos de origem (${formatInt(evCount)})`
            : `Ver trechos e documentos de origem (${formatInt(evCount)})`;
          if (isOpen && !evPanel.isLoaded()) {
            evPanel.load();
          }
        },
      },
      isOpen
        ? `Ocultar trechos e documentos de origem (${formatInt(evCount)})`
        : `Ver trechos e documentos de origem (${formatInt(evCount)})`
    );

    if (isOpen) {
      evPanel.load();
    }

    evidenceSection = el(
      "div",
      { className: "obs-evidence-section" },
      toggleBtn,
      evPanel.element
    );
  }

  return el(
    "article",
    {
      className: `obs-card ${autoExpand ? "obs-card-highlighted" : ""}`,
      dataset: { obsNumero: obs.numero ?? obs.idx + 1, obsIdx: obs.idx },
    },
    el(
      "div",
      { className: "obs-card-head" },
      el(
        "div",
        { className: "obs-card-title-wrap" },
        el("span", { className: "obs-number" }, `Observação #${formatInt(obs.numero ?? obs.idx + 1)}`),
        conceito
          ? el(
              "span",
              { className: "obs-concept-heading" },
              " · ",
              showConceptLink ? makeConceptLink(conceito) : conceito.rotulo
            )
          : null,
        grupo?.rotulo
          ? el("span", { className: "obs-group-heading" }, ` · ${grupo.rotulo}`)
          : null
      ),
      el(
        "div",
        { className: "obs-card-head-right" },
        el("span", { className: situacaoBadgeClass(obs.situacao) }, obs.situacao || "Não informada"),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs",
            onClick: () => onInspectInGraph(obs.idx),
          },
          "Ver no grafo"
        )
      )
    ),
    el(
      "dl",
      { className: "obs-fields-grid" },
      el(
        "div",
        { className: "obs-field" },
        el("dt", null, "Grupo original"),
        el("dd", null, el("span", { className: "badge badge-grupo" }, grupo?.rotulo ?? "—"))
      ),
      el(
        "div",
        { className: "obs-field" },
        el("dt", null, "Natureza atribuída"),
        el("dd", null, el("span", { className: "badge badge-natureza" }, natureza?.rotulo ?? "—"))
      ),
      el(
        "div",
        { className: "obs-field" },
        el("dt", null, "Ameaça de referência"),
        el("dd", null, makeConceptLink(ameaca))
      ),
      el(
        "div",
        { className: "obs-field" },
        el("dt", null, "Subtipo"),
        el("dd", null, makeConceptLink(subtipo))
      ),
      el(
        "div",
        { className: "obs-field obs-field-num" },
        el("dt", null, "Ocorrências"),
        el("dd", null, formatInt(obs.ocorrencias))
      ),
      el(
        "div",
        { className: "obs-field obs-field-num" },
        el("dt", null, "Parágrafos"),
        el("dd", null, formatInt(obs.paragrafos))
      ),
      el(
        "div",
        { className: "obs-field obs-field-num" },
        el("dt", null, "Documentos"),
        el("dd", null, formatInt(obs.documentos))
      ),
      el(
        "div",
        { className: "obs-field" },
        el("dt", null, "Situação"),
        el("dd", null, obs.situacao || "Não informada")
      )
    ),
    obs.variantes && obs.variantes.length > 0
      ? el(
          "p",
          { className: "obs-variants-line" },
          el("strong", null, "Variantes registradas nesta observação: "),
          obs.variantes.join(" · ")
        )
      : null,
    evidenceSection
  );
}

/**
 * Paginated, filterable observation list section (loads shards on demand per page).
 */
function createObservationListSection({
  id,
  title,
  description,
  obsIndices,
  store,
  showConceptLink,
  enableInlineFilters,
  highlightObsIdx = null,
  onOpenConcept,
  onInspectInGraph,
  onOpenSectionGraph,
}) {
  const section = el("section", { className: "panel obs-list-section", "aria-labelledby": id });
  const initialPos =
    highlightObsIdx !== null ? obsIndices.indexOf(highlightObsIdx) : -1;
  const state = {
    grupoIdx: "",
    naturezaIdx: "",
    page: initialPos >= 0 ? Math.floor(initialPos / OBS_PAGE_SIZE) + 1 : 1,
    filteredIndices: [...obsIndices],
    forwardRows: null,
  };

  const headerEl = el(
    "div",
    { className: "obs-section-header" },
    el(
      "div",
      { className: "obs-section-header-top" },
      el("h2", { id, className: "section-heading" }, `${title} (${formatInt(obsIndices.length)})`),
      obsIndices.length > 0 && onOpenSectionGraph
        ? el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: onOpenSectionGraph,
            },
            "Ver grafo desta lista"
          )
        : null
    ),
    description ? el("p", { className: "section-subtitle" }, description) : null
  );

  const filterBar = el("div", { className: "inline-filter-bar" });
  const statusEl = el("div", { className: "obs-list-status", role: "status", "aria-live": "polite" });
  const listContainer = el("div", { className: "obs-cards-stack" });
  const paginationEl = el("nav", { className: "pagination-bar", "aria-label": `Paginação: ${title}` });

  section.append(headerEl);

  if (obsIndices.length === 0) {
    section.append(
      el("p", { className: "empty-state-text" }, "Nenhuma observação registrada neste papel.")
    );
    return section;
  }

  if (enableInlineFilters && obsIndices.length > 5) {
    const grupoSel = el(
      "select",
      {
        className: "filter-select filter-select-sm",
        "aria-label": `Filtrar "${title}" por grupo original`,
      },
      el("option", { value: "" }, "Todos os grupos"),
      ...store.vocabulario.grupos.map((g) => el("option", { value: String(g.idx) }, g.rotulo))
    );

    const natSel = el(
      "select",
      {
        className: "filter-select filter-select-sm",
        "aria-label": `Filtrar "${title}" por natureza atribuída`,
      },
      el("option", { value: "" }, "Todas as naturezas"),
      ...store.vocabulario.naturezas.map((n) => el("option", { value: String(n.idx) }, n.rotulo))
    );

    const clearInlineBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-xs",
        onClick: () => {
          state.grupoIdx = "";
          state.naturezaIdx = "";
          grupoSel.value = "";
          natSel.value = "";
          state.page = 1;
          applyInlineFilters();
        },
      },
      "Limpar"
    );

    const onInlineChange = () => {
      state.grupoIdx = grupoSel.value;
      state.naturezaIdx = natSel.value;
      state.page = 1;
      applyInlineFilters();
    };

    grupoSel.addEventListener("change", onInlineChange);
    natSel.addEventListener("change", onInlineChange);

    filterBar.append(
      el("label", { className: "inline-control-label" }, "Grupo: ", grupoSel),
      el("label", { className: "inline-control-label" }, "Natureza: ", natSel),
      clearInlineBtn
    );
    section.append(filterBar);
  }

  section.append(statusEl, listContainer, paginationEl);

  async function applyInlineFilters() {
    const hasFilter = state.grupoIdx !== "" || state.naturezaIdx !== "";
    if (!hasFilter) {
      state.filteredIndices = [...obsIndices];
      await renderCurrentPage();
      return;
    }

    clearNode(listContainer);
    listContainer.append(el("p", { className: "loading-inline" }, "Filtrando observações…"));

    if (!state.forwardRows) {
      state.forwardRows = await store.getForwardRelationsForObservations(obsIndices);
    }

    const wantedGrupo = state.grupoIdx === "" ? null : Number(state.grupoIdx);
    const wantedNat = state.naturezaIdx === "" ? null : Number(state.naturezaIdx);

    const matched = [];
    for (let i = 0; i < state.forwardRows.length; i++) {
      const row = state.forwardRows[i];
      if (!row) continue;
      // row: [obsIdx, conceitoIdx, grupoIdx, naturezaIdx, ameacaIdx, subtipoIdx]
      if (wantedGrupo !== null && row[2] !== wantedGrupo) continue;
      if (wantedNat !== null && row[3] !== wantedNat) continue;
      matched.push(row[0]);
    }
    state.filteredIndices = matched;
    await renderCurrentPage();
  }

  async function renderCurrentPage() {
    clearNode(listContainer);
    clearNode(paginationEl);
    clearNode(statusEl);

    const total = state.filteredIndices.length;
    const totalPages = Math.max(1, Math.ceil(total / OBS_PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    if (total === 0) {
      statusEl.textContent = "0 observações correspondem aos filtros desta lista.";
      listContainer.append(
        el("p", { className: "empty-state-text" }, "Nenhuma observação corresponde aos filtros selecionados.")
      );
      return;
    }

    const start = (state.page - 1) * OBS_PAGE_SIZE;
    const pageIndices = state.filteredIndices.slice(start, start + OBS_PAGE_SIZE);
    statusEl.textContent =
      total === obsIndices.length
        ? `Exibindo ${formatInt(start + 1)}–${formatInt(start + pageIndices.length)} de ${formatInt(total)} observações.`
        : `Exibindo ${formatInt(start + 1)}–${formatInt(start + pageIndices.length)} de ${formatInt(total)} observações filtradas (de ${formatInt(obsIndices.length)} no total).`;

    listContainer.append(el("p", { className: "loading-inline" }, "Carregando detalhes das observações…"));
    const observations = await store.getObservationsByIndices(pageIndices);

    clearNode(listContainer);
    for (const obs of observations) {
      listContainer.append(
        renderObservationItem({
          obs,
          store,
          showConceptLink,
          autoExpand: highlightObsIdx !== null && obs.idx === highlightObsIdx,
          onOpenConcept,
          onInspectInGraph,
        })
      );
    }

    if (totalPages > 1) {
      paginationEl.append(
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            disabled: state.page <= 1,
            onClick: () => {
              state.page = Math.max(1, state.page - 1);
              renderCurrentPage();
              section.scrollIntoView({ behavior: "smooth", block: "start" });
            },
          },
          "← Anterior"
        ),
        el(
          "span",
          { className: "pagination-info" },
          `Página ${formatInt(state.page)} de ${formatInt(totalPages)}`
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            disabled: state.page >= totalPages,
            onClick: () => {
              state.page = Math.min(totalPages, state.page + 1);
              renderCurrentPage();
              section.scrollIntoView({ behavior: "smooth", block: "start" });
            },
          },
          "Próxima →"
        )
      );
    }
  }

  renderCurrentPage();
  return section;
}

/**
 * Renders the full Concept Sheet ("Ficha do Conceito") with integrated Explorable Graph tab.
 */
export function createConceptView({
  store,
  concept,
  initialTab = "ficha",
  highlightObsIdx = null,
  onBackToSearch,
  onOpenConcept,
  onOpenDefinition,
  onTabChange,
}) {
  let activeTab = initialTab === "grafo" ? "grafo" : "ficha";
  let graphInstance = null;

  const root = el("div", { className: "concept-page" });

  // Copy link feedback button
  const copyBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-secondary btn-sm",
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          copyBtn.textContent = "Link copiado";
          setTimeout(() => {
            copyBtn.textContent = "Copiar link compartilhável";
          }, 2200);
        } catch {
          copyBtn.textContent = "Copie pela barra de endereço";
          setTimeout(() => {
            copyBtn.textContent = "Copiar link compartilhável";
          }, 2500);
        }
      },
    },
    "Copiar link compartilhável"
  );

  // Top breadcrumb & tab switch
  const topBar = el(
    "div",
    { className: "concept-topbar" },
    el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        onClick: onBackToSearch,
      },
      "← Voltar para a busca"
    ),
    copyBtn
  );

  // Concept header card
  const roleBadges = [];
  if (concept.papeis.comoConceito > 0) {
    roleBadges.push(
      el(
        "span",
        { className: "badge badge-conceito" },
        `Observações sobre este conceito: ${formatInt(concept.papeis.comoConceito)} (${formatInt(concept.ocorrenciasComoConceito)} ocorrências)`
      )
    );
  }
  if (concept.papeis.comoAmeaca > 0) {
    roleBadges.push(
      el(
        "span",
        { className: "badge badge-ameaca" },
        `Observações que citam esta ameaça: ${formatInt(concept.papeis.comoAmeaca)}`
      )
    );
  }
  if (concept.papeis.comoSubtipo > 0) {
    roleBadges.push(
      el(
        "span",
        { className: "badge badge-subtipo" },
        `Observações que citam este subtipo: ${formatInt(concept.papeis.comoSubtipo)}`
      )
    );
  }

  const tabFichaBtn = el(
    "button",
    {
      type: "button",
      role: "tab",
      id: "tab-ficha",
      className: `tab-btn ${activeTab === "ficha" ? "is-active" : ""}`,
      "aria-selected": activeTab === "ficha" ? "true" : "false",
      onClick: () => switchTab("ficha"),
    },
    "Ficha do conceito"
  );

  const tabGrafoBtn = el(
    "button",
    {
      type: "button",
      role: "tab",
      id: "tab-grafo",
      className: `tab-btn ${activeTab === "grafo" ? "is-active" : ""}`,
      "aria-selected": activeTab === "grafo" ? "true" : "false",
      onClick: () => switchTab("grafo"),
    },
    "Grafo explorável"
  );

  const roleSummaryText = buildRoleSummarySentence(concept);

  const headerCard = el(
    "header",
    { className: "panel concept-header-card" },
    el("h1", { className: "concept-title" }, concept.rotuloPreferido),
    roleSummaryText
      ? el("p", { className: "concept-role-summary" }, roleSummaryText)
      : null,
    el("div", { className: "badge-row" }, roleBadges),
    createGlossaryDisclosure(),
    el("div", { className: "concept-tabs", role: "tablist", "aria-label": "Modos de visualização do termo" }, tabFichaBtn, tabGrafoBtn)
  );

  const fichaContainer = el("div", {
    className: "concept-ficha-panel",
    role: "tabpanel",
    "aria-labelledby": "tab-ficha",
  });

  const grafoContainer = el("div", {
    className: "concept-grafo-panel",
    role: "tabpanel",
    "aria-labelledby": "tab-grafo",
  });

  // --- Populate Ficha panel ---

  // 1. Registered variants
  const variantsCard = el(
    "section",
    { className: "panel metadata-card", "aria-labelledby": "variantes-heading" },
    el("h2", { id: "variantes-heading", className: "section-heading" }, "Variantes registradas"),
    concept.variantesRegistradas.length > 0
      ? el(
          "ul",
          { className: "variants-chip-list" },
          ...concept.variantesRegistradas.map((v) =>
            el(
              "li",
              { className: "variant-pill" },
              el("span", { className: "variant-text" }, v.texto),
              el(
                "span",
                { className: "variant-obs-count" },
                `(${formatInt(v.observacoes.length)} ${v.observacoes.length === 1 ? "obs." : "obs."})`
              )
            )
          )
        )
      : el(
          "p",
          { className: "section-subtitle" },
          "Este termo aparece no corpus apenas como ameaça de referência ou subtipo de ameaça, sem variantes registradas como rótulo preferido de observação."
        )
  );

  // 2. Observed interpretations (preserving group vs nature distinction without global truth)
  const gruposObs = (concept.interpretacoesObservadas?.grupos || [])
    .map((gIdx) => store.getGrupo(gIdx))
    .filter(Boolean);
  const naturezasObs = (concept.interpretacoesObservadas?.naturezas || [])
    .map((nIdx) => store.getNatureza(nIdx))
    .filter(Boolean);
  const situacoesObs = concept.interpretacoesObservadas?.situacoes || [];

  const hasMultipleInterpretations = gruposObs.length > 1 || naturezasObs.length > 1;

  const interpretationsCard =
    concept.papeis.comoConceito > 0
      ? el(
          "section",
          { className: "panel metadata-card", "aria-labelledby": "interpretacoes-heading" },
          el(
            "h2",
            { id: "interpretacoes-heading", className: "section-heading" },
            "Classificações observadas nas observações deste conceito"
          ),
          hasMultipleInterpretations
            ? el(
                "p",
                { className: "callout callout-info" },
                "Este conceito aparece em mais de uma observação, com combinações distintas de grupo de extração e natureza atribuída. Nenhuma delas é eleita como verdade global: consulte cada observação separadamente abaixo."
              )
            : null,
          el(
            "dl",
            { className: "interpretations-dl" },
            el("dt", null, "Grupos originais de extração"),
            el(
              "dd",
              { className: "badge-row" },
              ...gruposObs.map((g) => el("span", { className: "badge badge-grupo" }, g.rotulo))
            ),
            el("dt", null, "Naturezas atribuídas"),
            el(
              "dd",
              { className: "badge-row" },
              ...naturezasObs.map((n) => el("span", { className: "badge badge-natureza" }, n.rotulo))
            ),
            el("dt", null, "Situações registradas"),
            el(
              "dd",
              { className: "badge-row" },
              ...situacoesObs.map((s) => el("span", { className: situacaoBadgeClass(s) }, s))
            )
          )
        )
      : null;

  // 3. Explicit explanation of occurrences vs documents
  const metricExplainer = el(
    "aside",
    { className: "callout callout-method", "aria-label": "Explicação sobre ocorrências e documentos" },
    el("strong", null, "Diferença entre ocorrências e documentos: "),
    "cada observação agregada traz contagens próprias. ",
    el("strong", null, "Ocorrências"),
    " indicam quantas vezes o termo ou suas variantes foram registrados nessa observação; ",
    el("strong", null, "parágrafos"),
    " contam os parágrafos distintos; e ",
    el("strong", null, "documentos"),
    " indicam os artigos distintos do corpus IJDRR apenas dentro daquela observação. Os números de documentos não são somados entre observações diferentes porque a exportação não contém identificadores de artigos para deduplicação."
  );

  function openObservationInGraph(obsIdx) {
    switchTab("grafo", { focusObsIdx: obsIdx });
  }

  function openSectionInGraph(scope) {
    switchTab("grafo", { scope });
  }

  // 4. Primary lists:
  //    (A) "Observações sobre este conceito"
  //    (B) "Observações que citam esta ameaça"
  //    (C) "Observações que citam este subtipo de ameaça" (when present)
  const obsSobreConceitoSection = createObservationListSection({
    id: "obs-sobre-conceito",
    title: "Observações sobre este conceito",
    description:
      "Registros agregados em que este termo é o rótulo preferido (propriedade “tem rótulo preferido”). Grupo original e natureza atribuída são mantidos separadamente em cada registro.",
    obsIndices: concept.observacoesComoConceito,
    store,
    showConceptLink: false,
    enableInlineFilters: concept.observacoesComoConceito.length > 5,
    highlightObsIdx,
    onOpenConcept,
    onInspectInGraph: openObservationInGraph,
    onOpenSectionGraph: () => openSectionInGraph("conceito"),
  });

  const obsCitandoAmeacaSection =
    concept.observacoesComoAmeaca.length > 0 || concept.papeis.comoConceito === 0
      ? createObservationListSection({
          id: "obs-citando-ameaca",
          title: "Observações que citam esta ameaça",
          description:
            "Registros agregados de outros conceitos (ou do próprio termo) que referenciam este termo como ameaça de referência (propriedade “tem ameaça de referência”). Use os filtros abaixo para localizar rapidamente naturezas específicas, como formas de vulnerabilidade.",
          obsIndices: concept.observacoesComoAmeaca,
          store,
          showConceptLink: true,
          enableInlineFilters: true,
          onOpenConcept,
          onInspectInGraph: openObservationInGraph,
          onOpenSectionGraph: () => openSectionInGraph("ameaca"),
        })
      : null;

  const obsCitandoSubtipoSection =
    concept.observacoesComoSubtipo.length > 0
      ? createObservationListSection({
          id: "obs-citando-subtipo",
          title: "Observações que citam este subtipo de ameaça",
          description:
            "Registros agregados em que este termo aparece na propriedade “tem subtipo de ameaça”.",
          obsIndices: concept.observacoesComoSubtipo,
          store,
          showConceptLink: true,
          enableInlineFilters: true,
          onOpenConcept,
          onInspectInGraph: openObservationInGraph,
          onOpenSectionGraph: () => openSectionInGraph("subtipo"),
        })
      : null;

  // 5. Cross-ontology navigation association card (non-equivalence, loaded lazily)
  const relatedDefsContainer = el("section", {
    className: "panel metadata-card related-defs-card",
    "aria-labelledby": "definicoes-relacionadas-heading",
    hidden: true,
  });

  if (store.hasDefinitionsOntology()) {
    store
      .getRelatedDefinitionsForMainConcept(concept.idx)
      .then((relatedDefs) => {
        if (!relatedDefs || relatedDefs.length === 0) return;
        relatedDefsContainer.hidden = false;
        clearNode(relatedDefsContainer);
        relatedDefsContainer.append(
          el(
            "h2",
            { id: "definicoes-relacionadas-heading", className: "section-heading" },
            `Definições candidatas com expressão relacionada (${formatInt(relatedDefs.length)})`
          ),
          el(
            "p",
            { className: "section-subtitle" },
            "Associação de navegação entre a ontologia de definições e o vocabulário principal; não representa equivalência ontológica (owl:sameAs)."
          ),
          el(
            "ul",
            { className: "related-defs-list" },
            ...relatedDefs.slice(0, 12).map((d) =>
              el(
                "li",
                { className: "related-def-item" },
                el(
                  "a",
                  {
                    href: `#/definicao/${d.id}`,
                    className: "inline-link",
                    onClick: (ev) => {
                      if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                        ev.preventDefault();
                        if (onOpenDefinition) onOpenDefinition(d.id, { aba: "lista" });
                        else window.location.hash = `#/definicao/${d.id}`;
                      }
                    },
                  },
                  d.textoDefinicao
                ),
                " ",
                el(
                  "span",
                  { className: "badge badge-muted" },
                  `${formatInt(d.ocorrencias)} ocorr. · ${formatInt(d.documentos)} docs`
                )
              )
            )
          )
        );
      })
      .catch(() => {
        // Non-blocking supplementary navigation card
      });
  }

  const technicalIdCard = el(
    "section",
    { className: "panel metadata-card technical-id-card", "aria-labelledby": "identificador-tecnico-heading" },
    el("h2", { id: "identificador-tecnico-heading", className: "technical-id-heading" }, "Identificador técnico"),
    el("p", { className: "technical-id-skos" }, "Termo do vocabulário (skos:Concept)"),
    el(
      "p",
      { className: "concept-iri" },
      el("span", { className: "concept-iri-label" }, "IRI: "),
      el("code", null, concept.iri)
    )
  );

  fichaContainer.append(
    ...[
      variantsCard,
      interpretationsCard,
      relatedDefsContainer,
      metricExplainer,
      obsCitandoAmeacaSection,
      obsSobreConceitoSection,
      obsCitandoSubtipoSection,
      technicalIdCard,
    ].filter(Boolean)
  );

  function ensureGraphMounted({ focusObsIdx = null, scope = null } = {}) {
    if (!graphInstance) {
      graphInstance = createGraphView({
        store,
        concept,
        focusObsIdx,
        initialScope: scope,
        onOpenConcept,
      });
      clearNode(grafoContainer);
      grafoContainer.append(graphInstance.element);
    } else if (focusObsIdx !== null) {
      graphInstance.focusObservation(focusObsIdx);
    } else if (scope) {
      graphInstance.setScope(scope);
    }
  }

  function switchTab(nextTab, opts = {}) {
    activeTab = nextTab;
    tabFichaBtn.classList.toggle("is-active", activeTab === "ficha");
    tabFichaBtn.setAttribute("aria-selected", activeTab === "ficha" ? "true" : "false");
    tabGrafoBtn.classList.toggle("is-active", activeTab === "grafo");
    tabGrafoBtn.setAttribute("aria-selected", activeTab === "grafo" ? "true" : "false");

    fichaContainer.hidden = activeTab !== "ficha";
    grafoContainer.hidden = activeTab !== "grafo";

    if (activeTab === "grafo") {
      ensureGraphMounted(opts);
    }
    if (onTabChange) {
      onTabChange(activeTab);
    }
  }

  root.append(topBar, headerCard, fichaContainer, grafoContainer);

  // Initialize visibility
  fichaContainer.hidden = activeTab !== "ficha";
  grafoContainer.hidden = activeTab !== "grafo";
  if (activeTab === "grafo") {
    ensureGraphMounted();
  }

  return {
    element: root,
    setTab(nextTab) {
      if (nextTab === "ficha" || nextTab === "grafo") {
        switchTab(nextTab);
      }
    },
  };
}
