import fs from "node:fs";
import path from "node:path";
import {
  STANDARD_IRIS,
  createIdRegistry,
  hashFileSha256,
  isNullishValue,
  parseRdfXmlFile,
} from "./owl-converter.mjs";

const DEFAULT_DEFINITIONS_NAMESPACE = "https://disasterlens.com.br/ontologia/definicoes#";
const OWL_NAMED_INDIVIDUAL = "http://www.w3.org/2002/07/owl#NamedIndividual";
const OWL_ANNOTATION_PROPERTY = "http://www.w3.org/2002/07/owl#AnnotationProperty";
const OWL_VERSION_INFO = "http://www.w3.org/2002/07/owl#versionInfo";

const DEFAULT_DEFINITIONS_CANDIDATES = [
  "dados-fonte/Definicoes_Vulnerabilidade_IJDRR.owl",
  "Definicoes_Vulnerabilidade_IJDRR.owl",
];

export function resolveDefinitionsPath(explicitPath = null, cwd = process.cwd()) {
  if (explicitPath) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo OWL de definições não encontrado: ${resolved}`);
    }
    return resolved;
  }
  if (process.env.DEFINITIONS_OWL_SOURCE) {
    const resolved = path.resolve(cwd, process.env.DEFINITIONS_OWL_SOURCE);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo definido em DEFINITIONS_OWL_SOURCE não encontrado: ${resolved}`);
    }
    return resolved;
  }
  for (const candidate of DEFAULT_DEFINITIONS_CANDIDATES) {
    const resolved = path.resolve(cwd, candidate);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }
  return null;
}

function normalizeForNavMatch(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function getFirstValue(predMap, predicateIri) {
  const list = predMap?.get(predicateIri);
  if (!list || list.length === 0) return null;
  return list[0].value;
}

function getAllValues(predMap, predicateIri) {
  const list = predMap?.get(predicateIri);
  if (!list) return [];
  return list.map((item) => item.value);
}

function getFirstNamedNode(predMap, predicateIri) {
  const list = predMap?.get(predicateIri);
  if (!list) return null;
  const node = list.find((item) => item.termType === "NamedNode");
  return node ? node.value : null;
}

function getAllNamedNodes(predMap, predicateIri) {
  const list = predMap?.get(predicateIri);
  if (!list) return [];
  return list.filter((item) => item.termType === "NamedNode").map((item) => item.value);
}

function discoverDefinitionsSchema(subjects) {
  const ontologies = [];
  const classes = new Map();
  const objectProperties = new Map();
  const datatypeProperties = new Map();
  const annotationProperties = new Map();
  let namedIndividualsCount = 0;

  for (const [iri, predMap] of subjects.entries()) {
    const types = getAllNamedNodes(predMap, STANDARD_IRIS.RDF_TYPE);
    if (types.includes(OWL_NAMED_INDIVIDUAL)) namedIndividualsCount++;

    if (types.includes(STANDARD_IRIS.OWL_ONTOLOGY)) {
      ontologies.push({
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
        comentario: getFirstValue(predMap, STANDARD_IRIS.RDFS_COMMENT),
        versao: getFirstValue(predMap, OWL_VERSION_INFO),
      });
    }
    if (types.includes(STANDARD_IRIS.OWL_CLASS)) {
      classes.set(iri, {
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
      });
    }
    if (types.includes(STANDARD_IRIS.OWL_OBJECT_PROPERTY)) {
      objectProperties.set(iri, {
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
        domain: getAllNamedNodes(predMap, STANDARD_IRIS.RDFS_DOMAIN),
        range: getAllNamedNodes(predMap, STANDARD_IRIS.RDFS_RANGE),
      });
    }
    if (types.includes(STANDARD_IRIS.OWL_DATATYPE_PROPERTY)) {
      datatypeProperties.set(iri, {
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
        domain: getAllNamedNodes(predMap, STANDARD_IRIS.RDFS_DOMAIN),
        range: getAllNamedNodes(predMap, STANDARD_IRIS.RDFS_RANGE),
      });
    }
    if (types.includes(OWL_ANNOTATION_PROPERTY)) {
      annotationProperties.set(iri, {
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
      });
    }
  }

  let domainNamespace = DEFAULT_DEFINITIONS_NAMESPACE;
  for (const classIri of classes.keys()) {
    for (const suffix of ["DefinicaoVulnerabilidade", "EvidenciaDefinicao", "DocumentoFonte"]) {
      if (classIri.endsWith(suffix)) {
        const candidate = classIri.slice(0, classIri.length - suffix.length);
        if (candidate.endsWith("#") || candidate.endsWith("/") || candidate.endsWith(":")) {
          domainNamespace = candidate;
          break;
        }
      }
    }
  }

  const resolveIri = (registry, localName) => {
    const expected = `${domainNamespace}${localName}`;
    if (registry.has(expected)) return expected;
    const def = `${DEFAULT_DEFINITIONS_NAMESPACE}${localName}`;
    if (registry.has(def)) return def;
    for (const iri of registry.keys()) {
      if (iri.endsWith(`#${localName}`) || iri.endsWith(`/${localName}`) || iri.endsWith(`:${localName}`)) {
        return iri;
      }
    }
    return expected;
  };

  return {
    ontology: ontologies[0] ?? null,
    domainIris: {
      namespace: domainNamespace,
      classes: {
        ConceitoDeReferencia: resolveIri(classes, "ConceitoDeReferencia"),
        DefinicaoVulnerabilidade: resolveIri(classes, "DefinicaoVulnerabilidade"),
        EvidenciaDefinicao: resolveIri(classes, "EvidenciaDefinicao"),
        DocumentoFonte: resolveIri(classes, "DocumentoFonte"),
        ParagrafoFonte: resolveIri(classes, "ParagrafoFonte"),
      },
      objectProperties: {
        possuiDefinicao: resolveIri(objectProperties, "possuiDefinicao"),
        defineConceito: resolveIri(objectProperties, "defineConceito"),
        possuiEvidencia: resolveIri(objectProperties, "possuiEvidencia"),
        documentoFonte: resolveIri(objectProperties, "documentoFonte"),
        paragrafoFonte: resolveIri(objectProperties, "paragrafoFonte"),
        pertenceAoDocumento: resolveIri(objectProperties, "pertenceAoDocumento"),
      },
      datatypeProperties: {
        idDefinicao: resolveIri(datatypeProperties, "idDefinicao"),
        textoDefinicao: resolveIri(datatypeProperties, "textoDefinicao"),
        ocorrencias: resolveIri(datatypeProperties, "ocorrencias"),
        paragrafos: resolveIri(datatypeProperties, "paragrafos"),
        documentos: resolveIri(datatypeProperties, "documentos"),
        documentoId: resolveIri(datatypeProperties, "documentoId"),
        paragrafoId: resolveIri(datatypeProperties, "paragrafoId"),
        conceitoExtraido: resolveIri(datatypeProperties, "conceitoExtraido"),
      },
    },
    schema: {
      classes: [...classes.values()],
      objectProperties: [...objectProperties.values()],
      datatypeProperties: [...datatypeProperties.values()],
      annotationProperties: [...annotationProperties.values()],
    },
    namedIndividualsCount,
  };
}

/**
 * Parses and converts Definicoes_Vulnerabilidade_IJDRR.owl into a structured model
 * preserving original texts verbatim, computing all metrics directly from the RDF graph,
 * and building non-equivalence navigation associations to the main vulnerability ontology.
 */
export async function loadDefinitionsOntology(definitionsPath, mainModel = null) {
  if (!definitionsPath) return null;

  const [parsedGraph, fileHash] = await Promise.all([
    parseRdfXmlFile(definitionsPath),
    hashFileSha256(definitionsPath),
  ]);

  const { subjects, namespaces, stats } = parsedGraph;
  const { ontology, domainIris, schema, namedIndividualsCount } = discoverDefinitionsSchema(subjects);

  const defIds = createIdRegistry("def");
  const conceitosRef = [];
  const rawDefs = [];
  const evByIri = new Map();
  const docByIri = new Map();
  const parByIri = new Map();

  for (const [iri, predMap] of subjects.entries()) {
    const types = getAllNamedNodes(predMap, STANDARD_IRIS.RDF_TYPE);

    if (types.includes(domainIris.classes.ConceitoDeReferencia)) {
      conceitosRef.push({
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL) || "Vulnerabilidade",
        definicoesIris: getAllNamedNodes(predMap, domainIris.objectProperties.possuiDefinicao),
      });
    } else if (types.includes(domainIris.classes.DefinicaoVulnerabilidade)) {
      rawDefs.push({ iri, predMap });
    } else if (types.includes(domainIris.classes.EvidenciaDefinicao)) {
      evByIri.set(iri, {
        iri,
        documentoIri: getFirstNamedNode(predMap, domainIris.objectProperties.documentoFonte),
        paragrafoIri: getFirstNamedNode(predMap, domainIris.objectProperties.paragrafoFonte),
        conceitosExtraidos: getAllValues(predMap, domainIris.datatypeProperties.conceitoExtraido)
          .map((v) => String(v || "").trim())
          .filter((v) => !isNullishValue(v)),
      });
    } else if (types.includes(domainIris.classes.DocumentoFonte)) {
      docByIri.set(iri, {
        iri,
        documentoId: (getFirstValue(predMap, domainIris.datatypeProperties.documentoId) || "").trim(),
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
      });
    } else if (types.includes(domainIris.classes.ParagrafoFonte)) {
      parByIri.set(iri, {
        iri,
        paragrafoId: (getFirstValue(predMap, domainIris.datatypeProperties.paragrafoId) || "").trim(),
        documentoIri: getFirstNamedNode(predMap, domainIris.objectProperties.pertenceAoDocumento),
      });
    }
  }

  // Distinct documents and paragraphs computed strictly by their unique identifiers
  const distinctDocIds = new Set();
  for (const doc of docByIri.values()) {
    if (doc.documentoId) distinctDocIds.add(doc.documentoId);
  }
  const distinctParIds = new Set();
  for (const par of parByIri.values()) {
    if (par.paragrafoId) distinctParIds.add(par.paragrafoId);
  }

  // Resolve definitions verbatim (never altering or translating textoDefinicao!)
  const parsedDefs = rawDefs.map(({ iri, predMap }) => {
    const idDefinicao = (getFirstValue(predMap, domainIris.datatypeProperties.idDefinicao) || "").trim();
    const textoDefinicao = getFirstValue(predMap, domainIris.datatypeProperties.textoDefinicao) ?? "";
    const ocorrencias = Number.parseInt(
      getFirstValue(predMap, domainIris.datatypeProperties.ocorrencias) || "0",
      10
    );
    const paragrafos = Number.parseInt(
      getFirstValue(predMap, domainIris.datatypeProperties.paragrafos) || "0",
      10
    );
    const documentos = Number.parseInt(
      getFirstValue(predMap, domainIris.datatypeProperties.documentos) || "0",
      10
    );
    const conceitoRefIri = getFirstNamedNode(predMap, domainIris.objectProperties.defineConceito);
    const evIris = getAllNamedNodes(predMap, domainIris.objectProperties.possuiEvidencia);

    const evidencias = [];
    const exprSet = new Set();
    const docIdSet = new Set();
    const parIdSet = new Set();

    for (const evIri of evIris) {
      const ev = evByIri.get(evIri);
      if (!ev) continue;
      const docObj = ev.documentoIri ? docByIri.get(ev.documentoIri) : null;
      const parObj = ev.paragrafoIri ? parByIri.get(ev.paragrafoIri) : null;
      const documentoId = docObj?.documentoId || "";
      const paragrafoId = parObj?.paragrafoId || "";
      if (documentoId) docIdSet.add(documentoId);
      if (paragrafoId) parIdSet.add(paragrafoId);

      for (const ce of ev.conceitosExtraidos) {
        exprSet.add(ce);
      }

      evidencias.push({
        iri: ev.iri,
        documentoIri: ev.documentoIri,
        documentoId,
        paragrafoIri: ev.paragrafoIri,
        paragrafoId,
        conceitoExtraido: ev.conceitosExtraidos[0] || "",
        conceitosExtraidos: ev.conceitosExtraidos,
      });
    }

    evidencias.sort(
      (a, b) =>
        a.documentoId.localeCompare(b.documentoId, "en") ||
        a.paragrafoId.localeCompare(b.paragrafoId, "en") ||
        a.iri.localeCompare(b.iri)
    );

    return {
      id: defIds.getOrCreate(iri),
      idDefinicao,
      iri,
      textoDefinicao,
      ocorrencias: Number.isFinite(ocorrencias) ? ocorrencias : 0,
      paragrafos: Number.isFinite(paragrafos) ? paragrafos : 0,
      documentos: Number.isFinite(documentos) ? documentos : 0,
      conceitoRefIri,
      expressoes: [...exprSet].sort((a, b) => a.localeCompare(b, "pt-BR")),
      documentosIds: [...docIdSet].sort((a, b) => a.localeCompare(b, "en")),
      paragrafosIds: [...parIdSet].sort((a, b) => a.localeCompare(b, "en")),
      evidencias,
    };
  });

  // Deterministic ordering: ocorrencias desc -> documentos desc -> texto asc -> iri asc
  parsedDefs.sort(
    (a, b) =>
      b.ocorrencias - a.ocorrencias ||
      b.documentos - a.documentos ||
      a.textoDefinicao.localeCompare(b.textoDefinicao, "en", { sensitivity: "base" }) ||
      a.iri.localeCompare(b.iri)
  );

  const definicoes = parsedDefs.map((d, idx) => ({ ...d, idx }));

  // Build global distinct expressions stats + document-level definition distributions
  const exprStats = new Map(); // expr -> { evidencias, defs: Set, docs: Set }
  const docDefStats = new Map(); // documentoId -> { iri, defs: Set, evidencias }
  const freqDistMap = new Map(); // ocorrencias -> count of definitions
  let totalOcorrencias = 0;

  for (const doc of docByIri.values()) {
    if (doc.documentoId && !docDefStats.has(doc.documentoId)) {
      docDefStats.set(doc.documentoId, { iri: doc.iri, defs: new Set(), evidencias: 0 });
    }
  }

  for (const d of definicoes) {
    totalOcorrencias += d.ocorrencias;
    freqDistMap.set(d.ocorrencias, (freqDistMap.get(d.ocorrencias) || 0) + 1);

    for (const ev of d.evidencias) {
      if (ev.documentoId) {
        let ds = docDefStats.get(ev.documentoId);
        if (!ds) {
          ds = { iri: ev.documentoIri, defs: new Set(), evidencias: 0 };
          docDefStats.set(ev.documentoId, ds);
        }
        ds.defs.add(d.idx);
        ds.evidencias++;
      }
      for (const ce of ev.conceitosExtraidos) {
        let es = exprStats.get(ce);
        if (!es) {
          es = { evidencias: 0, defs: new Set(), docs: new Set() };
          exprStats.set(ce, es);
        }
        es.evidencias++;
        es.defs.add(d.idx);
        if (ev.documentoId) es.docs.add(ev.documentoId);
      }
    }
  }

  // Non-equivalence navigation associations between extracted expressions and main ontology terms
  // Explicitly NOT owl:sameAs — lexical navigation aid only.
  const associacoesNavegacao = {}; // expr -> { id, idx, rotulo, via }
  const definicoesPorTermoPrincipal = new Map(); // mainConceptIdx -> Set<defIdx>

  if (mainModel?.concepts?.length) {
    const mainByPref = new Map();
    const mainByVar = new Map();
    for (const c of mainModel.concepts) {
      const kPref = normalizeForNavMatch(c.rotuloPreferido);
      if (kPref && !mainByPref.has(kPref)) mainByPref.set(kPref, c);
      for (const v of c.variantesBusca || []) {
        const kv = normalizeForNavMatch(v);
        if (kv && !mainByVar.has(kv)) mainByVar.set(kv, c);
      }
    }

    for (const expr of exprStats.keys()) {
      const k = normalizeForNavMatch(expr);
      if (!k) continue;
      let target = mainByPref.get(k);
      let via = "rotuloPreferido";
      if (!target) {
        target = mainByVar.get(k);
        via = "variante";
      }
      if (target) {
        associacoesNavegacao[expr] = {
          id: target.id,
          idx: target.idx,
          rotulo: target.rotuloPreferido,
          via,
        };
      }
    }

    for (const d of definicoes) {
      for (const expr of d.expressoes) {
        const assoc = associacoesNavegacao[expr];
        if (!assoc) continue;
        let set = definicoesPorTermoPrincipal.get(assoc.idx);
        if (!set) {
          set = new Set();
          definicoesPorTermoPrincipal.set(assoc.idx, set);
        }
        set.add(d.idx);
      }
    }
  }

  // Precomputed visualization distributions
  const distribuicaoFrequencia = [...freqDistMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ocorrencias, quantidadeDefinicoes]) => ({ ocorrencias, quantidadeDefinicoes }));

  const topOcorrencias = definicoes.slice(0, 20).map((d) => ({
    idx: d.idx,
    id: d.id,
    textoDefinicao: d.textoDefinicao,
    ocorrencias: d.ocorrencias,
    documentos: d.documentos,
    paragrafos: d.paragrafos,
  }));

  const topDocumentos = [...definicoes]
    .sort(
      (a, b) =>
        b.documentos - a.documentos ||
        b.ocorrencias - a.ocorrencias ||
        a.textoDefinicao.localeCompare(b.textoDefinicao, "en")
    )
    .slice(0, 20)
    .map((d) => ({
      idx: d.idx,
      id: d.id,
      textoDefinicao: d.textoDefinicao,
      ocorrencias: d.ocorrencias,
      documentos: d.documentos,
      paragrafos: d.paragrafos,
    }));

  const topExpressoes = [...exprStats.entries()]
    .map(([expressao, st]) => ({
      expressao,
      evidencias: st.evidencias,
      definicoes: st.defs.size,
      documentos: st.docs.size,
      associacao: associacoesNavegacao[expressao] || null,
    }))
    .sort(
      (a, b) =>
        b.evidencias - a.evidencias ||
        b.definicoes - a.definicoes ||
        a.expressao.localeCompare(b.expressao, "pt-BR")
    )
    .slice(0, 25);

  const defsPerDocHistMap = new Map();
  const docsRanked = [];
  for (const [documentoId, st] of docDefStats.entries()) {
    const cnt = st.defs.size;
    defsPerDocHistMap.set(cnt, (defsPerDocHistMap.get(cnt) || 0) + 1);
    docsRanked.push({
      documentoId,
      definicoes: cnt,
      evidencias: st.evidencias,
      definicoesIndices: [...st.defs].sort((a, b) => a - b),
    });
  }

  const distribuicaoPorDocumento = [...defsPerDocHistMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([definicoesNoDocumento, quantidadeDocumentos]) => ({
      definicoesNoDocumento,
      quantidadeDocumentos,
    }));

  docsRanked.sort(
    (a, b) =>
      b.definicoes - a.definicoes ||
      b.evidencias - a.evidencias ||
      a.documentoId.localeCompare(b.documentoId, "en")
  );
  const topDocumentosComMaisDefinicoes = docsRanked.slice(0, 20);

  const totalProps =
    schema.objectProperties.length +
    schema.datatypeProperties.length +
    schema.annotationProperties.length;

  const indicadores = {
    trechosDistintos: definicoes.length,
    evidencias: evByIri.size,
    totalOcorrencias,
    documentosDistintos: distinctDocIds.size,
    paragrafosDistintos: distinctParIds.size,
    expressoesDistintas: exprStats.size,
    classes: schema.classes.length,
    individuos: namedIndividualsCount,
    propriedades: {
      total: totalProps,
      objeto: schema.objectProperties.length,
      dados: schema.datatypeProperties.length,
      anotacao: schema.annotationProperties.length,
    },
    triplasRdf: stats.totalQuads,
    expressoesComAssociacaoNavegacao: Object.keys(associacoesNavegacao).length,
    termosPrincipaisComDefinicoesRelacionadas: definicoesPorTermoPrincipal.size,
  };

  return {
    sourceInfo: {
      nome: path.basename(definitionsPath),
      sha256: fileHash.sha256,
      tamanhoBytes: fileHash.tamanhoBytes,
    },
    ontology,
    namespaces: {
      dv: domainIris.namespace,
      ...namespaces,
    },
    domainIris,
    schema,
    conceitoDeReferencia: conceitosRef[0] || {
      iri: `${domainIris.namespace}Vulnerabilidade`,
      rotulo: "Vulnerabilidade",
      definicoesIris: [],
    },
    definicoes,
    associacoesNavegacao,
    definicoesPorTermoPrincipal: Object.fromEntries(
      [...definicoesPorTermoPrincipal.entries()].map(([k, set]) => [
        String(k),
        [...set].sort((a, b) => a - b),
      ])
    ),
    visualizacoes: {
      distribuicaoFrequencia,
      topOcorrencias,
      topDocumentos,
      topExpressoes,
      distribuicaoPorDocumento,
      topDocumentosComMaisDefinicoes,
    },
    indicadores,
    diagnostics: stats,
  };
}
