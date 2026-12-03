import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { handleDrafts, json } from "../writer-server/drafts.mjs";

const origin = "http://127.0.0.1:4175";
const source = process.cwd();
const work = mkdtempSync(join(tmpdir(), "journal-writer-"));
const site = join(work, "_site");

const content = [".eleventy.js", ".eleventyignore", "_data", "_includes", "about", "css", "feed", "img", "posts", "writer"];
for (const name of [...content, ...readdirSync(source).filter(name => /\.(njk|md)$/.test(name))]) {
  cpSync(join(source, name), join(work, name), { recursive: true });
}
symlinkSync(join(source, "node_modules"), join(work, "node_modules"));
const build = () => promisify(execFile)(process.execPath, [
  join(source, "node_modules/@11ty/eleventy/cmd.cjs"), "--quiet"
], { cwd: work });
await build();

const entries = new Map();
const store = {
  async list() {
    return { blobs: [...entries.keys()].map(key => ({ key })) };
  },
  async getWithMetadata(key) {
    return structuredClone(entries.get(key) ?? null);
  },
  async setJSON(key, data, condition) {
    if (condition.onlyIfNew ? entries.has(key) : entries.get(key)?.etag !== condition.onlyIfMatch) {
      return { modified: false };
    }
    const etag = randomUUID();
    entries.set(key, { data: structuredClone(data), etag });
    return { modified: true, etag };
  }
};

async function publish(slug, markdown) {
  const file = join(work, "posts", slug + ".md");
  if (existsSync(file)) {
    if (readFileSync(file, "utf8") !== markdown) return { collision: true };
  } else {
    writeFileSync(file, markdown, { flag: "wx" });
  }
  await build();
  return { url: "/posts/" + slug + "/" };
}

const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".jpg": "image/jpeg", ".png": "image/png",
  ".json": "application/json", ".xml": "application/xml"
};

createServer(async (req, res) => {
  if (req.headers.host !== new URL(origin).host) {
    res.writeHead(403).end();
    return;
  }
  try {
    const url = new URL(req.url, origin);
    if (url.pathname === "/api/writer") {
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(await Array.fromAsync(req))
      });
      const response = await handleDrafts(request, { store, publish, preview: true });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    let file = resolve(site, "." + decodeURIComponent(url.pathname));
    if (file !== site && !file.startsWith(site + sep)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    const found = existsSync(file);
    if (!found) file = join(site, "404.html");
    res.writeHead(found ? 200 : 404, {
      "Content-Type": types[extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(req.method === "HEAD" ? undefined : readFileSync(file));
  } catch (error) {
    console.error(error);
    const response = json({ message: "The preview could not complete the request." }, 500);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  }
}).listen(4175, "127.0.0.1", () => console.log("Writing preview: " + origin + "/write/"));
