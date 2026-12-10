import fs from "node:fs/promises";
import path from "node:path";
import { hashFileSha256, isNullishValue } from "./owl-converter.mjs";

function padPart(num) {
  return String(num).padStart(3, "0");
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  return { raw, data: JSON.parse(raw) };
}

function assertRelativePath(p, fieldName, errors) {
  if (typeof p !== "string" || p.length === 0) {
    errors.push(`Caminho inválido em ${fieldName}: ${JSON.stringify(p)}`);
    return;
  }
  if (p.startsWith("/") || /^[a-zA-Z]+:\/\//.test(p)) {
    errors.push(`Caminho deve ser relativo para suportar subpasta (${fieldName}): ${p}`);
  }
}

/**
 * Validates the generated static data directory (`dist/`) for structural,
 * referential, semantic, and encoding integrity.
 * Does NOT hardcode dataset totals; pass `expectedTotals` when testing a specific OWL release.
 */
export async function validateDist(distDir, { expectedTotals = null } = {}) {
  const errors = [];
  const checks = [];

  const manifestoPath = path.join(distDir, "dados/manifesto.json");
  const { raw: manifestoRaw, data: manifesto } = await readJson(manifestoPath);

  if (manifestoRaw.includes("\uFFFD")) {
    errors.push("manifesto.json contém caractere de substituição UTF-8 (U+FFFD).");
  }

  // 1. Manifest fields & no summed documentos
  if (!manifesto.arquivoFonte?.nome) errors.push("manifesto.arquivoFonte.nome ausente.");
  if (!/^[a-f0-9]{64}$/.test(manifesto.arquivoFonte?.sha256 ?? "")) {
    errors.push("manifesto.arquivoFonte.sha256 inválido.");
  }
  if (!manifesto.dataBuild || Number.isNaN(Date.parse(manifesto.dataBuild))) {
    errors.push("manifesto.dataBuild inválido.");
  }
  if ("documentos" in (manifesto.contagens ?? {}) || "totalDocumentos" in (manifesto.contagens ?? {})) {
    errors.push("manifesto.contagens não deve somar documentos entre observações.");
  }

  assertRelativePath(manifesto.arquivoFonte?.caminhoDownload, "arquivoFonte.caminhoDownload", errors);
  assertRelativePath(manifesto.artefatos?.indiceBusca?.caminho, "artefatos.indiceBusca.caminho", errors);
  assertRelativePath(manifesto.artefatos?.vocabulario?.caminho, "artefatos.vocabulario.caminho", errors);
  assertRelativePath(manifesto.artefatos?.relacoes?.caminhoIndice, "artefatos.relacoes.caminhoIndice", errors);
  checks.push("Manifesto e caminhos relativos verificados");

  // 2. Downloadable OWL copy integrity
  const owlCopyPath = path.join(distDir, manifesto.arquivoFonte.caminhoDownload);
  const copyHash = await hashFileSha256(owlCopyPath);
  if (copyHash.sha256 !== manifesto.arquivoFonte.sha256) {
    errors.push(
      `SHA-256 da cópia OWL (${copyHash.sha256}) difere do manifesto (${manifesto.arquivoFonte.sha256}).`
    );
  }
  checks.push("Cópia OWL original verificada via SHA-256");

  // 3. Vocabulary
  const { data: vocab } = await readJson(path.join(distDir, manifesto.artefatos.vocabulario.caminho));
  const totalGrupos = vocab.grupos.length;
  const totalNaturezas = vocab.naturezas.length;

  // 4. Search index
  const { raw: searchRaw, data: searchIndex } = await readJson(
    path.join(distDir, manifesto.artefatos.indiceBusca.caminho)
  );
  if (searchRaw.includes("\uFFFD")) {
    errors.push("indice-busca.json contém caractere de substituição UTF-8 (U+FFFD).");
  }
  if (searchIndex.itens.length !== manifesto.contagens.conceitos) {
    errors.push(
      `indice-busca.json tem ${searchIndex.itens.length} itens, mas manifesto declara ${manifesto.contagens.conceitos} conceitos.`
    );
  }
  const searchVariantsByIdx = new Map();
  for (let i = 0; i < searchIndex.itens.length; i++) {
    const [id, rotulo, variantes] = searchIndex.itens[i];
    if (!id || isNullishValue(rotulo)) {
      errors.push(`Conceito inválido ou nulo em indice-busca.json idx=${i}: ${JSON.stringify(rotulo)}`);
    }
    for (const v of variantes) {
      if (isNullishValue(v)) {
        errors.push(`Variante nula/inválida em indice-busca.json idx=${i}`);
      }
    }
    searchVariantsByIdx.set(i, new Set(variantes));
  }
  checks.push("Índice inicial de busca verificado (sem conceitos nulos)");

  // 5. Concept detail shards
  const totalConceitos = manifesto.contagens.conceitos;
  const conceptPartes = manifesto.artefatos.conceitos.totalPartes;
  let seenConcepts = 0;
  let conceptsWithMultipleInterpretations = 0;

  for (let part = 0; part < conceptPartes; part++) {
    const filePath = path.join(distDir, `dados/conceitos/parte-${padPart(part)}.json`);
    const { raw, data } = await readJson(filePath);
    if (raw.includes("\uFFFD")) {
      errors.push(`conceitos/parte-${padPart(part)}.json contém U+FFFD.`);
    }
    for (const c of data.itens) {
      if (c.idx !== seenConcepts) {
        errors.push(`Conceito fora de sequência em parte-${padPart(part)}: esperado ${seenConcepts}, obtido ${c.idx}`);
      }
      if (!c.iri || typeof c.iri !== "string") {
        errors.push(`Conceito idx=${c.idx} sem IRI completa.`);
      }
      if (isNullishValue(c.rotuloPreferido)) {
        errors.push(`Conceito idx=${c.idx} possui rótulo nulo/vazio.`);
      }
      if ("documentos" in c || "totalDocumentos" in c) {
        errors.push(`Conceito idx=${c.idx} não deve somar documentos entre observações.`);
      }
      if (
        (c.interpretacoesObservadas?.naturezas?.length ?? 0) > 1 ||
        (c.interpretacoesObservadas?.grupos?.length ?? 0) > 1
      ) {
        conceptsWithMultipleInterpretations++;
      }
      // Every non-prefLabel variant recorded on the concept must be searchable in indice-busca.json
      const indexedVars = searchVariantsByIdx.get(c.idx) ?? new Set();
      for (const vr of c.variantesRegistradas ?? []) {
        if (vr.texto !== c.rotuloPreferido && !indexedVars.has(vr.texto)) {
          errors.push(`Variante "${vr.texto}" do conceito idx=${c.idx} ausente em indice-busca.json.`);
        }
      }
      seenConcepts++;
    }
  }
  if (seenConcepts !== totalConceitos) {
    errors.push(`Total de conceitos nas partes (${seenConcepts}) difere do manifesto (${totalConceitos}).`);
  }
  checks.push(`Partes de conceitos verificadas (${conceptPartes} arquivos, ${seenConcepts} conceitos)`);

  // 6. Observation detail shards + recompute totals & expected relation edges
  const totalObs = manifesto.contagens.observacoes;
  const obsPartes = manifesto.artefatos.observacoes.totalPartes;
  let seenObs = 0;
  let sumOcorrencias = 0;
  const sitCounts = new Map();

  const expectedForward = [];
  const expectedEvCountByObs = new Map();
  const expectedReverse = {
    conceito: new Map(),
    ameaca: new Map(),
    subtipo: new Map(),
    grupo: new Map(),
    natureza: new Map(),
  };

  const addReverse = (map, targetIdx, obsIdx) => {
    let arr = map.get(targetIdx);
    if (!arr) {
      arr = [];
      map.set(targetIdx, arr);
    }
    arr.push(obsIdx);
  };

  for (let part = 0; part < obsPartes; part++) {
    const filePath = path.join(distDir, `dados/observacoes/parte-${padPart(part)}.json`);
    const { raw, data } = await readJson(filePath);
    if (raw.includes("\uFFFD")) {
      errors.push(`observacoes/parte-${padPart(part)}.json contém U+FFFD.`);
    }
    for (const o of data.itens) {
      if (o.idx !== seenObs) {
        errors.push(`Observação fora de sequência em parte-${padPart(part)}: esperado ${seenObs}, obtido ${o.idx}`);
      }
      if (!o.iri || typeof o.iri !== "string") {
        errors.push(`Observação idx=${o.idx} sem IRI completa.`);
      }
      if (typeof o.ocorrencias === "number") {
        sumOcorrencias += o.ocorrencias;
      }
      const sitKey = o.situacao ?? "Não informada";
      sitCounts.set(sitKey, (sitCounts.get(sitKey) ?? 0) + 1);

      // Bounds check
      if (o.conceitoIdx !== null && (o.conceitoIdx < 0 || o.conceitoIdx >= totalConceitos)) {
        errors.push(`Observação idx=${o.idx} conceitoIdx fora do intervalo: ${o.conceitoIdx}`);
      }
      if (o.ameacaIdx !== null && (o.ameacaIdx < 0 || o.ameacaIdx >= totalConceitos)) {
        errors.push(`Observação idx=${o.idx} ameacaIdx fora do intervalo: ${o.ameacaIdx}`);
      }
      if (o.subtipoIdx !== null && (o.subtipoIdx < 0 || o.subtipoIdx >= totalConceitos)) {
        errors.push(`Observação idx=${o.idx} subtipoIdx fora do intervalo: ${o.subtipoIdx}`);
      }
      if (o.grupoIdx !== null && (o.grupoIdx < 0 || o.grupoIdx >= totalGrupos)) {
        errors.push(`Observação idx=${o.idx} grupoIdx fora do intervalo: ${o.grupoIdx}`);
      }
      if (o.naturezaIdx !== null && (o.naturezaIdx < 0 || o.naturezaIdx >= totalNaturezas)) {
        errors.push(`Observação idx=${o.idx} naturezaIdx fora do intervalo: ${o.naturezaIdx}`);
      }

      expectedForward.push([o.idx, o.conceitoIdx, o.grupoIdx, o.naturezaIdx, o.ameacaIdx, o.subtipoIdx]);
      expectedEvCountByObs.set(o.idx, o.evidenciasCount ?? 0);
      if (o.conceitoIdx !== null) addReverse(expectedReverse.conceito, o.conceitoIdx, o.idx);
      if (o.ameacaIdx !== null) addReverse(expectedReverse.ameaca, o.ameacaIdx, o.idx);
      if (o.subtipoIdx !== null) addReverse(expectedReverse.subtipo, o.subtipoIdx, o.idx);
      if (o.grupoIdx !== null) addReverse(expectedReverse.grupo, o.grupoIdx, o.idx);
      if (o.naturezaIdx !== null) addReverse(expectedReverse.natureza, o.naturezaIdx, o.idx);

      seenObs++;
    }
  }

  if (seenObs !== totalObs) {
    errors.push(`Total de observações nas partes (${seenObs}) difere do manifesto (${totalObs}).`);
  }
  if (sumOcorrencias !== manifesto.contagens.ocorrencias) {
    errors.push(
      `Soma de ocorrências nas observações (${sumOcorrencias}) difere do manifesto (${manifesto.contagens.ocorrencias}).`
    );
  }

  // Situation totals check
  let sumSit = 0;
  for (const [sit, count] of Object.entries(manifesto.contagens.porSituacao)) {
    sumSit += count;
    if ((sitCounts.get(sit) ?? 0) !== count) {
      errors.push(
        `Contagem da situação "${sit}" no manifesto (${count}) difere das observações (${sitCounts.get(sit) ?? 0}).`
      );
    }
  }
  if (sumSit !== totalObs) {
    errors.push(`Soma por situação (${sumSit}) difere do total de observações (${totalObs}).`);
  }
  checks.push(`Partes de observações verificadas (${obsPartes} arquivos, ${seenObs} observações, ${sumOcorrencias} ocorrências)`);

  // 6b. Evidence shards verification
  if (manifesto.artefatos?.evidencias) {
    assertRelativePath(manifesto.artefatos.evidencias.diretorio, "artefatos.evidencias.diretorio", errors);
    const evPartes = manifesto.artefatos.evidencias.totalPartes;
    let totalEvidenciasLoaded = 0;
    let obsWithEvidenciasLoaded = 0;

    for (let part = 0; part < evPartes; part++) {
      const evPath = path.join(distDir, `dados/evidencias/parte-${padPart(part)}.json`);
      const { raw, data } = await readJson(evPath);
      if (raw.includes("\uFFFD")) {
        errors.push(`evidencias/parte-${padPart(part)}.json contém U+FFFD.`);
      }
      for (const [obsKey, list] of Object.entries(data.itens || {})) {
        const obsIdx = Number(obsKey);
        if (!Array.isArray(list)) {
          errors.push(`Evidências inválidas para observação idx=${obsIdx}`);
          continue;
        }
        const expectedCount = expectedEvCountByObs.get(obsIdx) ?? 0;
        if (list.length !== expectedCount) {
          errors.push(
            `Contagem de evidências divergente na obs idx=${obsIdx}: shard tem ${list.length}, observação declara ${expectedCount}.`
          );
        }
        if (list.length > 0) obsWithEvidenciasLoaded++;
        for (const ev of list) {
          if (!ev.trecho || !ev.documentoId || !ev.paragrafoId) {
            errors.push(`Evidência incompleta (trecho/documentoId/paragrafoId) na obs idx=${obsIdx}`);
            break;
          }
        }
        totalEvidenciasLoaded += list.length;
      }
    }

    if (manifesto.arquivoEvidencias) {
      if (totalEvidenciasLoaded !== manifesto.arquivoEvidencias.evidenciasVinculadas) {
        errors.push(
          `Total de evidências nas partes (${totalEvidenciasLoaded}) difere do manifesto (${manifesto.arquivoEvidencias.evidenciasVinculadas}).`
        );
      }
      if (obsWithEvidenciasLoaded !== manifesto.arquivoEvidencias.observacoesComEvidencias) {
        errors.push(
          `Observações com evidências (${obsWithEvidenciasLoaded}) diferem do manifesto (${manifesto.arquivoEvidencias.observacoesComEvidencias}).`
        );
      }
    }
    checks.push(
      `Partes de evidências verificadas (${evPartes} arquivos, ${totalEvidenciasLoaded} trechos em ${obsWithEvidenciasLoaded} observações)`
    );
  }

  // 7. Bidirectional relations verification
  const { data: relIndex } = await readJson(
    path.join(distDir, manifesto.artefatos.relacoes.caminhoIndice)
  );
  if (relIndex.arestasCausaisSinteticas !== false) {
    errors.push("Índice de relações deve declarar arestasCausaisSinteticas: false.");
  }
  assertRelativePath(relIndex.diretas?.diretorio, "relacoes.diretas.diretorio", errors);
  assertRelativePath(relIndex.resumos?.ameacas?.caminho, "relacoes.resumos.ameacas.caminho", errors);
  assertRelativePath(relIndex.resumos?.subtipos?.caminho, "relacoes.resumos.subtipos.caminho", errors);
  assertRelativePath(relIndex.filtrosAuxiliares?.porSituacao?.caminho, "relacoes.filtrosAuxiliares.porSituacao.caminho", errors);
  assertRelativePath(relIndex.filtrosAuxiliares?.obsParaConceito?.caminho, "relacoes.filtrosAuxiliares.obsParaConceito.caminho", errors);
  assertRelativePath(relIndex.filtrosAuxiliares?.grafoGeral?.caminho, "relacoes.filtrosAuxiliares.grafoGeral.caminho", errors);

  const { data: porSituacao } = await readJson(path.join(distDir, relIndex.filtrosAuxiliares.porSituacao.caminho));
  const { data: obsParaConceito } = await readJson(path.join(distDir, relIndex.filtrosAuxiliares.obsParaConceito.caminho));
  const { data: grafoGeral } = await readJson(path.join(distDir, relIndex.filtrosAuxiliares.grafoGeral.caminho));
  if (grafoGeral.arestasCausaisSinteticas !== false) {
    errors.push("grafo-geral.json deve declarar arestasCausaisSinteticas: false.");
  }
  if ("documentos" in (grafoGeral.totais ?? {}) || "totalDocumentos" in (grafoGeral.totais ?? {})) {
    errors.push("grafo-geral.json não deve somar documentos entre observações.");
  }
  const sumGnObs = (grafoGeral.grupoNatureza ?? []).reduce((acc, row) => acc + row[2], 0);
  const expectedGnObs = expectedForward.filter((row) => row[2] !== null && row[3] !== null).length;
  if (sumGnObs !== expectedGnObs) {
    errors.push(
      `grafo-geral.json grupoNatureza soma ${sumGnObs} observações, esperado ${expectedGnObs} (observações com grupo e natureza).`
    );
  }
  if (obsParaConceito.conceitoPorObservacao.length !== totalObs) {
    errors.push(`obs-para-conceito.json tem ${obsParaConceito.conceitoPorObservacao.length} entradas, esperado ${totalObs}.`);
  }
  const sitTotalAux = Object.values(porSituacao.itens).reduce((acc, arr) => acc + arr.length, 0);
  if (sitTotalAux !== totalObs) {
    errors.push(`por-situacao.json totaliza ${sitTotalAux} observações, esperado ${totalObs}.`);
  }

  const { data: ameacasResumo } = await readJson(path.join(distDir, relIndex.resumos.ameacas.caminho));
  const { data: subtiposResumo } = await readJson(path.join(distDir, relIndex.resumos.subtipos.caminho));
  if (ameacasResumo.itens.length !== expectedReverse.ameaca.size) {
    errors.push(
      `Resumo de ameaças (${ameacasResumo.itens.length}) difere das ameaças referenciadas (${expectedReverse.ameaca.size}).`
    );
  }
  if (subtiposResumo.itens.length !== expectedReverse.subtipo.size) {
    errors.push(
      `Resumo de subtipos (${subtiposResumo.itens.length}) difere dos subtipos referenciados (${expectedReverse.subtipo.size}).`
    );
  }

  // 7a. Forward relation shards exact match
  let forwardChecked = 0;
  for (let part = 0; part < relIndex.diretas.totalPartes; part++) {
    const { data } = await readJson(
      path.join(distDir, `dados/relacoes/diretas/parte-${padPart(part)}.json`)
    );
    for (const row of data.itens) {
      const exp = expectedForward[forwardChecked];
      if (!exp || row.length !== exp.length || row.some((v, idx) => v !== exp[idx])) {
        errors.push(`Relação direta divergente na observação idx=${forwardChecked}.`);
        break;
      }
      forwardChecked++;
    }
  }
  if (forwardChecked !== totalObs) {
    errors.push(`Total de relações diretas (${forwardChecked}) difere de observações (${totalObs}).`);
  }

  // 7b. Inverse relation shards exact match for all 5 properties
  for (const relName of ["conceito", "ameaca", "subtipo", "grupo", "natureza"]) {
    const meta = relIndex.propriedades[relName].inversa;
    const loadedMap = new Map();
    for (let part = 0; part < meta.totalPartes; part++) {
      const { data } = await readJson(
        path.join(distDir, `${meta.diretorio}/parte-${padPart(part)}.json`)
      );
      for (const [key, list] of Object.entries(data.itens)) {
        loadedMap.set(Number(key), list);
      }
    }
    const expMap = expectedReverse[relName];
    if (loadedMap.size !== expMap.size) {
      errors.push(
        `Relação inversa "${relName}": destinos carregados (${loadedMap.size}) != esperados (${expMap.size}).`
      );
    }
    for (const [targetIdx, expList] of expMap.entries()) {
      const gotList = loadedMap.get(targetIdx);
      if (
        !gotList ||
        gotList.length !== expList.length ||
        gotList.some((v, i) => v !== expList[i])
      ) {
        errors.push(`Relação inversa "${relName}" divergente para destino idx=${targetIdx}.`);
        break;
      }
    }
  }
  checks.push("Índices bidirecionais de relações verificados (5 propriedades nos dois sentidos)");

  // 7c. Complementary Definitions Ontology verification (when present)
  if (manifesto.ontologiaDefinicoes) {
    const defMeta = manifesto.ontologiaDefinicoes;
    const art = defMeta.artefatos;
    assertRelativePath(art?.indice?.caminho, "ontologiaDefinicoes.artefatos.indice.caminho", errors);
    assertRelativePath(art?.visualizacoes?.caminho, "ontologiaDefinicoes.artefatos.visualizacoes.caminho", errors);
    assertRelativePath(art?.porTermoPrincipal?.caminho, "ontologiaDefinicoes.artefatos.porTermoPrincipal.caminho", errors);
    assertRelativePath(art?.partes?.diretorio, "ontologiaDefinicoes.artefatos.partes.diretorio", errors);

    const { raw: defIdxRaw, data: defIdx } = await readJson(path.join(distDir, art.indice.caminho));
    const { data: defViz } = await readJson(path.join(distDir, art.visualizacoes.caminho));
    const { data: defPorTermo } = await readJson(path.join(distDir, art.porTermoPrincipal.caminho));

    if (defIdxRaw.includes("\uFFFD")) {
      errors.push("dados/definicoes/indice.json contém U+FFFD.");
    }
    if (defIdx.itens.length !== defMeta.indicadores.trechosDistintos) {
      errors.push(
        `Índice de definições (${defIdx.itens.length}) difere de indicadores.trechosDistintos (${defMeta.indicadores.trechosDistintos}).`
      );
    }

    let seenDefs = 0;
    let sumDefEvs = 0;
    const seenDocIds = new Set();
    const seenParIds = new Set();

    for (let part = 0; part < art.partes.totalPartes; part++) {
      const partPath = path.join(distDir, `${art.partes.diretorio}/parte-${padPart(part)}.json`);
      const { raw, data } = await readJson(partPath);
      if (raw.includes("\uFFFD")) {
        errors.push(`definicoes/partes/parte-${padPart(part)}.json contém U+FFFD.`);
      }
      for (const d of data.itens) {
        if (d.idx !== seenDefs) {
          errors.push(`Definição fora de sequência em parte-${padPart(part)}: esperado ${seenDefs}, obtido ${d.idx}`);
        }
        if (!d.iri || !d.textoDefinicao) {
          errors.push(`Definição idx=${d.idx} sem IRI ou textoDefinicao.`);
        }
        for (const ev of d.evidencias || []) {
          sumDefEvs++;
          if (ev.documentoId) seenDocIds.add(ev.documentoId);
          if (ev.paragrafoId) seenParIds.add(ev.paragrafoId);
        }
        seenDefs++;
      }
    }

    if (seenDefs !== defMeta.indicadores.trechosDistintos) {
      errors.push(`Total de definições nas partes (${seenDefs}) difere do manifesto (${defMeta.indicadores.trechosDistintos}).`);
    }
    if (sumDefEvs !== defMeta.indicadores.evidencias) {
      errors.push(`Total de evidências nas definições (${sumDefEvs}) difere do manifesto (${defMeta.indicadores.evidencias}).`);
    }
    if (seenDocIds.size !== defMeta.indicadores.documentosDistintos) {
      errors.push(
        `Documentos distintos nas evidências (${seenDocIds.size}) diferem de indicadores.documentosDistintos (${defMeta.indicadores.documentosDistintos}).`
      );
    }
    if (seenParIds.size !== defMeta.indicadores.paragrafosDistintos) {
      errors.push(
        `Parágrafos distintos nas evidências (${seenParIds.size}) diferem de indicadores.paragrafosDistintos (${defMeta.indicadores.paragrafosDistintos}).`
      );
    }
    if (!defViz?.distribuicaoFrequencia?.length || !defPorTermo?.itens) {
      errors.push("Artefatos de visualizações ou associações de definições incompletos.");
    }

    checks.push(
      `Ontologia de definições verificada (${seenDefs} definições, ${sumDefEvs} evidências, ${seenDocIds.size} documentos distintos, ${seenParIds.size} parágrafos distintos)`
    );
  }

  // 8. Optional release-specific totals check
  if (expectedTotals) {
    if (
      typeof expectedTotals.observacoes === "number" &&
      manifesto.contagens.observacoes !== expectedTotals.observacoes
    ) {
      errors.push(
        `Total de observações (${manifesto.contagens.observacoes}) difere do esperado (${expectedTotals.observacoes}).`
      );
    }
    if (
      typeof expectedTotals.ocorrencias === "number" &&
      manifesto.contagens.ocorrencias !== expectedTotals.ocorrencias
    ) {
      errors.push(
        `Total de ocorrências (${manifesto.contagens.ocorrencias}) difere do esperado (${expectedTotals.ocorrencias}).`
      );
    }
    checks.push("Totais esperados desta versão verificados");
  }

  return {
    valido: errors.length === 0,
    erros: errors,
    verificacoes: checks,
    resumo: {
      observacoes: manifesto.contagens.observacoes,
      ocorrencias: manifesto.contagens.ocorrencias,
      conceitos: manifesto.contagens.conceitos,
      conceitosComMultiplasInterpretacoes: conceptsWithMultipleInterpretations,
      porSituacao: manifesto.contagens.porSituacao,
      sha256: manifesto.arquivoFonte.sha256,
    },
  };
}
