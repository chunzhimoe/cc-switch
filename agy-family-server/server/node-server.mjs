import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/index.ts";

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const SQLITE_PATH = process.env.SQLITE_PATH || "/data/agy-family.db";
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAX_BODY_BYTES = 5 * 1024 * 1024;

fs.mkdirSync(path.dirname(SQLITE_PATH), { recursive: true });
const db = new DatabaseSync(SQLITE_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec("PRAGMA busy_timeout = 5000;");
db.exec(fs.readFileSync(path.join(ROOT, "schema.sql"), "utf8"));

function normalizeParam(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

function createSqliteAdapter(database) {
  return {
    prepare(query) {
      let params = [];
      const statement = {
        bind(...values) {
          params = values.map(normalizeParam);
          return statement;
        },
        async first() {
          const row = database.prepare(query).get(...params);
          return row === undefined ? null : { ...row };
        },
        async all() {
          const rows = database.prepare(query).all(...params);
          return { results: rows.map((row) => ({ ...row })) };
        },
        async run() {
          return database.prepare(query).run(...params);
        },
      };
      return statement;
    },
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        try {
          database.exec("ROLLBACK");
        } catch {}
        throw error;
      }
    },
  };
}

const env = {
  DB: createSqliteAdapter(db),
  FAMILY_API_KEY: process.env.FAMILY_API_KEY || "",
  FAMILY_NAME: process.env.FAMILY_NAME || "",
  PROXY_SECRET: process.env.PROXY_SECRET || "",
};

function writeWebResponse(webResponse, response) {
  response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers.entries()));
  return webResponse.arrayBuffer().then((body) => {
    response.end(Buffer.from(body));
  });
}

const server = createServer(async (request, response) => {
  try {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        break;
      }
      chunks.push(chunk);
    }
    if (tooLarge) {
      response.writeHead(413, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "request_too_large" }));
      return;
    }
    const host = request.headers.host || `${HOST}:${PORT}`;
    const url = new URL(request.url || "/", `http://${host}`);
    const method = request.method || "GET";
    const body = method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks);
    const webRequest = new Request(url, {
      method,
      headers: request.headers,
      body,
    });
    const webResponse = await worker.fetch(webRequest, env);
    await writeWebResponse(webResponse, response);
  } catch (error) {
    console.error("node server request failed", error);
    if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "internal_error" }));
  }
});

function shutdown(signal) {
  console.log(`received ${signal}, shutting down`);
  server.close(() => {
    try {
      db.close();
    } finally {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, HOST, () => {
  console.log(`agy-family-server listening on http://${HOST}:${PORT}`);
});
