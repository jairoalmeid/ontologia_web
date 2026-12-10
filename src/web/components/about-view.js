import { el, formatBytes, formatDatePtBr, formatInt } from "../utils.js";

/**
 * Renders the "Sobre os dados" section with IJDRR scope, >0.50 filter,
 * dataset version/provenance metadata, and methodological note.
 */
export function createAboutView({ store, compact = false }) {
  const m = store.manifesto;

  const situacaoItems = Object.entries(m.contagens.porSituacao).map(([label, count]) =>
    el(
      "li",
      null,
      el("strong", null, `${label}: `),
      `${formatInt(count)} observações`
    )
  );

  return el(
    "section",
    {
      id: "sobre-os-dados",
      className: `panel about-section ${compact ? "about-section-compact" : ""}`,
      "aria-labelledby": "sobre-titulo",
    },
    el(
      "div",
      { className: "about-header" },
      el(
        "div",
        null,
        el("h2", { id: "sobre-titulo", className: "section-heading" }, "Sobre os dados"),
        el(
          "p",
          { className: "section-subtitle" },
          "Escopo do corpus IJDRR, critério de classificação e procedência do conjunto publicado."
        )
      )
    ),
    el(
      "div",
      { className: "about-body" },
      el(
        "p",
        null,
        "Este explorador apresenta o vocabulário e as observações agregadas extraídas do corpus do periódico ",
        el("em", null, "International Journal of Disaster Risk Reduction (IJDRR)"),
        ", filtradas pelo critério de escore da classificação ",
        el("strong", null, "estritamente maior que 0,50 (> 0,50)"),
        "."
      ),
      el(
        "p",
        null,
        el("strong", null, "Interpretação das relações: "),
        "as relações exibidas representam a classificação das observações no corpus — isto é, cada vínculo de natureza atribuída, grupo de extração, ameaça de referência ou subtipo pertence à observação específica em que foi registrado. Um mesmo conceito pode aparecer em várias observações com interpretações diferentes, e uma observação classificada no grupo “Causa ou fator” não implica automaticamente uma aresta causal direta entre dois conceitos."
      ),
      el(
        "p",
        null,
        el("strong", null, "Contagens por observação: "),
        "ocorrências, parágrafos e documentos são informados individualmente em cada observação agregada. Números de documentos não são somados entre observações diferentes porque a exportação OWL não inclui os identificadores dos artigos necessários para deduplicação."
      )
    ),
    el(
      "dl",
      { className: "about-meta-grid" },
      el(
        "div",
        { className: "about-meta-item" },
        el("dt", null, "Versão / IRI da ontologia"),
        el("dd", null, el("code", null, m.ontologia?.iri || "—"))
      ),
      el(
        "div",
        { className: "about-meta-item" },
        el("dt", null, "Arquivo-fonte OWL"),
        el(
          "dd",
          null,
          `${m.arquivoFonte.nome} (${formatBytes(m.arquivoFonte.tamanhoBytes)})`
        )
      ),
      el(
        "div",
        { className: "about-meta-item" },
        el("dt", null, "Data de geração do conjunto"),
        el("dd", null, formatDatePtBr(m.dataBuild))
      ),
      el(
        "div",
        { className: "about-meta-item" },
        el("dt", null, "Integridade (SHA-256)"),
        el("dd", null, el("code", { className: "hash-code" }, m.arquivoFonte.sha256))
      ),
      el(
        "div",
        { className: "about-meta-item" },
        el("dt", null, "Abrangência desta exportação"),
        el(
          "dd",
          null,
          `${formatInt(m.contagens.observacoes)} observações agregadas · ` +
            `${formatInt(m.contagens.ocorrencias)} ocorrências · ` +
            `${formatInt(m.contagens.conceitos)} termos no vocabulário`
        )
      ),
      el(
        "div",
        { className: "about-meta-item" },
        el("dt", null, "Distribuição por situação"),
        el("dd", null, el("ul", { className: "about-situacao-list" }, situacaoItems))
      )
    ),
    m.ontologia?.comentario
      ? el(
          "p",
          { className: "about-owl-comment" },
          el("strong", null, "Nota registrada no OWL: "),
          m.ontologia.comentario
        )
      : null
  );
}
