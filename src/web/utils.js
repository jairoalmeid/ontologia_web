/**
 * Normalizes Portuguese text for accent- and case-insensitive matching,
 * while never altering the original display text.
 */
export function normalizeForSearch(text) {
  if (!text) return "";
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const PT_INT = new Intl.NumberFormat("pt-BR");
const PT_DEC = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatInt(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return PT_INT.format(value);
}

export function formatPercent(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${PT_DEC.format(value)}%`;
}

export function formatDatePtBr(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(d);
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${PT_DEC.format(kb)} KB`;
  return `${PT_DEC.format(kb / 1024)} MB`;
}

export function padPart(num) {
  return String(num).padStart(3, "0");
}

/**
 * Normalizes an internal asset/data path into a strictly relative "./..." path,
 * guaranteeing it stays inside the deployed subfolder (e.g. /ontologia/).
 */
export function toRelativeHref(relPath) {
  const raw = String(relPath || "").trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) || raw.startsWith("//")) {
    throw new Error(`Caminho externo não permitido: ${raw}`);
  }
  const clean = raw.replace(/^(\.\/)+/, "").replace(/^\/+/, "");
  if (!clean || clean.split("/").some((seg) => seg === "..")) {
    throw new Error(`Caminho relativo inválido: ${raw}`);
  }
  return `./${clean}`;
}

/**
 * Resolves a relative data/download path cleanly from the current document URL,
 * guaranteeing compatibility whether hosted at "/" or inside any subfolder like "/ontologia/".
 */
export function resolveRelativeUrl(relPath) {
  return new URL(toRelativeHref(relPath), window.location.href).toString();
}

/**
 * Safe DOM element builder (uses textContent, never raw HTML interpolation).
 */
export function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  let deferredValue;
  let hasDeferredValue = false;

  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "className") {
        node.className = value;
      } else if (key === "htmlFor") {
        node.setAttribute("for", String(value));
      } else if (key === "dataset") {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== null && dv !== undefined) node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "value" && "value" in node) {
        deferredValue = value;
        hasDeferredValue = true;
      } else if (key === "checked" && "checked" in node) {
        node.checked = Boolean(value);
      } else if (key === "disabled" && "disabled" in node) {
        node.disabled = Boolean(value);
      } else if (value === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children);
  if (hasDeferredValue) {
    node.value = deferredValue;
  }
  return node;
}

export function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * Returns a clean CSS badge modifier for a given observation `situacao`.
 */
export function situacaoBadgeClass(situacao) {
  const norm = normalizeForSearch(situacao);
  if (norm === "pendente") return "badge badge-situacao-pendente";
  if (norm === "ambiguo" || norm === "ambigua") return "badge badge-situacao-ambiguo";
  return "badge badge-situacao-definida";
}
