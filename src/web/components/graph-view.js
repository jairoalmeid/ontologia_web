import { clearNode, el, formatInt, situacaoBadgeClass } from "../utils.js";
import { createEvidenceListContainer } from "./evidence-panel.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const INITIAL_OBS_PER_ROLE = 4;
const LOAD_MORE_STEP = 6;
const EXPAND_HOP_LIMIT = 4;

function svgEl(tag, attrs = null, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      node.setAttribute(k, String(v));
    }
  }
  for (const ch of children) {
    if (ch === null || ch === undefined) continue;
    if (ch instanceof Node) node.appendChild(ch);
    else node.appendChild(document.createTextNode(String(ch)));
  }
  return node;
}

/**
 * Wraps long Portuguese academic labels cleanly into up to `maxLines` SVG lines.
 */
function wrapLabel(text, maxChars = 28, maxLines = 2) {
  const clean = String(text || "").trim();
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  // If truncated, add ellipsis on last line
  const joined = lines.join(" ");
  if (joined.length < clean.length && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (!last.endsWith("…")) {
      lines[maxLines - 1] =
        last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
    }
  }
  return lines;
}

const EDGE_META = {
  conceito: {
    label: "tem rótulo preferido",
    iri: "urn:sld:ijdrr:gt050:conceito",
    stroke: "#1d4ed8",
  },
  ameaca: {
    label: "tem ameaça de referência",
    iri: "urn:sld:ijdrr:gt050:ameaca",
    stroke: "#b45309",
  },
  subtipo: {
    label: "tem subtipo de ameaça",
    iri: "urn:sld:ijdrr:gt050:subtipo",
    stroke: "#9a3412",
  },
  natureza: {
    label: "tem natureza atribuída",
    iri: "urn:sld:ijdrr:gt050:natureza",
    stroke: "#0f766e",
  },
  grupo: {
    label: "pertence ao grupo",
    iri: "urn:sld:ijdrr:gt050:grupo",
    stroke: "#6d28d9",
  },
};

/**
 * Builds the Explorable Neighborhood Graph + Equivalent Accessible List View
 * for a focal concept (optionally focused on a specific observation).
 */
export function createGraphView({
  store,
  concept,
  focusObsIdx = null,
  initialScope = null,
  onOpenConcept,
}) {
  const isNarrowScreen = typeof window !== "undefined" && window.innerWidth < 680;

  const hasConceito = concept.observacoesComoConceito.length > 0;
  const hasAmeaca = concept.observacoesComoAmeaca.length > 0;
  const hasSubtipo = concept.observacoesComoSubtipo.length > 0;
  const activeRoleCount = [hasConceito, hasAmeaca, hasSubtipo].filter(Boolean).length;

  function getDefaultScope() {
    if (activeRoleCount > 1) return "todas";
    if (hasConceito) return "conceito";
    if (hasAmeaca) return "ameaca";
    if (hasSubtipo) return "subtipo";
    return "conceito";
  }

  const state = {
    mode: isNarrowScreen ? "lista" : "grafo", // "grafo" | "lista"
    scope: focusObsIdx !== null ? "foco" : initialScope || getDefaultScope(),
    limitConceito: INITIAL_OBS_PER_ROLE,
    limitAmeaca: INITIAL_OBS_PER_ROLE,
    limitSubtipo: INITIAL_OBS_PER_ROLE,
    extraObsIndices: new Set(focusObsIdx !== null ? [focusObsIdx] : []),
    expandedTermIndices: new Set([concept.idx]),
    selectedNodeKey: focusObsIdx !== null ? `obs:${focusObsIdx}` : `term:${concept.idx}`,
    zoom: 1,
    loading: false,
  };

  let currentGraph = { nodes: new Map(), edges: [] };

  const root = el("section", {
    className: "graph-section panel",
    "aria-labelledby": "grafo-titulo",
  });

  const controlsBar = el("div", { className: "graph-toolbar" });
  const legendBar = el("div", { className: "graph-legend", "aria-label": "Legenda do grafo" });
  const viewportWrap = el("div", { className: "graph-viewport-wrap" });
  const inspectorBox = el("div", {
    className: "graph-inspector",
    "aria-live": "polite",
  });
  const moreBar = el("div", { className: "graph-more-bar" });

  root.append(
    el(
      "div",
      { className: "graph-header" },
      el("div", null,
        el("h2", { id: "grafo-titulo", className: "section-heading" }, "Grafo explorável da vizinhança"),
        el(
          "p",
          { className: "section-subtitle" },
          "Exibe apenas a vizinhança imediata do item selecionado, preservando o papel das observações e a identidade única de cada termo."
        )
      )
    ),
    controlsBar,
    legendBar,
    viewportWrap,
    moreBar,
    inspectorBox
  );

  function renderLegend() {
    clearNode(legendBar);
    const items = [
      ["legend-dot legend-conceito", "Conceito (Termo)"],
      ["legend-dot legend-ameaca", "Ameaça de referência (Termo)"],
      ["legend-dot legend-subtipo", "Subtipo de ameaça (Termo)"],
      ["legend-dot legend-obs", "Observação agregada"],
      ["legend-dot legend-natureza", "Natureza atribuída"],
      ["legend-dot legend-grupo", "Grupo original"],
    ];
    for (const [cls, label] of items) {
      legendBar.append(
        el("span", { className: "legend-item" }, el("span", { className: cls, "aria-hidden": "true" }), label)
      );
    }
  }

  function renderControls() {
    clearNode(controlsBar);

    const viewSwitch = el(
      "div",
      { className: "segmented-control", role: "group", "aria-label": "Modo de visualização da vizinhança" },
      el(
        "button",
        {
          type: "button",
          className: `seg-btn ${state.mode === "grafo" ? "is-active" : ""}`,
          "aria-pressed": state.mode === "grafo" ? "true" : "false",
          onClick: () => {
            state.mode = "grafo";
            renderControls();
            renderViewport();
          },
        },
        "Visualização em grafo"
      ),
      el(
        "button",
        {
          type: "button",
          className: `seg-btn ${state.mode === "lista" ? "is-active" : ""}`,
          "aria-pressed": state.mode === "lista" ? "true" : "false",
          onClick: () => {
            state.mode = "lista";
            renderControls();
            renderViewport();
          },
        },
        "Ler como lista"
      )
    );

    const scopeOptions = [];
    if (activeRoleCount > 1) {
      scopeOptions.push(["todas", "Todas as relações (conceito + ameaça + subtipo)"]);
    }
    if (hasConceito) {
      scopeOptions.push([
        "conceito",
        `Observações sobre este conceito (${formatInt(concept.observacoesComoConceito.length)})`,
      ]);
    }
    if (hasAmeaca) {
      scopeOptions.push([
        "ameaca",
        `Observações que citam esta ameaça (${formatInt(concept.observacoesComoAmeaca.length)})`,
      ]);
    }
    if (hasSubtipo) {
      scopeOptions.push([
        "subtipo",
        `Observações que citam este subtipo de ameaça (${formatInt(concept.observacoesComoSubtipo.length)})`,
      ]);
    }

    let scopeBar = null;
    if (scopeOptions.length > 1) {
      scopeBar = el(
        "div",
        { className: "graph-scope-bar", role: "group", "aria-label": "Filtrar relações exibidas no grafo" },
        ...scopeOptions.map(([val, lbl]) =>
          el(
            "button",
            {
              type: "button",
              className: `scope-pill-btn ${state.scope === val ? "is-active" : ""}`,
              "aria-pressed": state.scope === val ? "true" : "false",
              onClick: () => {
                state.scope = val;
                state.extraObsIndices = new Set();
                rebuildGraph();
              },
            },
            lbl
          )
        )
      );
    }

    const zoomGroup =
      state.mode === "grafo"
        ? el(
            "div",
            { className: "zoom-controls", role: "group", "aria-label": "Controles de ampliação" },
            el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-sm",
                "aria-label": "Reduzir zoom",
                onClick: () => {
                  state.zoom = Math.max(0.65, Number((state.zoom - 0.15).toFixed(2)));
                  renderViewport();
                },
              },
              "−"
            ),
            el("span", { className: "zoom-readout" }, `${Math.round(state.zoom * 100)}%`),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-sm",
                "aria-label": "Ampliar zoom",
                onClick: () => {
                  state.zoom = Math.min(1.6, Number((state.zoom + 0.15).toFixed(2)));
                  renderViewport();
                },
              },
              "+"
            ),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-secondary btn-sm",
                onClick: () => {
                  state.zoom = 1;
                  renderViewport();
                },
              },
              "100%"
            )
          )
        : null;

    const resetBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        onClick: () => {
          state.limitConceito = INITIAL_OBS_PER_ROLE;
          state.limitAmeaca = INITIAL_OBS_PER_ROLE;
          state.limitSubtipo = INITIAL_OBS_PER_ROLE;
          state.extraObsIndices = new Set();
          state.expandedTermIndices = new Set([concept.idx]);
          state.selectedNodeKey = `term:${concept.idx}`;
          state.zoom = 1;
          state.scope = getDefaultScope();
          rebuildGraph();
        },
      },
      "Voltar à vizinhança inicial"
    );

    controlsBar.append(...[viewSwitch, zoomGroup, resetBtn, scopeBar].filter(Boolean));
  }

  function addUpToLimit(targetSet, sourceList, limit) {
    let added = 0;
    for (let i = 0; i < sourceList.length && added < limit; i++) {
      const idx = sourceList[i];
      if (!targetSet.has(idx)) {
        targetSet.add(idx);
        added++;
      }
    }
  }

  function getSelectedObsIndices() {
    const obsSet = new Set(state.extraObsIndices);
    if (state.scope === "conceito") {
      addUpToLimit(obsSet, concept.observacoesComoConceito, state.limitConceito);
    } else if (state.scope === "ameaca") {
      addUpToLimit(obsSet, concept.observacoesComoAmeaca, state.limitAmeaca);
    } else if (state.scope === "subtipo") {
      addUpToLimit(obsSet, concept.observacoesComoSubtipo, state.limitSubtipo);
    } else if (state.scope === "todas") {
      addUpToLimit(obsSet, concept.observacoesComoConceito, state.limitConceito);
      addUpToLimit(obsSet, concept.observacoesComoAmeaca, state.limitAmeaca);
      addUpToLimit(obsSet, concept.observacoesComoSubtipo, state.limitSubtipo);
    }
    return [...obsSet];
  }

  /**
   * Builds a deduplicated graph keyed strictly by canonical resource identity:
   * - Termo: `term:<idx>` (same identity whether acting as conceito, ameaca, or subtipo!)
   * - Observacao: `obs:<idx>`
   * - Natureza: `natureza:<idx>`
   * - Grupo: `grupo:<idx>`
   */
  async function rebuildGraph() {
    state.loading = true;
    clearNode(viewportWrap);
    viewportWrap.append(el("p", { className: "loading-inline" }, "Carregando vizinhança…"));

    const obsIndices = getSelectedObsIndices();
    const observations = await store.getObservationsByIndices(obsIndices);

    const nodes = new Map();
    const edges = [];

    const ensureTermNode = (termIdx, role) => {
      const key = `term:${termIdx}`;
      let node = nodes.get(key);
      if (!node) {
        const summary = store.getConceptSummaryByIdx(termIdx);
        node = {
          key,
          kind: "termo",
          idx: termIdx,
          id: summary?.id ?? null,
          label: summary?.rotulo ?? `Termo #${termIdx}`,
          isFocal: termIdx === concept.idx,
          roles: { conceito: false, ameaca: false, subtipo: false },
          summary,
        };
        nodes.set(key, node);
      }
      if (role) node.roles[role] = true;
      return node;
    };

    const ensureGrupoNode = (grupoIdx) => {
      const key = `grupo:${grupoIdx}`;
      let node = nodes.get(key);
      if (!node) {
        const g = store.getGrupo(grupoIdx);
        node = {
          key,
          kind: "grupo",
          idx: grupoIdx,
          id: g?.id ?? null,
          iri: g?.iri ?? null,
          label: g?.rotulo ?? `Grupo #${grupoIdx}`,
          data: g,
        };
        nodes.set(key, node);
      }
      return node;
    };

    const ensureNaturezaNode = (natIdx) => {
      const key = `natureza:${natIdx}`;
      let node = nodes.get(key);
      if (!node) {
        const n = store.getNatureza(natIdx);
        node = {
          key,
          kind: "natureza",
          idx: natIdx,
          id: n?.id ?? null,
          iri: n?.iri ?? null,
          label: n?.rotulo ?? `Natureza #${natIdx}`,
          data: n,
        };
        nodes.set(key, node);
      }
      return node;
    };

    // Always include focal concept
    ensureTermNode(concept.idx, null);

    for (const obs of observations) {
      const obsKey = `obs:${obs.idx}`;
      const conceitoLabel =
        obs.conceitoIdx !== null ? store.getConceptSummaryByIdx(obs.conceitoIdx)?.rotulo : "";
      nodes.set(obsKey, {
        key: obsKey,
        kind: "observacao",
        idx: obs.idx,
        id: obs.id,
        iri: obs.iri,
        label: `Obs. #${obs.numero ?? obs.idx + 1}: ${conceitoLabel}`,
        sublabel: `${formatInt(obs.ocorrencias)} ocorr. · ${formatInt(obs.documentos)} docs`,
        data: obs,
      });

      if (obs.conceitoIdx !== null) {
        const t = ensureTermNode(obs.conceitoIdx, "conceito");
        edges.push({
          id: `${obsKey}->${t.key}:conceito`,
          source: obsKey,
          target: t.key,
          type: "conceito",
          label: EDGE_META.conceito.label,
        });
      }

      if (obs.ameacaIdx !== null) {
        const t = ensureTermNode(obs.ameacaIdx, "ameaca");
        edges.push({
          id: `${obsKey}->${t.key}:ameaca`,
          source: obsKey,
          target: t.key,
          type: "ameaca",
          label: EDGE_META.ameaca.label,
        });
      }

      if (obs.subtipoIdx !== null) {
        const t = ensureTermNode(obs.subtipoIdx, "subtipo");
        edges.push({
          id: `${obsKey}->${t.key}:subtipo`,
          source: obsKey,
          target: t.key,
          type: "subtipo",
          label: EDGE_META.subtipo.label,
        });
      }

      if (obs.naturezaIdx !== null) {
        const n = ensureNaturezaNode(obs.naturezaIdx);
        edges.push({
          id: `${obsKey}->${n.key}:natureza`,
          source: obsKey,
          target: n.key,
          type: "natureza",
          label: EDGE_META.natureza.label,
        });
      }

      if (obs.grupoIdx !== null) {
        const g = ensureGrupoNode(obs.grupoIdx);
        edges.push({
          id: `${obsKey}->${g.key}:grupo`,
          source: obsKey,
          target: g.key,
          type: "grupo",
          label: EDGE_META.grupo.label,
        });
      }
    }

    currentGraph = { nodes, edges, observations };
    state.loading = false;

    if (!nodes.has(state.selectedNodeKey)) {
      state.selectedNodeKey = `term:${concept.idx}`;
    }

    renderControls();
    renderMoreBar();
    renderViewport();
    renderInspector();
  }

  async function expandTermInGraph(termIdx) {
    const detail = await store.getConceptDetail(termIdx);
    if (!detail) return;
    state.expandedTermIndices.add(termIdx);
    const candidates = [
      ...detail.observacoesComoConceito.slice(0, EXPAND_HOP_LIMIT),
      ...detail.observacoesComoAmeaca.slice(0, EXPAND_HOP_LIMIT),
      ...detail.observacoesComoSubtipo.slice(0, EXPAND_HOP_LIMIT),
    ];
    for (const obsIdx of candidates) {
      state.extraObsIndices.add(obsIdx);
    }
    state.selectedNodeKey = `term:${termIdx}`;
    await rebuildGraph();
  }

  function renderMoreBar() {
    clearNode(moreBar);

    const buttons = [];
    const totalConc = concept.observacoesComoConceito.length;
    const totalAme = concept.observacoesComoAmeaca.length;
    const totalSub = concept.observacoesComoSubtipo.length;

    if ((state.scope === "conceito" || state.scope === "todas") && state.limitConceito < totalConc) {
      const remaining = totalConc - state.limitConceito;
      const step = Math.min(LOAD_MORE_STEP, remaining);
      buttons.push(
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            onClick: () => {
              state.limitConceito += LOAD_MORE_STEP;
              rebuildGraph();
            },
          },
          `Mostrar mais sobre este conceito (+${step} de ${formatInt(remaining)} restantes)`
        )
      );
    }

    if ((state.scope === "ameaca" || state.scope === "todas") && state.limitAmeaca < totalAme) {
      const remaining = totalAme - state.limitAmeaca;
      const step = Math.min(LOAD_MORE_STEP, remaining);
      buttons.push(
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            onClick: () => {
              state.limitAmeaca += LOAD_MORE_STEP;
              rebuildGraph();
            },
          },
          `Mostrar mais citando esta ameaça (+${step} de ${formatInt(remaining)} restantes)`
        )
      );
    }

    if ((state.scope === "subtipo" || state.scope === "todas") && state.limitSubtipo < totalSub) {
      const remaining = totalSub - state.limitSubtipo;
      const step = Math.min(LOAD_MORE_STEP, remaining);
      buttons.push(
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            onClick: () => {
              state.limitSubtipo += LOAD_MORE_STEP;
              rebuildGraph();
            },
          },
          `Mostrar mais citando este subtipo (+${step} de ${formatInt(remaining)} restantes)`
        )
      );
    }

    const summaryText = el(
      "span",
      { className: "graph-counts-text" },
      `Exibindo ${formatInt(currentGraph.observations?.length ?? 0)} observações, ${formatInt(currentGraph.nodes.size)} nós e ${formatInt(currentGraph.edges.length)} relações.`
    );

    moreBar.append(summaryText, ...buttons);
  }

  /**
   * Computes a clean 3-column deterministic layout so long Portuguese academic names
   * and relation labels never overlap.
   */
  function computeSvgLayout() {
    const leftNodes = [];
    const centerNodes = [];
    const rightAmeacas = [];
    const rightNaturezas = [];
    const rightGrupos = [];

    for (const node of currentGraph.nodes.values()) {
      if (node.kind === "observacao") {
        centerNodes.push(node);
      } else if (node.kind === "termo") {
        // Focal concept or any term acting as conceito goes to left column;
        // Terms acting ONLY as ameaca/subtipo in the visible graph go to right column.
        if (node.isFocal || node.roles.conceito) {
          leftNodes.push(node);
        } else {
          rightAmeacas.push(node);
        }
      } else if (node.kind === "natureza") {
        rightNaturezas.push(node);
      } else if (node.kind === "grupo") {
        rightGrupos.push(node);
      }
    }

    leftNodes.sort((a, b) => (b.isFocal ? 1 : 0) - (a.isFocal ? 1 : 0) || a.label.localeCompare(b.label, "pt-BR"));
    centerNodes.sort((a, b) => a.idx - b.idx);
    rightAmeacas.sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    rightNaturezas.sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    rightGrupos.sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

    const rightNodes = [...rightAmeacas, ...rightNaturezas, ...rightGrupos];

    const NODE_W = 244;
    const NODE_H = 58;
    const GAP_Y = 22;
    const TOP_PAD = 42;
    const COL_X = { left: 28, center: 444, right: 860 };
    const TOTAL_W = 1132;

    const colHeight = (count) => Math.max(1, count) * (NODE_H + GAP_Y) + TOP_PAD * 2;
    const totalH = Math.max(360, colHeight(leftNodes.length), colHeight(centerNodes.length), colHeight(rightNodes.length));

    const positions = new Map();

    const placeColumn = (list, x) => {
      const usedH = list.length * NODE_H + Math.max(0, list.length - 1) * GAP_Y;
      const startY = Math.max(TOP_PAD, (totalH - usedH) / 2);
      list.forEach((node, i) => {
        const y = startY + i * (NODE_H + GAP_Y);
        positions.set(node.key, {
          x,
          y,
          w: NODE_W,
          h: NODE_H,
          cx: x + NODE_W / 2,
          cy: y + NODE_H / 2,
          col: x === COL_X.left ? "left" : x === COL_X.center ? "center" : "right",
        });
      });
    };

    placeColumn(leftNodes, COL_X.left);
    placeColumn(centerNodes, COL_X.center);
    placeColumn(rightNodes, COL_X.right);

    return { positions, width: TOTAL_W, height: totalH };
  }

  function renderSvgGraph() {
    const { positions, width, height } = computeSvgLayout();
    const scaledW = Math.round(width * state.zoom);
    const scaledH = Math.round(height * state.zoom);

    const svg = svgEl("svg", {
      class: "ontology-svg",
      viewBox: `0 0 ${width} ${height}`,
      width: scaledW,
      height: scaledH,
      role: "img",
      "aria-label": `Grafo da vizinhança de ${concept.rotuloPreferido}`,
    });

    // Arrowhead markers for each relation type
    const defs = svgEl("defs");
    for (const [type, meta] of Object.entries(EDGE_META)) {
      const marker = svgEl(
        "marker",
        {
          id: `arrow-${type}`,
          viewBox: "0 0 10 10",
          refX: "8.5",
          refY: "5",
          markerWidth: "7",
          markerHeight: "7",
          orient: "auto-start-reverse",
        },
        svgEl("path", { d: "M 0 1.5 L 9 5 L 0 8.5 z", fill: meta.stroke })
      );
      defs.appendChild(marker);
    }
    svg.appendChild(defs);

    // Subtle column headers
    svg.appendChild(
      svgEl("text", { x: 150, y: 22, class: "svg-col-header", "text-anchor": "middle" }, "CONCEITOS (TERMOS)")
    );
    svg.appendChild(
      svgEl("text", { x: 566, y: 22, class: "svg-col-header", "text-anchor": "middle" }, "OBSERVAÇÕES AGREGADAS")
    );
    svg.appendChild(
      svgEl(
        "text",
        { x: 982, y: 22, class: "svg-col-header", "text-anchor": "middle" },
        "AMEAÇAS, NATUREZAS E GRUPOS"
      )
    );

    // Count parallel edges between the same (source, target) pair so we curve them separately
    const pairCounts = new Map();
    const pairSeen = new Map();
    for (const edge of currentGraph.edges) {
      const pairKey = `${edge.source}|${edge.target}`;
      pairCounts.set(pairKey, (pairCounts.get(pairKey) || 0) + 1);
    }

    const edgesLayer = svgEl("g", { class: "svg-edges-layer" });
    const edgeLabelsLayer = svgEl("g", { class: "svg-edge-labels-layer" });

    for (const edge of currentGraph.edges) {
      const srcPos = positions.get(edge.source);
      const tgtPos = positions.get(edge.target);
      if (!srcPos || !tgtPos) continue;

      const meta = EDGE_META[edge.type] || EDGE_META.conceito;
      const pairKey = `${edge.source}|${edge.target}`;
      const totalParallel = pairCounts.get(pairKey) || 1;
      const idxInPair = pairSeen.get(pairKey) || 0;
      pairSeen.set(pairKey, idxInPair + 1);

      const isSelected =
        state.selectedNodeKey === edge.source || state.selectedNodeKey === edge.target;
      const goesLeft = tgtPos.cx < srcPos.cx;

      const startX = goesLeft ? srcPos.x : srcPos.x + srcPos.w;
      const endX = goesLeft ? tgtPos.x + tgtPos.w : tgtPos.x;
      const offsetY =
        totalParallel > 1 ? (idxInPair - (totalParallel - 1) / 2) * 26 : 0;
      const startY = srcPos.cy + offsetY * 0.45;
      const endY = tgtPos.cy + offsetY * 0.45;

      const dx = Math.abs(endX - startX);
      const ctrl1X = goesLeft ? startX - dx * 0.45 : startX + dx * 0.45;
      const ctrl2X = goesLeft ? endX + dx * 0.45 : endX - dx * 0.45;
      const ctrl1Y = startY + offsetY * 1.1;
      const ctrl2Y = endY + offsetY * 1.1;

      const pathD = `M ${startX} ${startY} C ${ctrl1X} ${ctrl1Y}, ${ctrl2X} ${ctrl2Y}, ${endX} ${endY}`;

      edgesLayer.appendChild(
        svgEl("path", {
          d: pathD,
          fill: "none",
          stroke: meta.stroke,
          "stroke-width": isSelected ? "2.2" : "1.3",
          "stroke-opacity": isSelected ? "0.95" : "0.42",
          "marker-end": `url(#arrow-${edge.type})`,
        })
      );

      // Always show edge labels for compact graphs (<= 80 edges) and for selected node edges,
      // staggering label position by relation type so parallel labels stay legible.
      if (isSelected || currentGraph.edges.length <= 80) {
        const tByType = {
          conceito: 0.5,
          ameaca: goesLeft ? 0.5 : 0.36,
          subtipo: 0.44,
          natureza: 0.54,
          grupo: 0.68,
        };
        const t = tByType[edge.type] ?? 0.5;
        const inv = 1 - t;
        const midX =
          inv * inv * inv * startX +
          3 * inv * inv * t * ctrl1X +
          3 * inv * t * t * ctrl2X +
          t * t * t * endX;
        const midY =
          inv * inv * inv * startY +
          3 * inv * inv * t * ctrl1Y +
          3 * inv * t * t * ctrl2Y +
          t * t * t * endY +
          (totalParallel > 1 ? offsetY * 0.35 : 0);

        const textW = Math.max(92, edge.label.length * 5.6 + 12);
        const pillGroup = svgEl(
          "g",
          {
            class: `svg-edge-pill ${isSelected ? "is-highlighted" : ""}`,
            opacity: isSelected ? "1" : "0.82",
          },
          svgEl("rect", {
            x: midX - textW / 2,
            y: midY - 9,
            width: textW,
            height: 18,
            rx: 9,
            fill: "#ffffff",
            stroke: meta.stroke,
            "stroke-width": isSelected ? "1.15" : "0.75",
            "fill-opacity": "0.95",
          }),
          svgEl(
            "text",
            {
              x: midX,
              y: midY + 3.5,
              "text-anchor": "middle",
              fill: meta.stroke,
              class: "svg-edge-label-text",
            },
            edge.label
          )
        );
        edgeLabelsLayer.appendChild(pillGroup);
      }
    }

    svg.appendChild(edgesLayer);
    svg.appendChild(edgeLabelsLayer);

    // Draw nodes
    const nodesLayer = svgEl("g", { class: "svg-nodes-layer" });

    for (const node of currentGraph.nodes.values()) {
      const pos = positions.get(node.key);
      if (!pos) continue;

      const isSelected = state.selectedNodeKey === node.key;
      let nodeStyleClass = "svg-node-conceito";
      let roleTag = "Conceito";

      if (node.kind === "observacao") {
        nodeStyleClass = "svg-node-observacao";
        roleTag = "Observação";
      } else if (node.kind === "natureza") {
        nodeStyleClass = "svg-node-natureza";
        roleTag = "Natureza atribuída";
      } else if (node.kind === "grupo") {
        nodeStyleClass = "svg-node-grupo";
        roleTag = "Grupo original";
      } else if (node.kind === "termo") {
        if (node.roles.ameaca && !node.roles.conceito) {
          nodeStyleClass = "svg-node-ameaca";
          roleTag = "Ameaça de referência";
        } else if (node.roles.ameaca && node.roles.conceito) {
          nodeStyleClass = "svg-node-conceito-ameaca";
          roleTag = "Conceito · Ameaça de ref.";
        } else if (node.roles.subtipo && !node.roles.conceito) {
          nodeStyleClass = "svg-node-ameaca";
          roleTag = "Subtipo de ameaça";
        } else {
          nodeStyleClass = "svg-node-conceito";
          roleTag = node.isFocal ? "Conceito selecionado" : "Conceito";
        }
      }

      const g = svgEl("g", {
        class: `svg-node ${nodeStyleClass} ${isSelected ? "is-selected" : ""}`,
        "data-node-key": node.key,
        "data-node-kind": node.kind,
        transform: `translate(${pos.x}, ${pos.y})`,
        tabindex: "0",
        role: "button",
        "aria-label": `${roleTag}: ${node.label}`,
      });

      const rx =
        node.kind === "observacao" ? 4 : node.kind === "natureza" || node.kind === "grupo" ? 26 : 12;

      g.appendChild(
        svgEl("rect", {
          x: 0,
          y: 0,
          width: pos.w,
          height: pos.h,
          rx,
          class: "svg-node-box",
        })
      );

      // Distinct double-frame accent for terms playing the Ameaça role
      if (node.kind === "termo" && (node.roles.ameaca || node.roles.subtipo)) {
        g.appendChild(
          svgEl("rect", {
            x: 3.5,
            y: 3.5,
            width: pos.w - 7,
            height: pos.h - 7,
            rx: Math.max(2, rx - 2.5),
            fill: "none",
            stroke: "#b45309",
            "stroke-width": "1.2",
            "stroke-dasharray": node.roles.conceito ? "4 2" : "none",
          })
        );
      }

      g.appendChild(
        svgEl("text", { x: 12, y: 15, class: "svg-node-kicker" }, roleTag.toUpperCase())
      );

      const lines = wrapLabel(node.label, 30, 2);
      const textEl = svgEl("text", { x: 12, y: 32, class: "svg-node-label" });
      lines.forEach((line, idx) => {
        textEl.appendChild(svgEl("tspan", { x: 12, dy: idx === 0 ? 0 : 14 }, line));
      });
      g.appendChild(textEl);

      const activate = () => {
        state.selectedNodeKey = node.key;
        renderViewport();
        renderInspector();
      };

      g.addEventListener("click", activate);
      g.addEventListener("dblclick", () => {
        if (node.kind === "termo" && node.id) {
          onOpenConcept(node.id, { aba: "ficha" });
        }
      });
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          activate();
        }
      });

      nodesLayer.appendChild(g);
    }

    svg.appendChild(nodesLayer);

    const scrollWrap = el("div", { className: "svg-scroll-container" }, svg);
    viewportWrap.append(scrollWrap);
  }

  /**
   * Accessible list view equivalent to the graph (ideal for mobile and keyboard navigation).
   */
  function renderAccessibleList() {
    const obsList = currentGraph.observations || [];
    if (obsList.length === 0) {
      viewportWrap.append(
        el("p", { className: "empty-state-text" }, "Nenhuma observação visível nesta vizinhança.")
      );
      return;
    }

    const listEl = el("ul", {
      className: "graph-list-view",
      "aria-label": "Leitura em lista das relações do grafo",
    });

    for (const obs of obsList) {
      const conceitoSummary =
        obs.conceitoIdx !== null ? store.getConceptSummaryByIdx(obs.conceitoIdx) : null;
      const ameacaSummary =
        obs.ameacaIdx !== null ? store.getConceptSummaryByIdx(obs.ameacaIdx) : null;
      const subtipoSummary =
        obs.subtipoIdx !== null ? store.getConceptSummaryByIdx(obs.subtipoIdx) : null;
      const grupo = store.getGrupo(obs.grupoIdx);
      const natureza = store.getNatureza(obs.naturezaIdx);

      const renderTermLink = (summary, badgeText) => {
        if (!summary) return el("span", null, "—");
        return el(
          "span",
          { className: "graph-list-term" },
          el(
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
          ),
          " ",
          el("span", { className: "badge badge-muted" }, badgeText),
          !state.expandedTermIndices.has(summary.idx)
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn-link-inline",
                  onClick: () => expandTermInGraph(summary.idx),
                },
                "Expandir vizinhança"
              )
            : null
        );
      };

      const triples = el(
        "dl",
        { className: "graph-triples-dl" },
        el("dt", { className: "edge-tag edge-conceito" }, EDGE_META.conceito.label),
        el("dd", null, renderTermLink(conceitoSummary, "Termo")),
        ameacaSummary
          ? [
              el("dt", { className: "edge-tag edge-ameaca" }, EDGE_META.ameaca.label),
              el("dd", null, renderTermLink(ameacaSummary, "Termo · Ameaça de ref.")),
            ]
          : null,
        subtipoSummary
          ? [
              el("dt", { className: "edge-tag edge-subtipo" }, EDGE_META.subtipo.label),
              el("dd", null, renderTermLink(subtipoSummary, "Termo · Subtipo")),
            ]
          : null,
        natureza
          ? [
              el("dt", { className: "edge-tag edge-natureza" }, EDGE_META.natureza.label),
              el("dd", null, el("span", { className: "badge badge-natureza" }, natureza.rotulo)),
            ]
          : null,
        grupo
          ? [
              el("dt", { className: "edge-tag edge-grupo" }, EDGE_META.grupo.label),
              el("dd", null, el("span", { className: "badge badge-grupo" }, grupo.rotulo)),
            ]
          : null
      );

      listEl.append(
        el(
          "li",
          { className: "graph-list-item" },
          el(
            "div",
            { className: "graph-list-item-header" },
            el("strong", null, `Observação #${obs.numero ?? obs.idx + 1}`),
            el(
              "span",
              { className: "graph-list-counts" },
              `${formatInt(obs.ocorrencias)} ocorrências · ${formatInt(obs.paragrafos)} parágrafos · ${formatInt(obs.documentos)} documentos`
            ),
            el("span", { className: situacaoBadgeClass(obs.situacao) }, obs.situacao || "Não informada")
          ),
          triples
        )
      );
    }

    viewportWrap.append(listEl);
  }

  function renderViewport() {
    clearNode(viewportWrap);
    if (state.loading) {
      viewportWrap.append(el("p", { className: "loading-inline" }, "Carregando vizinhança…"));
      return;
    }
    if (state.mode === "grafo") {
      renderSvgGraph();
    } else {
      renderAccessibleList();
    }
  }

  function renderInspector() {
    clearNode(inspectorBox);
    const node = currentGraph.nodes.get(state.selectedNodeKey);
    if (!node) return;

    if (node.kind === "termo") {
      const s = node.summary;
      const roleLabels = [];
      if (node.roles.conceito) roleLabels.push("Rótulo preferido (Conceito)");
      if (node.roles.ameaca) roleLabels.push("Ameaça de referência");
      if (node.roles.subtipo) roleLabels.push("Subtipo de ameaça");
      if (roleLabels.length === 0) roleLabels.push("Termo do vocabulário");

      inspectorBox.append(
        el(
          "div",
          { className: "inspector-content" },
          el(
            "div",
            { className: "inspector-meta" },
            el("span", { className: "inspector-kicker" }, `Termo selecionado · ${roleLabels.join(" + ")}`),
            el("h3", { className: "inspector-title" }, node.label),
            s
              ? el(
                  "p",
                  { className: "inspector-stats" },
                  `${formatInt(s.comoConceito)} observações como conceito (${formatInt(s.ocorrenciasComoConceito)} ocorrências) · ` +
                    `${formatInt(s.comoAmeaca)} observações como ameaça de referência · ` +
                    `${formatInt(s.comoSubtipo)} como subtipo`
                )
              : null
          ),
          el(
            "div",
            { className: "inspector-actions" },
            node.id && node.idx !== concept.idx
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary btn-sm",
                    onClick: () => onOpenConcept(node.id, { aba: "ficha" }),
                  },
                  "Abrir ficha deste conceito"
                )
              : null,
            node.id && !state.expandedTermIndices.has(node.idx)
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-secondary btn-sm",
                    onClick: () => expandTermInGraph(node.idx),
                  },
                  "Expandir vizinhança no grafo"
                )
              : null
          )
        )
      );
      return;
    }

    if (node.kind === "observacao") {
      const o = node.data;
      const conceitoS = o.conceitoIdx !== null ? store.getConceptSummaryByIdx(o.conceitoIdx) : null;
      const ameacaS = o.ameacaIdx !== null ? store.getConceptSummaryByIdx(o.ameacaIdx) : null;
      const subtipoS = o.subtipoIdx !== null ? store.getConceptSummaryByIdx(o.subtipoIdx) : null;
      const grupo = store.getGrupo(o.grupoIdx);
      const natureza = store.getNatureza(o.naturezaIdx);

      const evWrap =
        (o.evidenciasCount ?? 0) > 0
          ? (() => {
              const evPanel = createEvidenceListContainer({
                store,
                obsIdx: o.idx,
                initialLimit: 10,
              });
              evPanel.load();
              return el(
                "div",
                { className: "inspector-evidences" },
                el(
                  "h4",
                  { className: "inspector-evidences-heading" },
                  `Trechos e documentos de origem (${formatInt(o.evidenciasCount)})`
                ),
                evPanel.element
              );
            })()
          : null;

      inspectorBox.append(
        el(
          "div",
          { className: "inspector-content" },
          el(
            "div",
            { className: "inspector-meta" },
            el(
              "span",
              { className: "inspector-kicker" },
              `Observação #${formatInt(o.numero ?? o.idx + 1)} · ${o.iri}`
            ),
            el("h3", { className: "inspector-title" }, o.rotulo || `Observação #${formatInt(o.numero ?? o.idx + 1)}`),
            el(
              "p",
              { className: "inspector-stats" },
              `Grupo: ${grupo?.rotulo ?? "—"} · Natureza: ${natureza?.rotulo ?? "—"} · ` +
                `Ameaça: ${ameacaS?.rotulo ?? "—"} · Subtipo: ${subtipoS?.rotulo ?? "—"}`
            ),
            el(
              "p",
              { className: "inspector-stats" },
              `Ocorrências: ${formatInt(o.ocorrencias)} · Parágrafos: ${formatInt(o.paragrafos)} · ` +
                `Documentos: ${formatInt(o.documentos)} · Situação: ${o.situacao ?? "—"}`
            ),
            o.variantes?.length
              ? el("p", { className: "inspector-stats" }, `Variantes nesta observação: ${o.variantes.join(" / ")}`)
              : null
          ),
          el(
            "div",
            { className: "inspector-actions" },
            conceitoS && conceitoS.idx !== concept.idx
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary btn-sm",
                    onClick: () => onOpenConcept(conceitoS.id, { aba: "ficha" }),
                  },
                  `Abrir ficha: ${conceitoS.rotulo}`
                )
              : null,
            ameacaS && ameacaS.idx !== concept.idx
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-secondary btn-sm",
                    onClick: () => onOpenConcept(ameacaS.id, { aba: "ficha" }),
                  },
                  `Abrir ameaça: ${ameacaS.rotulo}`
                )
              : null
          )
        ),
        evWrap
      );
      return;
    }

    // Grupo or Natureza node
    inspectorBox.append(
      el(
        "div",
        { className: "inspector-content" },
        el(
          "div",
          { className: "inspector-meta" },
          el(
            "span",
            { className: "inspector-kicker" },
            `${node.kind === "grupo" ? "Grupo de extração" : "Natureza atribuída"} · ${node.iri || ""}`
          ),
          el("h3", { className: "inspector-title" }, node.label),
          node.data
            ? el(
                "p",
                { className: "inspector-stats" },
                `Atribuído em ${formatInt(node.data.totalObservacoes)} observações do corpus.`
              )
            : null
        )
      )
    );
  }

  renderLegend();
  renderControls();
  rebuildGraph();

  return {
    element: root,
    focusObservation(obsIdx) {
      state.extraObsIndices.add(obsIdx);
      state.selectedNodeKey = `obs:${obsIdx}`;
      rebuildGraph();
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setScope(nextScope) {
      if (!nextScope) return;
      state.scope = nextScope;
      state.extraObsIndices = new Set();
      state.selectedNodeKey = `term:${concept.idx}`;
      rebuildGraph();
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    },
  };
}
