import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const DIST_DIR = path.resolve(process.cwd(), "dist");
const PORT = Number(process.env.PORT || 4173);
const BASE_PREFIX = (process.env.BASE_PATH || "").replace(/\/+$/, "");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".owl": "application/rdf+xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || "/", `http://localhost:${PORT}`);
  let pathname = decodeURIComponent(urlObj.pathname);

  if (BASE_PREFIX) {
    if (pathname === BASE_PREFIX) {
      res.writeHead(302, { Location: `${BASE_PREFIX}/` });
      res.end();
      return;
    }
    if (!pathname.startsWith(`${BASE_PREFIX}/`)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    pathname = pathname.slice(BASE_PREFIX.length);
  }

  if (pathname === "/" || pathname.endsWith("/")) {
    pathname = path.posix.join(pathname, "index.html");
  }

  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(DIST_DIR, safePath);

  if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 Not Found");
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}${BASE_PREFIX || ""}/`;
  console.log(`Servidor estático ativo em ${url}`);
});
