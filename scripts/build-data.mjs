import fs from "node:fs";
import path from "node:path";
import { buildOntologyModel, parseRdfXmlFile } from "../src/data-pipeline/owl-converter.mjs";
import { loadAndLinkEvidences, resolveReferencesPath } from "../src/data-pipeline/references-loader.mjs";
import {
  loadDefinitionsOntology,
  resolveDefinitionsPath,
} from "../src/data-pipeline/definitions-converter.mjs";
import { emitStaticData } from "../src/data-pipeline/emit-dist.mjs";
import { validateDist } from "../src/data-pipeline/validate-dist.mjs";

const DEFAULT_CANDIDATE_PATHS = [
  "dados-fonte/Vulnerabilidade_IJDRR.owl",
  "Vulnerabilidade_IJDRR.owl",
];

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB (${bytes.toLocaleString("pt-BR")} B)`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB (${bytes.toLocaleString("pt-BR")} B)`;
}

function parseArgs(argv) {
  let input = null;
  let references = null;
  let definitions = null;
  let out = "dist";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input" && argv[i + 1]) {
      input = argv[++i];
    } else if (arg === "--references" && argv[i + 1]) {
      references = argv[++i];
    } else if (arg === "--definitions" && argv[i + 1]) {
      definitions = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      out = argv[++i];
    }
  }
  return { input, references, definitions, out };
}

export function resolveSourcePath(explicitInput, cwd = process.cwd()) {
  if (explicitInput) {
    const resolved = path.resolve(cwd, explicitInput);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo OWL não encontrado: ${resolved}`);
    }
    return resolved;
  }

  if (process.env.OWL_SOURCE) {
    const resolved = path.resolve(cwd, process.env.OWL_SOURCE);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo OWL definido em OWL_SOURCE não encontrado: ${resolved}`);
    }
    return resolved;
  }

  for (const candidate of DEFAULT_CANDIDATE_PATHS) {
    const resolved = path.resolve(cwd, candidate);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }

  throw new Error(
    `Arquivo OWL não encontrado. Caminhos verificados: ${DEFAULT_CANDIDATE_PATHS.join(", ")}`
  );
}

async function main() {
  const startedAt = Date.now();
  const { input, references, definitions: definitionsArg, out } = parseArgs(process.argv.slice(2));
  const sourcePath = resolveSourcePath(input);
  const referencesPath = resolveReferencesPath(references);
  const definitionsPath = resolveDefinitionsPath(definitionsArg);
  const distDir = path.resolve(process.cwd(), out);

  console.log(`Fonte OWL principal:  ${path.relative(process.cwd(), sourcePath)}`);
  console.log(
    `Fonte OWL definições: ${definitionsPath ? path.relative(process.cwd(), definitionsPath) : "(nenhum Definicoes_Vulnerabilidade_IJDRR.owl encontrado)"}`
  );
  console.log(
    `Fonte evidências:     ${referencesPath ? path.relative(process.cwd(), referencesPath) : "(nenhum Referencias.csv encontrado)"}`
  );
  console.log(`Destino:              ${path.relative(process.cwd(), distDir)}/`);

  const parsedGraph = await parseRdfXmlFile(sourcePath);
  const model = buildOntologyModel(parsedGraph);
  const [evidences, definitions] = await Promise.all([
    loadAndLinkEvidences(model, referencesPath),
    loadDefinitionsOntology(definitionsPath, model),
  ]);
  const emitted = await emitStaticData({ model, sourcePath, distDir, evidences, definitions });
  const validation = await validateDist(distDir);

  if (!validation.valido) {
    console.error("\nFalha na validação estrutural dos dados gerados:");
    for (const err of validation.erros) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log(`\nBuild concluído em ${elapsedSec}s`);
  console.log(`SHA-256:            ${emitted.manifesto.arquivoFonte.sha256}`);
  console.log(`Observações:        ${model.summary.observacoes.toLocaleString("pt-BR")}`);
  console.log(`Ocorrências:        ${model.summary.ocorrencias.toLocaleString("pt-BR")}`);
  console.log(
    `Conceitos (Termos): ${model.summary.conceitos.toLocaleString("pt-BR")} ` +
      `(${model.summary.conceitosComoRotuloPreferido.toLocaleString("pt-BR")} como rótulo preferido, ` +
      `${model.summary.conceitosApenasAmeacaOuSubtipo.toLocaleString("pt-BR")} apenas como ameaça/subtipo)`
  );
  console.log("Por situação:");
  for (const [sit, count] of Object.entries(model.summary.porSituacao)) {
    console.log(`  - ${sit}: ${count.toLocaleString("pt-BR")}`);
  }
  console.log("\nTamanhos gerados:");
  console.log(`  - Índice inicial de busca (indice-busca.json): ${formatBytes(emitted.tamanhos.indiceInicialBytes)}`);
  console.log(`  - Vocabulário (vocabulario.json):              ${formatBytes(emitted.tamanhos.vocabularioBytes)}`);
  console.log(`  - Manifesto (manifesto.json):                  ${formatBytes(emitted.tamanhos.manifestoBytes)}`);
  console.log(
    `  - Detalhes de conceitos (${emitted.partes.conceitos} partes):          ${formatBytes(emitted.tamanhos.conceitosShardsBytes)}`
  );
  console.log(
    `  - Detalhes de observações (${emitted.partes.observacoes} partes):        ${formatBytes(emitted.tamanhos.observacoesShardsBytes)}`
  );
  console.log(
    `  - Evidências / trechos (${emitted.partes.observacoes} partes):           ${formatBytes(emitted.tamanhos.evidenciasShardsBytes)}`
  );
  if (evidences.sourceInfo) {
    console.log(
      `    (${evidences.stats.evidenciasVinculadas.toLocaleString("pt-BR")} trechos vinculados a ` +
        `${evidences.stats.observacoesComEvidencias.toLocaleString("pt-BR")} observações; ` +
        `não vinculados: ${evidences.stats.linhasNaoVinculadas})`
    );
  }
  if (definitions) {
    const ind = definitions.indicadores;
    console.log(
      `  - Ontologia de definições (dados/definicoes/): ${formatBytes(emitted.tamanhos.definicoesBytes)}`
    );
    console.log(
      `    (${ind.trechosDistintos.toLocaleString("pt-BR")} definições, ` +
        `${ind.evidencias.toLocaleString("pt-BR")} evidências, ` +
        `${ind.documentosDistintos.toLocaleString("pt-BR")} docs distintos, ` +
        `${ind.paragrafosDistintos.toLocaleString("pt-BR")} parágrafos distintos, ` +
        `${ind.expressoesDistintas.toLocaleString("pt-BR")} expressões, ` +
        `${ind.triplasRdf.toLocaleString("pt-BR")} triplas RDF)`
    );
  }
  console.log(`  - Índices bidirecionais de relações:           ${formatBytes(emitted.tamanhos.relacoesBytes)}`);
  console.log(`  - Total dos dados JSON (dist/dados/):          ${formatBytes(emitted.tamanhos.totalDadosJsonBytes)}`);
  console.log(`  - Cópia OWL para download (dist/downloads/):   ${formatBytes(emitted.tamanhos.owlDownloadBytes)}`);
  console.log(`  - Total geral em dist/:                        ${formatBytes(emitted.tamanhos.totalDistBytes)}`);

  if (model.diagnostics.warnings.length > 0) {
    console.log(`\nAvisos (${model.diagnostics.warnings.length}):`);
    for (const w of model.diagnostics.warnings.slice(0, 10)) {
      console.log(`  - ${w}`);
    }
  }

  console.log("\nValidação estrutural e semântica: OK");
  for (const check of validation.verificacoes) {
    console.log(`  ✓ ${check}`);
  }
}

main().catch((err) => {
  console.error("Erro no build dos dados:", err);
  process.exit(1);
});
