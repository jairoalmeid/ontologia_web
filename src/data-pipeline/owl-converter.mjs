import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { RdfXmlParser } from "rdfxml-streaming-parser";

export const STANDARD_IRIS = Object.freeze({
  RDF_TYPE: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
  RDFS_LABEL: "http://www.w3.org/2000/01/rdf-schema#label",
  RDFS_COMMENT: "http://www.w3.org/2000/01/rdf-schema#comment",
  RDFS_SUBCLASS_OF: "http://www.w3.org/2000/01/rdf-schema#subClassOf",
  RDFS_DOMAIN: "http://www.w3.org/2000/01/rdf-schema#domain",
  RDFS_RANGE: "http://www.w3.org/2000/01/rdf-schema#range",
  OWL_ONTOLOGY: "http://www.w3.org/2002/07/owl#Ontology",
  OWL_CLASS: "http://www.w3.org/2002/07/owl#Class",
  OWL_OBJECT_PROPERTY: "http://www.w3.org/2002/07/owl#ObjectProperty",
  OWL_DATATYPE_PROPERTY: "http://www.w3.org/2002/07/owl#DatatypeProperty",
  SKOS_CONCEPT: "http://www.w3.org/2004/02/skos/core#Concept",
  SKOS_PREF_LABEL: "http://www.w3.org/2004/02/skos/core#prefLabel",
  SKOS_ALT_LABEL: "http://www.w3.org/2004/02/skos/core#altLabel",
});

const DEFAULT_DOMAIN_NAMESPACE = "urn:sld:ijdrr:gt050:";

const NULLISH_LITERALS = new Set(["null", "none", "nan", "undefined"]);

/**
 * Checks whether a raw literal should be treated as missing/nullish
 * so missing or "null" values never materialize as concepts or variants.
 */
export function isNullishValue(value) {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  return NULLISH_LITERALS.has(trimmed.toLowerCase());
}

/**
 * Generates a deterministic, URL-safe, collision-checked short ID from a full IRI.
 */
export function createIdRegistry(prefix) {
  const iriToId = new Map();
  const usedIds = new Set();

  return {
    getOrCreate(iri) {
      if (iriToId.has(iri)) return iriToId.get(iri);
      const digest = crypto.createHash("sha256").update(iri, "utf8").digest("hex");
      for (let len = 12; len <= digest.length; len += 4) {
        const candidate = `${prefix}-${digest.slice(0, len)}`;
        if (!usedIds.has(candidate)) {
          usedIds.add(candidate);
          iriToId.set(iri, candidate);
          return candidate;
        }
      }
      throw new Error(`Falha ao gerar identificador único para IRI: ${iri}`);
    },
    get(iri) {
      return iriToId.get(iri) ?? null;
    },
  };
}

/**
 * Computes the SHA-256 hex digest and byte size of a file.
 */
export function hashFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => {
      size += chunk.length;
      hash.update(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => {
      resolve({ sha256: hash.digest("hex"), tamanhoBytes: size });
    });
  });
}

/**
 * Parses an RDF/XML OWL file using rdfxml-streaming-parser (W3C RDF/XML 1.1).
 * Reads as a UTF-8 string stream so multi-byte characters are never split across chunks.
 */
export function parseRdfXmlFile(filePath, { baseIRI } = {}) {
  return new Promise((resolve, reject) => {
    const subjects = new Map();
    const seenNamespaceUris = new Set();
    let totalQuads = 0;
    let blankNodeCount = 0;
    let replacementCharCount = 0;

    const parser = new RdfXmlParser({
      baseIRI: baseIRI || `file://${path.resolve(filePath)}`,
      validateUri: false,
    });

    const KNOWN_STANDARD_NS = [
      ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"],
      ["rdfs", "http://www.w3.org/2000/01/rdf-schema#"],
      ["owl", "http://www.w3.org/2002/07/owl#"],
      ["skos", "http://www.w3.org/2004/02/skos/core#"],
      ["xsd", "http://www.w3.org/2001/XMLSchema#"],
    ];

    const recordKnownNs = (iri) => {
      if (!iri) return;
      for (const [, nsUri] of KNOWN_STANDARD_NS) {
        if (iri.startsWith(nsUri)) seenNamespaceUris.add(nsUri);
      }
    };

    parser.on("data", (quad) => {
      totalQuads++;
      const s = quad.subject;
      const p = quad.predicate;
      const o = quad.object;

      recordKnownNs(s.value);
      recordKnownNs(p.value);
      if (o.termType === "NamedNode") recordKnownNs(o.value);
      if (o.datatype?.value) recordKnownNs(o.datatype.value);

      if (s.termType === "BlankNode" || o.termType === "BlankNode") {
        blankNodeCount++;
      }
      if (s.value.includes("\uFFFD") || o.value.includes("\uFFFD")) {
        replacementCharCount++;
      }

      let predMap = subjects.get(s.value);
      if (!predMap) {
        predMap = new Map();
        subjects.set(s.value, predMap);
      }

      let objects = predMap.get(p.value);
      if (!objects) {
        objects = [];
        predMap.set(p.value, objects);
      }

      objects.push({
        value: o.value,
        termType: o.termType,
        datatype: o.datatype?.value ?? null,
        language: o.language || null,
      });
    });

    parser.on("error", reject);
    parser.on("end", () => {
      const namespaces = {};
      for (const [prefix, nsUri] of KNOWN_STANDARD_NS) {
        if (seenNamespaceUris.has(nsUri)) {
          namespaces[prefix] = nsUri;
        }
      }
      resolve({
        subjects,
        namespaces,
        stats: {
          totalQuads,
          totalSubjects: subjects.size,
          blankNodeCount,
          replacementCharCount,
        },
      });
    });

    // UTF-8 encoding ensures Node's StringDecoder preserves multi-byte characters across 64KB chunks
    const stream = fs.createReadStream(filePath, { encoding: "utf8" });
    stream.on("error", reject);
    stream.pipe(parser);
  });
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

/**
 * Resolves domain schema full IRIs from the parsed OWL graph.
 * Prefers explicitly declared OWL classes/properties matching the ontology namespace,
 * falling back to the canonical IJDRR IRIs if needed.
 */
function discoverDomainIris(subjects) {
  const ontologies = [];
  const classes = new Map();
  const objectProperties = new Map();
  const datatypeProperties = new Map();

  for (const [iri, predMap] of subjects.entries()) {
    const types = getAllNamedNodes(predMap, STANDARD_IRIS.RDF_TYPE);
    if (types.includes(STANDARD_IRIS.OWL_ONTOLOGY)) {
      ontologies.push({
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
        comentario: getFirstValue(predMap, STANDARD_IRIS.RDFS_COMMENT),
      });
    }
    if (types.includes(STANDARD_IRIS.OWL_CLASS)) {
      classes.set(iri, {
        iri,
        rotulo: getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL),
        subClassOf: getAllNamedNodes(predMap, STANDARD_IRIS.RDFS_SUBCLASS_OF),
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
  }

  // Determine the ontology's base namespace from declared classes/properties
  let domainNamespace = DEFAULT_DOMAIN_NAMESPACE;
  for (const classIri of classes.keys()) {
    for (const suffix of ["Observacao", "Termo", "Grupo", "Natureza"]) {
      if (classIri.endsWith(suffix)) {
        const candidate = classIri.slice(0, classIri.length - suffix.length);
        if (candidate.endsWith(":") || candidate.endsWith("#") || candidate.endsWith("/")) {
          domainNamespace = candidate;
          break;
        }
      }
    }
  }

  function resolveDeclaredIri(registry, localName) {
    const expected = `${domainNamespace}${localName}`;
    if (registry.has(expected)) return expected;
    const defaultCandidate = `${DEFAULT_DOMAIN_NAMESPACE}${localName}`;
    if (registry.has(defaultCandidate)) return defaultCandidate;
    for (const iri of registry.keys()) {
      if (
        iri.endsWith(`:${localName}`) ||
        iri.endsWith(`#${localName}`) ||
        iri.endsWith(`/${localName}`)
      ) {
        return iri;
      }
    }
    return expected;
  }

  const domainIris = {
    namespace: domainNamespace,
    classes: {
      Observacao: resolveDeclaredIri(classes, "Observacao"),
      Termo: resolveDeclaredIri(classes, "Termo"),
      Grupo: resolveDeclaredIri(classes, "Grupo"),
      Natureza: resolveDeclaredIri(classes, "Natureza"),
    },
    objectProperties: {
      conceito: resolveDeclaredIri(objectProperties, "conceito"),
      ameaca: resolveDeclaredIri(objectProperties, "ameaca"),
      subtipo: resolveDeclaredIri(objectProperties, "subtipo"),
      grupo: resolveDeclaredIri(objectProperties, "grupo"),
      natureza: resolveDeclaredIri(objectProperties, "natureza"),
    },
    datatypeProperties: {
      ocorrencias: resolveDeclaredIri(datatypeProperties, "ocorrencias"),
      paragrafos: resolveDeclaredIri(datatypeProperties, "paragrafos"),
      documentos: resolveDeclaredIri(datatypeProperties, "documentos"),
      percentual_no_grupo: resolveDeclaredIri(datatypeProperties, "percentual_no_grupo"),
      situacao: resolveDeclaredIri(datatypeProperties, "situacao"),
      variantes: resolveDeclaredIri(datatypeProperties, "variantes"),
    },
  };

  return {
    domainIris,
    ontology: ontologies[0] ?? null,
    schema: {
      classes: [...classes.values()],
      objectProperties: [...objectProperties.values()],
      datatypeProperties: [...datatypeProperties.values()],
    },
  };
}

/**
 * Splits an observation's `variantes` literal(s) into cleaned distinct variants.
 * In IJDRR OWL, distinct variants are separated by " / " (spaces around slash),
 * while bare "/" without spaces (e.g., "e/ou", "infraestrutura/serviços") belongs inside a single phrase.
 */
export function parseVariants(rawLiterals) {
  const seen = new Set();
  const result = [];
  for (const raw of rawLiterals) {
    if (isNullishValue(raw)) continue;
    const parts = raw.split(" / ");
    for (const part of parts) {
      const cleaned = part.trim();
      if (isNullishValue(cleaned)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        result.push(cleaned);
      }
    }
  }
  return result;
}

function parseIntegerOrNull(raw) {
  if (isNullishValue(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

function parseNumberOrNull(raw) {
  if (isNullishValue(raw)) return null;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extracts a trailing positive integer from an observation IRI when present (e.g. "...:linha/42" -> 42),
 * used purely for natural display ordering (never for identity resolution).
 */
function extractObservationOrderNumber(iri) {
  const lastSlash = iri.lastIndexOf("/");
  if (lastSlash === -1) return null;
  const tail = iri.slice(lastSlash + 1);
  if (tail.length === 0) return null;
  for (let i = 0; i < tail.length; i++) {
    const code = tail.charCodeAt(i);
    if (code < 48 || code > 57) return null;
  }
  return Number.parseInt(tail, 10);
}

/**
 * Transforms a parsed RDF graph into the semantic domain model ready for sharded export.
 * All resources and relations are resolved strictly by their full IRIs.
 */
export function buildOntologyModel(parsedGraph) {
  const { subjects, namespaces, stats } = parsedGraph;
  const { domainIris, ontology, schema } = discoverDomainIris(subjects);

  const warnings = [];
  const gruposByIri = new Map();
  const naturezasByIri = new Map();
  const termosByIri = new Map();
  const rawObservations = [];

  const grupoIds = createIdRegistry("g");
  const naturezaIds = createIdRegistry("n");
  const termoIds = createIdRegistry("c");
  const obsIds = createIdRegistry("o");

  // 1. Collect declared instances by full rdf:type IRI
  for (const [iri, predMap] of subjects.entries()) {
    const types = getAllNamedNodes(predMap, STANDARD_IRIS.RDF_TYPE);

    if (types.includes(domainIris.classes.Grupo)) {
      const label = getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL);
      if (isNullishValue(label)) {
        warnings.push(`Grupo com rótulo ausente ou nulo ignorado: ${iri}`);
        continue;
      }
      gruposByIri.set(iri, {
        iri,
        id: grupoIds.getOrCreate(iri),
        rotulo: label.trim(),
      });
    }

    if (types.includes(domainIris.classes.Natureza)) {
      const label = getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL);
      if (isNullishValue(label)) {
        warnings.push(`Natureza com rótulo ausente ou nulo ignorada: ${iri}`);
        continue;
      }
      naturezasByIri.set(iri, {
        iri,
        id: naturezaIds.getOrCreate(iri),
        rotulo: label.trim(),
      });
    }

    if (
      types.includes(domainIris.classes.Termo) ||
      types.includes(STANDARD_IRIS.SKOS_CONCEPT)
    ) {
      const prefLabel = getFirstValue(predMap, STANDARD_IRIS.SKOS_PREF_LABEL);
      const rdfsLabel = getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL);
      const resolvedLabel = !isNullishValue(prefLabel)
        ? prefLabel.trim()
        : !isNullishValue(rdfsLabel)
          ? rdfsLabel.trim()
          : null;

      if (!resolvedLabel) {
        warnings.push(`Termo com rótulo ausente ou nulo ignorado: ${iri}`);
        continue;
      }

      const altLabels = getAllValues(predMap, STANDARD_IRIS.SKOS_ALT_LABEL)
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter((v) => !isNullishValue(v));

      termosByIri.set(iri, {
        iri,
        id: termoIds.getOrCreate(iri),
        rotuloPreferido: resolvedLabel,
        rotuloRdfs: !isNullishValue(rdfsLabel) ? rdfsLabel.trim() : resolvedLabel,
        altLabelsSkos: [...new Set(altLabels)],
      });
    }

    if (types.includes(domainIris.classes.Observacao)) {
      rawObservations.push({ iri, predMap });
    }
  }

  // Deterministic ordering for grupos and naturezas
  const grupos = [...gruposByIri.values()]
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR") || a.iri.localeCompare(b.iri))
    .map((item, idx) => ({ ...item, idx }));
  const grupoIdxByIri = new Map(grupos.map((g) => [g.iri, g.idx]));

  const naturezas = [...naturezasByIri.values()]
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR") || a.iri.localeCompare(b.iri))
    .map((item, idx) => ({ ...item, idx }));
  const naturezaIdxByIri = new Map(naturezas.map((n) => [n.iri, n.idx]));

  // Sort observations deterministically by numeric suffix (when present), then full IRI
  rawObservations.sort((a, b) => {
    const na = extractObservationOrderNumber(a.iri);
    const nb = extractObservationOrderNumber(b.iri);
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (na !== null && nb === null) return -1;
    if (na === null && nb !== null) return 1;
    return a.iri.localeCompare(b.iri);
  });

  // Temporary accumulators keyed strictly by full IRI before assigning final concept indices
  const conceptStatsByIri = new Map();
  for (const iri of termosByIri.keys()) {
    conceptStatsByIri.set(iri, {
      ocorrenciasComoConceito: 0,
      obsComoConceito: [],
      obsComoAmeaca: [],
      obsComoSubtipo: [],
      variantesToObs: new Map(), // variant text -> array of obsIdx
      grupos: new Set(),
      naturezas: new Set(),
      situacoes: new Set(),
    });
  }

  const situacoesCounts = new Map();
  const gruposCounts = new Map();
  const naturezasCounts = new Map();
  const allDistinctVariants = new Set();

  let totalOcorrencias = 0;
  let unresolvedReferences = 0;

  // 2. Resolve each observation using full IRIs
  const tempObservations = rawObservations.map(({ iri, predMap }, obsIdx) => {
    const rotuloRaw = getFirstValue(predMap, STANDARD_IRIS.RDFS_LABEL);
    const conceitoIri = getFirstNamedNode(predMap, domainIris.objectProperties.conceito);
    const grupoIri = getFirstNamedNode(predMap, domainIris.objectProperties.grupo);
    const naturezaIri = getFirstNamedNode(predMap, domainIris.objectProperties.natureza);
    const ameacaIri = getFirstNamedNode(predMap, domainIris.objectProperties.ameaca);
    const subtipoIri = getFirstNamedNode(predMap, domainIris.objectProperties.subtipo);

    const ocorrencias = parseIntegerOrNull(
      getFirstValue(predMap, domainIris.datatypeProperties.ocorrencias)
    );
    const paragrafos = parseIntegerOrNull(
      getFirstValue(predMap, domainIris.datatypeProperties.paragrafos)
    );
    const documentos = parseIntegerOrNull(
      getFirstValue(predMap, domainIris.datatypeProperties.documentos)
    );
    const percentualNoGrupo = parseNumberOrNull(
      getFirstValue(predMap, domainIris.datatypeProperties.percentual_no_grupo)
    );

    const situacaoRaw = getFirstValue(predMap, domainIris.datatypeProperties.situacao);
    const situacao = isNullishValue(situacaoRaw) ? null : situacaoRaw.trim();
    const variantes = parseVariants(
      getAllValues(predMap, domainIris.datatypeProperties.variantes)
    );

    const conceitoValidIri = conceitoIri && termosByIri.has(conceitoIri) ? conceitoIri : null;
    const ameacaValidIri = ameacaIri && termosByIri.has(ameacaIri) ? ameacaIri : null;
    const subtipoValidIri = subtipoIri && termosByIri.has(subtipoIri) ? subtipoIri : null;
    const grupoValidIri = grupoIri && gruposByIri.has(grupoIri) ? grupoIri : null;
    const naturezaValidIri = naturezaIri && naturezasByIri.has(naturezaIri) ? naturezaIri : null;

    if (conceitoIri && !conceitoValidIri) {
      unresolvedReferences++;
      warnings.push(`Referência de conceito não resolvida em ${iri}: ${conceitoIri}`);
    }
    if (ameacaIri && !ameacaValidIri) {
      unresolvedReferences++;
      warnings.push(`Referência de ameaça não resolvida em ${iri}: ${ameacaIri}`);
    }
    if (subtipoIri && !subtipoValidIri) {
      unresolvedReferences++;
      warnings.push(`Referência de subtipo não resolvida em ${iri}: ${subtipoIri}`);
    }
    if (grupoIri && !grupoValidIri) {
      unresolvedReferences++;
      warnings.push(`Referência de grupo não resolvida em ${iri}: ${grupoIri}`);
    }
    if (naturezaIri && !naturezaValidIri) {
      unresolvedReferences++;
      warnings.push(`Referência de natureza não resolvida em ${iri}: ${naturezaIri}`);
    }

    if (ocorrencias !== null) {
      totalOcorrencias += ocorrencias;
    }

    const sitKey = situacao ?? "Não informada";
    situacoesCounts.set(sitKey, (situacoesCounts.get(sitKey) ?? 0) + 1);

    if (grupoValidIri) {
      const gLabel = gruposByIri.get(grupoValidIri).rotulo;
      gruposCounts.set(gLabel, (gruposCounts.get(gLabel) ?? 0) + 1);
    }

    if (naturezaValidIri) {
      const nLabel = naturezasByIri.get(naturezaValidIri).rotulo;
      naturezasCounts.set(nLabel, (naturezasCounts.get(nLabel) ?? 0) + 1);
    }

    for (const v of variantes) {
      allDistinctVariants.add(v);
    }

    if (conceitoValidIri) {
      const acc = conceptStatsByIri.get(conceitoValidIri);
      acc.obsComoConceito.push(obsIdx);
      if (ocorrencias !== null) acc.ocorrenciasComoConceito += ocorrencias;
      if (grupoValidIri) acc.grupos.add(grupoIdxByIri.get(grupoValidIri));
      if (naturezaValidIri) acc.naturezas.add(naturezaIdxByIri.get(naturezaValidIri));
      if (situacao) acc.situacoes.add(situacao);
      for (const v of variantes) {
        let obsList = acc.variantesToObs.get(v);
        if (!obsList) {
          obsList = [];
          acc.variantesToObs.set(v, obsList);
        }
        obsList.push(obsIdx);
      }
    }

    if (ameacaValidIri) {
      conceptStatsByIri.get(ameacaValidIri).obsComoAmeaca.push(obsIdx);
    }

    if (subtipoValidIri) {
      conceptStatsByIri.get(subtipoValidIri).obsComoSubtipo.push(obsIdx);
    }

    const numero = extractObservationOrderNumber(iri);
    return {
      idx: obsIdx,
      id: obsIds.getOrCreate(iri),
      numero,
      iri,
      rotulo: isNullishValue(rotuloRaw) ? null : rotuloRaw.trim(),
      conceitoIri: conceitoValidIri,
      grupoIdx: grupoValidIri ? grupoIdxByIri.get(grupoValidIri) : null,
      naturezaIdx: naturezaValidIri ? naturezaIdxByIri.get(naturezaValidIri) : null,
      ameacaIri: ameacaValidIri,
      subtipoIri: subtipoValidIri,
      ocorrencias,
      paragrafos,
      documentos,
      percentualNoGrupo,
      situacao,
      variantes,
    };
  });

  // 3. Order concepts deterministically: most frequent (ocorrenciasComoConceito + referencing obs), then Portuguese label, then IRI
  const sortedConceptsRaw = [...termosByIri.values()].sort((a, b) => {
    const sa = conceptStatsByIri.get(a.iri);
    const sb = conceptStatsByIri.get(b.iri);
    if (sb.ocorrenciasComoConceito !== sa.ocorrenciasComoConceito) {
      return sb.ocorrenciasComoConceito - sa.ocorrenciasComoConceito;
    }
    const refsA = sa.obsComoConceito.length + sa.obsComoAmeaca.length + sa.obsComoSubtipo.length;
    const refsB = sb.obsComoConceito.length + sb.obsComoAmeaca.length + sb.obsComoSubtipo.length;
    if (refsB !== refsA) return refsB - refsA;
    const cmpLabel = a.rotuloPreferido.localeCompare(b.rotuloPreferido, "pt-BR");
    if (cmpLabel !== 0) return cmpLabel;
    return a.iri.localeCompare(b.iri);
  });

  const conceptIdxByIri = new Map();
  const concepts = sortedConceptsRaw.map((term, idx) => {
    conceptIdxByIri.set(term.iri, idx);
    const acc = conceptStatsByIri.get(term.iri);

    // Preserve variants linked to the exact observations where they were recorded
    const variantesRegistradas = [...acc.variantesToObs.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], "pt-BR"))
      .map(([texto, observacoes]) => ({ texto, observacoes }));

    // Also include any SKOS altLabels if present in future OWL versions
    const variantesBuscaSet = new Set();
    for (const vr of variantesRegistradas) {
      if (vr.texto !== term.rotuloPreferido) {
        variantesBuscaSet.add(vr.texto);
      }
    }
    for (const alt of term.altLabelsSkos) {
      if (alt !== term.rotuloPreferido) {
        variantesBuscaSet.add(alt);
      }
    }

    return {
      idx,
      id: term.id,
      iri: term.iri,
      rotuloPreferido: term.rotuloPreferido,
      rotuloRdfs: term.rotuloRdfs,
      papeis: {
        comoConceito: acc.obsComoConceito.length,
        comoAmeaca: acc.obsComoAmeaca.length,
        comoSubtipo: acc.obsComoSubtipo.length,
      },
      ocorrenciasComoConceito: acc.ocorrenciasComoConceito,
      // Note: Do NOT pick one interpretation as global truth; expose all distinct interpretations observed.
      interpretacoesObservadas: {
        grupos: [...acc.grupos].sort((a, b) => a - b),
        naturezas: [...acc.naturezas].sort((a, b) => a - b),
        situacoes: [...acc.situacoes].sort((a, b) => a.localeCompare(b, "pt-BR")),
      },
      variantesRegistradas,
      variantesBusca: [...variantesBuscaSet].sort((a, b) => a.localeCompare(b, "pt-BR")),
      observacoesComoConceito: acc.obsComoConceito,
      observacoesComoAmeaca: acc.obsComoAmeaca,
      observacoesComoSubtipo: acc.obsComoSubtipo,
    };
  });

  // 4. Finalize observations with resolved concept indices (and keep full IRIs for provenance)
  const observations = tempObservations.map((obs) => ({
    idx: obs.idx,
    id: obs.id,
    numero: obs.numero,
    iri: obs.iri,
    rotulo: obs.rotulo,
    conceitoIdx: obs.conceitoIri !== null ? conceptIdxByIri.get(obs.conceitoIri) : null,
    grupoIdx: obs.grupoIdx,
    naturezaIdx: obs.naturezaIdx,
    ameacaIdx: obs.ameacaIri !== null ? conceptIdxByIri.get(obs.ameacaIri) : null,
    subtipoIdx: obs.subtipoIri !== null ? conceptIdxByIri.get(obs.subtipoIri) : null,
    ocorrencias: obs.ocorrencias,
    paragrafos: obs.paragrafos,
    documentos: obs.documentos,
    percentualNoGrupo: obs.percentualNoGrupo,
    situacao: obs.situacao,
    variantes: obs.variantes,
  }));

  // 5. Build exact bidirectional relation tables strictly from declared OWL object properties
  // (Never synthesize causal edges from "Causa ou fator"!)
  const reverseByGrupo = grupos.map(() => []);
  const reverseByNatureza = naturezas.map(() => []);
  const reverseByConceito = new Map();
  const reverseByAmeaca = new Map();
  const reverseBySubtipo = new Map();
  const reverseBySituacao = new Map();

  for (const obs of observations) {
    if (obs.grupoIdx !== null) reverseByGrupo[obs.grupoIdx].push(obs.idx);
    if (obs.naturezaIdx !== null) reverseByNatureza[obs.naturezaIdx].push(obs.idx);
    const sitKey = obs.situacao ?? "Não informada";
    let sitArr = reverseBySituacao.get(sitKey);
    if (!sitArr) {
      sitArr = [];
      reverseBySituacao.set(sitKey, sitArr);
    }
    sitArr.push(obs.idx);
    if (obs.conceitoIdx !== null) {
      let arr = reverseByConceito.get(obs.conceitoIdx);
      if (!arr) {
        arr = [];
        reverseByConceito.set(obs.conceitoIdx, arr);
      }
      arr.push(obs.idx);
    }
    if (obs.ameacaIdx !== null) {
      let arr = reverseByAmeaca.get(obs.ameacaIdx);
      if (!arr) {
        arr = [];
        reverseByAmeaca.set(obs.ameacaIdx, arr);
      }
      arr.push(obs.idx);
    }
    if (obs.subtipoIdx !== null) {
      let arr = reverseBySubtipo.get(obs.subtipoIdx);
      if (!arr) {
        arr = [];
        reverseBySubtipo.set(obs.subtipoIdx, arr);
      }
      arr.push(obs.idx);
    }
  }

  // Sort summary maps by descending count, then Portuguese label
  const sortCountMap = (map) =>
    Object.fromEntries(
      [...map.entries()].sort(
        (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR")
      )
    );

  const conceitosComoRotuloPreferido = concepts.filter((c) => c.papeis.comoConceito > 0).length;
  const conceitosComoAmeaca = concepts.filter((c) => c.papeis.comoAmeaca > 0).length;
  const conceitosComoSubtipo = concepts.filter((c) => c.papeis.comoSubtipo > 0).length;
  const conceitosApenasAmeacaOuSubtipo = concepts.filter((c) => c.papeis.comoConceito === 0).length;

  const totalIndividuosPrincipal =
    observations.length + concepts.length + grupos.length + naturezas.length;
  const totalPropriedadesPrincipal =
    schema.objectProperties.length + schema.datatypeProperties.length;

  return {
    ontology,
    namespaces: {
      dominio: domainIris.namespace,
      ...namespaces,
    },
    domainIris,
    schema,
    grupos,
    naturezas,
    concepts,
    observations,
    relations: {
      reverseByConceito,
      reverseByAmeaca,
      reverseBySubtipo,
      reverseByGrupo,
      reverseByNatureza,
      reverseBySituacao,
    },
    summary: {
      observacoes: observations.length,
      ocorrencias: totalOcorrencias,
      conceitos: concepts.length,
      conceitosComoRotuloPreferido,
      conceitosComoAmeaca,
      conceitosComoSubtipo,
      conceitosApenasAmeacaOuSubtipo,
      grupos: grupos.length,
      naturezas: naturezas.length,
      variantesDistintas: allDistinctVariants.size,
      porSituacao: sortCountMap(situacoesCounts),
      porGrupo: sortCountMap(gruposCounts),
      porNatureza: sortCountMap(naturezasCounts),
      metricasOwl: {
        classes: schema.classes.length,
        individuos: totalIndividuosPrincipal,
        propriedades: {
          total: totalPropriedadesPrincipal,
          objeto: schema.objectProperties.length,
          dados: schema.datatypeProperties.length,
        },
        triplasRdf: stats.totalQuads,
      },
    },
    diagnostics: {
      ...stats,
      unresolvedReferences,
      warnings,
    },
  };
}
