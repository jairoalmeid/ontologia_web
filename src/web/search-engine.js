import { normalizeForSearch } from "./utils.js";

/**
 * Intersects an array of sorted/unsorted integer arrays using the smallest array as anchor.
 */
function intersectObservationLists(lists) {
  if (lists.length === 0) return null;
  if (lists.length === 1) return lists[0];
  const sortedBySize = [...lists].sort((a, b) => a.length - b.length);
  let current = sortedBySize[0];
  for (let i = 1; i < sortedBySize.length; i++) {
    const lookup = new Set(sortedBySize[i]);
    const next = [];
    for (let j = 0; j < current.length; j++) {
      if (lookup.has(current[j])) next.push(current[j]);
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
}

/**
 * Evaluates a concept entry against a normalized query string and multi-word tokens.
 * Matches both `rotuloPreferido` and registered `variantes`, returning match rank and matched variants.
 */
function scoreTextMatch(entry, queryNorm, tokens) {
  if (!queryNorm) {
    return { matched: true, score: 0, matchedVariants: [] };
  }

  let bestScore = 0;

  if (entry.rotuloNorm === queryNorm) {
    bestScore = 100;
  } else if (entry.rotuloNorm.startsWith(queryNorm)) {
    bestScore = 80;
  } else if (entry.rotuloNorm.includes(queryNorm)) {
    bestScore = 60;
  } else if (tokens.length > 1 && tokens.every((t) => entry.rotuloNorm.includes(t))) {
    bestScore = 50;
  }

  const matchedVariants = [];
  for (let i = 0; i < entry.variantesNorm.length; i++) {
    const vn = entry.variantesNorm[i];
    let vScore = 0;
    if (vn === queryNorm) vScore = 95;
    else if (vn.startsWith(queryNorm)) vScore = 72;
    else if (vn.includes(queryNorm)) vScore = 55;
    else if (tokens.length > 1 && tokens.every((t) => vn.includes(t))) vScore = 45;

    if (vScore > 0) {
      matchedVariants.push(entry.variantes[i]);
      if (vScore > bestScore) bestScore = vScore;
    }
  }

  // Cross-field multi-token fallback (all tokens appear across label + variants)
  if (bestScore === 0 && tokens.length > 1) {
    const combined = `${entry.rotuloNorm} ${entry.variantesNorm.join(" ")}`;
    if (tokens.every((t) => combined.includes(t))) {
      bestScore = 35;
    }
  }

  return {
    matched: bestScore > 0,
    score: bestScore,
    matchedVariants,
  };
}

/**
 * Executes text search + observation-level facet filtering across the ontology.
 *
 * When facet filters (`grupoIdx`, `naturezaIdx`, `ameacaIdx`, `situacao`) are active,
 * filters are intersected at the OBSERVATION level first (preserving exact OWL semantics
 * so two separate observations of a concept cannot produce false cross-matches), then
 * grouped by concept (`conceitoIdx`).
 */
export async function searchConcepts(store, filters) {
  const queryRaw = (filters.query || "").trim();
  const queryNorm = normalizeForSearch(queryRaw);
  const tokens = queryNorm ? queryNorm.split(/\s+/).filter(Boolean) : [];

  const hasGrupo = filters.grupoIdx !== null && filters.grupoIdx !== undefined && filters.grupoIdx !== "";
  const hasNatureza =
    filters.naturezaIdx !== null && filters.naturezaIdx !== undefined && filters.naturezaIdx !== "";
  const hasAmeaca =
    filters.ameacaIdx !== null && filters.ameacaIdx !== undefined && filters.ameacaIdx !== "";
  const hasSituacao = Boolean(filters.situacao);
  const hasFacet = hasGrupo || hasNatureza || hasAmeaca || hasSituacao;

  let filteredConceptObsCount = null;
  let totalMatchingObservations = null;

  if (hasFacet) {
    const promises = [];
    if (hasGrupo) promises.push(store.getInverseObservations("grupo", Number(filters.grupoIdx)));
    if (hasNatureza)
      promises.push(store.getInverseObservations("natureza", Number(filters.naturezaIdx)));
    if (hasAmeaca) promises.push(store.getInverseObservations("ameaca", Number(filters.ameacaIdx)));
    if (hasSituacao) promises.push(store.getObservationsBySituacao(filters.situacao));

    const [lists, obsParaConceito] = await Promise.all([
      Promise.all(promises),
      store.getObsParaConceito(),
    ]);

    const matchingObs = intersectObservationLists(lists) || [];
    totalMatchingObservations = matchingObs.length;
    filteredConceptObsCount = new Map();

    for (let i = 0; i < matchingObs.length; i++) {
      const cIdx = obsParaConceito[matchingObs[i]];
      if (cIdx !== null && cIdx !== undefined) {
        filteredConceptObsCount.set(cIdx, (filteredConceptObsCount.get(cIdx) || 0) + 1);
      }
    }
  }

  const results = [];

  if (filteredConceptObsCount) {
    for (const [cIdx, obsCount] of filteredConceptObsCount.entries()) {
      const entry = store.searchEntries[cIdx];
      if (!entry) continue;
      const match = scoreTextMatch(entry, queryNorm, tokens);
      if (!match.matched) continue;
      results.push({
        entry,
        score: match.score,
        matchedVariants: match.matchedVariants,
        matchingObsCount: obsCount,
      });
    }
  } else {
    for (let i = 0; i < store.searchEntries.length; i++) {
      const entry = store.searchEntries[i];
      const match = scoreTextMatch(entry, queryNorm, tokens);
      if (!match.matched) continue;
      results.push({
        entry,
        score: match.score,
        matchedVariants: match.matchedVariants,
        matchingObsCount: null,
      });
    }
  }

  // Deterministic ranking: match quality -> matching obs (when filtered) -> occurrences -> total refs -> label
  if (queryNorm || hasFacet) {
    results.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.entry.ocorrenciasComoConceito !== a.entry.ocorrenciasComoConceito) {
        return b.entry.ocorrenciasComoConceito - a.entry.ocorrenciasComoConceito;
      }
      if ((b.matchingObsCount ?? 0) !== (a.matchingObsCount ?? 0)) {
        return (b.matchingObsCount ?? 0) - (a.matchingObsCount ?? 0);
      }
      const refsA = a.entry.comoConceito + a.entry.comoAmeaca + a.entry.comoSubtipo;
      const refsB = b.entry.comoConceito + b.entry.comoAmeaca + b.entry.comoSubtipo;
      if (refsB !== refsA) return refsB - refsA;
      return a.entry.rotulo.localeCompare(b.entry.rotulo, "pt-BR");
    });
  }

  return {
    items: results,
    totalConcepts: results.length,
    totalMatchingObservations,
    hasFacet,
    hasQuery: Boolean(queryNorm),
  };
}

/**
 * Scores a candidate definition entry against a normalized query across
 * both `textoDefinicao` (verbatim original text) and `expressoes` (`conceitoExtraido`).
 */
function scoreDefinitionMatch(entry, queryNorm, tokens) {
  if (!queryNorm) {
    return { matched: true, score: 0, matchedExpressoes: [] };
  }

  let bestScore = 0;
  if (entry.textoNorm === queryNorm) bestScore = 100;
  else if (entry.textoNorm.startsWith(queryNorm)) bestScore = 82;
  else if (entry.textoNorm.includes(queryNorm)) bestScore = 64;
  else if (tokens.length > 1 && tokens.every((t) => entry.textoNorm.includes(t))) bestScore = 52;

  const matchedExpressoes = [];
  for (let i = 0; i < entry.expressoesNorm.length; i++) {
    const en = entry.expressoesNorm[i];
    let eScore = 0;
    if (en === queryNorm) eScore = 96;
    else if (en.startsWith(queryNorm)) eScore = 76;
    else if (en.includes(queryNorm)) eScore = 58;
    else if (tokens.length > 1 && tokens.every((t) => en.includes(t))) eScore = 46;
    if (eScore > 0) {
      matchedExpressoes.push(entry.expressoes[i]);
      if (eScore > bestScore) bestScore = eScore;
    }
  }

  if (bestScore === 0 && tokens.length > 1) {
    const combined = `${entry.textoNorm} ${entry.expressoesNorm.join(" ")}`;
    if (tokens.every((t) => combined.includes(t))) bestScore = 36;
  }

  return {
    matched: bestScore > 0,
    score: bestScore,
    matchedExpressoes,
  };
}

/**
 * Searches, filters, and sorts candidate vulnerability definitions from
 * Definicoes_Vulnerabilidade_IJDRR.owl (loaded on demand via store).
 */
export async function searchDefinitions(
  store,
  {
    query = "",
    minOcorrencias = 1,
    minDocumentos = 1,
    onlyLinked = false,
    sortBy = "ocorrencias",
    docFilter = "",
  } = {}
) {
  const indexData = await store.getDefinitionsIndex();
  if (!indexData) {
    return { items: [], totalDefinitions: 0, hasQuery: false };
  }

  const queryNorm = normalizeForSearch(query);
  const tokens = queryNorm ? queryNorm.split(/\s+/).filter(Boolean) : [];
  const minOc = Math.max(1, Number(minOcorrencias) || 1);
  const minDoc = Math.max(1, Number(minDocumentos) || 1);
  const wantedDoc = String(docFilter || "").trim();

  let allowedByDoc = null;
  if (wantedDoc) {
    const viz = await store.getDefinitionsVisualizations();
    const docEntry = viz?.topDocumentosComMaisDefinicoes?.find((d) => d.documentoId === wantedDoc);
    if (docEntry) {
      allowedByDoc = new Set(docEntry.definicoesIndices);
    }
  }

  const results = [];
  for (let i = 0; i < indexData.entries.length; i++) {
    const entry = indexData.entries[i];
    if (entry.ocorrencias < minOc) continue;
    if (entry.documentos < minDoc) continue;
    if (onlyLinked && entry.associacoes.length === 0) continue;
    if (allowedByDoc && !allowedByDoc.has(entry.idx)) continue;

    const match = scoreDefinitionMatch(entry, queryNorm, tokens);
    if (!match.matched) continue;

    results.push({
      entry,
      score: match.score,
      matchedExpressoes: match.matchedExpressoes,
    });
  }

  results.sort((a, b) => {
    if (queryNorm && b.score !== a.score) return b.score - a.score;
    if (sortBy === "documentos") {
      if (b.entry.documentos !== a.entry.documentos) return b.entry.documentos - a.entry.documentos;
      if (b.entry.ocorrencias !== a.entry.ocorrencias) return b.entry.ocorrencias - a.entry.ocorrencias;
      return a.entry.textoDefinicao.localeCompare(b.entry.textoDefinicao, "en", { sensitivity: "base" });
    }
    if (sortBy === "alfabetica") {
      return a.entry.textoDefinicao.localeCompare(b.entry.textoDefinicao, "en", { sensitivity: "base" });
    }
    if (b.entry.ocorrencias !== a.entry.ocorrencias) return b.entry.ocorrencias - a.entry.ocorrencias;
    if (b.entry.documentos !== a.entry.documentos) return b.entry.documentos - a.entry.documentos;
    return a.entry.textoDefinicao.localeCompare(b.entry.textoDefinicao, "en", { sensitivity: "base" });
  });

  return {
    items: results,
    totalDefinitions: results.length,
    hasQuery: Boolean(queryNorm),
  };
}

/**
 * Integrated global search across BOTH ontologies (Vocabulário principal + Definições de vulnerabilidade),
 * tagging every result with its category and source ontology while keeping lazy loading intact.
 */
export async function searchIntegrated(store, filters) {
  const source = filters.source || "todas"; // "todas" | "vocabulario" | "definicoes"
  const queryNorm = normalizeForSearch(filters.query || "");
  const hasFacet = Boolean(
    (filters.grupoIdx !== null && filters.grupoIdx !== undefined && filters.grupoIdx !== "") ||
      (filters.naturezaIdx !== null && filters.naturezaIdx !== undefined && filters.naturezaIdx !== "") ||
      (filters.ameacaIdx !== null && filters.ameacaIdx !== undefined && filters.ameacaIdx !== "") ||
      filters.situacao
  );

  const includeVocab = source !== "definicoes";
  // Load definitions index lazily: only when user explicitly chooses "definicoes" OR enters a search query (without observation-only facets)
  const includeDefs =
    store.hasDefinitionsOntology() &&
    (source === "definicoes" || (source === "todas" && Boolean(queryNorm) && !hasFacet));

  const [vocabRes, defRes] = await Promise.all([
    includeVocab ? searchConcepts(store, filters) : Promise.resolve(null),
    includeDefs ? searchDefinitions(store, { query: filters.query || "" }) : Promise.resolve(null),
  ]);

  const combined = [];

  if (vocabRes) {
    for (const item of vocabRes.items) {
      combined.push({
        kind: "conceito",
        categoria: "Termo do vocabulário",
        ontologiaOrigem: "Vocabulário e observações (IJDRR)",
        score: item.score,
        ocorrencias: item.entry.ocorrenciasComoConceito,
        entry: item.entry,
        matchedVariants: item.matchedVariants,
        matchingObsCount: item.matchingObsCount,
      });
    }
  }

  if (defRes) {
    for (const item of defRes.items) {
      combined.push({
        kind: "definicao",
        categoria: "Definição candidata",
        ontologiaOrigem: "Definições de vulnerabilidade (IJDRR)",
        score: item.score,
        ocorrencias: item.entry.ocorrencias,
        entry: item.entry,
        matchedExpressoes: item.matchedExpressoes,
      });
    }
  }

  // Merge ranking when searching across both ontologies
  if (vocabRes && defRes && queryNorm) {
    combined.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.ocorrencias !== a.ocorrencias) return b.ocorrencias - a.ocorrencias;
      if (a.kind !== b.kind) return a.kind === "conceito" ? -1 : 1;
      return 0;
    });
  }

  return {
    items: combined,
    totalItems: combined.length,
    totalConcepts: vocabRes ? vocabRes.totalConcepts : 0,
    totalDefinitions: defRes ? defRes.totalDefinitions : 0,
    totalMatchingObservations: vocabRes ? vocabRes.totalMatchingObservations : null,
    hasFacet,
    hasQuery: Boolean(queryNorm),
    source,
    definitionsSearched: Boolean(defRes),
  };
}
