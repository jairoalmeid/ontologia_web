import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const ROOT = process.cwd();
const WEB_SRC = path.join(ROOT, "src/web");
const DIST_DIR = path.join(ROOT, "dist");
const ASSETS_DIR = path.join(DIST_DIR, "assets");

async function buildWeb() {
  const started = Date.now();
  await fs.mkdir(ASSETS_DIR, { recursive: true });

  await build({
    entryPoints: [path.join(WEB_SRC, "main.js")],
    bundle: true,
    format: "esm",
    target: ["es2020"],
    minify: true,
    sourcemap: false,
    outfile: path.join(ASSETS_DIR, "app.js"),
  });

  await build({
    entryPoints: [path.join(WEB_SRC, "styles.css")],
    bundle: true,
    minify: true,
    outfile: path.join(ASSETS_DIR, "app.css"),
  });

  await fs.copyFile(path.join(WEB_SRC, "index.html"), path.join(DIST_DIR, "index.html"));

  const [htmlStat, jsStat, cssStat] = await Promise.all([
    fs.stat(path.join(DIST_DIR, "index.html")),
    fs.stat(path.join(ASSETS_DIR, "app.js")),
    fs.stat(path.join(ASSETS_DIR, "app.css")),
  ]);

  const elapsed = Date.now() - started;
  console.log(`Frontend empacotado em dist/ (${elapsed} ms):`);
  console.log(`  - dist/index.html:      ${(htmlStat.size / 1024).toFixed(2)} KB`);
  console.log(`  - dist/assets/app.js:   ${(jsStat.size / 1024).toFixed(2)} KB`);
  console.log(`  - dist/assets/app.css:  ${(cssStat.size / 1024).toFixed(2)} KB`);
}

buildWeb().catch((err) => {
  console.error("Erro ao empacotar frontend:", err);
  process.exit(1);
});
