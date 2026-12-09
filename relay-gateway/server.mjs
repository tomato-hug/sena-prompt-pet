// Node.js 独立轻量中转网关服务入口（零第三方依赖，内置 SQLite WAL 持久化账本，支持 Docker / 云主机直接运行）
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createSenaRelayHandler } from './gatewayCore.mjs';
import { createSqliteQuotaStore } from './sqliteQuotaStore.mjs';

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
const defaultDbPath =
  process.env.SENA_QUOTA_DB_PATH ||
  path.resolve(process.cwd(), 'data', 'sena_relay_quota.sqlite');

export function createNodeRelayApp(options = {}) {
  const dbPath = options.dbPath ?? defaultDbPath;
  // 账本与 handler 共用同一时钟：启动清理（过期幂等记录 / 悬挂预占）必须和请求路径看到同一个 now
  const store = options.store ?? createSqliteQuotaStore({ dbPath, nowFn: options.nowFn });
  const handler = createSenaRelayHandler({
    ...options,
    store,
    onAudit:
      options.onAudit ??
      ((entry) => {
        // 严格仅输出脱敏计数与耗时指标，绝不含任何用户文本字段
        process.stdout.write(`${JSON.stringify(entry)}\n`);
      }),
  });
  return { store, handler, dbPath };
}

export function startNodeRelayServer(
  listenPort = port,
  listenHost = host,
  customHandler = null,
  options = {}
) {
  const app = customHandler ? { handler: customHandler, store: null, dbPath: null } : createNodeRelayApp(options);
  const handler = app.handler;

  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total <= 128 * 1024) {
          chunks.push(chunk);
        }
      }
      const protocol = req.headers['x-forwarded-proto'] || 'http';
      const authority = req.headers.host || `${listenHost}:${listenPort}`;
      const fullUrl = `${protocol}://${authority}${req.url || '/'}`;

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(', '));
        else if (typeof v === 'string') headers.set(k, v);
      }

      const method = req.method || 'GET';
      const webReq = new Request(fullUrl, {
        method,
        headers,
        body:
          method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
            ? undefined
            : Buffer.concat(chunks),
      });

      const webResp = await handler(webReq, options.env ?? process.env);
      res.statusCode = webResp.status;
      webResp.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });

      if (!webResp.body) {
        res.end();
        return;
      }
      Readable.fromWeb(webResp.body).pipe(res);
    } catch {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: { code: 'internal_error', message: 'Relay gateway error.' },
        })
      );
    }
  });

  if (app.store && typeof app.store.close === 'function') {
    server.on('close', () => {
      try {
        app.store.close();
      } catch {
        // ignore double close
      }
    });
  }

  return new Promise((resolve) => {
    server.listen(listenPort, listenHost, () => resolve(server));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = createNodeRelayApp();
  startNodeRelayServer(port, host, app.handler).then((srv) => {
    process.stdout.write(
      `${JSON.stringify({
        service: 'sena-official-relay',
        listen: `${host}:${port}`,
        dbPath: app.dbPath,
        zeroTextLogging: true,
      })}\n`
    );

    const shutdown = () => {
      srv.close(() => {
        try {
          app.store?.close?.();
        } catch {
          // ignore
        }
        process.exit(0);
      });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}
