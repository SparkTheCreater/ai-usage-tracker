import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  sanitizeProviderCard,
  sanitizeUsageSnapshot,
  SYNC_ANTIGRAVITY_PATH,
  SYNC_HEALTH_PATH,
  SYNC_HOST,
  SYNC_PAIRING_PATH,
  SYNC_PATH,
  SYNC_PORT,
  SYNC_TOKEN_HEADER,
  type ProviderCard,
  type UsageSnapshot,
} from "@ai-usage-tracker/shared";
import { tokensMatch } from "./token.js";

const MAX_BODY_BYTES = 1_000_000;

export interface SyncServerOptions {
  host?: string;
  port?: number;
  token: string;
  getSnapshot: () => UsageSnapshot | null;
  onSnapshot: (snapshot: UsageSnapshot) => Promise<void> | void;
  getAntigravityCard?: () => Promise<ProviderCard> | ProviderCard;
}

export interface SyncServer {
  host: string;
  port: number;
  url: string;
  close(): Promise<void>;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": `Content-Type, ${SYNC_TOKEN_HEADER}`,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
    ...CORS,
  });
  res.end(json);
}

function readHeader(req: IncomingMessage, name: string): string {
  const value = req.headers[name.toLowerCase()];
  return typeof value === "string" ? value : "";
}

async function readBody(req: IncomingMessage, res: ServerResponse): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const error = new Error("请求体过大");
        if (!res.headersSent) {
          send(res, 500, { ok: false, message: error.message });
        }
        req.destroy();
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function isAuthorized(req: IncomingMessage, token: string): boolean {
  return tokensMatch(token, readHeader(req, SYNC_TOKEN_HEADER));
}

function handlePairing(req: IncomingMessage, res: ServerResponse, token: string): void {
  if (req.method === "GET") {
    send(res, 200, { ok: true, token });
    return;
  }
  send(res, 405, { ok: false, message: "不支持的请求方法" });
}

async function handleUsagePost(req: IncomingMessage, res: ServerResponse, options: SyncServerOptions): Promise<void> {
  const raw = await readBody(req, res);
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    send(res, 400, { ok: false, message: "请求体不是合法 JSON" });
    return;
  }
  const snapshot = sanitizeUsageSnapshot(parsed);
  if (!snapshot) {
    send(res, 400, { ok: false, message: "用量快照格式无效" });
    return;
  }
  await options.onSnapshot(snapshot);
  send(res, 200, { ok: true });
}

async function handleUsage(req: IncomingMessage, res: ServerResponse, options: SyncServerOptions): Promise<void> {
  if (!isAuthorized(req, options.token)) {
    send(res, 401, { ok: false, message: "同步 Token 无效或缺失" });
    return;
  }
  if (req.method === "GET") {
    send(res, 200, { ok: true, snapshot: options.getSnapshot() });
    return;
  }
  if (req.method === "POST") {
    await handleUsagePost(req, res, options);
    return;
  }
  send(res, 405, { ok: false, message: "不支持的请求方法" });
}

async function handleAntigravity(
  req: IncomingMessage,
  res: ServerResponse,
  options: SyncServerOptions,
): Promise<void> {
  if (!isAuthorized(req, options.token)) {
    send(res, 401, { ok: false, message: "同步 Token 无效或缺失" });
    return;
  }
  if (req.method !== "GET") {
    send(res, 405, { ok: false, message: "不支持的请求方法" });
    return;
  }
  if (!options.getAntigravityCard) {
    send(res, 503, { ok: false, message: "本机未启用 Antigravity 采集" });
    return;
  }
  const card = sanitizeProviderCard(await options.getAntigravityCard());
  if (!card || card.id !== "antigravity") {
    send(res, 500, { ok: false, message: "Antigravity 用量数据格式无效" });
    return;
  }
  send(res, 200, { ok: true, card });
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  options: SyncServerOptions,
): Promise<void> {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return;
  }

  if (url.pathname === SYNC_HEALTH_PATH && req.method === "GET") {
    send(res, 200, { ok: true });
    return;
  }

  if (url.pathname === SYNC_PAIRING_PATH) {
    handlePairing(req, res, options.token);
    return;
  }

  if (url.pathname === SYNC_ANTIGRAVITY_PATH) {
    await handleAntigravity(req, res, options);
    return;
  }

  if (url.pathname !== SYNC_PATH) {
    send(res, 404, { ok: false, message: "接口不存在" });
    return;
  }

  await handleUsage(req, res, options);
}

export function createSyncServer(options: SyncServerOptions): Promise<SyncServer> {
  const host = options.host || SYNC_HOST;
  const port = options.port ?? SYNC_PORT;

  return new Promise((resolve, reject) => {
    const server: Server = createServer((req, res) => {
      void handle(req, res, options).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "服务器内部错误";
        if (!res.headersSent) {
          send(res, 500, { ok: false, message });
        }
      });
    });

    server.on("error", reject);
    server.listen(port, host, () => {
      const actualPort = (server.address() as { port: number }).port;
      resolve({
        host,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise((closeResolve, closeReject) => {
            server.close((error) => (error ? closeReject(error) : closeResolve()));
          }),
      });
    });
  });
}
