import { normalizeForSearch, padPart, resolveRelativeUrl } from "./utils.js";

/**
 * Client-side static data repository with on-demand shard fetching and caching.
 * Works purely over static JSON files and supports deployment in any subfolder.
 */
export class OntologyDataStore {
  constructor(fetcher = null) {
    this._fetch = fetcher || ((relPath) => this._defaultFetchJson(relPath));
    this.manifesto = null;
    this.vocabulario = null;
    this.relacoesIndice = null;
    this.ameacasResumo = null;
    this.searchEntries = [];
    this.idToIdx = new Map();

    // Caches for on-demand shards
    this._conceptShards = new Map();
    this._obsShards = new Map();
    this._evidenceShards = new Map();
    this._forwardShards = new Map();
    this._inverseShards = new Map(); // key: `${relName}:${part}`
    this._porSituacao = null;
    this._obsParaConceito = null;
    this._grafoGeral = null;
    this._defIndex = null;
    this._defEntries = null;
    this._defIdToIdx = new Map();
    this._defShards = new Map();
    this._defViz = null;
    this._defByMainTerm = null;
    this._inFlight = new Map();
  }

  async _defaultFetchJson(relPath) {
    const url = resolveRelativeUrl(relPath);
    const res = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.status === 401) {
      throw new Error(
        "Acesso restrito (HTTP 401): autentique-se no navegador com a credencial fornecida para acessar os dados."
      );
    }
    if (!res.ok) {
      throw new Error(`Falha ao carregar "${relPath}" (HTTP ${res.status}).`);
    }
    return res.json();
  }

  async _fetchOnce(cacheKey, relPath) {
    if (this._inFlight.has(cacheKey)) {
      return this._inFlight.get(cacheKey);
    }
    const promise = Promise.resolve()
      .then(() => this._fetch(relPath))
      .finally(() => {
        this._inFlight.delete(cacheKey);
      });
    this._inFlight.set(cacheKey, promise);
    return promise;
  }

  /**
   * Loads the lightweight initial files needed for instant search & navigation.
   */
  async init() {
    if (this.manifesto) return;

    const manifesto = await this._fetchOnce("manifesto", "dados/manifesto.json");
    const [vocabulario, relacoesIndice, indiceBusca] = await Promise.all([
      this._fetchOnce("vocabulario", manifesto.artefatos.vocabulario.caminho),
      this._fetchOnce("relacoesIndice", manifesto.artefatos.relacoes.caminhoIndice),
      this._fetchOnce("indiceBusca", manifesto.artefatos.indiceBusca.caminho),
    ]);

    const ameacasData = await this._fetchOnce("ameacasResumo", relacoesIndice.resumos.ameacas.caminho);

    this.manifesto = manifesto;
    this.vocabulario = vocabulario;
    this.relacoesIndice = relacoesIndice;
    this.ameacasResumo = ameacasData.itens;
    this.tamanhoParteConceitos = indiceBusca.tamanhoParteConceitos;
    this.tamanhoParteObservacoes = manifesto.artefatos.observacoes.tamanhoParte;

    // Precompute normalized search strings once for instant client-side matching
    this.searchEntries = indiceBusca.itens.map((row, idx) => {
      const [id, rotulo, variantes, comoConceito, comoAmeaca, comoSubtipo, ocorrenciasComoConceito] =
        row;
      this.idToIdx.set(id, idx);
      const variantesNorm = variantes.map((v) => normalizeForSearch(v));
      return {
        idx,
        id,
        rotulo,
        rotuloNorm: normalizeForSearch(rotulo),
        variantes,
        variantesNorm,
        comoConceito,
        comoAmeaca,
        comoSubtipo,
        ocorrenciasComoConceito,
      };
    });
  }

  getConceptSummaryByIdx(idx) {
    if (idx === null || idx === undefined || idx < 0 || idx >= this.searchEntries.length) {
      return null;
    }
    return this.searchEntries[idx];
  }

  getConceptSummaryById(id) {
    const idx = this.idToIdx.get(id);
    if (idx === undefined) return null;
    return this.searchEntries[idx];
  }

  getGrupo(idx) {
    if (idx === null || idx === undefined) return null;
    return this.vocabulario.grupos[idx] ?? null;
  }

  getNatureza(idx) {
    if (idx === null || idx === undefined) return null;
    return this.vocabulario.naturezas[idx] ?? null;
  }

  async getConceptDetail(idx) {
    const part = Math.floor(idx / this.tamanhoParteConceitos);
    let shard = this._conceptShards.get(part);
    if (!shard) {
      const relPath = `dados/conceitos/parte-${padPart(part)}.json`;
      const data = await this._fetchOnce(`concept-shard:${part}`, relPath);
      shard = new Map(data.itens.map((item) => [item.idx, item]));
      this._conceptShards.set(part, shard);
    }
    return shard.get(idx) ?? null;
  }

  async getConceptDetailById(id) {
    const idx = this.idToIdx.get(id);
    if (idx === undefined) return null;
    return this.getConceptDetail(idx);
  }

  async getObservationDetail(obsIdx) {
    const part = Math.floor(obsIdx / this.tamanhoParteObservacoes);
    let shard = this._obsShards.get(part);
    if (!shard) {
      const relPath = `dados/observacoes/parte-${padPart(part)}.json`;
      const data = await this._fetchOnce(`obs-shard:${part}`, relPath);
      shard = new Map(data.itens.map((item) => [item.idx, item]));
      this._obsShards.set(part, shard);
    }
    return shard.get(obsIdx) ?? null;
  }

  /**
   * Loads on-demand evidence records ({ trecho, documentoId, paragrafoId, chaveRotulo })
   * for a specific observation from the aligned sharded evidence files.
   */
  async getObservationEvidences(obsIdx) {
    if (!this.manifesto?.artefatos?.evidencias) return [];
    const partSize =
      this.manifesto.artefatos.evidencias.tamanhoParte || this.tamanhoParteObservacoes;
    const part = Math.floor(obsIdx / partSize);
    let shard = this._evidenceShards.get(part);
    if (!shard) {
      const relPath = `dados/evidencias/parte-${padPart(part)}.json`;
      const data = await this._fetchOnce(`ev-shard:${part}`, relPath);
      shard = data.itens || {};
      this._evidenceShards.set(part, shard);
    }
    return shard[String(obsIdx)] ?? [];
  }

  /**
   * Loads multiple observations efficiently by batching shard fetches in parallel.
   */
  async getObservationsByIndices(indices) {
    if (!indices || indices.length === 0) return [];
    const neededParts = new Set();
    for (const idx of indices) {
      const part = Math.floor(idx / this.tamanhoParteObservacoes);
      if (!this._obsShards.has(part)) neededParts.add(part);
    }
    if (neededParts.size > 0) {
      await Promise.all(
        [...neededParts].map(async (part) => {
          const relPath = `dados/observacoes/parte-${padPart(part)}.json`;
          const data = await this._fetchOnce(`obs-shard:${part}`, relPath);
          this._obsShards.set(part, new Map(data.itens.map((item) => [item.idx, item])));
        })
      );
    }
    return indices
      .map((obsIdx) => {
        const part = Math.floor(obsIdx / this.tamanhoParteObservacoes);
        return this._obsShards.get(part)?.get(obsIdx) ?? null;
      })
      .filter(Boolean);
  }

  /**
   * Loads inverse relation observation list for a given property (`conceito`, `ameaca`, `subtipo`, `grupo`, `natureza`)
   * and target index.
   */
  async getInverseObservations(relName, targetIdx) {
    const propMeta = this.relacoesIndice.propriedades[relName];
    if (!propMeta) return [];
    const blockSize = propMeta.inversa.tamanhoBloco;
    const part = Math.floor(targetIdx / blockSize);
    const cacheKey = `${relName}:${part}`;
    let shard = this._inverseShards.get(cacheKey);
    if (!shard) {
      const relPath = `${propMeta.inversa.diretorio}/parte-${padPart(part)}.json`;
      const data = await this._fetchOnce(`inv:${cacheKey}`, relPath);
      shard = data.itens;
      this._inverseShards.set(cacheKey, shard);
    }
    return shard[String(targetIdx)] ?? [];
  }

  async getObservationsBySituacao(situacaoLabel) {
    if (!this._porSituacao) {
      const data = await this._fetchOnce(
        "porSituacao",
        this.relacoesIndice.filtrosAuxiliares.porSituacao.caminho
      );
      this._porSituacao = data.itens;
    }
    return this._porSituacao[situacaoLabel] ?? [];
  }

  async getObsParaConceito() {
    if (!this._obsParaConceito) {
      const data = await this._fetchOnce(
        "obsParaConceito",
        this.relacoesIndice.filtrosAuxiliares.obsParaConceito.caminho
      );
      this._obsParaConceito = data.conceitoPorObservacao;
    }
    return this._obsParaConceito;
  }

  async getGlobalGraphData() {
    if (!this._grafoGeral) {
      this._grafoGeral = await this._fetchOnce(
        "grafoGeral",
        this.relacoesIndice.filtrosAuxiliares.grafoGeral.caminho
      );
    }
    return this._grafoGeral;
  }

  hasDefinitionsOntology() {
    return Boolean(this.manifesto?.ontologiaDefinicoes?.artefatos?.indice?.caminho);
  }

  /**
   * Loads the lightweight index for Definicoes_Vulnerabilidade_IJDRR.owl on demand.
   */
  async getDefinitionsIndex() {
    if (!this.hasDefinitionsOntology()) return null;
    if (!this._defIndex) {
      const art = this.manifesto.ontologiaDefinicoes.artefatos;
      const raw = await this._fetchOnce("defIndice", art.indice.caminho);
      this._defIndex = raw;
      this._defIdToIdx = new Map();
      this._defEntries = raw.itens.map((row, idx) => {
        const [id, textoDefinicao, expressoes, ocorrencias, documentos, paragrafos, evidenciasCount] =
          row;
        this._defIdToIdx.set(id, idx);
        const associacoes = expressoes
          .map((e) => {
            const target = raw.associacoesNavegacao?.[e];
            return target ? { expressao: e, ...target } : null;
          })
          .filter(Boolean);
        return {
          idx,
          id,
          textoDefinicao,
          textoNorm: normalizeForSearch(textoDefinicao),
          expressoes,
          expressoesNorm: expressoes.map((e) => normalizeForSearch(e)),
          ocorrencias,
          documentos,
          paragrafos,
          evidenciasCount,
          associacoes,
        };
      });
    }
    return {
      meta: this._defIndex,
      entries: this._defEntries,
      associacoesNavegacao: this._defIndex.associacoesNavegacao || {},
    };
  }

  async getDefinitionDetail(defIdx) {
    if (!this.hasDefinitionsOntology()) return null;
    const partSize = this.manifesto.ontologiaDefinicoes.artefatos.partes.tamanhoParte;
    const part = Math.floor(defIdx / partSize);
    let shard = this._defShards.get(part);
    if (!shard) {
      const relPath = `${this.manifesto.ontologiaDefinicoes.artefatos.partes.diretorio}/parte-${padPart(part)}.json`;
      const data = await this._fetchOnce(`def-shard:${part}`, relPath);
      shard = new Map(data.itens.map((item) => [item.idx, item]));
      this._defShards.set(part, shard);
    }
    return shard.get(defIdx) ?? null;
  }

  async getDefinitionDetailById(defId) {
    const idxData = await this.getDefinitionsIndex();
    if (!idxData) return null;
    const idx = this._defIdToIdx.get(defId);
    if (idx === undefined) return null;
    return this.getDefinitionDetail(idx);
  }

  async getDefinitionsVisualizations() {
    if (!this.hasDefinitionsOntology()) return null;
    if (!this._defViz) {
      this._defViz = await this._fetchOnce(
        "defViz",
        this.manifesto.ontologiaDefinicoes.artefatos.visualizacoes.caminho
      );
    }
    return this._defViz;
  }

  async getRelatedDefinitionsForMainConcept(mainConceptIdx) {
    if (!this.hasDefinitionsOntology()) return [];
    if (!this._defByMainTerm) {
      const data = await this._fetchOnce(
        "defByMainTerm",
        this.manifesto.ontologiaDefinicoes.artefatos.porTermoPrincipal.caminho
      );
      this._defByMainTerm = data.itens || {};
    }
    const defIndices = this._defByMainTerm[String(mainConceptIdx)];
    if (!defIndices || defIndices.length === 0) return [];
    const { entries } = await this.getDefinitionsIndex();
    return defIndices.map((i) => entries[i]).filter(Boolean);
  }

  /**
   * Fetches forward relations for a batch of observations using compact `diretas` shards
   * (useful for fast filtering inside a concept's hazard-referencing observation list).
   */
  async getForwardRelationsForObservations(obsIndices) {
    const partSize = this.relacoesIndice.diretas.tamanhoParte;
    const neededParts = new Set();
    for (const obsIdx of obsIndices) {
      const part = Math.floor(obsIdx / partSize);
      if (!this._forwardShards.has(part)) neededParts.add(part);
    }
    if (neededParts.size > 0) {
      await Promise.all(
        [...neededParts].map(async (part) => {
          const relPath = `${this.relacoesIndice.diretas.diretorio}/parte-${padPart(part)}.json`;
          const data = await this._fetchOnce(`fwd:${part}`, relPath);
          this._forwardShards.set(part, new Map(data.itens.map((row) => [row[0], row])));
        })
      );
    }
    return obsIndices.map((obsIdx) => {
      const part = Math.floor(obsIdx / partSize);
      return this._forwardShards.get(part)?.get(obsIdx) ?? null;
    });
  }
}
