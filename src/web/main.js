import { OntologyDataStore } from "./data-store.js";
import { createSearchView } from "./components/search-view.js";
import { createConceptView } from "./components/concept-view.js";
import { createGlobalGraphView } from "./components/global-graph-view.js";
import { createDefinitionsView } from "./components/definitions-view.js";
import { clearNode, el } from "./utils.js";

const SITE_TITLE = "Explorador da Ontologia da Vulnerabilidade";
const SITE_SUBTITLE = "Conceitos e relações no contexto do risco de desastres";

function parseHashRoute(rawHash) {
  const cleaned = String(rawHash || "").replace(/^#/, "");
  const [pathPart, queryPart] = cleaned.split("?");
  const normalizedPath = (pathPart || "/").replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(queryPart || "");

  const conceptMatch = normalizedPath.match(/^\/conceito\/([^/]+)$/);
  if (conceptMatch) {
    return {
      view: "conceito",
      conceptId: decodeURIComponent(conceptMatch[1]),
      aba: params.get("aba") === "grafo" ? "grafo" : "ficha",
      obsNumero: params.get("obs") ? Number.parseInt(params.get("obs"), 10) : null,
    };
  }

  const obsMatch = normalizedPath.match(/^\/observacao\/(\d+)$/);
  if (obsMatch) {
    return {
      view: "observacao",
      obsNumero: Number.parseInt(obsMatch[1], 10),
    };
  }

  const defMatch = normalizedPath.match(/^\/definicao\/([^/]+)$/);
  if (defMatch) {
    return {
      view: "definicoes",
      defId: decodeURIComponent(defMatch[1]),
      subTab: "explorar",
    };
  }

  if (normalizedPath === "/definicoes") {
    return {
      view: "definicoes",
      defId: null,
      subTab: params.get("aba") === "visualizacoes" ? "visualizacoes" : "explorar",
    };
  }

  if (normalizedPath === "/grafo-geral") {
    return { view: "grafo-geral" };
  }

  return {
    view: "busca",
    filters: {
      query: params.get("q") || "",
      source: params.get("fonte") || "todas",
      grupoIdx: params.get("grupo") || "",
      naturezaIdx: params.get("natureza") || "",
      ameacaIdx: params.get("ameaca") || "",
      situacao: params.get("situacao") || "",
    },
  };
}

function buildSearchHash(filters) {
  const params = new URLSearchParams();
  if (filters.query && filters.query.trim()) params.set("q", filters.query.trim());
  if (filters.source && filters.source !== "todas") params.set("fonte", filters.source);
  if (filters.grupoIdx !== "" && filters.grupoIdx !== undefined) params.set("grupo", filters.grupoIdx);
  if (filters.naturezaIdx !== "" && filters.naturezaIdx !== undefined)
    params.set("natureza", filters.naturezaIdx);
  if (filters.ameacaIdx !== "" && filters.ameacaIdx !== undefined) params.set("ameaca", filters.ameacaIdx);
  if (filters.situacao) params.set("situacao", filters.situacao);
  const qs = params.toString();
  return qs ? `#/busca?${qs}` : "#/busca";
}

function buildConceptHash(conceptId, aba = "ficha") {
  const base = `#/conceito/${encodeURIComponent(conceptId)}`;
  return aba === "grafo" ? `${base}?aba=grafo` : base;
}

function buildDefinitionHash(defId, aba = "explorar") {
  const base = defId ? `#/definicao/${encodeURIComponent(defId)}` : "#/definicoes";
  return aba === "visualizacoes" ? `${base}?aba=visualizacoes` : base;
}

async function bootstrap() {
  const appRoot = document.getElementById("app");
  if (!appRoot) return;

  const store = new OntologyDataStore();
  let lastSearchFilters = {
    query: "",
    source: "todas",
    grupoIdx: "",
    naturezaIdx: "",
    ameacaIdx: "",
    situacao: "",
  };
  let searchViewInstance = null;
  let currentConceptId = null;
  let currentConceptView = null;
  let navSeq = 0;

  // Render shell immediately with loading state
  clearNode(appRoot);
  const navBuscaLink = el("a", { href: "#/busca", className: "nav-link" }, "Buscar termos");
  const navDefinicoesLink = el("a", { href: "#/definicoes", className: "nav-link" }, "Definições");
  const navGrafoGeralLink = el("a", { href: "#/grafo-geral", className: "nav-link" }, "Grafo geral");

  const mainContainer = el("main", { id: "conteudo-principal", className: "container main-content" });

  const header = el(
    "header",
    { className: "site-header" },
    el(
      "div",
      { className: "container header-inner" },
      el(
        "div",
        { className: "brand-block" },
        el(
          "a",
          {
            href: "#/busca",
            className: "site-title-link",
            onClick: (ev) => {
              if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && ev.button === 0) {
                ev.preventDefault();
                navigateTo("#/busca");
              }
            },
          },
          el("span", { className: "site-title" }, SITE_TITLE)
        ),
        el("p", { className: "site-subtitle" }, SITE_SUBTITLE)
      ),
      el("nav", { className: "site-nav", "aria-label": "Navegação principal" }, navBuscaLink, navDefinicoesLink, navGrafoGeralLink)
    )
  );

  const footer = el(
    "footer",
    { className: "site-footer" },
    el(
      "div",
      { className: "container footer-inner" },
      el("p", { className: "footer-credit" }, "Desenvolvido por Jairo Almeida")
    )
  );

  mainContainer.append(
    el(
      "div",
      { className: "panel loading-panel", role: "status", "aria-live": "polite" },
      el("p", null, "Carregando índice da ontologia…")
    )
  );

  appRoot.append(header, mainContainer, footer);

  function navigateTo(hash, { replace = false } = {}) {
    if (window.location.hash === hash) {
      renderRoute();
      return;
    }
    if (replace) {
      window.history.replaceState(null, "", hash);
      renderRoute();
    } else {
      window.location.hash = hash;
    }
  }

  function updateNavHighlight(view) {
    navBuscaLink.classList.toggle("is-active", view === "busca" || view === "conceito" || view === "observacao");
    navDefinicoesLink.classList.toggle("is-active", view === "definicoes");
    navGrafoGeralLink.classList.toggle("is-active", view === "grafo-geral");
  }

  function openConcept(conceptId, { aba = "ficha" } = {}) {
    navigateTo(buildConceptHash(conceptId, aba));
  }

  function openDefinition(defId, { aba = "explorar" } = {}) {
    navigateTo(buildDefinitionHash(defId, aba));
  }

  function openFilteredSearch(filters) {
    lastSearchFilters = {
      query: "",
      grupoIdx: "",
      naturezaIdx: "",
      ameacaIdx: "",
      situacao: "",
      ...filters,
    };
    navigateTo(buildSearchHash(lastSearchFilters));
  }

  async function renderRoute() {
    const seq = ++navSeq;
    const route = parseHashRoute(window.location.hash);
    updateNavHighlight(route.view);

    if (route.view === "definicoes") {
      document.title = `Definições de vulnerabilidade · ${SITE_TITLE}`;
      currentConceptId = null;
      currentConceptView = null;
      clearNode(mainContainer);
      mainContainer.append(
        el("div", { className: "panel loading-panel", role: "status" }, "Carregando ontologia de definições de vulnerabilidade…")
      );
      const defIndexData = await store.getDefinitionsIndex();
      if (seq !== navSeq) return;
      clearNode(mainContainer);
      if (!defIndexData) {
        mainContainer.append(
          el(
            "section",
            { className: "panel empty-state" },
            el("h1", { className: "section-heading" }, "Ontologia de definições indisponível"),
            el("p", { className: "empty-state-text" }, "Nenhum arquivo Definicoes_Vulnerabilidade_IJDRR.owl foi incluído neste build.")
          )
        );
        return;
      }
      mainContainer.append(
        createDefinitionsView({
          store,
          defIndexData,
          initialSubTab: route.subTab,
          highlightDefId: route.defId,
          onOpenMainConcept: (conceptId) => openConcept(conceptId, { aba: "ficha" }),
          onSubTabChange: (subTab) => {
            const targetHash = buildDefinitionHash(route.defId, subTab);
            if (window.location.hash !== targetHash) {
              window.history.replaceState(null, "", targetHash);
            }
          },
        }).element
      );
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }

    if (route.view === "grafo-geral") {
      document.title = `Grafo geral · ${SITE_TITLE}`;
      currentConceptId = null;
      currentConceptView = null;
      clearNode(mainContainer);
      mainContainer.append(
        el("div", { className: "panel loading-panel", role: "status" }, "Carregando grafo geral das conexões…")
      );
      const globalData = await store.getGlobalGraphData();
      if (seq !== navSeq) return;
      clearNode(mainContainer);
      mainContainer.append(
        createGlobalGraphView({
          store,
          globalData,
          onOpenConcept: openConcept,
          onOpenFilteredSearch: openFilteredSearch,
        }).element
      );
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }

    if (route.view === "observacao") {
      clearNode(mainContainer);
      mainContainer.append(
        el("div", { className: "panel loading-panel", role: "status" }, `Carregando observação #${route.obsNumero}…`)
      );
      const obsIdx = route.obsNumero - 1;
      const obs = obsIdx >= 0 ? await store.getObservationDetail(obsIdx) : null;
      if (seq !== navSeq) return;
      if (!obs || obs.conceitoIdx === null) {
        clearNode(mainContainer);
        mainContainer.append(
          el(
            "section",
            { className: "panel empty-state" },
            el("h1", { className: "section-heading" }, "Observação não encontrada"),
            el("p", { className: "empty-state-text" }, `Observação #${route.obsNumero} não foi localizada.`),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-primary",
                onClick: () => navigateTo(buildSearchHash(lastSearchFilters)),
              },
              "Voltar para a busca"
            )
          )
        );
        return;
      }
      const concept = await store.getConceptDetail(obs.conceitoIdx);
      if (seq !== navSeq || !concept) return;
      clearNode(mainContainer);
      document.title = `Observação #${obs.numero ?? obs.idx + 1} · ${concept.rotuloPreferido} · ${SITE_TITLE}`;
      currentConceptId = concept.id;
      currentConceptView = createConceptView({
        store,
        concept,
        initialTab: "ficha",
        highlightObsIdx: obs.idx,
        onBackToSearch: () => navigateTo(buildSearchHash(lastSearchFilters)),
        onOpenConcept: openConcept,
        onOpenDefinition: openDefinition,
        onTabChange: (aba) => {
          const targetHash = buildConceptHash(concept.id, aba);
          if (window.location.hash !== targetHash) {
            window.history.replaceState(null, "", targetHash);
          }
        },
      });
      mainContainer.append(currentConceptView.element);
      return;
    }

    if (route.view === "conceito") {
      // If same concept and only tab changed, switch tab smoothly without refetching
      if (currentConceptId === route.conceptId && currentConceptView) {
        currentConceptView.setTab(route.aba);
        return;
      }

      clearNode(mainContainer);
      mainContainer.append(
        el("div", { className: "panel loading-panel", role: "status" }, "Carregando ficha do conceito…")
      );

      const concept = await store.getConceptDetailById(route.conceptId);
      if (seq !== navSeq) return;

      clearNode(mainContainer);
      if (!concept) {
        currentConceptId = null;
        currentConceptView = null;
        document.title = `Conceito não encontrado · ${SITE_TITLE}`;
        mainContainer.append(
          el(
            "section",
            { className: "panel empty-state" },
            el("h1", { className: "section-heading" }, "Conceito não encontrado"),
            el(
              "p",
              { className: "empty-state-text" },
              `Nenhum termo com o identificador "${route.conceptId}" foi localizado nesta versão da ontologia.`
            ),
            el(
              "button",
              {
                type: "button",
                className: "btn btn-primary",
                onClick: () => navigateTo(buildSearchHash(lastSearchFilters)),
              },
              "Voltar para a busca"
            )
          )
        );
        return;
      }

      document.title = `${concept.rotuloPreferido} · ${SITE_TITLE}`;
      currentConceptId = route.conceptId;
      currentConceptView = createConceptView({
        store,
        concept,
        initialTab: route.aba,
        onBackToSearch: () => navigateTo(buildSearchHash(lastSearchFilters)),
        onOpenConcept: openConcept,
        onOpenDefinition: openDefinition,
        onTabChange: (aba) => {
          const targetHash = buildConceptHash(concept.id, aba);
          if (window.location.hash !== targetHash) {
            window.history.replaceState(null, "", targetHash);
          }
        },
      });

      mainContainer.append(currentConceptView.element);
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }

    // Search view
    document.title = SITE_TITLE;
    currentConceptId = null;
    currentConceptView = null;
    lastSearchFilters = { ...lastSearchFilters, ...route.filters };

    clearNode(mainContainer);
    if (!searchViewInstance) {
      searchViewInstance = createSearchView({
        store,
        getInitialFilters: () => lastSearchFilters,
        onOpenConcept: openConcept,
        onOpenDefinition: openDefinition,
        onFiltersChange: (nextFilters) => {
          lastSearchFilters = {
            query: nextFilters.query,
            source: nextFilters.source || "todas",
            grupoIdx: nextFilters.grupoIdx,
            naturezaIdx: nextFilters.naturezaIdx,
            ameacaIdx: nextFilters.ameacaIdx,
            situacao: nextFilters.situacao,
          };
          const nextHash = buildSearchHash(lastSearchFilters);
          if (window.location.hash !== nextHash) {
            window.history.replaceState(null, "", nextHash);
          }
        },
      });
    } else {
      searchViewInstance.applyExternalFilters(route.filters);
    }

    mainContainer.append(searchViewInstance.element);
  }

  try {
    await store.init();

    window.addEventListener("hashchange", () => {
      renderRoute();
    });

    if (!window.location.hash) {
      window.history.replaceState(null, "", "#/busca");
    }
    await renderRoute();
  } catch (err) {
    clearNode(mainContainer);
    mainContainer.append(
      el(
        "section",
        { className: "panel error-panel", role: "alert" },
        el("h1", { className: "section-heading" }, "Não foi possível carregar os dados da ontologia"),
        el("p", null, err.message || "Erro desconhecido ao ler os arquivos estáticos em dados/."),
        el(
          "p",
          { className: "section-subtitle" },
          "Verifique se o site está sendo servido por HTTP/HTTPS e se a pasta dados/ foi publicada junto ao index.html."
        )
      )
    );
  }
}

bootstrap();
