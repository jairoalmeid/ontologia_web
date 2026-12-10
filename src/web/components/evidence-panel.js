import { clearNode, el, formatInt } from "../utils.js";

const INITIAL_EVIDENCES_LIMIT = 15;
const LOAD_MORE_EVIDENCES_STEP = 20;

async function copyTextToClipboard(text, buttonEl) {
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }

  if (!ok) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand("copy");
      document.body.removeChild(ta);
    } catch {
      ok = false;
    }
  }

  if (buttonEl) {
    const original = buttonEl.dataset.originalLabel || buttonEl.textContent;
    buttonEl.dataset.originalLabel = original;
    buttonEl.textContent = ok ? "Copiado" : "Selecione o texto";
    setTimeout(() => {
      buttonEl.textContent = original;
    }, 2000);
  }
}

/**
 * Renders a single evidence item keeping trecho, documentoId, and paragrafoId tightly coupled.
 * Uses paragrafoId internally to distinguish paragraphs even when identical trecho text appears
 * in multiple documents.
 */
function renderEvidenceItem(ev) {
  const docCode = el(
    "code",
    {
      className: "evidence-doc-id",
      title: ev.documentoId,
    },
    ev.documentoId
  );

  const copyBtn = el(
    "button",
    {
      type: "button",
      className: "btn btn-secondary btn-xs evidence-copy-btn",
      "aria-label": `Copiar documento de origem ${ev.documentoId}`,
      onClick: () => copyTextToClipboard(ev.documentoId, copyBtn),
    },
    "Copiar"
  );

  let fullParagraphBlock = null;
  if (ev.paragrafoTexto) {
    const paraBody = el(
      "p",
      { className: "evidence-full-paragraph", hidden: true },
      ev.paragrafoTexto
    );
    const paraBtn = el(
      "button",
      {
        type: "button",
        className: "btn-link-inline evidence-para-btn",
        "aria-expanded": "false",
        onClick: () => {
          const nextOpen = paraBody.hidden;
          paraBody.hidden = !nextOpen;
          paraBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
          paraBtn.textContent = nextOpen ? "Ocultar parágrafo original" : "Ler parágrafo original";
        },
      },
      "Ler parágrafo original"
    );
    fullParagraphBlock = el("div", { className: "evidence-paragraph-wrap" }, paraBtn, paraBody);
  }

  return el(
    "li",
    {
      className: "evidence-item",
      dataset: {
        documentoId: ev.documentoId,
        paragrafoId: ev.paragrafoId,
      },
    },
    el("blockquote", { className: "evidence-trecho" }, ev.trecho),
    el(
      "div",
      { className: "evidence-origin" },
      el("span", { className: "evidence-origin-label" }, "Documento de origem"),
      el("div", { className: "evidence-doc-row" }, docCode, copyBtn)
    ),
    fullParagraphBlock
  );
}

/**
 * Renders the evidence list for an observation (trechos + Documento de origem),
 * fetching the corresponding evidence shard on demand.
 */
export function createEvidenceListContainer({ store, obsIdx, initialLimit = INITIAL_EVIDENCES_LIMIT }) {
  const container = el("div", { className: "evidence-panel-body" });
  let limit = initialLimit;
  let loadedEvidences = null;

  function render() {
    clearNode(container);
    if (!loadedEvidences) {
      container.append(el("p", { className: "loading-inline" }, "Carregando trechos e documentos de origem…"));
      return;
    }

    if (loadedEvidences.length === 0) {
      container.append(
        el(
          "p",
          { className: "evidence-empty-note" },
          "Nenhum trecho extraído está vinculado a esta observação na exportação atual de referências."
        )
      );
      return;
    }

    const visible = loadedEvidences.slice(0, limit);
    const listEl = el(
      "ul",
      {
        className: "evidence-list",
        "aria-label": "Trechos extraídos e documentos de origem",
      },
      ...visible.map(renderEvidenceItem)
    );
    container.append(listEl);

    if (loadedEvidences.length > limit) {
      const remaining = loadedEvidences.length - limit;
      const step = Math.min(LOAD_MORE_EVIDENCES_STEP, remaining);
      container.append(
        el(
          "div",
          { className: "evidence-more-wrap" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-xs",
              onClick: () => {
                limit += LOAD_MORE_EVIDENCES_STEP;
                render();
              },
            },
            `Mostrar mais trechos (+${step} de ${formatInt(remaining)} restantes)`
          )
        )
      );
    }
  }

  async function load() {
    render();
    try {
      loadedEvidences = await store.getObservationEvidences(obsIdx);
      render();
    } catch (err) {
      clearNode(container);
      container.append(
        el("p", { className: "error-inline" }, `Erro ao carregar evidências: ${err.message}`)
      );
    }
  }

  return {
    element: container,
    load,
    isLoaded: () => loadedEvidences !== null,
  };
}
