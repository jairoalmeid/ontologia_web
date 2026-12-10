import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { hashFileSha256 } from "../src/data-pipeline/owl-converter.mjs";

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, "dist");
const ZIP_NAME = "site-ontologia-hostinger.zip";
const ZIP_PATH = path.join(ROOT, ZIP_NAME);

async function packageZip() {
  // Verify dist/index.html exists
  try {
    await fs.access(path.join(DIST_DIR, "index.html"));
  } catch {
    throw new Error("dist/index.html não encontrado. Execute `npm run build` antes de empacotar.");
  }

  // Remove previous ZIP if present so stale entries never linger
  await fs.rm(ZIP_PATH, { force: true });

  // Create ZIP directly from inside dist/ so index.html sits at the root of the archive,
  // excluding dotfiles, macOS metadata, iCloud conflict copies, and any .htaccess/.htpasswd.
  execFileSync(
    "zip",
    [
      "-r",
      "-q",
      "-X",
      ZIP_PATH,
      ".",
      "-x",
      ".DS_Store",
      "*/.DS_Store",
      ".htaccess",
      "*/.htaccess",
      ".htpasswd",
      "*/.htpasswd",
      "__MACOSX/*",
      "*/__MACOSX/*",
      "* [0-9].*",
      "* [0-9][0-9].*",
    ],
    { cwd: DIST_DIR }
  );

  // Verify archive entries
  const entriesRaw = execFileSync("unzip", ["-Z1", ZIP_PATH], { encoding: "utf8" });
  const entries = entriesRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!entries.includes("index.html")) {
    throw new Error("Falha de empacotamento: index.html não está na raiz do ZIP.");
  }
  if (entries.some((e) => e.startsWith("dist/"))) {
    throw new Error("Falha de empacotamento: o ZIP contém pasta intermediária dist/.");
  }
  for (const e of entries) {
    const base = path.posix.basename(e);
    if (base === ".htaccess" || base === ".htpasswd" || base === ".DS_Store" || e.includes("__MACOSX")) {
      throw new Error(`Falha de empacotamento: entrada proibida encontrada no ZIP: ${e}`);
    }
  }

  const { sha256, tamanhoBytes } = await hashFileSha256(ZIP_PATH);
  const sizeMb = (tamanhoBytes / (1024 * 1024)).toFixed(2);
  console.log(`Pacote criado com sucesso: ${ZIP_NAME}`);
  console.log(`  - Entradas: ${entries.length}`);
  console.log(`  - Tamanho:  ${sizeMb} MB (${tamanhoBytes.toLocaleString("pt-BR")} B)`);
  console.log(`  - SHA-256:  ${sha256}`);
  console.log("  - Raiz verificada: index.html diretamente na raiz (sem pasta dist/ e sem .htaccess/.htpasswd)");
}

packageZip().catch((err) => {
  console.error("Erro ao gerar ZIP de publicação:", err);
  process.exit(1);
});
