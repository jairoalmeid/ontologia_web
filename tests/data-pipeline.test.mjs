import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildOntologyModel, parseRdfXmlFile } from "../src/data-pipeline/owl-converter.mjs";
import { emitStaticData } from "../src/data-pipeline/emit-dist.mjs";
import { validateDist } from "../src/data-pipeline/validate-dist.mjs";

const DIST_DIR = path.resolve(process.cwd(), "dist");

async function readJson(relPath, baseDir = DIST_DIR) {
  return JSON.parse(await fs.readFile(path.join(baseDir, relPath), "utf8"));
}

function padPart(n) {
  return String(n).padStart(3, "0");
}

test("Validação completa da exportação IJDRR atual em dist/ (33.939 observações e 48.365 ocorrências)", async () => {
  const result = await validateDist(DIST_DIR, {
    expectedTotals: {
      observacoes: 33939,
      ocorrencias: 48365,
    },
  });

  assert.equal(result.valido, true, `Erros de validação:\n${result.erros.join("\n")}`);
  assert.equal(result.resumo.observacoes, 33939);
  assert.equal(result.resumo.ocorrencias, 48365);
  assert.equal(result.resumo.porSituacao["Com classificação definida"], 33716);
  assert.equal(
    result.resumo.porSituacao["Pendente"] ?? result.resumo.porSituacao["Não informada"],
    183
  );
  assert.equal(result.resumo.porSituacao["Ambíguo"], 40);
  assert.ok(result.resumo.conceitosComMultiplasInterpretacoes > 0);
});

test("Navegação bidirecional: observação -> ameaça e ameaça -> observações", async () => {
  const searchIndex = await readJson("dados/indice-busca.json");
  const relIndex = await readJson("dados/relacoes/indice.json");
  const obs0Shard = await readJson("dados/observacoes/parte-000.json");

  // linha/4: desmatamento -> ameaca: inundação, subtipo: inundação fluvial
  const obs4 = obs0Shard.itens.find((o) => o.iri === "urn:sld:ijdrr:gt050:linha/4");
  assert.ok(obs4, "Observação linha/4 deve existir");
  assert.notEqual(obs4.ameacaIdx, null);
  assert.notEqual(obs4.subtipoIdx, null);

  // Forward relation check in diretas shard
  const dirPart = Math.floor(obs4.idx / relIndex.diretas.tamanhoParte);
  const dirShard = await readJson(`dados/relacoes/diretas/parte-${padPart(dirPart)}.json`);
  const dirRow = dirShard.itens.find((r) => r[0] === obs4.idx);
  assert.ok(dirRow);
  assert.equal(dirRow[4], obs4.ameacaIdx);
  assert.equal(dirRow[5], obs4.subtipoIdx);

  // Resolve hazard label from search index
  const ameacaTuple = searchIndex.itens[obs4.ameacaIdx];
  assert.equal(ameacaTuple[1], "inundação");

  // Inverse relation check: from inundação back to linha/4
  const invMeta = relIndex.propriedades.ameaca.inversa;
  const invPart = Math.floor(obs4.ameacaIdx / invMeta.tamanhoBloco);
  const invShard = await readJson(`${invMeta.diretorio}/parte-${padPart(invPart)}.json`);
  const referencingObs = invShard.itens[String(obs4.ameacaIdx)];
  assert.ok(Array.isArray(referencingObs));
  assert.ok(referencingObs.includes(obs4.idx), "Índice inverso da ameaça deve conter a observação linha/4");
  assert.equal(referencingObs.length, 4418);
});

test("Busca por variante localiza o conceito correspondente no índice leve", async () => {
  const searchIndex = await readJson("dados/indice-busca.json");

  const findByVariant = (query) =>
    searchIndex.itens
      .map((row, idx) => ({ idx, id: row[0], rotulo: row[1], variantes: row[2] }))
      .filter((item) => item.variantes.includes(query));

  const tremores = findByVariant("tremores de terra");
  assert.ok(tremores.some((c) => c.rotulo === "terremoto"));

  const escorregamentos = findByVariant("escorregamentos");
  assert.ok(escorregamentos.some((c) => c.rotulo === "deslizamento de terra"));

  const fundos = findByVariant("falta de fundos");
  assert.ok(fundos.some((c) => c.rotulo === "falta de recurso financeiro"));
});

test("Preserva múltiplas interpretações por conceito, registros pendentes/ambíguos e UTF-8 íntegro", async () => {
  const searchIndex = await readJson("dados/indice-busca.json");

  // Concept with multiple interpretations (pobreza)
  const pobrezaIdx = searchIndex.itens.findIndex((row) => row[1] === "pobreza");
  assert.ok(pobrezaIdx >= 0);
  const pobrezaPart = Math.floor(pobrezaIdx / searchIndex.tamanhoParteConceitos);
  const pobrezaShard = await readJson(`dados/conceitos/parte-${padPart(pobrezaPart)}.json`);
  const pobreza = pobrezaShard.itens.find((c) => c.idx === pobrezaIdx);
  assert.ok(pobreza.observacoesComoConceito.length > 1);
  assert.ok(pobreza.interpretacoesObservadas.naturezas.length > 1);
  assert.equal("documentos" in pobreza, false);
  assert.equal("totalDocumentos" in pobreza, false);

  // Verify previously chunk-boundary UTF-8 observations are intact
  const obs7228Idx = 7227;
  const shard7228 = await readJson(`dados/observacoes/parte-${padPart(Math.floor(obs7228Idx / 500))}.json`);
  const obs7228 = shard7228.itens.find((o) => o.iri === "urn:sld:ijdrr:gt050:linha/7228");
  assert.equal(obs7228.situacao, "Com classificação definida");

  const obs33721Idx = 33720;
  const shard33721 = await readJson(`dados/observacoes/parte-${padPart(Math.floor(obs33721Idx / 500))}.json`);
  const obs33721 = shard33721.itens.find((o) => o.iri === "urn:sld:ijdrr:gt050:linha/33721");
  assert.deepEqual(obs33721.variantes, ["vulnerabilidade à subestimação de ameaças"]);
});

test("Suporte a futuras versões do OWL com outros totais, namespace distinto e proteção contra valores 'null'", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "disasterlens-test-"));
  const owlPath = path.join(tmpDir, "ontologia_v2.owl");
  const outDir = path.join(tmpDir, "dist");

  const sampleOwl = `<?xml version="1.0" encoding="utf-8"?>
<rdf:RDF
  xmlns:ij="urn:sld:ijdrr:v2:"
  xmlns:owl="http://www.w3.org/2002/07/owl#"
  xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
  xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"
  xmlns:skos="http://www.w3.org/2004/02/skos/core#">
  <owl:Ontology rdf:about="urn:sld:ijdrr:v2">
    <rdfs:label>Ontologia de teste v2</rdfs:label>
  </owl:Ontology>
  <owl:Class rdf:about="urn:sld:ijdrr:v2:Observacao"><rdfs:label>Observação agregada</rdfs:label></owl:Class>
  <owl:Class rdf:about="urn:sld:ijdrr:v2:Termo"><rdfs:label>Termo</rdfs:label><rdfs:subClassOf rdf:resource="http://www.w3.org/2004/02/skos/core#Concept"/></owl:Class>
  <owl:Class rdf:about="urn:sld:ijdrr:v2:Grupo"><rdfs:label>Grupo</rdfs:label></owl:Class>
  <owl:Class rdf:about="urn:sld:ijdrr:v2:Natureza"><rdfs:label>Natureza</rdfs:label></owl:Class>
  <owl:ObjectProperty rdf:about="urn:sld:ijdrr:v2:conceito"><rdfs:label>tem rótulo preferido</rdfs:label></owl:ObjectProperty>
  <owl:ObjectProperty rdf:about="urn:sld:ijdrr:v2:ameaca"><rdfs:label>tem ameaça de referência</rdfs:label></owl:ObjectProperty>
  <owl:ObjectProperty rdf:about="urn:sld:ijdrr:v2:subtipo"><rdfs:label>tem subtipo de ameaça</rdfs:label></owl:ObjectProperty>
  <owl:ObjectProperty rdf:about="urn:sld:ijdrr:v2:grupo"><rdfs:label>pertence ao grupo</rdfs:label></owl:ObjectProperty>
  <owl:ObjectProperty rdf:about="urn:sld:ijdrr:v2:natureza"><rdfs:label>tem natureza atribuída</rdfs:label></owl:ObjectProperty>
  <owl:DatatypeProperty rdf:about="urn:sld:ijdrr:v2:ocorrencias"/>
  <owl:DatatypeProperty rdf:about="urn:sld:ijdrr:v2:paragrafos"/>
  <owl:DatatypeProperty rdf:about="urn:sld:ijdrr:v2:documentos"/>
  <owl:DatatypeProperty rdf:about="urn:sld:ijdrr:v2:percentual_no_grupo"/>
  <owl:DatatypeProperty rdf:about="urn:sld:ijdrr:v2:situacao"/>
  <owl:DatatypeProperty rdf:about="urn:sld:ijdrr:v2:variantes"/>

  <ij:Grupo rdf:about="urn:sld:ijdrr:v2:Grupo/causa"><rdfs:label>Causa ou fator</rdfs:label></ij:Grupo>
  <ij:Grupo rdf:about="urn:sld:ijdrr:v2:Grupo/tipo"><rdfs:label>Tipo</rdfs:label></ij:Grupo>
  <ij:Natureza rdf:about="urn:sld:ijdrr:v2:Natureza/dim"><rdfs:label>Vulnerabilidade por dimensão</rdfs:label></ij:Natureza>
  <ij:Natureza rdf:about="urn:sld:ijdrr:v2:Natureza/pend"><rdfs:label>Pendente</rdfs:label></ij:Natureza>
  <ij:Natureza rdf:about="urn:sld:ijdrr:v2:Natureza/amb"><rdfs:label>Ambíguo</rdfs:label></ij:Natureza>

  <ij:Termo rdf:about="urn:sld:ijdrr:v2:Termo/pobreza">
    <rdfs:label>pobreza</rdfs:label>
    <skos:prefLabel>pobreza</skos:prefLabel>
  </ij:Termo>
  <ij:Termo rdf:about="urn:sld:ijdrr:v2:Termo/enchente">
    <rdfs:label>enchente</rdfs:label>
    <skos:prefLabel>enchente</skos:prefLabel>
  </ij:Termo>
  <!-- Termo com literal "null" não deve gerar conceito chamado "null" -->
  <ij:Termo rdf:about="urn:sld:ijdrr:v2:Termo/nulo">
    <rdfs:label>null</rdfs:label>
    <skos:prefLabel>null</skos:prefLabel>
  </ij:Termo>

  <ij:Observacao rdf:about="urn:sld:ijdrr:v2:linha/1">
    <rdfs:label>1 · pobreza · Causa ou fator</rdfs:label>
    <ij:conceito rdf:resource="urn:sld:ijdrr:v2:Termo/pobreza"/>
    <ij:grupo rdf:resource="urn:sld:ijdrr:v2:Grupo/causa"/>
    <ij:natureza rdf:resource="urn:sld:ijdrr:v2:Natureza/dim"/>
    <ij:ameaca rdf:resource="urn:sld:ijdrr:v2:Termo/enchente"/>
    <ij:ocorrencias rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">10</ij:ocorrencias>
    <ij:paragrafos rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">9</ij:paragrafos>
    <ij:documentos rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">7</ij:documentos>
    <ij:percentual_no_grupo rdf:datatype="http://www.w3.org/2001/XMLSchema#decimal">0.5</ij:percentual_no_grupo>
    <ij:situacao>Com classificação definida</ij:situacao>
    <ij:variantes>pobreza / pobreza extrema / null</ij:variantes>
  </ij:Observacao>

  <ij:Observacao rdf:about="urn:sld:ijdrr:v2:linha/2">
    <rdfs:label>2 · pobreza · Tipo</rdfs:label>
    <ij:conceito rdf:resource="urn:sld:ijdrr:v2:Termo/pobreza"/>
    <ij:grupo rdf:resource="urn:sld:ijdrr:v2:Grupo/tipo"/>
    <ij:natureza rdf:resource="urn:sld:ijdrr:v2:Natureza/pend"/>
    <ij:ocorrencias rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">5</ij:ocorrencias>
    <ij:paragrafos rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">5</ij:paragrafos>
    <ij:documentos rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">4</ij:documentos>
    <ij:percentual_no_grupo rdf:datatype="http://www.w3.org/2001/XMLSchema#decimal">0.25</ij:percentual_no_grupo>
    <ij:situacao>Pendente</ij:situacao>
    <ij:variantes>baixa renda familiar</ij:variantes>
  </ij:Observacao>

  <ij:Observacao rdf:about="urn:sld:ijdrr:v2:linha/3">
    <rdfs:label>3 · enchente · Causa ou fator</rdfs:label>
    <ij:conceito rdf:resource="urn:sld:ijdrr:v2:Termo/enchente"/>
    <ij:grupo rdf:resource="urn:sld:ijdrr:v2:Grupo/causa"/>
    <ij:natureza rdf:resource="urn:sld:ijdrr:v2:Natureza/amb"/>
    <ij:ocorrencias rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">2</ij:ocorrencias>
    <ij:paragrafos rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">2</ij:paragrafos>
    <ij:documentos rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">2</ij:documentos>
    <ij:percentual_no_grupo rdf:datatype="http://www.w3.org/2001/XMLSchema#decimal">0.1</ij:percentual_no_grupo>
    <ij:situacao>Ambíguo</ij:situacao>
    <ij:variantes>enchentes urbanas</ij:variantes>
  </ij:Observacao>
</rdf:RDF>`;

  try {
    await fs.writeFile(owlPath, sampleOwl, "utf8");
    const graph = await parseRdfXmlFile(owlPath);
    const model = buildOntologyModel(graph);
    await emitStaticData({ model, sourcePath: owlPath, distDir: outDir });
    const validation = await validateDist(outDir, {
      expectedTotals: { observacoes: 3, ocorrencias: 17 },
    });

    assert.equal(validation.valido, true, validation.erros.join("\n"));

    const searchIndex = await readJson("dados/indice-busca.json", outDir);
    assert.equal(searchIndex.totalConceitos, 2, "Termo 'null' não deve virar conceito");
    assert.equal(
      searchIndex.itens.some((row) => row[1].toLowerCase() === "null"),
      false
    );

    // Variant "null" filtered out, valid variants preserved
    const pobrezaRow = searchIndex.itens.find((row) => row[1] === "pobreza");
    assert.deepEqual(pobrezaRow[2], ["baixa renda familiar", "pobreza extrema"]);

    // No synthetic causal edge created between pobreza and enchente despite "Causa ou fator"
    const relIndex = await readJson("dados/relacoes/indice.json", outDir);
    assert.equal(relIndex.arestasCausaisSinteticas, false);
    assert.deepEqual(Object.keys(relIndex.propriedades).sort(), [
      "ameaca",
      "conceito",
      "grupo",
      "natureza",
      "subtipo",
    ]);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
