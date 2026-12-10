import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { Window } from "happy-dom";
import { OntologyDataStore } from "../src/web/data-store.js";
import { createSearchView } from "../src/web/components/search-view.js";
import { createConceptView } from "../src/web/components/concept-view.js";
import { createAboutView } from "../src/web/components/about-view.js";

const DIST_DIR = path.resolve(process.cwd(), "dist");
const BASE_PREFIX = "/ontologia";

function startSubfolderStaticServer() {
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

    if (!pathname.startsWith(`${BASE_PREFIX}/`)) {
      failedPaths.push({ pathname, status: 404 });
      res.writeHead(404);
      res.end("Not Found");
      return;
    }

    let rel = pathname.slice(BASE_PREFIX.length);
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
        baseUrl: `http://127.0.0.1:${port}${BASE_PREFIX}/`,
        requestedPaths,
        failedPaths,
      });
    });
  });
}

async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timeout aguardando atualização assíncrona do DOM.");
}

test("Navegação real ponta a ponta via HTTP em subpasta (/ontologia/) com terremoto, vulnerabilidade sísmica, inundação e pobreza", async () => {
  const { server, baseUrl, requestedPaths, failedPaths } = await startSubfolderStaticServer();
  const win = new Window({ url: `${baseUrl}#/busca`, width: 1280, height: 900 });

  // Bind globals for DOM helpers and relative URL resolution
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevFetch = globalThis.fetch;
  const fetchOptionsSeen = [];
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Node = win.Node;
  globalThis.fetch = (input, init) => {
    if (init) fetchOptionsSeen.push(init);
    return prevFetch(input, init);
  };

  try {
    // 1. Verify bundled static assets & OWL download work under subfolder /ontologia/
    for (const rel of ["", "assets/app.js", "assets/app.css", "dados/manifesto.json", "downloads/Vulnerabilidade_IJDRR.owl"]) {
      const res = await fetch(`${baseUrl}${rel}`, { method: "HEAD" });
      assert.equal(res.status, 200, `Recurso em subpasta deve responder 200: ${rel}`);
    }

    // Load real store via live HTTP fetch against /ontologia/
    const store = new OntologyDataStore();
    await store.init();

    // 2. Test Search View DOM: label binding, accent/case/variant tolerance, filters & clear
    const openedConcepts = [];
    const searchView = createSearchView({
      store,
      onOpenConcept: (id, opts) => openedConcepts.push({ id, ...opts }),
    });
    win.document.body.appendChild(searchView.element);

    const searchLabel = win.document.querySelector('label[for="campo-busca"]');
    assert.ok(searchLabel);
    assert.equal(searchLabel.textContent, "Busque um termo");

    const searchGlossary = win.document.querySelector(".search-panel details.glossary-disclosure");
    assert.ok(searchGlossary);
    assert.equal(searchGlossary.open, false, '"Como ler estes números" deve iniciar fechado na busca');
    assert.equal(searchGlossary.querySelector("summary").textContent, "Como ler estes números");
    assert.equal(searchGlossary.querySelectorAll(".glossary-item").length, 8);
    assert.ok(
      win.document
        .querySelector(".filters-fieldset")
        .textContent.includes("Os números entre parênteses contam observações agregadas, não termos.")
    );
    assert.equal(win.document.getElementById("filtro-ontologia"), null);
    assert.equal(win.document.querySelectorAll(".filter-help").length, 4);

    const input = win.document.getElementById("campo-busca");
    await waitFor(() => win.document.querySelectorAll(".result-card").length > 0);

    // Search "terremotos" (variant) -> finds "terremoto" with matched variant highlighted
    input.value = "terremotos";
    input.dispatchEvent(new win.Event("input"));
    await waitFor(() => {
      const cards = [...win.document.querySelectorAll(".result-card")];
      return cards.some(
        (c) =>
          c.querySelector(".result-title-link")?.textContent === "terremoto" &&
          c.querySelector(".result-variants-matched")?.textContent.includes("terremotos")
      );
    });

    // Search "vulnerabilidade sismica" (no accent) -> preserves "vulnerabilidade sísmica"
    input.value = "vulnerabilidade sismica";
    input.dispatchEvent(new win.Event("input"));
    await waitFor(
      () => win.document.querySelector(".result-title-link")?.textContent === "vulnerabilidade sísmica"
    );

    // Search "inundação" -> vocabulary card shows three-roles sentence & "Abrir o termo"; definition cards omit three-roles sentence
    input.value = "inundação";
    input.dispatchEvent(new win.Event("input"));
    await waitFor(
      () => win.document.querySelector(".result-title-link")?.textContent === "inundação"
    );
    const inundacaoCard = win.document.querySelector(".result-card:not(.result-card-definicao)");
    assert.ok(
      inundacaoCard.textContent.includes(
        "O mesmo termo entra de três jeitos. Como conceito, ele é o assunto do registro. Como ameaça de referência, outros assuntos citam esse perigo. Como subtipo, ele especifica a ameaça."
      )
    );
    assert.ok(
      [...inundacaoCard.querySelectorAll(".result-card-actions a")].some(
        (a) => a.textContent === "Abrir o termo"
      )
    );
    for (const defCard of win.document.querySelectorAll(".result-card-definicao")) {
      assert.equal(defCard.textContent.includes("O mesmo termo entra de três jeitos."), false);
    }

    // Clear + filter by ameaça=terremoto and natureza=Vulnerabilidade por ameaça
    const clearBtn = [...win.document.querySelectorAll("button")].find(
      (b) => b.textContent === "Limpar filtros"
    );
    clearBtn.click();
    await waitFor(() => input.value === "");

    const ameacaSel = win.document.getElementById("filtro-ameaca");
    const natSel = win.document.getElementById("filtro-natureza");
    const terremotoOpt = [...ameacaSel.options].find((o) => o.textContent.startsWith("terremoto ("));
    const natTargetOpt =
      [...natSel.options].find((o) => o.textContent.startsWith("Vulnerabilidade por ameaça (")) ||
      [...natSel.options].find((o) => o.textContent.startsWith("Ameaça ("));
    ameacaSel.value = terremotoOpt.value;
    ameacaSel.dispatchEvent(new win.Event("change"));
    natSel.value = natTargetOpt.value;
    natSel.dispatchEvent(new win.Event("change"));

    await waitFor(() =>
      win.document.querySelector(".results-status-text")?.textContent.includes("observações correspondentes aos filtros")
    );
    assert.ok(
      [...win.document.querySelectorAll(".result-title-link")].some(
        (a) => a.textContent === "vulnerabilidade sísmica"
      )
    );

    // Clear filters works cleanly
    clearBtn.click();
    await waitFor(() => ameacaSel.value === "" && natSel.value === "");

    // 3. Test Concept Sheet + Graph + Accessible List View on "terremoto"
    const terremotoSummary = store.searchEntries.find((e) => e.rotulo === "terremoto");
    const terremotoDetail = await store.getConceptDetail(terremotoSummary.idx);
    win.document.body.textContent = "";
    const terremotoView = createConceptView({
      store,
      concept: terremotoDetail,
      initialTab: "ficha",
      onBackToSearch: () => {},
      onOpenConcept: (id, opts) => openedConcepts.push({ id, ...opts }),
    });
    win.document.body.appendChild(terremotoView.element);

    await waitFor(() => win.document.querySelectorAll(".obs-card").length >= 6);
    const headings = [...win.document.querySelectorAll("h2")].map((h) => h.textContent);
    assert.ok(headings.some((h) => h.startsWith("Observações sobre este conceito (6)")));
    assert.ok(headings.some((h) => h.startsWith("Observações que citam esta ameaça (3.296)")));
    assert.ok(win.document.body.textContent.includes("Diferença entre ocorrências e documentos:"));

    // Switch to Graph tab on "terremoto"
    const grafoTabBtn = win.document.getElementById("tab-grafo");
    grafoTabBtn.click();
    await waitFor(() => win.document.querySelectorAll("svg.ontology-svg .svg-node").length > 0);

    const svgText = win.document.querySelector("svg.ontology-svg").textContent;
    assert.ok(svgText.includes("tem rótulo preferido"));
    assert.ok(svgText.includes("tem ameaça de referência"));
    assert.ok(svgText.includes("tem subtipo de ameaça"));
    assert.ok(svgText.includes("tem natureza atribuída"));
    assert.ok(svgText.includes("pertence ao grupo"));

    // Verify scope pills include conceito, ameaça, AND subtipo
    const scopeTexts = [...win.document.querySelectorAll(".graph-scope-bar .scope-pill-btn")].map(
      (b) => b.textContent
    );
    assert.ok(scopeTexts.some((t) => t.startsWith("Observações sobre este conceito")));
    assert.ok(scopeTexts.some((t) => t.startsWith("Observações que citam esta ameaça")));
    assert.ok(scopeTexts.some((t) => t.startsWith("Observações que citam este subtipo de ameaça")));

    // Verify single Termo identity for "terremoto" (no duplicate Termo node when acting as conceito + ameaça + subtipo)
    const terremotoNodes = [
      ...win.document.querySelectorAll('svg.ontology-svg .svg-node[data-node-kind="termo"]'),
    ].filter((n) => n.getAttribute("aria-label")?.endsWith(": terremoto"));
    assert.equal(terremotoNodes.length, 1, 'Termo "terremoto" deve manter identidade única no grafo');
    assert.equal(terremotoNodes[0].getAttribute("data-node-key"), `term:${terremotoSummary.idx}`);

    // Verify bounded initial nodes (up to 4 per role across 3 roles = <= 12) & "Mostrar mais" for ameaça and subtipo
    const initialObsNodes = win.document.querySelectorAll("svg.ontology-svg .svg-node-observacao").length;
    assert.ok(initialObsNodes <= 12, `Grafo inicial deve limitar observações (obtido ${initialObsNodes})`);
    const showMoreSubtipoBtn = [...win.document.querySelectorAll(".graph-more-bar button")].find((b) =>
      b.textContent.includes("Mostrar mais citando este subtipo")
    );
    assert.ok(showMoreSubtipoBtn, 'Botão "Mostrar mais citando este subtipo" deve estar disponível para terremoto');
    const showMoreBtn = [...win.document.querySelectorAll(".graph-more-bar button")].find((b) =>
      b.textContent.includes("Mostrar mais citando esta ameaça")
    );
    assert.ok(showMoreBtn, 'Botão "Mostrar mais" deve estar disponível para terremoto');
    showMoreBtn.click();
    await waitFor(
      () => win.document.querySelectorAll("svg.ontology-svg .svg-node-observacao").length > initialObsNodes
    );

    // Toggle to accessible list view equivalent to the graph
    const listToggleBtn = [...win.document.querySelectorAll(".seg-btn")].find((b) =>
      b.textContent === "Ler como lista"
    );
    assert.ok(listToggleBtn, 'Botão "Ler como lista" deve estar presente no grafo do termo');
    assert.ok(
      [...win.document.querySelectorAll(".graph-toolbar button")].some(
        (b) => b.textContent === "Voltar à vizinhança inicial"
      )
    );
    listToggleBtn.click();
    await waitFor(() => win.document.querySelectorAll(".graph-list-item").length > initialObsNodes);
    const listText = win.document.querySelector(".graph-list-view").textContent;
    assert.ok(listText.includes("tem rótulo preferido"));
    assert.ok(listText.includes("tem ameaça de referência"));
    assert.ok(listText.includes("tem natureza atribuída"));
    assert.ok(listText.includes("pertence ao grupo"));

    // 4. Test Concept Sheet for "vulnerabilidade sísmica" and "inundação"
    for (const targetLabel of ["vulnerabilidade sísmica", "inundação"]) {
      const s = store.searchEntries.find((e) => e.rotulo === targetLabel);
      const d = await store.getConceptDetail(s.idx);
      win.document.body.textContent = "";
      const view = createConceptView({
        store,
        concept: d,
        initialTab: "ficha",
        onBackToSearch: () => {},
        onOpenConcept: () => {},
      });
      win.document.body.appendChild(view.element);
      await waitFor(
        () =>
          win.document.querySelectorAll('section[aria-labelledby="obs-sobre-conceito"] .obs-card')
            .length > 0 &&
          (targetLabel !== "inundação" ||
            win.document.querySelectorAll('section[aria-labelledby="obs-citando-ameaca"] .obs-card')
              .length > 0)
      );
      assert.equal(win.document.querySelector("h1.concept-title").textContent, targetLabel);
      if (targetLabel === "inundação") {
        const hs = [...win.document.querySelectorAll("h2")].map((h) => h.textContent);
        const ameacaIdx = hs.findIndex((h) => h.startsWith("Observações que citam esta ameaça (4.418)"));
        const conceitoIdx = hs.findIndex((h) => h.startsWith("Observações sobre este conceito (5)"));
        const subtipoIdx = hs.findIndex((h) => h.startsWith("Observações que citam este subtipo de ameaça"));
        assert.ok(ameacaIdx >= 0 && conceitoIdx >= 0 && subtipoIdx >= 0);
        assert.ok(ameacaIdx < conceitoIdx && ameacaIdx < subtipoIdx, "Ameaça deve vir antes de conceito e subtipo");

        const summaryP = win.document.querySelector(".concept-role-summary");
        assert.equal(
          summaryP.textContent,
          "Neste corpus, inundação entra sobretudo como ameaça de referência (4.418 observações). Como assunto do registro há 5 observações (235 ocorrências). Como subtipo, 1.865."
        );
        assert.equal(win.document.querySelector(".concept-header-card .concept-iri"), null);
        const techCard = win.document.querySelector(".technical-id-card");
        assert.ok(techCard);
        assert.equal(techCard.querySelector(".technical-id-heading").textContent, "Identificador técnico");
        assert.ok(techCard.querySelector(".concept-iri code").textContent.includes("urn:sld:ijdrr"));

        const fichaGlossary = win.document.querySelector(".concept-header-card details.glossary-disclosure");
        assert.ok(fichaGlossary);
        assert.equal(fichaGlossary.open, false);

        const conceitoTitle = win.document.querySelector(
          'section[aria-labelledby="obs-sobre-conceito"] .obs-card-title-wrap'
        ).textContent;
        assert.match(conceitoTitle, /^Observação #[\d.]+ · inundação · .+/);
        const ameacaTitle = win.document.querySelector(
          'section[aria-labelledby="obs-citando-ameaca"] .obs-card-title-wrap'
        ).textContent;
        assert.match(ameacaTitle, /^Observação #[\d.]+ · .+ · .+/);
      }
    }

    // 5. Test Concept Sheet for "pobreza": preserves Grupo original vs Natureza atribuída across multiple interpretations
    const pobrezaSummary = store.searchEntries.find((e) => e.rotulo === "pobreza");
    const pobrezaDetail = await store.getConceptDetail(pobrezaSummary.idx);
    win.document.body.textContent = "";
    const pobrezaView = createConceptView({
      store,
      concept: pobrezaDetail,
      initialTab: "ficha",
      onBackToSearch: () => {},
      onOpenConcept: () => {},
    });
    win.document.body.appendChild(pobrezaView.element);
    await waitFor(
      () =>
        win.document.querySelectorAll('section[aria-labelledby="obs-sobre-conceito"] .obs-card')
          .length === 8
    );
    assert.equal(
      win.document.querySelectorAll('section[aria-labelledby="obs-citando-ameaca"] .obs-card')
        .length,
      1
    );

    const pobrezaText = win.document.body.textContent;
    assert.ok(pobrezaText.includes("Nenhuma delas é eleita como verdade global"));
    assert.ok(pobrezaText.includes("Causa ou fator"));
    assert.ok(pobrezaText.includes("Dimensão"));
    assert.ok(pobrezaText.includes("Tipo"));
    assert.ok(pobrezaText.includes("Vulnerabilidade por entidade"));

    // 6. Test "Sobre os dados" section (sem botão de download do OWL)
    const aboutEl = createAboutView({ store });
    win.document.body.appendChild(aboutEl);
    assert.ok(aboutEl.textContent.includes("International Journal of Disaster Risk Reduction (IJDRR)"));
    assert.ok(aboutEl.textContent.includes("estritamente maior que 0,50"));
    assert.ok(aboutEl.textContent.includes("as relações exibidas representam a classificação das observações no corpus"));
    const dlLink = [...aboutEl.querySelectorAll("a")].find((a) =>
      a.textContent.includes("Baixar")
    );
    assert.equal(dlLink, undefined, "Botão de download do OWL não deve estar presente na interface");

    // Every data fetch must send same-origin credentials (for Hostinger HTTP Basic Auth) and disable offline HTTP cache
    const dataFetchCalls = fetchOptionsSeen.filter((opts) => opts.method !== "HEAD");
    assert.ok(dataFetchCalls.length > 0);
    for (const opts of dataFetchCalls) {
      assert.equal(opts.credentials, "same-origin");
      assert.equal(opts.cache, "no-store");
    }

    // Every single requested path must stay strictly inside /ontologia/ with zero 404s
    assert.ok(requestedPaths.length > 0);
    for (const p of requestedPaths) {
      assert.ok(p.startsWith(`${BASE_PREFIX}/`), `Requisição escapou da subpasta protegida: ${p}`);
    }
    assert.deepEqual(failedPaths, [], "Nenhuma requisição HTTP deve falhar na navegação em subpasta");
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    win.happyDOM.close();
    server.close();
  }
});
