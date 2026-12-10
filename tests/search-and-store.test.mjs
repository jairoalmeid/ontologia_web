import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { OntologyDataStore } from "../src/web/data-store.js";
import { searchConcepts } from "../src/web/search-engine.js";

const DIST_DIR = path.resolve(process.cwd(), "dist");

async function createNodeStore() {
  const store = new OntologyDataStore(async (relPath) => {
    const full = path.join(DIST_DIR, relPath);
    return JSON.parse(await fs.readFile(full, "utf8"));
  });
  await store.init();
  return store;
}

test("Busca tolerante a acentos/maiúsculas e variantes: terremoto, terremotos, vulnerabilidade sísmica, inundação e pobreza", async () => {
  const store = await createNodeStore();

  // "terremoto" and "terremotos" (variant) both find "terremoto"
  const resSingular = await searchConcepts(store, { query: "TERREMOTO" });
  const resPlural = await searchConcepts(store, { query: "terremotos" });
  assert.equal(resSingular.items[0].entry.rotulo, "terremoto");
  const terremotoFromPlural = resPlural.items.find((i) => i.entry.rotulo === "terremoto");
  assert.ok(terremotoFromPlural, 'Busca por "terremotos" deve localizar "terremoto"');
  assert.ok(terremotoFromPlural.matchedVariants.includes("terremotos"));

  // Accent-insensitive search preserves original Portuguese spelling
  const resSismica = await searchConcepts(store, { query: "vulnerabilidade sismica" });
  assert.equal(resSismica.items[0].entry.rotulo, "vulnerabilidade sísmica");

  const resInundacao = await searchConcepts(store, { query: "INUNDACAO" });
  assert.equal(resInundacao.items[0].entry.rotulo, "inundação");

  const resPobreza = await searchConcepts(store, { query: "pobreza" });
  assert.equal(resPobreza.items[0].entry.rotulo, "pobreza");
});

test("Filtros combinados por ameaça de referência (terremoto) + natureza respondem à pergunta de pesquisa no nível das observações", async () => {
  const store = await createNodeStore();
  const terremoto = store.ameacasResumo.find((a) => a.rotulo === "terremoto");
  const natAlvo =
    store.vocabulario.naturezas.find((n) => n.rotulo === "Vulnerabilidade por ameaça") ||
    store.vocabulario.naturezas.find((n) => n.rotulo === "Ameaça");
  assert.ok(terremoto && natAlvo);

  const res = await searchConcepts(store, {
    ameacaIdx: String(terremoto.idx),
    naturezaIdx: String(natAlvo.idx),
  });
  assert.ok(res.totalConcepts > 0);
  assert.ok(res.totalMatchingObservations > 0);
  assert.ok(
    res.items.some((i) => i.entry.rotulo === "vulnerabilidade sísmica"),
    'Filtro ameaça=terremoto + natureza correspondente deve incluir "vulnerabilidade sísmica"'
  );
});

test('Ficha de "terremoto" e "inundação" separam observações sobre o conceito e observações que citam a ameaça', async () => {
  const store = await createNodeStore();

  for (const label of ["terremoto", "inundação"]) {
    const summary = store.searchEntries.find((e) => e.rotulo === label);
    assert.ok(summary);
    const detail = await store.getConceptDetail(summary.idx);
    assert.ok(detail.observacoesComoConceito.length > 0);
    assert.ok(detail.observacoesComoAmeaca.length > 100);
    const obsSobre = await store.getObservationsByIndices(detail.observacoesComoConceito);
    assert.equal(obsSobre.length, detail.observacoesComoConceito.length);
  }
});

test('Ficha de "pobreza" preserva a diferença entre grupo original de extração e natureza atribuída em múltiplas interpretações', async () => {
  const store = await createNodeStore();
  const pobrezaSummary = store.searchEntries.find((e) => e.rotulo === "pobreza");
  assert.ok(pobrezaSummary);

  const pobreza = await store.getConceptDetail(pobrezaSummary.idx);
  const obsList = await store.getObservationsByIndices(pobreza.observacoesComoConceito);

  assert.equal(obsList.length, 8);

  const gruposDistintos = new Set(obsList.map((o) => store.getGrupo(o.grupoIdx)?.rotulo));
  const naturezasDistintas = new Set(obsList.map((o) => store.getNatureza(o.naturezaIdx)?.rotulo));

  assert.ok(gruposDistintos.size > 1, "pobreza deve preservar múltiplos grupos de extração");
  assert.ok(naturezasDistintas.size > 1, "pobreza deve preservar múltiplas naturezas atribuídas");

  // Confirm group !== nature in observations (e.g. Grupo "Causa ou fator" with Natureza "Vulnerabilidade por dimensão")
  const hasDistinctGroupAndNature = obsList.some(
    (o) => store.getGrupo(o.grupoIdx)?.rotulo !== store.getNatureza(o.naturezaIdx)?.rotulo
  );
  assert.equal(hasDistinctGroupAndNature, true);
  assert.equal("documentos" in pobreza, false);
});

test("Nenhum recurso externo (CDN), cache offline, service worker, login JS ou .htaccess/.htpasswd existe em dist/", async () => {
  const html = await fs.readFile(path.join(DIST_DIR, "index.html"), "utf8");
  const css = await fs.readFile(path.join(DIST_DIR, "assets/app.css"), "utf8");
  const js = await fs.readFile(path.join(DIST_DIR, "assets/app.js"), "utf8");

  assert.equal(/https?:\/\//i.test(html), false, "index.html não deve referenciar CDN externa");
  assert.equal(/https?:\/\//i.test(css), false, "app.css não deve referenciar fontes/CDN externas");
  assert.equal(/(href|src)=["']\//i.test(html), false, "index.html deve usar apenas caminhos relativos");

  // Sem service worker, armazenamento offline ou formulário de login em JS
  for (const forbidden of [
    "serviceWorker",
    "localStorage",
    "sessionStorage",
    "indexedDB",
    "caches.open",
    'type="password"',
    "htpasswd",
  ]) {
    assert.equal(js.includes(forbidden), false, `app.js não deve conter "${forbidden}"`);
    assert.equal(html.includes(forbidden), false, `index.html não deve conter "${forbidden}"`);
  }

  // Verificar recursivamente que dist/ não gera .htaccess, .htpasswd nem service worker
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      assert.notEqual(entry.name, ".htaccess", "dist/ não deve gerar .htaccess (preservar configuração da Hostinger)");
      assert.notEqual(entry.name, ".htpasswd", "dist/ não deve conter .htpasswd");
      assert.equal(/^(sw|service-worker)\./i.test(entry.name), false, "dist/ não deve conter service worker");
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name));
      }
    }
  }
  await walk(DIST_DIR);
});
