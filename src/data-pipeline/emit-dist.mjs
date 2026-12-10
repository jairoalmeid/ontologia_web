import fs from "node:fs/promises";
import path from "node:path";
import { hashFileSha256 } from "./owl-converter.mjs";

const DEFAULT_SHARD_SIZES = Object.freeze({
  conceitos: 500,
  observacoes: 500,
  definicoes: 200,
  relacoesDiretas: 2000,
  relacoesInversasConceito: 2000,
  relacoesInversasAmeaca: 10000,
  relacoesInversasSubtipo: 5000,
  relacoesInversasGrupo: 100,
  relacoesInversasNatureza: 100,
});

function padPart(num) {
  return String(num).padStart(3, "0");
}

async function writeJsonFile(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const content = JSON.stringify(data);
  await fs.writeFile(filePath, content, "utf8");
  return Buffer.byteLength(content, "utf8");
}

/**
 * Emits sharded reverse-relation files bucketed by target index (`Math.floor(targetIdx / blockSize)`),
 * allowing O(1) shard resolution on the client without loading a giant lookup map.
 */
async function emitInverseRelationShards({
  distDir,
  relName,
  propertyIri,
  totalTargets,
  blockSize,
  entriesIterable,
}) {
  const relDirRelative = `dados/relacoes/inversas/${relName}`;
  const totalPartes = Math.max(1, Math.ceil(totalTargets / blockSize));
  const buckets = Array.from({ length: totalPartes }, () => ({}));

  let totalLinks = 0;
  let distinctTargetsWithLinks = 0;

  for (const [targetIdx, obsList] of entriesIterable) {
    if (!obsList || obsList.length === 0) continue;
    distinctTargetsWithLinks++;
    totalLinks += obsList.length;
    const part = Math.floor(targetIdx / blockSize);
    buckets[part][String(targetIdx)] = obsList;
  }

  let totalBytes = 0;
  for (let part = 0; part < totalPartes; part++) {
    const fileRel = `${relDirRelative}/parte-${padPart(part)}.json`;
    const payload = {
      propriedadeIri: propertyIri,
      direcao: "inversa",
      parte: part,
      inicioIdx: part * blockSize,
      fimIdx: Math.min(totalTargets - 1, (part + 1) * blockSize - 1),
      itens: buckets[part],
    };
    totalBytes += await writeJsonFile(path.join(distDir, fileRel), payload);
  }

  return {
    diretorio: relDirRelative,
    padrao: `${relDirRelative}/parte-{parte}.json`,
    tamanhoBloco: blockSize,
    totalPartes,
    totalArestas: totalLinks,
    destinosComReferencias: distinctTargetsWithLinks,
    tamanhoBytes: totalBytes,
  };
}

/**
 * Emits all static JSON artifacts and the downloadable OWL copy into `distDir`.
 */
export async function emitStaticData({
  model,
  sourcePath,
  distDir,
  evidences = null,
  definitions = null,
  buildDate = new Date().toISOString(),
  shardSizes = DEFAULT_SHARD_SIZES,
}) {
  const sizes = { ...DEFAULT_SHARD_SIZES, ...shardSizes };
  const dadosDir = path.join(distDir, "dados");
  const downloadsDir = path.join(distDir, "downloads");

  // Clean only our managed data/download subdirectories so future frontend assets in dist/ remain safe
  await fs.rm(dadosDir, { recursive: true, force: true });
  await fs.rm(downloadsDir, { recursive: true, force: true });
  await fs.mkdir(dadosDir, { recursive: true });
  await fs.mkdir(downloadsDir, { recursive: true });

  const sourceFilename = path.basename(sourcePath);
  const sourceHash = await hashFileSha256(sourcePath);

  // 5. Copy original OWL file for download and verify integrity
  const downloadRelPath = `downloads/${sourceFilename}`;
  const downloadAbsPath = path.join(distDir, downloadRelPath);
  await fs.copyFile(sourcePath, downloadAbsPath);
  const copiedHash = await hashFileSha256(downloadAbsPath);
  if (copiedHash.sha256 !== sourceHash.sha256) {
    throw new Error("Falha de integridade: hash SHA-256 da cópia OWL difere do arquivo-fonte.");
  }

  // 1. Lightweight search index for concepts by preferred label and recorded variants
  const searchIndexRelPath = "dados/indice-busca.json";
  const searchIndexPayload = {
    versao: 1,
    totalConceitos: model.concepts.length,
    tamanhoParteConceitos: sizes.conceitos,
    indicePorPosicao: true,
    formatoEntrada: [
      "id",
      "rotulo",
      "variantes",
      "comoConceito",
      "comoAmeaca",
      "comoSubtipo",
      "ocorrenciasComoConceito",
    ],
    itens: model.concepts.map((c) => [
      c.id,
      c.rotuloPreferido,
      c.variantesBusca,
      c.papeis.comoConceito,
      c.papeis.comoAmeaca,
      c.papeis.comoSubtipo,
      c.ocorrenciasComoConceito,
    ]),
  };
  const searchIndexBytes = await writeJsonFile(
    path.join(distDir, searchIndexRelPath),
    searchIndexPayload
  );

  // Auxiliary compact vocabulary file (classes, properties, grupos, naturezas, situacoes)
  const vocabRelPath = "dados/vocabulario.json";
  const vocabPayload = {
    versao: 1,
    ontologia: model.ontology,
    namespaces: model.namespaces,
    irisDominio: model.domainIris,
    esquema: model.schema,
    grupos: model.grupos.map((g) => ({
      idx: g.idx,
      id: g.id,
      iri: g.iri,
      rotulo: g.rotulo,
      totalObservacoes: model.relations.reverseByGrupo[g.idx].length,
    })),
    naturezas: model.naturezas.map((n) => ({
      idx: n.idx,
      id: n.id,
      iri: n.iri,
      rotulo: n.rotulo,
      totalObservacoes: model.relations.reverseByNatureza[n.idx].length,
    })),
    situacoes: Object.entries(model.summary.porSituacao).map(([rotulo, totalObservacoes]) => ({
      rotulo,
      totalObservacoes,
    })),
  };
  const vocabBytes = await writeJsonFile(path.join(distDir, vocabRelPath), vocabPayload);

  // 2a. Sharded concept details
  const conceptTotalPartes = Math.max(1, Math.ceil(model.concepts.length / sizes.conceitos));
  let conceptShardsBytes = 0;
  for (let part = 0; part < conceptTotalPartes; part++) {
    const start = part * sizes.conceitos;
    const slice = model.concepts.slice(start, start + sizes.conceitos).map((c) => {
      const record = {
        idx: c.idx,
        id: c.id,
        iri: c.iri,
        rotuloPreferido: c.rotuloPreferido,
        papeis: c.papeis,
        ocorrenciasComoConceito: c.ocorrenciasComoConceito,
        interpretacoesObservadas: c.interpretacoesObservadas,
        variantesRegistradas: c.variantesRegistradas,
        observacoesComoConceito: c.observacoesComoConceito,
        observacoesComoAmeaca: c.observacoesComoAmeaca,
        observacoesComoSubtipo: c.observacoesComoSubtipo,
      };
      if (c.rotuloRdfs && c.rotuloRdfs !== c.rotuloPreferido) {
        record.rotuloRdfs = c.rotuloRdfs;
      }
      return record;
    });
    const fileRel = `dados/conceitos/parte-${padPart(part)}.json`;
    conceptShardsBytes += await writeJsonFile(path.join(distDir, fileRel), {
      parte: part,
      inicioIdx: start,
      fimIdx: start + slice.length - 1,
      itens: slice,
    });
  }

  // 2b. Sharded observation details + aligned sharded evidence files (loaded on demand)
  const evidencesByObsIdx = evidences?.evidencesByObsIdx ?? new Map();
  const obsTotalPartes = Math.max(1, Math.ceil(model.observations.length / sizes.observacoes));
  let obsShardsBytes = 0;
  let evidenceShardsBytes = 0;

  for (let part = 0; part < obsTotalPartes; part++) {
    const start = part * sizes.observacoes;
    const rawSlice = model.observations.slice(start, start + sizes.observacoes);
    const slice = rawSlice.map((o) => ({
      ...o,
      evidenciasCount: evidencesByObsIdx.get(o.idx)?.length ?? 0,
    }));
    const fileRel = `dados/observacoes/parte-${padPart(part)}.json`;
    obsShardsBytes += await writeJsonFile(path.join(distDir, fileRel), {
      parte: part,
      inicioIdx: start,
      fimIdx: start + slice.length - 1,
      itens: slice,
    });

    const evItems = {};
    for (const o of rawSlice) {
      const list = evidencesByObsIdx.get(o.idx);
      if (list && list.length > 0) {
        evItems[String(o.idx)] = list;
      }
    }
    const evFileRel = `dados/evidencias/parte-${padPart(part)}.json`;
    evidenceShardsBytes += await writeJsonFile(path.join(distDir, evFileRel), {
      parte: part,
      inicioIdx: start,
      fimIdx: start + rawSlice.length - 1,
      itens: evItems,
    });
  }

  // 3. Bidirectional relations index
  // 3a. Forward shards (Observacao -> conceito, grupo, natureza, ameaca, subtipo)
  const forwardTotalPartes = Math.max(
    1,
    Math.ceil(model.observations.length / sizes.relacoesDiretas)
  );
  let forwardBytes = 0;
  for (let part = 0; part < forwardTotalPartes; part++) {
    const start = part * sizes.relacoesDiretas;
    const slice = model.observations
      .slice(start, start + sizes.relacoesDiretas)
      .map((o) => [
        o.idx,
        o.conceitoIdx,
        o.grupoIdx,
        o.naturezaIdx,
        o.ameacaIdx,
        o.subtipoIdx,
      ]);
    const fileRel = `dados/relacoes/diretas/parte-${padPart(part)}.json`;
    forwardBytes += await writeJsonFile(path.join(distDir, fileRel), {
      direcao: "direta",
      parte: part,
      inicioIdx: start,
      fimIdx: start + slice.length - 1,
      formato: ["obsIdx", "conceitoIdx", "grupoIdx", "naturezaIdx", "ameacaIdx", "subtipoIdx"],
      itens: slice,
    });
  }

  // 3b. Inverse shards for all 5 declared OWL ObjectProperties
  const invConceito = await emitInverseRelationShards({
    distDir,
    relName: "conceito",
    propertyIri: model.domainIris.objectProperties.conceito,
    totalTargets: model.concepts.length,
    blockSize: sizes.relacoesInversasConceito,
    entriesIterable: model.relations.reverseByConceito.entries(),
  });
  const invAmeaca = await emitInverseRelationShards({
    distDir,
    relName: "ameaca",
    propertyIri: model.domainIris.objectProperties.ameaca,
    totalTargets: model.concepts.length,
    blockSize: sizes.relacoesInversasAmeaca,
    entriesIterable: model.relations.reverseByAmeaca.entries(),
  });
  const invSubtipo = await emitInverseRelationShards({
    distDir,
    relName: "subtipo",
    propertyIri: model.domainIris.objectProperties.subtipo,
    totalTargets: model.concepts.length,
    blockSize: sizes.relacoesInversasSubtipo,
    entriesIterable: model.relations.reverseBySubtipo.entries(),
  });
  const invGrupo = await emitInverseRelationShards({
    distDir,
    relName: "grupo",
    propertyIri: model.domainIris.objectProperties.grupo,
    totalTargets: model.grupos.length,
    blockSize: sizes.relacoesInversasGrupo,
    entriesIterable: model.relations.reverseByGrupo.entries(),
  });
  const invNatureza = await emitInverseRelationShards({
    distDir,
    relName: "natureza",
    propertyIri: model.domainIris.objectProperties.natureza,
    totalTargets: model.naturezas.length,
    blockSize: sizes.relacoesInversasNatureza,
    entriesIterable: model.relations.reverseByNatureza.entries(),
  });

  // Compact summaries of hazards (ameacas) and subtypes (subtipos) for direct navigation
  const ameacasResumo = [...model.relations.reverseByAmeaca.entries()]
    .map(([conceptIdx, obsList]) => {
      const c = model.concepts[conceptIdx];
      return {
        idx: c.idx,
        id: c.id,
        iri: c.iri,
        rotulo: c.rotuloPreferido,
        totalObservacoes: obsList.length,
        parteInversa: Math.floor(c.idx / sizes.relacoesInversasAmeaca),
      };
    })
    .sort((a, b) => b.totalObservacoes - a.totalObservacoes || a.rotulo.localeCompare(b.rotulo, "pt-BR"));

  const subtiposResumo = [...model.relations.reverseBySubtipo.entries()]
    .map(([conceptIdx, obsList]) => {
      const c = model.concepts[conceptIdx];
      return {
        idx: c.idx,
        id: c.id,
        iri: c.iri,
        rotulo: c.rotuloPreferido,
        totalObservacoes: obsList.length,
        parteInversa: Math.floor(c.idx / sizes.relacoesInversasSubtipo),
      };
    })
    .sort((a, b) => b.totalObservacoes - a.totalObservacoes || a.rotulo.localeCompare(b.rotulo, "pt-BR"));

  const propMetaByIri = new Map(model.schema.objectProperties.map((p) => [p.iri, p]));
  const describeProp = (key, inverseStats) => {
    const iri = model.domainIris.objectProperties[key];
    const meta = propMetaByIri.get(iri);
    return {
      chave: key,
      iri,
      rotulo: meta?.rotulo ?? key,
      dominioIri: meta?.domain?.[0] ?? model.domainIris.classes.Observacao,
      imagemIri: meta?.range?.[0] ?? null,
      inversa: inverseStats,
    };
  };

  const ameacasRelPath = "dados/relacoes/ameacas.json";
  const ameacasBytes = await writeJsonFile(path.join(distDir, ameacasRelPath), {
    propriedadeIri: model.domainIris.objectProperties.ameaca,
    totalAmeacas: ameacasResumo.length,
    itens: ameacasResumo,
  });

  const subtiposRelPath = "dados/relacoes/subtipos.json";
  const subtiposBytes = await writeJsonFile(path.join(distDir, subtiposRelPath), {
    propriedadeIri: model.domainIris.objectProperties.subtipo,
    totalSubtipos: subtiposResumo.length,
    itens: subtiposResumo,
  });

  const porSituacaoRelPath = "dados/relacoes/por-situacao.json";
  const porSituacaoBytes = await writeJsonFile(path.join(distDir, porSituacaoRelPath), {
    propriedadeIri: model.domainIris.datatypeProperties.situacao,
    itens: Object.fromEntries(model.relations.reverseBySituacao.entries()),
  });

  const obsParaConceitoRelPath = "dados/relacoes/obs-para-conceito.json";
  const obsParaConceitoBytes = await writeJsonFile(path.join(distDir, obsParaConceitoRelPath), {
    totalObservacoes: model.observations.length,
    conceitoPorObservacao: model.observations.map((o) => o.conceitoIdx),
  });

  // Aggregated global graph dataset (loaded on demand only when opening #/grafo-geral)
  // Strictly aggregates observation counts & occurrences (NEVER sums documentos, NEVER invents causal edges).
  const grupoNaturezaMap = new Map();
  const naturezaAmeacaMap = new Map();
  const grupoAmeacaMap = new Map();
  const topConceptsByNatureza = new Map(); // natIdx -> Map<conceptIdx, { obs, ocorr }>
  const topConceptsByAmeaca = new Map(); // ameacaIdx -> Map<conceptIdx, { obs, ocorr }>
  const conceptAmeacas = new Map(); // conceptIdx -> Map<ameacaIdx, obsCount>

  const bumpPair = (map, key, ocorr) => {
    let entry = map.get(key);
    if (!entry) {
      entry = { obs: 0, ocorr: 0 };
      map.set(key, entry);
    }
    entry.obs += 1;
    entry.ocorr += ocorr || 0;
  };

  const bumpNested = (outerMap, outerKey, innerKey, ocorr) => {
    let inner = outerMap.get(outerKey);
    if (!inner) {
      inner = new Map();
      outerMap.set(outerKey, inner);
    }
    bumpPair(inner, innerKey, ocorr);
  };

  for (const obs of model.observations) {
    const oc = obs.ocorrencias || 0;
    if (obs.grupoIdx !== null && obs.naturezaIdx !== null) {
      bumpPair(grupoNaturezaMap, `${obs.grupoIdx}:${obs.naturezaIdx}`, oc);
    }
    if (obs.naturezaIdx !== null && obs.ameacaIdx !== null) {
      bumpPair(naturezaAmeacaMap, `${obs.naturezaIdx}:${obs.ameacaIdx}`, oc);
    }
    if (obs.grupoIdx !== null && obs.ameacaIdx !== null) {
      bumpPair(grupoAmeacaMap, `${obs.grupoIdx}:${obs.ameacaIdx}`, oc);
    }
    if (obs.naturezaIdx !== null && obs.conceitoIdx !== null) {
      bumpNested(topConceptsByNatureza, obs.naturezaIdx, obs.conceitoIdx, oc);
    }
    if (obs.ameacaIdx !== null && obs.conceitoIdx !== null) {
      bumpNested(topConceptsByAmeaca, obs.ameacaIdx, obs.conceitoIdx, oc);
      bumpNested(conceptAmeacas, obs.conceitoIdx, obs.ameacaIdx, oc);
    }
  }

  const grupoNatureza = [...grupoNaturezaMap.entries()]
    .map(([key, v]) => {
      const [g, n] = key.split(":").map(Number);
      return [g, n, v.obs, v.ocorr];
    })
    .sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);

  const naturezaAmeaca = [...naturezaAmeacaMap.entries()]
    .map(([key, v]) => {
      const [n, a] = key.split(":").map(Number);
      return [n, a, v.obs, v.ocorr];
    })
    .sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);

  const grupoAmeaca = [...grupoAmeacaMap.entries()]
    .map(([key, v]) => {
      const [g, a] = key.split(":").map(Number);
      return [g, a, v.obs, v.ocorr];
    })
    .sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);

  const extractTopList = (innerMap, limit = 10) => {
    if (!innerMap) return [];
    return [...innerMap.entries()]
      .sort((a, b) => b[1].obs - a[1].obs || b[1].ocorr - a[1].ocorr || a[0] - b[0])
      .slice(0, limit)
      .map(([cIdx, v]) => [cIdx, v.obs, v.ocorr]);
  };

  const principaisPorNatureza = {};
  for (const n of model.naturezas) {
    principaisPorNatureza[String(n.idx)] = extractTopList(topConceptsByNatureza.get(n.idx), 10);
  }

  const principaisPorAmeaca = {};
  for (const a of ameacasResumo.slice(0, 80)) {
    principaisPorAmeaca[String(a.idx)] = extractTopList(topConceptsByAmeaca.get(a.idx), 10);
  }

  // Top connected concepts for the interactive panoramic concept network (up to 1500 concepts)
  const MAX_NETWORK_CONCEPTS = 1500;
  const redeConceitos = model.concepts
    .filter((c) => c.papeis.comoConceito > 0 || c.papeis.comoAmeaca > 0)
    .slice(0, MAX_NETWORK_CONCEPTS)
    .map((c) => {
      const ameacasMap = conceptAmeacas.get(c.idx);
      const topAmeacas = ameacasMap
        ? [...ameacasMap.entries()]
            .sort((a, b) => b[1].obs - a[1].obs || a[0] - b[0])
            .slice(0, 6)
            .map(([aIdx, v]) => [aIdx, v.obs])
        : [];
      return [
        c.idx,
        c.ocorrenciasComoConceito,
        c.papeis.comoConceito,
        c.papeis.comoAmeaca,
        c.interpretacoesObservadas.grupos,
        c.interpretacoesObservadas.naturezas,
        topAmeacas,
      ];
    });

  const grafoGeralRelPath = "dados/relacoes/grafo-geral.json";
  const grafoGeralBytes = await writeJsonFile(path.join(distDir, grafoGeralRelPath), {
    versao: 1,
    arestasCausaisSinteticas: false,
    notaSemantica:
      "Panorama agregado das observações do corpus. Cada aresta representa o número de observações que compartilham grupo original, natureza atribuída e/ou ameaça de referência, sem síntese de arestas causais diretas entre conceitos e sem soma de documentos entre observações.",
    totais: {
      observacoes: model.summary.observacoes,
      ocorrencias: model.summary.ocorrencias,
      conceitos: model.summary.conceitos,
      grupos: model.grupos.length,
      naturezas: model.naturezas.length,
      ameacasReferenciadas: ameacasResumo.length,
      conceitosNaRede: redeConceitos.length,
    },
    formatos: {
      grupoNatureza: ["grupoIdx", "naturezaIdx", "observacoes", "ocorrencias"],
      naturezaAmeaca: ["naturezaIdx", "ameacaIdx", "observacoes", "ocorrencias"],
      grupoAmeaca: ["grupoIdx", "ameacaIdx", "observacoes", "ocorrencias"],
      principais: ["conceitoIdx", "observacoes", "ocorrencias"],
      redeConceitos: [
        "conceitoIdx",
        "ocorrenciasComoConceito",
        "obsComoConceito",
        "obsComoAmeaca",
        "grupos",
        "naturezas",
        "ameacasReferenciadas",
      ],
    },
    grupoNatureza,
    naturezaAmeaca,
    grupoAmeaca,
    principaisPorNatureza,
    principaisPorAmeaca,
    redeConceitos,
  });

  const relacoesIndiceRelPath = "dados/relacoes/indice.json";
  const relacoesIndicePayload = {
    versao: 1,
    arestasCausaisSinteticas: false,
    notaSemantica:
      "Somente relações declaradas explicitamente no OWL como owl:ObjectProperty são indexadas nos dois sentidos. Observações no grupo 'Causa ou fator' não geram arestas causais automáticas entre conceitos.",
    diretas: {
      diretorio: "dados/relacoes/diretas",
      padrao: "dados/relacoes/diretas/parte-{parte}.json",
      tamanhoParte: sizes.relacoesDiretas,
      totalPartes: forwardTotalPartes,
      totalObservacoes: model.observations.length,
      tamanhoBytes: forwardBytes,
    },
    propriedades: {
      conceito: describeProp("conceito", invConceito),
      ameaca: describeProp("ameaca", invAmeaca),
      subtipo: describeProp("subtipo", invSubtipo),
      grupo: describeProp("grupo", invGrupo),
      natureza: describeProp("natureza", invNatureza),
    },
    filtrosAuxiliares: {
      porSituacao: {
        caminho: porSituacaoRelPath,
        tamanhoBytes: porSituacaoBytes,
      },
      obsParaConceito: {
        caminho: obsParaConceitoRelPath,
        tamanhoBytes: obsParaConceitoBytes,
      },
      grafoGeral: {
        caminho: grafoGeralRelPath,
        tamanhoBytes: grafoGeralBytes,
      },
    },
    resumos: {
      ameacas: {
        caminho: ameacasRelPath,
        totalItens: ameacasResumo.length,
        tamanhoBytes: ameacasBytes,
      },
      subtipos: {
        caminho: subtiposRelPath,
        totalItens: subtiposResumo.length,
        tamanhoBytes: subtiposBytes,
      },
    },
  };
  const relacoesIndiceBytes = await writeJsonFile(
    path.join(distDir, relacoesIndiceRelPath),
    relacoesIndicePayload
  );

  const totalRelacoesBytes =
    relacoesIndiceBytes +
    ameacasBytes +
    subtiposBytes +
    porSituacaoBytes +
    obsParaConceitoBytes +
    grafoGeralBytes +
    forwardBytes +
    invConceito.tamanhoBytes +
    invAmeaca.tamanhoBytes +
    invSubtipo.tamanhoBytes +
    invGrupo.tamanhoBytes +
    invNatureza.tamanhoBytes;

  // 3c. Complementary Definitions Ontology (Definicoes_Vulnerabilidade_IJDRR.owl) — independent namespace, loaded on demand
  let definicoesMeta = null;
  let totalDefinicoesBytes = 0;

  if (definitions) {
    const defPartSize = sizes.definicoes;
    const defTotalPartes = Math.max(1, Math.ceil(definitions.definicoes.length / defPartSize));

    const defIndiceRelPath = "dados/definicoes/indice.json";
    const defIndiceBytes = await writeJsonFile(path.join(distDir, defIndiceRelPath), {
      versao: 1,
      tamanhoParte: defPartSize,
      totalDefinicoes: definitions.definicoes.length,
      conceitoDeReferencia: {
        iri: definitions.conceitoDeReferencia.iri,
        rotulo: definitions.conceitoDeReferencia.rotulo,
      },
      ontologia: {
        iri: definitions.ontology?.iri ?? null,
        rotulo: definitions.ontology?.rotulo ?? null,
        versao: definitions.ontology?.versao ?? null,
        comentario: definitions.ontology?.comentario ?? null,
        namespaces: definitions.namespaces,
      },
      notaAssociacaoNavegacao:
        "As associações entre expressões conceituais extraídas e termos da ontologia principal servem apenas à navegação entre ontologias; não constituem equivalência ontológica (owl:sameAs).",
      formatoEntrada: [
        "id",
        "textoDefinicao",
        "expressoes",
        "ocorrencias",
        "documentos",
        "paragrafos",
        "evidenciasCount",
      ],
      itens: definitions.definicoes.map((d) => [
        d.id,
        d.textoDefinicao,
        d.expressoes,
        d.ocorrencias,
        d.documentos,
        d.paragrafos,
        d.evidencias.length,
      ]),
      associacoesNavegacao: definitions.associacoesNavegacao,
    });

    let defPartesBytes = 0;
    for (let part = 0; part < defTotalPartes; part++) {
      const start = part * defPartSize;
      const slice = definitions.definicoes.slice(start, start + defPartSize);
      const partRel = `dados/definicoes/partes/parte-${padPart(part)}.json`;
      defPartesBytes += await writeJsonFile(path.join(distDir, partRel), {
        parte: part,
        inicioIdx: start,
        fimIdx: start + slice.length - 1,
        itens: slice,
      });
    }

    const defVizRelPath = "dados/definicoes/visualizacoes.json";
    const defVizBytes = await writeJsonFile(path.join(distDir, defVizRelPath), {
      versao: 1,
      indicadores: definitions.indicadores,
      ...definitions.visualizacoes,
    });

    const defPorTermoRelPath = "dados/definicoes/por-termo-principal.json";
    const defPorTermoBytes = await writeJsonFile(path.join(distDir, defPorTermoRelPath), {
      versao: 1,
      notaSemantica:
        "Mapeamento de navegação entre termos da ontologia principal e definições candidatas cuja expressão extraída coincide lexicamente. Não representa owl:sameAs.",
      itens: definitions.definicoesPorTermoPrincipal,
    });

    totalDefinicoesBytes = defIndiceBytes + defPartesBytes + defVizBytes + defPorTermoBytes;
    definicoesMeta = {
      arquivoFonte: definitions.sourceInfo,
      ontologia: {
        iri: definitions.ontology?.iri ?? null,
        rotulo: definitions.ontology?.rotulo ?? null,
        versao: definitions.ontology?.versao ?? null,
        comentario: definitions.ontology?.comentario ?? null,
        namespaces: definitions.namespaces,
      },
      indicadores: definitions.indicadores,
      artefatos: {
        indice: {
          caminho: defIndiceRelPath,
          tamanhoBytes: defIndiceBytes,
        },
        visualizacoes: {
          caminho: defVizRelPath,
          tamanhoBytes: defVizBytes,
        },
        porTermoPrincipal: {
          caminho: defPorTermoRelPath,
          tamanhoBytes: defPorTermoBytes,
        },
        partes: {
          diretorio: "dados/definicoes/partes",
          padrao: "dados/definicoes/partes/parte-{parte}.json",
          tamanhoParte: defPartSize,
          totalPartes: defTotalPartes,
          tamanhoTotalBytes: defPartesBytes,
        },
        tamanhoTotalBytes: totalDefinicoesBytes,
      },
    };
  }

  // 4. Manifest
  const manifestoRelPath = "dados/manifesto.json";
  const baseJsonBytes =
    searchIndexBytes +
    vocabBytes +
    conceptShardsBytes +
    obsShardsBytes +
    evidenceShardsBytes +
    totalRelacoesBytes +
    totalDefinicoesBytes;

  const manifestoPayload = {
    versaoFormato: 1,
    arquivoFonte: {
      nome: sourceFilename,
      sha256: sourceHash.sha256,
      tamanhoBytes: sourceHash.tamanhoBytes,
      caminhoDownload: downloadRelPath,
    },
    arquivoEvidencias: evidences?.sourceInfo ?? null,
    ontologiaDefinicoes: definicoesMeta,
    dataBuild: buildDate,
    ontologia: {
      iri: model.ontology?.iri ?? null,
      rotulo: model.ontology?.rotulo ?? null,
      comentario: model.ontology?.comentario ?? null,
      namespaces: model.namespaces,
      metricasOwl: model.summary.metricasOwl,
    },
    contagens: {
      observacoes: model.summary.observacoes,
      ocorrencias: model.summary.ocorrencias,
      conceitos: model.summary.conceitos,
      conceitosComoRotuloPreferido: model.summary.conceitosComoRotuloPreferido,
      conceitosComoAmeaca: model.summary.conceitosComoAmeaca,
      conceitosComoSubtipo: model.summary.conceitosComoSubtipo,
      conceitosApenasAmeacaOuSubtipo: model.summary.conceitosApenasAmeacaOuSubtipo,
      grupos: model.summary.grupos,
      naturezas: model.summary.naturezas,
      variantesDistintas: model.summary.variantesDistintas,
      porSituacao: model.summary.porSituacao,
      porGrupo: model.summary.porGrupo,
      porNatureza: model.summary.porNatureza,
      notaDocumentos:
        "Os números de documentos pertencem a cada observação agregada e não são somados entre observações porque a exportação não contém identificadores de artigos para deduplicação.",
    },
    artefatos: {
      indiceBusca: {
        caminho: searchIndexRelPath,
        tamanhoBytes: searchIndexBytes,
      },
      vocabulario: {
        caminho: vocabRelPath,
        tamanhoBytes: vocabBytes,
      },
      relacoes: {
        caminhoIndice: relacoesIndiceRelPath,
        tamanhoTotalBytes: totalRelacoesBytes,
      },
      conceitos: {
        diretorio: "dados/conceitos",
        padrao: "dados/conceitos/parte-{parte}.json",
        tamanhoParte: sizes.conceitos,
        totalPartes: conceptTotalPartes,
        tamanhoTotalBytes: conceptShardsBytes,
      },
      observacoes: {
        diretorio: "dados/observacoes",
        padrao: "dados/observacoes/parte-{parte}.json",
        tamanhoParte: sizes.observacoes,
        totalPartes: obsTotalPartes,
        tamanhoTotalBytes: obsShardsBytes,
      },
      evidencias: {
        diretorio: "dados/evidencias",
        padrao: "dados/evidencias/parte-{parte}.json",
        tamanhoParte: sizes.observacoes,
        totalPartes: obsTotalPartes,
        tamanhoTotalBytes: evidenceShardsBytes,
      },
    },
  };

  const manifestoBytes = await writeJsonFile(
    path.join(distDir, manifestoRelPath),
    manifestoPayload
  );

  const totalDadosJsonBytes = baseJsonBytes + manifestoBytes;
  const totalDistBytes = totalDadosJsonBytes + copiedHash.tamanhoBytes;

  return {
    manifesto: manifestoPayload,
    tamanhos: {
      indiceInicialBytes: searchIndexBytes,
      vocabularioBytes: vocabBytes,
      manifestoBytes,
      conceitosShardsBytes: conceptShardsBytes,
      observacoesShardsBytes: obsShardsBytes,
      evidenciasShardsBytes: evidenceShardsBytes,
      definicoesBytes: totalDefinicoesBytes,
      relacoesBytes: totalRelacoesBytes,
      totalDadosJsonBytes,
      owlDownloadBytes: copiedHash.tamanhoBytes,
      totalDistBytes,
    },
    partes: {
      conceitos: conceptTotalPartes,
      observacoes: obsTotalPartes,
      relacoesDiretas: forwardTotalPartes,
      relacoesInversas: {
        conceito: invConceito.totalPartes,
        ameaca: invAmeaca.totalPartes,
        subtipo: invSubtipo.totalPartes,
        grupo: invGrupo.totalPartes,
        natureza: invNatureza.totalPartes,
      },
    },
  };
}
