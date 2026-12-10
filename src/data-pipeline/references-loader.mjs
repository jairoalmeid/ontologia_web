import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { hashFileSha256 } from "./owl-converter.mjs";

const DEFAULT_REFERENCES_CANDIDATES = [
  "dados-fonte/Referencias.csv",
  "Referencias.csv",
];

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * embedded commas, and CRLF/LF line endings without relying on regex splitting.
 */
export function parseCsvRfc4180(text) {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\r") {
      // ignore CR before LF
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function resolveReferencesPath(explicitPath = null, cwd = process.cwd()) {
  if (explicitPath) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo de referências não encontrado: ${resolved}`);
    }
    return resolved;
  }
  if (process.env.REFERENCES_SOURCE) {
    const resolved = path.resolve(cwd, process.env.REFERENCES_SOURCE);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo em REFERENCES_SOURCE não encontrado: ${resolved}`);
    }
    return resolved;
  }
  for (const candidate of DEFAULT_REFERENCES_CANDIDATES) {
    const resolved = path.resolve(cwd, candidate);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }
  return null;
}

function normalizeJoinKey(text) {
  return String(text || "").trim().toLowerCase();
}

/**
 * Loads Referencias.csv and maps each row (preserving trecho, documento_id, paragrafo_id,
 * and optional paragrafo_texto from the exact same source row) to its corresponding
 * OWL observation using (grupo_original, chave_rotulo) == (grupoLabel, variante).
 */
export async function loadAndLinkEvidences(model, referencesPath) {
  if (!referencesPath) {
    return {
      sourceInfo: null,
      evidencesByObsIdx: new Map(),
      stats: {
        totalLinhasCsv: 0,
        evidenciasVinculadas: 0,
        linhasNaoVinculadas: 0,
        observacoesComEvidencias: 0,
        possuiParagrafoIntegral: false,
      },
    };
  }

  const [rawText, fileHash] = await Promise.all([
    fsp.readFile(referencesPath, "utf8"),
    hashFileSha256(referencesPath),
  ]);

  const parsed = parseCsvRfc4180(rawText);
  if (parsed.length === 0) {
    throw new Error(`Arquivo CSV de referências vazio: ${referencesPath}`);
  }

  const header = parsed[0].map((h) => h.trim());
  const colIdx = (name) => header.indexOf(name);

  const idxGrupo = colIdx("grupo_original");
  const idxChave = colIdx("chave_rotulo");
  const idxDoc = colIdx("documento_id");
  const idxPara = colIdx("paragrafo_id");
  const idxTrecho = colIdx("trecho");
  const idxParaTexto =
    colIdx("paragrafo_texto") !== -1
      ? colIdx("paragrafo_texto")
      : colIdx("texto_paragrafo") !== -1
        ? colIdx("texto_paragrafo")
        : colIdx("paragrafo");

  for (const [name, idx] of [
    ["grupo_original", idxGrupo],
    ["chave_rotulo", idxChave],
    ["documento_id", idxDoc],
    ["paragrafo_id", idxPara],
    ["trecho", idxTrecho],
  ]) {
    if (idx === -1) {
      throw new Error(`Coluna obrigatória ausente em ${path.basename(referencesPath)}: ${name}`);
    }
  }

  // Index OWL observations by (grupo_original, norm(variant)) -> obsIdx
  // Fallback map by (grupo_original, norm(rotuloPreferido)) if a row ever uses the prefLabel directly
  const obsByGrupoVariant = new Map();
  const obsByGrupoPref = new Map();

  for (const obs of model.observations) {
    const grupoLabel = obs.grupoIdx !== null ? model.grupos[obs.grupoIdx]?.rotulo || "" : "";
    for (const variant of obs.variantes || []) {
      const k = `${grupoLabel}||${normalizeJoinKey(variant)}`;
      if (!obsByGrupoVariant.has(k)) {
        obsByGrupoVariant.set(k, obs.idx);
      }
    }
    if (obs.conceitoIdx !== null) {
      const pref = model.concepts[obs.conceitoIdx]?.rotuloPreferido || "";
      const kPref = `${grupoLabel}||${normalizeJoinKey(pref)}`;
      if (!obsByGrupoPref.has(kPref)) {
        obsByGrupoPref.set(kPref, obs.idx);
      }
    }
  }

  const evidencesByObsIdx = new Map();
  let totalLinhasCsv = 0;
  let evidenciasVinculadas = 0;
  let linhasNaoVinculadas = 0;
  let possuiParagrafoIntegral = false;

  for (let i = 1; i < parsed.length; i++) {
    const row = parsed[i];
    if (!row || row.length === 0 || (row.length === 1 && row[0].trim() === "")) continue;
    totalLinhasCsv++;

    const grupoOriginal = (row[idxGrupo] || "").trim();
    const chaveRotulo = (row[idxChave] || "").trim();
    const documentoId = (row[idxDoc] || "").trim();
    const paragrafoId = (row[idxPara] || "").trim();
    const trecho = (row[idxTrecho] || "").trim();
    const paragrafoTexto = idxParaTexto !== -1 ? (row[idxParaTexto] || "").trim() : "";

    if (!documentoId || !paragrafoId || !trecho) {
      linhasNaoVinculadas++;
      continue;
    }

    const joinKey = `${grupoOriginal}||${normalizeJoinKey(chaveRotulo)}`;
    let targetObsIdx = obsByGrupoVariant.get(joinKey);
    if (targetObsIdx === undefined) {
      targetObsIdx = obsByGrupoPref.get(joinKey);
    }

    if (targetObsIdx === undefined) {
      linhasNaoVinculadas++;
      continue;
    }

    let list = evidencesByObsIdx.get(targetObsIdx);
    if (!list) {
      list = [];
      evidencesByObsIdx.set(targetObsIdx, list);
    }

    const record = {
      trecho,
      documentoId,
      paragrafoId,
      chaveRotulo,
    };
    if (paragrafoTexto) {
      record.paragrafoTexto = paragrafoTexto;
      possuiParagrafoIntegral = true;
    }
    list.push(record);
    evidenciasVinculadas++;
  }

  return {
    sourceInfo: {
      nome: path.basename(referencesPath),
      sha256: fileHash.sha256,
      tamanhoBytes: fileHash.tamanhoBytes,
      totalLinhasCsv,
      evidenciasVinculadas,
      linhasNaoVinculadas,
      observacoesComEvidencias: evidencesByObsIdx.size,
      possuiParagrafoIntegral,
    },
    evidencesByObsIdx,
    stats: {
      totalLinhasCsv,
      evidenciasVinculadas,
      linhasNaoVinculadas,
      observacoesComEvidencias: evidencesByObsIdx.size,
      possuiParagrafoIntegral,
    },
  };
}
