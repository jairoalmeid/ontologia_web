import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { Window } from "happy-dom";
import { OntologyDataStore } from "../src/web/data-store.js";
import { searchDefinitions, searchIntegrated } from "../src/web/search-engine.js";
import { createDefinitionsView } from "../src/web/components/definitions-view.js";
import { createConceptView } from "../src/web/components/concept-view.js";

const DIST_DIR = path.resolve(process.cwd(), "dist");

function startSubfolderServer() {
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".owl": "application/rdf+xml; charset=utf-8",
  };
  const requestedPaths = [];
  const failedPaths = [];

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    let pathname = decodeURIComponent(urlObj.pathname);
    requestedPaths.push(pathname);

    if (!pathname.startsWith("/ontologia/")) {
      failedPaths.push({ pathname, status: 404 });
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    let rel = pathname.slice("/ontologia".length);
    if (rel === "/" || rel.endsWith("/")) rel = path.posix.join(rel, "index.html");
    const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const fullPath = path.join(DIST_DIR, safe);

    if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      failedPaths.push({ pathname, status: 404 });
      res.writeHead(404);
      res.end("404");
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
    fs.createReadStream(fullPath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}/ontologia/`,
        requestedPaths,
        failedPaths,
      });
    });
  });
}

async function waitFor(predicate, timeoutMs = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timeout aguardando atualização assíncrona do DOM.");
}

test("Conferência integral da ontologia Definicoes_Vulnerabilidade_IJDRR.owl no manifesto e artefatos", async () => {
  const manifesto = JSON.parse(fs.readFileSync(path.join(DIST_DIR, "dados/manifesto.json"), "utf8"));
  const defMeta = manifesto.ontologiaDefinicoes;
  assert.ok(defMeta, "manifesto.json deve incluir ontologiaDefinicoes");

  assert.equal(defMeta.ontologia.namespaces.dv, "https://disasterlens.com.br/ontologia/definicoes#");
  assert.equal(manifesto.ontologia.namespaces.dominio, "urn:sld:ijdrr:gt050:");

  const ind = defMeta.indicadores;
  assert.equal(ind.trechosDistintos, 1970);
  assert.equal(ind.evidencias, 2046);
  assert.equal(ind.totalOcorrencias, 2046);
  assert.equal(ind.documentosDistintos, 1390);
  assert.equal(ind.paragrafosDistintos, 1989);
  assert.equal(ind.expressoesDistintas, 1069);
  assert.equal(ind.classes, 5);
  assert.equal(ind.individuos, 7396);
  assert.equal(ind.propriedades.objeto, 6);
  assert.equal(ind.propriedades.dados, 8);
  assert.equal(ind.triplasRdf, 42213);

  // Confirm no owl:sameAs is generated in definitions index or navigation map
  const idxRaw = fs.readFileSync(path.join(DIST_DIR, defMeta.artefatos.indice.caminho), "utf8");
  assert.equal(idxRaw.includes("http://www.w3.org/2002/07/owl#sameAs"), false);
});

test("Busca integrada, seção Definições de vulnerabilidade, visualizações, grafo progressivo e navegação entre ontologias", async () => {
  const { server, baseUrl, requestedPaths, failedPaths } = await startSubfolderServer();
  const win = new Window({ url: `${baseUrl}#/definicoes`, width: 1280, height: 900 });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;

  try {
    const store = new OntologyDataStore();
    await store.init();

    // 1. Lazy loading: init() must NOT fetch dados/definicoes/*
    assert.equal(
      requestedPaths.some((p) => p.includes("/dados/definicoes/")),
      false,
      "Carga inicial não deve baixar arquivos de definições"
    );

    // 2. Integrated global search returns both ontologies tagged with category & source
    const integratedRes = await searchIntegrated(store, { query: "fragilidade", source: "todas" });
    assert.ok(integratedRes.totalConcepts > 0, "Deve localizar termos no vocabulário principal");
    assert.ok(integratedRes.totalDefinitions > 0, "Deve localizar definições por conceitoExtraido");
    assert.ok(integratedRes.items.some((i) => i.kind === "conceito" && i.ontologiaOrigem.includes("Vocabulário")));
    assert.ok(integratedRes.items.some((i) => i.kind === "definicao" && i.ontologiaOrigem.includes("Definições")));

    // 3. Definitions search, sort, and frequency filter
    const byText = await searchDefinitions(store, { query: "social vulnerability" });
    assert.ok(byText.totalDefinitions > 0);
    assert.equal(byText.items[0].entry.textoDefinicao, "social vulnerability");

    const min5 = await searchDefinitions(store, { minOcorrencias: 5, sortBy: "documentos" });
    assert.ok(min5.totalDefinitions >= 5);
    for (const item of min5.items) {
      assert.ok(item.entry.ocorrencias >= 5);
    }

    // 4. Mount full "Definições de vulnerabilidade" UI
    const defIndexData = await store.getDefinitionsIndex();
    let navigatedMainConceptId = null;
    const defView = createDefinitionsView({
      store,
      defIndexData,
      initialSubTab: "explorar",
      onOpenMainConcept: (id) => {
        navigatedMainConceptId = id;
      },
    });
    win.document.body.appendChild(defView.element);

    await waitFor(() => win.document.querySelectorAll(".def-card").length > 0);

    // Verify methodological note and indicators panel are omitted from UI
    const bodyText = win.document.body.textContent;
    assert.equal(bodyText.includes("Nota metodológica:"), false);
    assert.equal(bodyText.includes("Indicadores quantitativos das ontologias"), false);
    assert.ok(bodyText.includes("1.970 trechos definidores encontrados"));

    // Expand evidences on first definition card -> loads shard on demand and shows documentoId & paragrafoId
    const firstCard = win.document.querySelector(".def-card");
    const toggleEvBtn = firstCard.querySelector(".obs-evidence-toggle");
    toggleEvBtn.click();
    await waitFor(() => firstCard.querySelectorAll(".evidence-item").length > 0);
    assert.ok(firstCard.textContent.includes("Documento de origem (documentoId)"));
    assert.ok(firstCard.textContent.includes("Parágrafo de origem (paragrafoId)"));

    // Click a cross-ontology navigation association link (non-equivalence)
    const navLink = win.document.querySelector(".expr-chip-linked a.inline-link");
    assert.ok(navLink, "Deve haver associação de navegação para termo do vocabulário principal");
    navLink.click();
    assert.ok(navigatedMainConceptId);

    // 5. Switch to "Visualizações analíticas" and verify all 5 visualizations render
    win.document.getElementById("def-tab-viz").click();
    await waitFor(() => win.document.querySelectorAll(".chart-card").length >= 5);
    const vizText = win.document.querySelector(".definitions-charts-grid").textContent;
    assert.ok(vizText.includes("Distribuição das definições por frequência"));
    assert.ok(vizText.includes("Definições com maior número de ocorrências"));
    assert.ok(vizText.includes("Definições presentes no maior número de documentos"));
    assert.ok(vizText.includes("Expressões conceituais mais recorrentes"));
    assert.ok(vizText.includes("Distribuição das definições por documento"));

    // 6. Confirm "Grafo das definições" tab and "Ver no grafo" buttons were removed
    assert.equal(win.document.getElementById("def-tab-grafo"), null);
    assert.equal(win.document.body.textContent.includes("Grafo das definições"), false);
    assert.equal(win.document.body.textContent.includes("Ver no grafo"), false);

    // 7. Reverse navigation from main Concept Sheet ("vulnerabilidade social") -> related definitions
    const vsSummary = store.searchEntries.find((e) => e.rotulo === "vulnerabilidade social");
    const vsDetail = await store.getConceptDetail(vsSummary.idx);
    win.document.body.textContent = "";
    const vsView = createConceptView({
      store,
      concept: vsDetail,
      initialTab: "ficha",
      onBackToSearch: () => {},
      onOpenConcept: () => {},
      onOpenDefinition: () => {},
    });
    win.document.body.appendChild(vsView.element);
    await waitFor(
      () =>
        win.document.querySelectorAll(".related-def-item").length > 0 &&
        win.document.querySelectorAll(".obs-card").length > 0
    );
    assert.ok(
      win.document.querySelector(".related-defs-card").textContent.includes("não representa equivalência ontológica")
    );

    assert.deepEqual(failedPaths, []);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
});
