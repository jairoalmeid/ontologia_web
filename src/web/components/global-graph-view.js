import { clearNode, el, formatInt, normalizeForSearch } from "../utils.js";

const SVG_NS = "http://www.w3.org/2000/svg";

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

function truncateLabel(text, maxChars = 28) {
  const s = String(text || "").trim();
  return s.length <= maxChars ? s : `${s.slice(0, maxChars - 1)}…`;
}

/**
 * Renders the Global Ontology Graph ("Grafo geral") with three synchronized modes:
 *  1. Panorama estrutural (SVG): All 3 Grupos x All 15 Naturezas x Top N Ameaças de referência
 *  2. Rede conectada (Canvas): High-performance zoomable/pannable galaxy with Grupos + Naturezas + Ameaças + Top Conceitos
 *  3. Lista estruturada (acessível): Full keyboard/mobile equivalent
 */
export function createGlobalGraphView({
  store,
  globalData,
  onOpenConcept,
  onOpenFilteredSearch,
}) {
  const isNarrow = typeof window !== "undefined" && window.innerWidth < 680;

  const state = {
    mode: isNarrow ? "lista" : "panorama", // "panorama" | "rede" | "lista"
    topAmeacasLimit: 20, // for SVG panorama: 15 | 20 | 35 | 60
    networkConceptsLimit: 300, // for Canvas network: 100 | 300 | 600 | 1500
    networkAmeacasLimit: 80, // 40 | 80 | 200 | all (547)
    selectedKey: null, // "grupo:<idx>" | "natureza:<idx>" | "termo:<idx>"
    searchQuery: "",
    svgZoom: 1,
    canvasScale: 1,
    canvasOffsetX: 0,
    canvasOffsetY: 0,
  };

  // Pre-index aggregated connections for instant interactive highlighting
  const grupos = store.vocabulario.grupos;
  const naturezas = store.vocabulario.naturezas;
  const ameacasAll = store.ameacasResumo;

  const gnByGrupo = new Map();
  const gnByNat = new Map();
  for (const [gIdx, nIdx, obs, ocorr] of globalData.grupoNatureza) {
    if (!gnByGrupo.has(gIdx)) gnByGrupo.set(gIdx, []);
    gnByGrupo.get(gIdx).push({ nIdx, obs, ocorr });
    if (!gnByNat.has(nIdx)) gnByNat.set(nIdx, []);
    gnByNat.get(nIdx).push({ gIdx, obs, ocorr });
  }

  const naByNat = new Map();
  const naByAmeaca = new Map();
  for (const [nIdx, aIdx, obs, ocorr] of globalData.naturezaAmeaca) {
    if (!naByNat.has(nIdx)) naByNat.set(nIdx, []);
    naByNat.get(nIdx).push({ aIdx, obs, ocorr });
    if (!naByAmeaca.has(aIdx)) naByAmeaca.set(aIdx, []);
    naByAmeaca.get(aIdx).push({ nIdx, obs, ocorr });
  }

  const gaByAmeaca = new Map();
  for (const [gIdx, aIdx, obs, ocorr] of globalData.grupoAmeaca) {
    if (!gaByAmeaca.has(aIdx)) gaByAmeaca.set(aIdx, []);
    gaByAmeaca.get(aIdx).push({ gIdx, obs, ocorr });
  }

  const root = el("section", {
    className: "global-graph-page",
    "aria-labelledby": "grafo-geral-titulo",
  });

  const controlsPanel = el("div", { className: "panel global-graph-controls" });
  const legendBar = el("div", { className: "graph-legend", "aria-label": "Legenda do grafo geral" });
  const stagePanel = el("div", { className: "panel global-graph-stage" });
  const viewportBox = el("div", { className: "global-graph-viewport" });
  const inspectorBox = el("div", {
    className: "graph-inspector",
    "aria-live": "polite",
  });

  const headerCard = el(
    "header",
    { className: "panel global-graph-header" },
    el("p", { className: "concept-kicker" }, "Visão panorâmica da ontologia"),
    el("h1", { id: "grafo-geral-titulo", className: "concept-title" }, "Grafo geral das conexões"),
    el(
      "p",
      { className: "section-subtitle" },
      `Mapa agregado das ${formatInt(globalData.totais.observacoes)} observações do corpus conectando ` +
        `${formatInt(globalData.totais.grupos)} grupos originais, ` +
        `${formatInt(globalData.totais.naturezas)} naturezas atribuídas, ` +
        `${formatInt(globalData.totais.ameacasReferenciadas)} ameaças de referência e os principais conceitos.`
    ),
    el(
      "p",
      { className: "callout callout-method" },
      el("strong", null, "Leitura metodológica: "),
      "cada ligação indica observações que compartilham grupo de extração, natureza atribuída e/ou ameaça de referência. Não são criadas arestas causais diretas entre conceitos nem somas de documentos entre observações. Clique em qualquer nó para destacar tudo o que está conectado a ele."
    )
  );

  stagePanel.append(legendBar, viewportBox, inspectorBox);
  root.append(headerCard, controlsPanel, stagePanel);

  function renderLegend() {
    clearNode(legendBar);
    const entries = [
      ["legend-dot legend-grupo", `Grupo original (${formatInt(grupos.length)})`],
      ["legend-dot legend-natureza", `Natureza atribuída (${formatInt(naturezas.length)})`],
      ["legend-dot legend-ameaca", `Ameaça de referência (${formatInt(ameacasAll.length)})`],
    ];
    if (state.mode === "rede") {
      entries.push(["legend-dot legend-conceito", `Conceitos conectados (até ${formatInt(globalData.totais.conceitosNaRede)})`]);
    }
    for (const [cls, text] of entries) {
      legendBar.append(
        el("span", { className: "legend-item" }, el("span", { className: cls, "aria-hidden": "true" }), text)
      );
    }
  }

  function renderControls() {
    clearNode(controlsPanel);

    const modeSwitch = el(
      "div",
      { className: "segmented-control", role: "group", "aria-label": "Modo do grafo geral" },
      el(
        "button",
        {
          type: "button",
          className: `seg-btn ${state.mode === "panorama" ? "is-active" : ""}`,
          "aria-pressed": state.mode === "panorama" ? "true" : "false",
          onClick: () => {
            state.mode = "panorama";
            renderAll();
          },
        },
        "Panorama em colunas"
      ),
      el(
        "button",
        {
          type: "button",
          className: `seg-btn ${state.mode === "rede" ? "is-active" : ""}`,
          "aria-pressed": state.mode === "rede" ? "true" : "false",
          onClick: () => {
            state.mode = "rede";
            renderAll();
          },
        },
        "Rede livre"
      ),
      el(
        "button",
        {
          type: "button",
          className: `seg-btn ${state.mode === "lista" ? "is-active" : ""}`,
          "aria-pressed": state.mode === "lista" ? "true" : "false",
          onClick: () => {
            state.mode = "lista";
            renderAll();
          },
        },
        "Ler como lista"
      )
    );

    const extraControls = [];

    if (state.mode === "panorama") {
      extraControls.push(
        el(
          "label",
          { className: "inline-control-label" },
          "Ameaças exibidas: ",
          el(
            "select",
            {
              className: "filter-select filter-select-sm",
              value: String(state.topAmeacasLimit),
              onChange: (ev) => {
                state.topAmeacasLimit = Number(ev.target.value);
                renderViewport();
                renderInspector();
              },
            },
            el("option", { value: "15" }, "Top 15 ameaças (83,7% das citações)"),
            el("option", { value: "20" }, "Top 20 ameaças (85,5% das citações)"),
            el("option", { value: "35" }, "Top 35 ameaças"),
            el("option", { value: "60" }, "Top 60 ameaças")
          )
        ),
        el(
          "div",
          { className: "zoom-controls", role: "group", "aria-label": "Zoom do panorama em colunas" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => {
                state.svgZoom = Math.max(0.65, Number((state.svgZoom - 0.15).toFixed(2)));
                renderViewport();
              },
            },
            "−"
          ),
          el("span", { className: "zoom-readout" }, `${Math.round(state.svgZoom * 100)}%`),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => {
                state.svgZoom = Math.min(1.6, Number((state.svgZoom + 0.15).toFixed(2)));
                renderViewport();
              },
            },
            "+"
          )
        )
      );
    }

    if (state.mode === "rede") {
      const findInput = el("input", {
        type: "search",
        className: "filter-select filter-select-sm global-node-search",
        placeholder: "Localizar e destacar nó (ex.: terremoto, pobreza)…",
        value: state.searchQuery,
        "aria-label": "Localizar e destacar nó na rede",
      });
      findInput.addEventListener("input", () => {
        state.searchQuery = findInput.value;
        const norm = normalizeForSearch(state.searchQuery);
        if (norm) {
          const match = findNodeKeyByQuery(norm);
          if (match) state.selectedKey = match;
        }
        renderCanvasOnly();
        renderInspector();
      });

      extraControls.push(
        findInput,
        el(
          "label",
          { className: "inline-control-label" },
          "Conceitos: ",
          el(
            "select",
            {
              className: "filter-select filter-select-sm",
              value: String(state.networkConceptsLimit),
              onChange: (ev) => {
                state.networkConceptsLimit = Number(ev.target.value);
                renderViewport();
                renderInspector();
              },
            },
            el("option", { value: "100" }, "100 principais"),
            el("option", { value: "300" }, "300 principais"),
            el("option", { value: "600" }, "600 principais"),
            el("option", { value: String(globalData.redeConceitos.length) }, `Todos da rede (${formatInt(globalData.redeConceitos.length)})`)
          )
        ),
        el(
          "label",
          { className: "inline-control-label" },
          "Ameaças: ",
          el(
            "select",
            {
              className: "filter-select filter-select-sm",
              value: String(state.networkAmeacasLimit),
              onChange: (ev) => {
                state.networkAmeacasLimit = Number(ev.target.value);
                renderViewport();
                renderInspector();
              },
            },
            el("option", { value: "40" }, "Top 40"),
            el("option", { value: "80" }, "Top 80"),
            el("option", { value: "200" }, "Top 200"),
            el("option", { value: String(ameacasAll.length) }, `Todas (${formatInt(ameacasAll.length)})`)
          )
        )
      );
    }

    const clearSelBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        disabled: !state.selectedKey && !state.searchQuery,
        onClick: () => {
          state.selectedKey = null;
          state.searchQuery = "";
          state.canvasScale = 1;
          state.canvasOffsetX = 0;
          state.canvasOffsetY = 0;
          renderAll();
        },
      },
      "Limpar seleção"
    );

    controlsPanel.append(
      el("div", { className: "graph-toolbar" }, modeSwitch, ...extraControls, clearSelBtn)
    );
  }

  function findNodeKeyByQuery(norm) {
    for (const g of grupos) {
      if (normalizeForSearch(g.rotulo).includes(norm)) return `grupo:${g.idx}`;
    }
    for (const n of naturezas) {
      if (normalizeForSearch(n.rotulo).includes(norm)) return `natureza:${n.idx}`;
    }
    for (const a of ameacasAll) {
      if (normalizeForSearch(a.rotulo) === norm) return `termo:${a.idx}`;
    }
    for (const row of globalData.redeConceitos) {
      const s = store.getConceptSummaryByIdx(row[0]);
      if (s && (s.rotuloNorm === norm || s.variantesNorm.includes(norm))) {
        return `termo:${s.idx}`;
      }
    }
    for (const a of ameacasAll) {
      if (normalizeForSearch(a.rotulo).includes(norm)) return `termo:${a.idx}`;
    }
    for (const row of globalData.redeConceitos) {
      const s = store.getConceptSummaryByIdx(row[0]);
      if (s && (s.rotuloNorm.includes(norm) || s.variantesNorm.some((v) => v.includes(norm)))) {
        return `termo:${s.idx}`;
      }
    }
    return null;
  }

  // --- Mode 1: Structural Panorama SVG (Grupos -> Naturezas -> Ameaças) ---
  function renderPanoramaSvg() {
    const visibleAmeacas = ameacasAll.slice(0, state.topAmeacasLimit);
    const visibleAmeacaSet = new Set(visibleAmeacas.map((a) => a.idx));

    const COL_W = 240;
    const NODE_H_GRUPO = 68;
    const NODE_H_NAT = 36;
    const NODE_H_AME = 32;
    const GAP_GRUPO = 42;
    const GAP_NAT = 10;
    const GAP_AME = 8;
    const TOP_PAD = 46;
    const TOTAL_W = 1120;
    const X_GRUPO = 26;
    const X_NAT = 440;
    const X_AME = 854;

    const hGrupos = grupos.length * (NODE_H_GRUPO + GAP_GRUPO);
    const hNats = naturezas.length * (NODE_H_NAT + GAP_NAT);
    const hAmes = visibleAmeacas.length * (NODE_H_AME + GAP_AME);
    const TOTAL_H = Math.max(580, hGrupos, hNats, hAmes) + TOP_PAD * 2;

    const pos = new Map();

    const placeCol = (items, x, h, gap, keyFn) => {
      const used = items.length * h + Math.max(0, items.length - 1) * gap;
      const startY = Math.max(TOP_PAD, (TOTAL_H - used) / 2);
      items.forEach((item, i) => {
        const y = startY + i * (h + gap);
        pos.set(keyFn(item), { x, y, w: COL_W, h, cy: y + h / 2 });
      });
    };

    placeCol(grupos, X_GRUPO, NODE_H_GRUPO, GAP_GRUPO, (g) => `grupo:${g.idx}`);
    placeCol(naturezas, X_NAT, NODE_H_NAT, GAP_NAT, (n) => `natureza:${n.idx}`);
    placeCol(visibleAmeacas, X_AME, NODE_H_AME, GAP_AME, (a) => `termo:${a.idx}`);

    // Compute visible edges and highlighted set
    const edges = [];
    for (const [gIdx, nIdx, obs, ocorr] of globalData.grupoNatureza) {
      edges.push({
        src: `grupo:${gIdx}`,
        tgt: `natureza:${nIdx}`,
        obs,
        ocorr,
        kind: "gn",
        stroke: "#6d28d9",
      });
    }
    for (const [nIdx, aIdx, obs, ocorr] of globalData.naturezaAmeaca) {
      if (!visibleAmeacaSet.has(aIdx)) continue;
      edges.push({
        src: `natureza:${nIdx}`,
        tgt: `termo:${aIdx}`,
        obs,
        ocorr,
        kind: "na",
        stroke: "#b45309",
      });
    }

    const connectedNodes = new Set();
    if (state.selectedKey) {
      connectedNodes.add(state.selectedKey);
      for (const e of edges) {
        if (e.src === state.selectedKey || e.tgt === state.selectedKey) {
          connectedNodes.add(e.src);
          connectedNodes.add(e.tgt);
        }
      }
      // If a Grupo is selected, also light up Ameaças linked via grupoAmeaca
      if (state.selectedKey.startsWith("grupo:")) {
        const gIdx = Number(state.selectedKey.split(":")[1]);
        for (const [g, a] of globalData.grupoAmeaca) {
          if (g === gIdx && visibleAmeacaSet.has(a)) connectedNodes.add(`termo:${a}`);
        }
      }
      // If an Ameaça is selected, also light up Grupos linked via grupoAmeaca
      if (state.selectedKey.startsWith("termo:")) {
        const aIdx = Number(state.selectedKey.split(":")[1]);
        for (const { gIdx } of gaByAmeaca.get(aIdx) || []) {
          connectedNodes.add(`grupo:${gIdx}`);
        }
      }
    }

    const svg = svgEl("svg", {
      class: "ontology-svg global-panorama-svg",
      viewBox: `0 0 ${TOTAL_W} ${TOTAL_H}`,
      width: Math.round(TOTAL_W * state.svgZoom),
      height: Math.round(TOTAL_H * state.svgZoom),
      role: "img",
      "aria-label": "Panorama em colunas das conexões entre grupos originais, naturezas atribuídas e ameaças de referência",
    });

    svg.appendChild(
      svgEl("text", { x: X_GRUPO + COL_W / 2, y: 24, class: "svg-col-header", "text-anchor": "middle" }, `GRUPOS ORIGINAIS (${grupos.length})`)
    );
    svg.appendChild(
      svgEl("text", { x: X_NAT + COL_W / 2, y: 24, class: "svg-col-header", "text-anchor": "middle" }, `NATUREZAS ATRIBUÍDAS (${naturezas.length})`)
    );
    svg.appendChild(
      svgEl(
        "text",
        { x: X_AME + COL_W / 2, y: 24, class: "svg-col-header", "text-anchor": "middle" },
        `AMEAÇAS DE REFERÊNCIA (TOP ${visibleAmeacas.length} DE ${formatInt(ameacasAll.length)})`
      )
    );

    const edgesLayer = svgEl("g");
    for (const e of edges) {
      const p1 = pos.get(e.src);
      const p2 = pos.get(e.tgt);
      if (!p1 || !p2) continue;

      const isActive =
        !state.selectedKey ||
        e.src === state.selectedKey ||
        e.tgt === state.selectedKey ||
        (connectedNodes.has(e.src) && connectedNodes.has(e.tgt) && state.selectedKey.startsWith("grupo:") && e.kind === "na") ||
        (connectedNodes.has(e.src) && connectedNodes.has(e.tgt) && state.selectedKey.startsWith("termo:") && e.kind === "gn");

      const directHit =
        state.selectedKey && (e.src === state.selectedKey || e.tgt === state.selectedKey);

      const x1 = p1.x + p1.w;
      const y1 = p1.cy;
      const x2 = p2.x;
      const y2 = p2.cy;
      const dx = (x2 - x1) * 0.45;
      const width = Math.max(0.8, Math.min(7, Math.log1p(e.obs) * 0.78));

      const pathEl = svgEl("path", {
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        fill: "none",
        stroke: e.stroke,
        "stroke-width": directHit ? Math.max(1.8, width) : width,
        "stroke-opacity": !state.selectedKey ? 0.24 : directHit ? 0.78 : isActive ? 0.16 : 0.04,
      });
      pathEl.appendChild(
        svgEl("title", null, `${formatInt(e.obs)} observações · ${formatInt(e.ocorr)} ocorrências`)
      );
      edgesLayer.appendChild(pathEl);
    }
    svg.appendChild(edgesLayer);

    const nodesLayer = svgEl("g");
    const drawNode = ({ key, label, countText, styleClass, rx }) => {
      const p = pos.get(key);
      if (!p) return;
      const isSelected = state.selectedKey === key;
      const isDimmed = Boolean(state.selectedKey) && !connectedNodes.has(key);

      const g = svgEl("g", {
        class: `svg-node ${styleClass} ${isSelected ? "is-selected" : ""}`,
        "data-node-key": key,
        transform: `translate(${p.x}, ${p.y})`,
        opacity: isDimmed ? "0.28" : "1",
        tabindex: "0",
        role: "button",
        "aria-label": `${label} (${countText})`,
      });

      g.appendChild(svgEl("rect", { x: 0, y: 0, width: p.w, height: p.h, rx, class: "svg-node-box" }));

      if (p.h >= 54) {
        g.appendChild(svgEl("text", { x: 14, y: 27, class: "svg-node-label" }, truncateLabel(label, 27)));
        g.appendChild(svgEl("text", { x: 14, y: 46, class: "svg-node-kicker" }, countText));
      } else {
        g.appendChild(svgEl("text", { x: 12, y: p.h / 2 + 4, class: "svg-node-label" }, truncateLabel(label, 21)));
        g.appendChild(
          svgEl(
            "text",
            { x: p.w - 10, y: p.h / 2 + 3.5, "text-anchor": "end", class: "svg-node-kicker" },
            countText
          )
        );
      }

      const select = () => {
        state.selectedKey = state.selectedKey === key ? null : key;
        renderControls();
        renderViewport();
        renderInspector();
      };
      g.addEventListener("click", select);
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          select();
        }
      });

      nodesLayer.appendChild(g);
    };

    for (const g of grupos) {
      drawNode({
        key: `grupo:${g.idx}`,
        label: g.rotulo,
        countText: `${formatInt(g.totalObservacoes)} obs.`,
        styleClass: "svg-node-grupo",
        rx: 16,
      });
    }
    for (const n of naturezas) {
      drawNode({
        key: `natureza:${n.idx}`,
        label: n.rotulo,
        countText: formatInt(n.totalObservacoes),
        styleClass: "svg-node-natureza",
        rx: 18,
      });
    }
    for (const a of visibleAmeacas) {
      drawNode({
        key: `termo:${a.idx}`,
        label: a.rotulo,
        countText: formatInt(a.totalObservacoes),
        styleClass: "svg-node-ameaca",
        rx: 8,
      });
    }

    svg.appendChild(nodesLayer);
    viewportBox.append(el("div", { className: "svg-scroll-container" }, svg));
  }

  // --- Mode 2: Interactive Panoramic Connected Network (HTML5 Canvas) ---
  let canvasCtx = null;
  let canvasEl = null;
  let networkNodes = [];
  let networkNodeMap = new Map();
  let networkEdges = [];

  function buildNetworkLayout() {
    networkNodes = [];
    networkNodeMap = new Map();
    networkEdges = [];

    const addNode = (node) => {
      networkNodes.push(node);
      networkNodeMap.set(node.key, node);
    };

    // Ring 0: 3 Grupos at center triangle
    grupos.forEach((g, i) => {
      const angle = (i / grupos.length) * Math.PI * 2 - Math.PI / 2;
      addNode({
        key: `grupo:${g.idx}`,
        kind: "grupo",
        idx: g.idx,
        label: g.rotulo,
        weight: g.totalObservacoes,
        x: Math.cos(angle) * 68,
        y: Math.sin(angle) * 68,
        r: 15,
        color: "#6d28d9",
        fill: "#ede9fe",
      });
    });

    // Ring 1: 15 Naturezas evenly around circle
    const natAngles = new Map();
    naturezas.forEach((n, i) => {
      const angle = (i / naturezas.length) * Math.PI * 2 - Math.PI / 2;
      natAngles.set(n.idx, angle);
      addNode({
        key: `natureza:${n.idx}`,
        kind: "natureza",
        idx: n.idx,
        label: n.rotulo,
        weight: n.totalObservacoes,
        x: Math.cos(angle) * 190,
        y: Math.sin(angle) * 190,
        r: Math.max(7, Math.min(14, 5 + Math.log1p(n.totalObservacoes) * 1.1)),
        color: "#0f766e",
        fill: "#ccfbf1",
      });
    });

    // Ring 2: Ameaças de referência positioned by dominant Natureza angular sector
    const visibleAmeacas = ameacasAll.slice(0, state.networkAmeacasLimit);
    const ameacaSet = new Set(visibleAmeacas.map((a) => a.idx));
    const ameacaAngles = new Map();

    visibleAmeacas.forEach((a, i) => {
      const nats = naByAmeaca.get(a.idx) || [];
      const baseAngle =
        nats.length > 0
          ? natAngles.get(nats[0].nIdx) ?? (i / visibleAmeacas.length) * Math.PI * 2
          : (i / Math.max(1, visibleAmeacas.length)) * Math.PI * 2;
      const jitter = ((i % 13) - 6) * 0.055;
      const angle = baseAngle + jitter;
      const radius = 310 + (i % 5) * 26;
      ameacaAngles.set(a.idx, angle);
      addNode({
        key: `termo:${a.idx}`,
        kind: "ameaca",
        idx: a.idx,
        id: a.id,
        label: a.rotulo,
        weight: a.totalObservacoes,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        r: Math.max(4.2, Math.min(13, 3.2 + Math.log1p(a.totalObservacoes) * 1.15)),
        color: "#b45309",
        fill: "#ffedd5",
      });
    });

    // Ring 3: Connected Concepts (skipping terms already added as Ameaças to guarantee single Termo identity!)
    const conceptsSlice = globalData.redeConceitos.slice(0, state.networkConceptsLimit);
    conceptsSlice.forEach((row, i) => {
      const [cIdx, ocorr, obsConc, obsAme, cGrupos, cNats, cAmeacas] = row;
      const key = `termo:${cIdx}`;
      const existing = networkNodeMap.get(key);
      if (existing) {
        existing.isBoth = obsConc > 0 && obsAme > 0;
        existing.ocorr = ocorr;
      } else {
        const summary = store.getConceptSummaryByIdx(cIdx);
        if (!summary) return;
        const primaryAmeaca = cAmeacas.find(([aIdx]) => ameacaSet.has(aIdx));
        let baseAngle = (i / Math.max(1, conceptsSlice.length)) * Math.PI * 2;
        if (primaryAmeaca && ameacaAngles.has(primaryAmeaca[0])) {
          baseAngle = ameacaAngles.get(primaryAmeaca[0]);
        } else if (cNats.length > 0 && natAngles.has(cNats[0])) {
          baseAngle = natAngles.get(cNats[0]);
        }
        const spread = (((i * 37) % 29) - 14) * 0.032;
        const radius = 470 + ((i * 19) % 10) * 26;
        addNode({
          key,
          kind: "conceito",
          idx: cIdx,
          id: summary.id,
          label: summary.rotulo,
          weight: ocorr || obsConc,
          x: Math.cos(baseAngle + spread) * radius,
          y: Math.sin(baseAngle + spread) * radius,
          r: Math.max(3, Math.min(9.5, 2.5 + Math.log1p(ocorr || 1) * 1.05)),
          color: "#1b4b8a",
          fill: "#dbeafe",
        });
      }

      // Connect concept to its Naturezas and visible Ameaças
      for (const nIdx of cNats) {
        networkEdges.push({ src: key, tgt: `natureza:${nIdx}`, color: "#0f766e" });
      }
      for (const [aIdx] of cAmeacas) {
        if (ameacaSet.has(aIdx) && aIdx !== cIdx) {
          networkEdges.push({ src: key, tgt: `termo:${aIdx}`, color: "#b45309" });
        }
      }
    });

    // Core structural edges: Grupo -> Natureza & Natureza -> Ameaça
    for (const [gIdx, nIdx] of globalData.grupoNatureza) {
      networkEdges.push({ src: `grupo:${gIdx}`, tgt: `natureza:${nIdx}`, color: "#6d28d9" });
    }
    for (const [nIdx, aIdx] of globalData.naturezaAmeaca) {
      if (ameacaSet.has(aIdx)) {
        networkEdges.push({ src: `natureza:${nIdx}`, tgt: `termo:${aIdx}`, color: "#b45309" });
      }
    }
  }

  function renderCanvasOnly() {
    if (!canvasCtx || !canvasEl) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvasEl.clientWidth || 1000;
    const height = canvasEl.clientHeight || 600;
    if (canvasEl.width !== Math.round(width * dpr) || canvasEl.height !== Math.round(height * dpr)) {
      canvasEl.width = Math.round(width * dpr);
      canvasEl.height = Math.round(height * dpr);
    }

    const ctx = canvasCtx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#fcfcfd";
    ctx.fillRect(0, 0, width, height);

    const baseFit = Math.min(width, height) / 1480;
    const scale = baseFit * state.canvasScale;
    const cx = width / 2 + state.canvasOffsetX;
    const cy = height / 2 + state.canvasOffsetY;

    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    // Determine highlighted neighborhood if a node is selected
    const neighbors = new Set();
    if (state.selectedKey) {
      neighbors.add(state.selectedKey);
      for (const e of networkEdges) {
        if (e.src === state.selectedKey) neighbors.add(e.tgt);
        else if (e.tgt === state.selectedKey) neighbors.add(e.src);
      }
    }

    // Draw edges
    for (const e of networkEdges) {
      const a = networkNodeMap.get(e.src);
      const b = networkNodeMap.get(e.tgt);
      if (!a || !b) continue;
      const hit = state.selectedKey && (e.src === state.selectedKey || e.tgt === state.selectedKey);
      if (state.selectedKey && !hit) continue; // keep canvas ultra-crisp when inspecting a node
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = e.color;
      ctx.globalAlpha = hit ? 0.65 : 0.085;
      ctx.lineWidth = hit ? 1.8 / scale : 0.7 / scale;
      ctx.stroke();
    }

    // Draw nodes
    ctx.globalAlpha = 1;
    for (const node of networkNodes) {
      const isSelected = state.selectedKey === node.key;
      const isNeighbor = neighbors.has(node.key);
      const dimmed = Boolean(state.selectedKey) && !isNeighbor;

      ctx.beginPath();
      ctx.arc(node.x, node.y, isSelected ? node.r * 1.35 : node.r, 0, Math.PI * 2);
      ctx.fillStyle = node.fill;
      ctx.globalAlpha = dimmed ? 0.18 : 1;
      ctx.fill();
      ctx.lineWidth = (isSelected ? 2.8 : 1.4) / scale;
      ctx.strokeStyle = node.color;
      ctx.stroke();

      // Label important hubs, selected node, and its direct neighbors
      const showLabel =
        isSelected ||
        (state.selectedKey && isNeighbor && (node.kind !== "conceito" || neighbors.size <= 35)) ||
        (!state.selectedKey &&
          (node.kind === "grupo" ||
            node.kind === "natureza" ||
            (node.kind === "ameaca" && node.weight >= 150) ||
            (node.kind === "conceito" && node.weight >= 90 && state.canvasScale >= 1.2)));

      if (showLabel) {
        ctx.font = `${isSelected ? "700" : "600"} ${Math.max(10, 11.5 / Math.sqrt(state.canvasScale))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.fillStyle = "#141c27";
        ctx.globalAlpha = dimmed ? 0.25 : 0.95;
        ctx.fillText(truncateLabel(node.label, 26), node.x + node.r + 4, node.y + 3.5);
      }
    }

    ctx.restore();
  }

  function renderNetworkCanvas() {
    buildNetworkLayout();

    const canvas = el("canvas", {
      className: "global-network-canvas",
      "aria-label": "Rede livre da ontologia (arraste para mover, use a roda do mouse ou botões para ampliar e clique em um nó para inspecionar)",
    });
    canvasEl = canvas;
    canvasCtx = canvas.getContext ? canvas.getContext("2d") : null;

    const canvasToolbar = el(
      "div",
      { className: "canvas-overlay-bar" },
      el(
        "span",
        { className: "graph-counts-text" },
        `Rede ativa: ${formatInt(networkNodes.length)} nós e ${formatInt(networkEdges.length)} conexões. Arraste para mover e clique em um nó para destacar toda a sua vizinhança.`
      ),
      el(
        "div",
        { className: "zoom-controls" },
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs",
            onClick: () => {
              state.canvasScale = Math.max(0.55, Number((state.canvasScale / 1.25).toFixed(2)));
              renderCanvasOnly();
            },
          },
          "−"
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs",
            onClick: () => {
              state.canvasScale = Math.min(6, Number((state.canvasScale * 1.25).toFixed(2)));
              renderCanvasOnly();
            },
          },
          "+"
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs",
            onClick: () => {
              state.canvasScale = 1;
              state.canvasOffsetX = 0;
              state.canvasOffsetY = 0;
              renderCanvasOnly();
            },
          },
          "Centralizar"
        )
      )
    );

    // Drag-to-pan and click hit-testing
    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;

    canvas.addEventListener("pointerdown", (ev) => {
      dragging = true;
      moved = false;
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId);
    });

    canvas.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      state.canvasOffsetX += dx;
      state.canvasOffsetY += dy;
      lastX = ev.clientX;
      lastY = ev.clientY;
      renderCanvasOnly();
    });

    canvas.addEventListener("pointerup", (ev) => {
      dragging = false;
      if (moved) return;
      const rect = canvas.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const py = ev.clientY - rect.top;
      const width = rect.width || 1000;
      const height = rect.height || 600;
      const scale = (Math.min(width, height) / 1480) * state.canvasScale;
      const worldX = (px - width / 2 - state.canvasOffsetX) / scale;
      const worldY = (py - height / 2 - state.canvasOffsetY) / scale;

      let best = null;
      let bestDist = Infinity;
      for (const node of networkNodes) {
        const d = Math.hypot(node.x - worldX, node.y - worldY);
        const hitRadius = Math.max(node.r + 6 / scale, 10 / scale);
        if (d <= hitRadius && d < bestDist) {
          best = node;
          bestDist = d;
        }
      }

      state.selectedKey = best ? best.key : null;
      renderControls();
      renderCanvasOnly();
      renderInspector();
    });

    canvas.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
        state.canvasScale = Math.max(0.55, Math.min(6, state.canvasScale * factor));
        renderCanvasOnly();
      },
      { passive: false }
    );

    viewportBox.append(canvasToolbar, el("div", { className: "canvas-stage-wrap" }, canvas));
    requestAnimationFrame(() => renderCanvasOnly());
  }

  // --- Mode 3: Accessible Structured List Equivalent ---
  function renderAccessibleList() {
    const groupsBlock = el(
      "div",
      { className: "global-list-block" },
      el("h2", { className: "section-heading" }, "Conexões: Grupos originais → Naturezas atribuídas"),
      el(
        "ul",
        { className: "graph-list-view" },
        ...grupos.map((g) => {
          const linkedNats = [...(gnByGrupo.get(g.idx) || [])].sort((a, b) => b.obs - a.obs);
          return el(
            "li",
            { className: "graph-list-item" },
            el(
              "div",
              { className: "graph-list-item-header" },
              el("span", { className: "badge badge-grupo" }, g.rotulo),
              el("strong", null, `${formatInt(g.totalObservacoes)} observações`),
              el(
                "button",
                {
                  type: "button",
                  className: "btn-link-inline",
                  onClick: () => onOpenFilteredSearch({ grupoIdx: String(g.idx) }),
                },
                "Ver na busca"
              )
            ),
            el(
              "ul",
              { className: "global-sublist" },
              ...linkedNats.map(({ nIdx, obs, ocorr }) => {
                const nat = store.getNatureza(nIdx);
                return el(
                  "li",
                  null,
                  el(
                    "button",
                    {
                      type: "button",
                      className: "btn-link-inline",
                      onClick: () =>
                        onOpenFilteredSearch({
                          grupoIdx: String(g.idx),
                          naturezaIdx: String(nIdx),
                        }),
                    },
                    nat?.rotulo || `#${nIdx}`
                  ),
                  ` — ${formatInt(obs)} obs. (${formatInt(ocorr)} ocorrências)`
                );
              })
            )
          );
        })
      )
    );

    const ameacasBlock = el(
      "div",
      { className: "global-list-block" },
      el(
        "h2",
        { className: "section-heading" },
        `Principais ameaças de referência conectadas (Top ${Math.min(30, ameacasAll.length)} de ${formatInt(ameacasAll.length)})`
      ),
      el(
        "ul",
        { className: "graph-list-view" },
        ...ameacasAll.slice(0, 30).map((a) => {
          const nats = [...(naByAmeaca.get(a.idx) || [])].sort((x, y) => y.obs - x.obs).slice(0, 5);
          return el(
            "li",
            { className: "graph-list-item" },
            el(
              "div",
              { className: "graph-list-item-header" },
              el(
                "a",
                {
                  href: `#/conceito/${a.id}`,
                  className: "inline-link",
                  onClick: (ev) => {
                    if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                      ev.preventDefault();
                      onOpenConcept(a.id, { aba: "ficha" });
                    }
                  },
                },
                a.rotulo
              ),
              el("span", { className: "badge badge-ameaca" }, `${formatInt(a.totalObservacoes)} obs.`),
              el(
                "button",
                {
                  type: "button",
                  className: "btn-link-inline",
                  onClick: () => onOpenConcept(a.id, { aba: "grafo" }),
                },
                "Ver grafo local"
              )
            ),
            el(
              "p",
              { className: "obs-variants-line" },
              el("strong", null, "Naturezas mais conectadas: "),
              nats.map((item) => `${store.getNatureza(item.nIdx)?.rotulo} (${formatInt(item.obs)})`).join(" · ")
            )
          );
        })
      )
    );

    viewportBox.append(groupsBlock, ameacasBlock);
  }

  // --- Contextual Inspector ---
  function renderInspector() {
    clearNode(inspectorBox);
    if (!state.selectedKey) {
      inspectorBox.append(
        el(
          "p",
          { className: "inspector-stats" },
          "Selecione qualquer grupo, natureza, ameaça de referência ou conceito acima para destacar todas as suas conexões e abrir seus registros na busca ou na ficha do conceito."
        )
      );
      return;
    }

    const [kind, rawIdx] = state.selectedKey.split(":");
    const idx = Number(rawIdx);

    if (kind === "grupo") {
      const g = store.getGrupo(idx);
      const linkedNats = [...(gnByGrupo.get(idx) || [])].sort((a, b) => b.obs - a.obs);
      inspectorBox.append(
        el(
          "div",
          { className: "inspector-content" },
          el(
            "div",
            { className: "inspector-meta" },
            el("span", { className: "inspector-kicker" }, `Grupo original · ${g.iri}`),
            el("h3", { className: "inspector-title" }, g.rotulo),
            el(
              "p",
              { className: "inspector-stats" },
              `${formatInt(g.totalObservacoes)} observações conectadas a ${linkedNats.length} naturezas atribuídas. ` +
                `Principais: ${linkedNats
                  .slice(0, 4)
                  .map((x) => `${store.getNatureza(x.nIdx)?.rotulo} (${formatInt(x.obs)})`)
                  .join(" · ")}.`
            )
          ),
          el(
            "div",
            { className: "inspector-actions" },
            el(
              "button",
              {
                type: "button",
                className: "btn btn-primary btn-sm",
                onClick: () => onOpenFilteredSearch({ grupoIdx: String(idx) }),
              },
              "Filtrar este grupo na busca"
            )
          )
        )
      );
      return;
    }

    if (kind === "natureza") {
      const n = store.getNatureza(idx);
      const topConc = (globalData.principaisPorNatureza[String(idx)] || []).slice(0, 6);
      inspectorBox.append(
        el(
          "div",
          { className: "inspector-content" },
          el(
            "div",
            { className: "inspector-meta" },
            el("span", { className: "inspector-kicker" }, `Natureza atribuída · ${n.iri}`),
            el("h3", { className: "inspector-title" }, n.rotulo),
            el(
              "p",
              { className: "inspector-stats" },
              `${formatInt(n.totalObservacoes)} observações conectadas a ${formatInt((naByNat.get(idx) || []).length)} ameaças de referência.`
            ),
            topConc.length > 0
              ? el(
                  "p",
                  { className: "inspector-stats" },
                  el("strong", null, "Conceitos frequentes: "),
                  ...topConc.flatMap(([cIdx, obsCnt], i) => {
                    const s = store.getConceptSummaryByIdx(cIdx);
                    if (!s) return [];
                    return [
                      i > 0 ? " · " : "",
                      el(
                        "a",
                        {
                          href: `#/conceito/${s.id}`,
                          className: "inline-link",
                          onClick: (ev) => {
                            if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                              ev.preventDefault();
                              onOpenConcept(s.id, { aba: "ficha" });
                            }
                          },
                        },
                        `${s.rotulo} (${formatInt(obsCnt)})`
                      ),
                    ];
                  })
                )
              : null
          ),
          el(
            "div",
            { className: "inspector-actions" },
            el(
              "button",
              {
                type: "button",
                className: "btn btn-primary btn-sm",
                onClick: () => onOpenFilteredSearch({ naturezaIdx: String(idx) }),
              },
              "Filtrar esta natureza na busca"
            )
          )
        )
      );
      return;
    }

    // Termo (Ameaça de referência e/ou Conceito)
    const summary = store.getConceptSummaryByIdx(idx);
    if (!summary) return;
    const topConcAmeaca = (globalData.principaisPorAmeaca[String(idx)] || []).slice(0, 6);
    inspectorBox.append(
      el(
        "div",
        { className: "inspector-content" },
        el(
          "div",
          { className: "inspector-meta" },
          el("span", { className: "inspector-kicker" }, "Termo do vocabulário"),
          el("h3", { className: "inspector-title" }, summary.rotulo),
          el(
            "p",
            { className: "inspector-stats" },
            `${formatInt(summary.comoConceito)} observações sobre este conceito (${formatInt(summary.ocorrenciasComoConceito)} ocorrências) · ` +
              `${formatInt(summary.comoAmeaca)} observações que citam esta ameaça · ` +
              `${formatInt(summary.comoSubtipo)} como subtipo.`
          ),
          topConcAmeaca.length > 0
            ? el(
                "p",
                { className: "inspector-stats" },
                el("strong", null, "Principais conceitos citando esta ameaça: "),
                ...topConcAmeaca.flatMap(([cIdx, obsCnt], i) => {
                  const s = store.getConceptSummaryByIdx(cIdx);
                  if (!s) return [];
                  return [
                    i > 0 ? " · " : "",
                    el(
                      "a",
                      {
                        href: `#/conceito/${s.id}`,
                        className: "inline-link",
                        onClick: (ev) => {
                          if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                            ev.preventDefault();
                            onOpenConcept(s.id, { aba: "ficha" });
                          }
                        },
                      },
                      `${s.rotulo} (${formatInt(obsCnt)})`
                    ),
                  ];
                })
              )
            : null
        ),
        el(
          "div",
          { className: "inspector-actions" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary btn-sm",
              onClick: () => onOpenConcept(summary.id, { aba: "ficha" }),
            },
            "Abrir ficha do conceito"
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => onOpenConcept(summary.id, { aba: "grafo" }),
            },
            "Ver grafo local"
          ),
          summary.comoAmeaca > 0
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary btn-sm",
                  onClick: () => onOpenFilteredSearch({ ameacaIdx: String(idx) }),
                },
                "Filtrar na busca por esta ameaça"
              )
            : null
        )
      )
    );
  }

  function renderViewport() {
    clearNode(viewportBox);
    if (state.mode === "panorama") {
      renderPanoramaSvg();
    } else if (state.mode === "rede") {
      renderNetworkCanvas();
    } else {
      renderAccessibleList();
    }
  }

  function renderAll() {
    renderLegend();
    renderControls();
    renderViewport();
    renderInspector();
  }

  renderAll();

  return { element: root };
}
