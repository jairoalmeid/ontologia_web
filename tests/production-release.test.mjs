import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { Window } from "happy-dom";
import { buildOntologyModel, parseRdfXmlFile } from "../src/data-pipeline/owl-converter.mjs";
import { OntologyDataStore } from "../src/web/data-store.js";
import { createSearchView } from "../src/web/components/search-view.js";
import { createConceptView } from "../src/web/components/concept-view.js";
import { createGlobalGraphView } from "../src/web/components/global-graph-view.js";
import { createAboutView } from "../src/web/components/about-view.js";

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, "dist");
const ZIP_PATH = path.join(ROOT, "site-ontologia-hostinger.zip");

function startStaticServer(basePrefix = "") {
  const cleanPrefix = basePrefix.replace(/\/+$/, "");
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

    if (cleanPrefix) {
      if (!pathname.startsWith(`${cleanPrefix}/`)) {
        failedPaths.push({ pathname, status: 404 });
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      pathname = pathname.slice(cleanPrefix.length);
    }

    if (pathname === "/" || pathname.endsWith("/")) {
      pathname = path.posix.join(pathname, "index.html");
    }
    const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
    const fullPath = path.join(DIST_DIR, safe);

    if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      failedPaths.push({ pathname: urlObj.pathname, status: 404 });
      res.writeHead(404);
      res.end("404");
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(fullPath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}${cleanPrefix}/`,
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

async function runDeploymentVerification(basePrefix) {
  const { server, baseUrl, requestedPaths, failedPaths } = await startStaticServer(basePrefix);
  const win = new Window({ url: `${baseUrl}#/busca`, width: 1280, height: 900 });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;

  try {
    // 1. Core static assets & OWL download open with HTTP 200
    for (const rel of [
      "",
      "index.html",
      "assets/app.js",
      "assets/app.css",
      "dados/manifesto.json",
      "dados/indice-busca.json",
      "dados/relacoes/indice.json",
      "downloads/Vulnerabilidade_IJDRR.owl",
    ]) {
      const res = await fetch(`${baseUrl}${rel}`, { method: "HEAD" });
      assert.equal(res.status, 200, `[${basePrefix || "/"}] Recurso deve responder 200: ${rel}`);
    }

    // 2. Verify initial load fetches ONLY necessary index files (details loaded strictly on demand)
    requestedPaths.length = 0;
    const store = new OntologyDataStore();
    await store.init();
    assert.equal(
      requestedPaths.some(
        (p) =>
          p.includes("/dados/conceitos/") ||
          p.includes("/dados/observacoes/") ||
          p.includes("/dados/evidencias/")
      ),
      false,
      "Carga inicial não deve baixar partes de detalhes de conceitos, observações ou evidências"
    );

    // 3. Direct link to a concept (#/conceito/<id>) + simulated reload
    const terremotoSummary = store.searchEntries.find((e) => e.rotulo === "terremoto");
    assert.ok(terremotoSummary);
    const directUrl = `${baseUrl}#/conceito/${terremotoSummary.id}`;
    win.location.href = directUrl;
    const reloadedStore = new OntologyDataStore();
    await reloadedStore.init();
    const reloadedConcept = await reloadedStore.getConceptDetailById(terremotoSummary.id);
    assert.equal(reloadedConcept.rotuloPreferido, "terremoto");

    // Verify concept shard WAS loaded on demand now
    assert.equal(
      requestedPaths.some((p) => p.includes("/dados/conceitos/parte-")),
      true,
      "Detalhes de conceito devem ser carregados sob demanda ao abrir a ficha"
    );

    // 4. Verify About section renders cleanly without OWL download button
    const about = createAboutView({ store: reloadedStore });
    const dlLink = [...about.querySelectorAll("a")].find((a) =>
      a.textContent.includes("Baixar")
    );
    assert.equal(dlLink, undefined, "Interface não deve exibir botão para baixar OWL");

    // 5. Verify bundled app.js includes footer credit & updated labels and omits OWL download buttons, "Sobre os dados", and "Nota metodológica:"
    const bundleJs = await fsp.readFile(path.join(DIST_DIR, "assets/app.js"), "utf8");
    const decodedBundle = bundleJs
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
    assert.ok(decodedBundle.includes("Desenvolvido por Jairo Almeida"));
    assert.ok(decodedBundle.includes("Buscar termos"));
    assert.ok(decodedBundle.includes("Busque um termo"));
    assert.ok(decodedBundle.includes("Abrir o termo"));
    assert.ok(decodedBundle.includes("Como ler estes números"));
    assert.ok(decodedBundle.includes("Panorama em colunas"));
    assert.ok(decodedBundle.includes("Rede livre"));
    assert.ok(decodedBundle.includes("Ler como lista"));
    assert.ok(decodedBundle.includes("Voltar à vizinhança inicial"));
    assert.equal(decodedBundle.includes("Baixar ontologia OWL"), false);
    assert.equal(decodedBundle.includes("Baixar OWL"), false);
    assert.equal(decodedBundle.includes("Sobre os dados"), false);
    assert.equal(decodedBundle.includes("Nota metodológica:"), false);
    assert.equal(decodedBundle.includes("Grafo das definições"), false);

    assert.deepEqual(failedPaths, [], `[${basePrefix || "/"}] Não deve haver erros 404`);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
}

test("Publicação simulada na raiz do domínio (/) funciona via HTTP com carga sob demanda", async () => {
  await runDeploymentVerification("");
});

test("Publicação simulada em subpasta (/ontologia/) funciona via HTTP com carga sob demanda", async () => {
  await runDeploymentVerification("/ontologia");
});

test("Varredura completa de dist/: sem caminhos locais, localhost, chaves de API, BigQuery ou Gemini", async () => {
  const forbiddenPatterns = [
    { name: "caminho absoluto macOS (/Users/)", re: /\/Users\// },
    { name: "caminho file://", re: /file:\/\//i },
    { name: "localhost", re: /\blocalhost\b/i },
    { name: "127.0.0.1", re: /127\.0\.0\.1/ },
    { name: "BigQuery", re: /bigquery/i },
    { name: "Gemini / generativelanguage", re: /generativelanguage|GEMINI_API_KEY|\bgemini\b/i },
    { name: "chave de API Google (AIza...)", re: /AIza[0-9A-Za-z\-_]{20,}/ },
    { name: "URL externa em assets/index", re: /https?:\/\/(?!www\.w3\.org|disasterlens\.com\.br)/i },
  ];

  const filesToScan = [
    path.join(DIST_DIR, "index.html"),
    path.join(DIST_DIR, "assets/app.js"),
    path.join(DIST_DIR, "assets/app.css"),
    path.join(DIST_DIR, "dados/manifesto.json"),
    path.join(DIST_DIR, "dados/vocabulario.json"),
    path.join(DIST_DIR, "dados/relacoes/indice.json"),
  ];

  for (const filePath of filesToScan) {
    const content = await fsp.readFile(filePath, "utf8");
    for (const { name, re } of forbiddenPatterns) {
      assert.equal(
        re.test(content),
        false,
        `Conteúdo proibido (${name}) encontrado em ${path.relative(ROOT, filePath)}`
      );
    }
  }
});

test('Caso ponta a ponta + conferência no OWL: "terremotos" -> "terremoto" -> ameaça -> "vulnerabilidade sísmica" (Tipo: 45 ocorrências, 37 documentos)', async () => {
  // Part A: Cross-check directly against the real source OWL file
  const owlPath = fs.existsSync(path.join(ROOT, "dados-fonte/Vulnerabilidade_IJDRR.owl"))
    ? path.join(ROOT, "dados-fonte/Vulnerabilidade_IJDRR.owl")
    : path.join(ROOT, "Vulnerabilidade_IJDRR.owl");

  const parsedGraph = await parseRdfXmlFile(owlPath);
  const owlModel = buildOntologyModel(parsedGraph);

  const owlManifesto = JSON.parse(
    await fsp.readFile(path.join(DIST_DIR, "dados/manifesto.json"), "utf8")
  );
  assert.equal(owlManifesto.contagens.observacoes, owlModel.summary.observacoes);
  assert.equal(owlManifesto.contagens.ocorrencias, owlModel.summary.ocorrencias);
  assert.equal(owlManifesto.contagens.conceitos, owlModel.summary.conceitos);
  assert.deepEqual(owlManifesto.contagens.porSituacao, owlModel.summary.porSituacao);

  const owlTerremoto = owlModel.concepts.find((c) => c.rotuloPreferido === "terremoto");
  const owlVulnSismica = owlModel.concepts.find(
    (c) => c.rotuloPreferido === "vulnerabilidade sísmica"
  );
  const owlGrupoTipo = owlModel.grupos.find((g) => g.rotulo === "Tipo");
  assert.ok(owlTerremoto && owlVulnSismica && owlGrupoTipo);

  const owlTargetObs = owlModel.observations.find(
    (o) =>
      o.conceitoIdx === owlVulnSismica.idx &&
      o.ameacaIdx === owlTerremoto.idx &&
      o.grupoIdx === owlGrupoTipo.idx &&
      o.ocorrencias === 45 &&
      o.documentos === 37
  );
  assert.ok(
    owlTargetObs,
    'OWL deve conter observação de "vulnerabilidade sísmica" (grupo "Tipo", ameaça "terremoto") com 45 ocorrências e 37 documentos'
  );

  // Part B: Execute exact end-to-end UI journey over HTTP in /ontologia/
  const { server, baseUrl, failedPaths } = await startStaticServer("/ontologia");
  const win = new Window({ url: `${baseUrl}#/busca`, width: 1280, height: 900 });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;

  try {
    const store = new OntologyDataStore();
    await store.init();

    // 1. Search singular AND plural ("terremoto" and "terremotos")
    let openedId = null;
    const searchView = createSearchView({
      store,
      onOpenConcept: (id) => {
        openedId = id;
      },
    });
    win.document.body.appendChild(searchView.element);
    const input = win.document.getElementById("campo-busca");

    // Singular
    input.value = "terremoto";
    input.dispatchEvent(new win.Event("input"));
    await waitFor(
      () => win.document.querySelector(".result-title-link")?.textContent === "terremoto"
    );

    // Plural -> click to open "terremoto"
    input.value = "terremotos";
    input.dispatchEvent(new win.Event("input"));
    await waitFor(() =>
      [...win.document.querySelectorAll(".result-card")].some(
        (c) =>
          c.querySelector(".result-title-link")?.textContent === "terremoto" &&
          c.querySelector(".result-variants-matched")?.textContent.includes("terremotos")
      )
    );
    const terremotoLink = [...win.document.querySelectorAll(".result-title-link")].find(
      (a) => a.textContent === "terremoto"
    );
    terremotoLink.click();
    assert.equal(openedId, owlTerremoto.id);

    // 2. Open "terremoto" concept sheet and access "Observações que citam esta ameaça"
    const terremotoDetail = await store.getConceptDetailById(openedId);
    assert.ok(
      terremotoDetail.observacoesComoAmeaca.includes(owlTargetObs.idx),
      'Lista "Observações que citam esta ameaça" de terremoto deve conter a observação alvo de vulnerabilidade sísmica'
    );

    let clickedConceptFromHazard = null;
    win.document.body.textContent = "";
    const terremotoView = createConceptView({
      store,
      concept: terremotoDetail,
      initialTab: "ficha",
      onBackToSearch: () => {},
      onOpenConcept: (id) => {
        clickedConceptFromHazard = id;
      },
    });
    win.document.body.appendChild(terremotoView.element);

    // Filter "Observações que citam esta ameaça" by Grupo = Tipo to find "vulnerabilidade sísmica" quickly
    const ameacaSection = win.document.querySelector('section[aria-labelledby="obs-citando-ameaca"]');
    assert.ok(ameacaSection);
    const grupoFilterSel = ameacaSection.querySelector("select");
    const tipoOption = [...grupoFilterSel.options].find((o) => o.textContent === "Tipo");
    grupoFilterSel.value = tipoOption.value;
    grupoFilterSel.dispatchEvent(new win.Event("change"));

    await waitFor(() =>
      [...ameacaSection.querySelectorAll(".obs-concept-heading a")].some(
        (a) => a.textContent === "vulnerabilidade sísmica"
      )
    );
    const vulnLink = [...ameacaSection.querySelectorAll(".obs-concept-heading a")].find(
      (a) => a.textContent === "vulnerabilidade sísmica"
    );
    vulnLink.click();
    assert.equal(clickedConceptFromHazard, owlVulnSismica.id);

    // 3. Open "vulnerabilidade sísmica" sheet and confirm the specific Tipo observation has 45 ocorrências & 37 documentos
    const vulnDetail = await store.getConceptDetailById(clickedConceptFromHazard);
    win.document.body.textContent = "";
    const vulnView = createConceptView({
      store,
      concept: vulnDetail,
      initialTab: "ficha",
      onBackToSearch: () => {},
      onOpenConcept: () => {},
    });
    win.document.body.appendChild(vulnView.element);

    await waitFor(
      () =>
        win.document.querySelectorAll('section[aria-labelledby="obs-sobre-conceito"] .obs-card')
          .length === vulnDetail.observacoesComoConceito.length
    );

    const cards = [
      ...win.document.querySelectorAll('section[aria-labelledby="obs-sobre-conceito"] .obs-card'),
    ];
    const formattedObsNum = new Intl.NumberFormat("pt-BR").format(owlTargetObs.numero);
    const matchingCard = cards.find((card) => {
      const text = card.textContent;
      return (
        text.includes(`#${formattedObsNum}`) &&
        text.includes("Tipo") &&
        text.includes("terremoto") &&
        text.includes("45") &&
        text.includes("37")
      );
    });
    assert.ok(
      matchingCard,
      'Ficha de "vulnerabilidade sísmica" deve exibir a observação do grupo "Tipo" com 45 ocorrências e 37 documentos'
    );

    // 4. Verify graph preserves directed relations and allows returning to the concept tab
    win.document.getElementById("tab-grafo").click();
    await waitFor(() => win.document.querySelectorAll("svg.ontology-svg path").length > 0);
    const arrows = win.document.querySelectorAll("svg.ontology-svg path[marker-end]");
    assert.ok(arrows.length > 0, "Arestas do grafo devem preservar direção (marker-end)");
    win.document.getElementById("tab-ficha").click();
    assert.equal(win.document.querySelector(".concept-ficha-panel").hidden, false);

    // 5. Verify pending/unspecified & ambiguous records remain identified via Situação filter
    win.document.body.textContent = "";
    const filterView = createSearchView({ store, onOpenConcept: () => {} });
    win.document.body.appendChild(filterView.element);
    const sitSel = win.document.getElementById("filtro-situacao");
    const availableSituacoes = [...sitSel.options].map((o) => o.value).filter(Boolean);
    const nonDefinedSituacoes = availableSituacoes.filter((s) => s !== "Com classificação definida");
    assert.ok(nonDefinedSituacoes.includes("Ambíguo"));
    assert.ok(nonDefinedSituacoes.length >= 2);

    for (const sitLabel of nonDefinedSituacoes) {
      sitSel.value = sitLabel;
      sitSel.dispatchEvent(new win.Event("change"));
      await waitFor(() =>
        win.document.querySelector(".results-status-text")?.textContent.includes("observações correspondentes")
      );
      assert.ok(win.document.querySelectorAll(".result-card").length > 0);
    }

    assert.deepEqual(failedPaths, []);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
});

test("Layout mobile (390px): grafo abre diretamente na visualização em lista acessível e CSS responsivo está empacotado", async () => {
  const css = await fsp.readFile(path.join(DIST_DIR, "assets/app.css"), "utf8");
  assert.ok(css.includes("@media(max-width:640px)") || css.includes("@media (max-width: 640px)"));

  const { server, baseUrl } = await startStaticServer("/ontologia");
  const win = new Window({ url: `${baseUrl}#/busca`, width: 390, height: 844 });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;

  try {
    const store = new OntologyDataStore();
    await store.init();
    const terremoto = await store.getConceptDetail(
      store.searchEntries.find((e) => e.rotulo === "terremoto").idx
    );
    const view = createConceptView({
      store,
      concept: terremoto,
      initialTab: "grafo",
      onBackToSearch: () => {},
      onOpenConcept: () => {},
    });
    win.document.body.appendChild(view.element);
    await waitFor(() => win.document.querySelectorAll(".graph-list-item").length > 0);
    assert.ok(
      win.document.querySelector(".graph-list-view"),
      "Em tela de celular (390px), grafo deve abrir na visualização em lista acessível"
    );
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
});

test("Pacote site-ontologia-hostinger.zip contém index.html na raiz, sem pasta dist/ e sem .htaccess/.htpasswd", () => {
  assert.equal(fs.existsSync(ZIP_PATH), true, "site-ontologia-hostinger.zip deve existir na raiz do projeto");
  const raw = execFileSync("unzip", ["-Z1", ZIP_PATH], { encoding: "utf8" });
  const entries = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  assert.ok(entries.includes("index.html"), "index.html deve estar na raiz do ZIP");
  assert.ok(entries.includes("assets/app.js"));
  assert.ok(entries.includes("assets/app.css"));
  assert.ok(entries.includes("dados/manifesto.json"));
  assert.ok(entries.includes("dados/indice-busca.json"));
  assert.ok(entries.includes("dados/relacoes/grafo-geral.json"));
  assert.ok(entries.includes("dados/evidencias/parte-003.json"));
  assert.ok(entries.includes("downloads/Vulnerabilidade_IJDRR.owl"));

  assert.equal(
    entries.some((e) => e.startsWith("dist/")),
    false,
    "ZIP não deve conter pasta intermediária dist/"
  );
  assert.equal(
    entries.some((e) => /(^|\/)(\.htaccess|\.htpasswd|\.DS_Store|__MACOSX)/.test(e)),
    false,
    "ZIP não deve conter .htaccess, .htpasswd, .DS_Store ou __MACOSX"
  );
});

test("Grafo geral (#/grafo-geral): carrega sob demanda, exibe panorama SVG (3 grupos x 15 naturezas x ameaças), rede Canvas e lista acessível", async () => {
  const { server, baseUrl, requestedPaths, failedPaths } = await startStaticServer("/ontologia");
  const win = new Window({ url: `${baseUrl}#/grafo-geral`, width: 1280, height: 900 });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;

  try {
    const store = new OntologyDataStore();
    await store.init();
    assert.equal(
      requestedPaths.some((p) => p.includes("grafo-geral.json")),
      false,
      "grafo-geral.json não deve ser carregado na inicialização da busca"
    );

    const globalData = await store.getGlobalGraphData();
    assert.equal(globalData.arestasCausaisSinteticas, false);
    assert.equal(globalData.totais.grupos, store.vocabulario.grupos.length);
    assert.equal(globalData.totais.naturezas, store.vocabulario.naturezas.length);
    assert.ok(globalData.totais.conceitosNaRede >= 1000);

    let filteredTarget = null;
    let openedConcept = null;
    const view = createGlobalGraphView({
      store,
      globalData,
      onOpenConcept: (id) => {
        openedConcept = id;
      },
      onOpenFilteredSearch: (f) => {
        filteredTarget = f;
      },
    });
    win.document.body.appendChild(view.element);

    // 1. Panorama SVG renders all grupos, all naturezas, and Top 20 ameaças
    const svg = win.document.querySelector("svg.global-panorama-svg");
    assert.ok(svg);
    assert.equal(
      svg.querySelectorAll('.svg-node[data-node-key^="grupo:"]').length,
      store.vocabulario.grupos.length
    );
    assert.equal(
      svg.querySelectorAll('.svg-node[data-node-key^="natureza:"]').length,
      store.vocabulario.naturezas.length
    );
    assert.equal(svg.querySelectorAll('.svg-node[data-node-key^="termo:"]').length, 20);
    assert.ok(svg.textContent.includes("Ambíguo"));

    // Click "terremoto" in panorama SVG -> inspector opens with action buttons
    const terremotoNode = [...svg.querySelectorAll('.svg-node[data-node-key^="termo:"]')].find((n) =>
      n.getAttribute("aria-label")?.startsWith("terremoto ")
    );
    assert.ok(terremotoNode);
    terremotoNode.dispatchEvent(new win.Event("click"));
    assert.ok(win.document.querySelector(".graph-inspector").textContent.includes("terremoto"));
    const openFichaBtn = [...win.document.querySelectorAll(".inspector-actions button")].find((b) =>
      b.textContent.includes("Abrir ficha do conceito")
    );
    assert.ok(openFichaBtn);
    openFichaBtn.click();
    assert.ok(openedConcept);

    // 2. Switch to "Rede livre"
    const redeBtn = [...win.document.querySelectorAll(".seg-btn")].find((b) =>
      b.textContent === "Rede livre"
    );
    assert.ok(redeBtn);
    redeBtn.click();
    assert.ok(win.document.querySelector("canvas.global-network-canvas"));

    // 3. Switch to "Ler como lista" and trigger filtered search
    const listaBtn = [...win.document.querySelectorAll(".seg-btn")].find((b) =>
      b.textContent === "Ler como lista"
    );
    assert.ok(listaBtn);
    listaBtn.click();
    assert.ok(win.document.querySelectorAll(".global-list-block .graph-list-item").length >= 3);
    const searchTrigger = win.document.querySelector(".global-list-block .btn-link-inline");
    searchTrigger.click();
    assert.ok(filteredTarget);

    assert.deepEqual(failedPaths, []);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
});

test('Validação de evidências e documento_id: Observação #1.753 e preservação de trecho repetido em múltiplos documentos (#232)', async () => {
  const { server, baseUrl, requestedPaths, failedPaths } = await startStaticServer("/ontologia");
  const win = new Window({ url: `${baseUrl}#/busca`, width: 1280, height: 900 });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;

  try {
    const store = new OntologyDataStore();
    await store.init();

    // Open concept "pobreza" and expand Observação #1.753
    const pobrezaSummary = store.searchEntries.find((e) => e.rotulo === "pobreza");
    const pobrezaDetail = await store.getConceptDetail(pobrezaSummary.idx);
    const view = createConceptView({
      store,
      concept: pobrezaDetail,
      initialTab: "ficha",
      onBackToSearch: () => {},
      onOpenConcept: () => {},
    });
    win.document.body.appendChild(view.element);

    await waitFor(
      () => win.document.querySelector('article.obs-card[data-obs-numero="1753"]') !== null
    );

    const card1753 = win.document.querySelector('article.obs-card[data-obs-numero="1753"]');
    assert.ok(card1753.querySelector(".obs-number").textContent.includes("Observação #1.753"));

    // Evidence shard must NOT have been fetched before opening the observation details
    assert.equal(
      requestedPaths.some((p) => p.includes("/dados/evidencias/")),
      false,
      "Evidências devem ser carregadas apenas sob demanda"
    );

    const toggleBtn = card1753.querySelector(".obs-evidence-toggle");
    assert.ok(toggleBtn);
    assert.ok(toggleBtn.textContent.includes("(2)"));
    toggleBtn.click();

    await waitFor(() => card1753.querySelectorAll(".evidence-item").length === 2);

    const items = [...card1753.querySelectorAll(".evidence-item")].map((li) => ({
      trecho: li.querySelector(".evidence-trecho")?.textContent,
      label: li.querySelector(".evidence-origin-label")?.textContent,
      docId: li.querySelector(".evidence-doc-id")?.textContent,
      paragrafoId: li.dataset.paragrafoId,
      hasCopyBtn: Boolean(li.querySelector(".evidence-copy-btn")),
      hasExternalLink: li.querySelectorAll('a[href^="http"]').length > 0,
    }));

    const item1 = items.find((x) => x.trecho === "caused by higher levels of poverty");
    assert.ok(item1, 'Trecho "caused by higher levels of poverty" deve aparecer em #1.753');
    assert.equal(item1.label, "Documento de origem");
    assert.equal(
      item1.docId,
      "Analyzing-participatory-health-behavior-to-counte_2024_International-Journal"
    );
    assert.ok(item1.paragrafoId.length > 0);
    assert.equal(item1.hasCopyBtn, true);
    assert.equal(item1.hasExternalLink, false);

    const item2 = items.find(
      (x) =>
        x.trecho ===
        "areas with higher levels of poverty may lack the resources to effectively prepare for and recover from flood disasters."
    );
    assert.ok(
      item2,
      'Trecho "areas with higher levels of poverty may lack the resources to effectively prepare for and recover from flood disasters." deve aparecer em #1.753'
    );
    assert.equal(item2.label, "Documento de origem");
    assert.equal(
      item2.docId,
      "Quantifying-time-dependent-flood-resilience-index_2025_International-Journal"
    );
    assert.ok(item2.paragrafoId.length > 0);
    assert.notEqual(item1.paragrafoId, item2.paragrafoId);
    assert.equal(item2.hasCopyBtn, true);
    assert.equal(item2.hasExternalLink, false);

    // Multi-document identical trecho preservation check (Observação #232: "low literacy rates" in 2 distinct docs)
    const obs232Evs = await store.getObservationEvidences(231);
    const sameTrechoEvs = obs232Evs.filter((e) => e.trecho === "low literacy rates");
    assert.equal(sameTrechoEvs.length, 2, "Trecho idêntico em dois documentos deve preservar ambos os vínculos");
    assert.notEqual(sameTrechoEvs[0].documentoId, sameTrechoEvs[1].documentoId);
    assert.notEqual(sameTrechoEvs[0].paragrafoId, sameTrechoEvs[1].paragrafoId);

    // Verify all evidence requests stayed inside /ontologia/ with zero 404s
    assert.ok(requestedPaths.some((p) => p === "/ontologia/dados/evidencias/parte-003.json"));
    assert.deepEqual(failedPaths, []);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
});
