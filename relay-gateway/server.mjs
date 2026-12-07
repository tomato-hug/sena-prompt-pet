// Node.js 独立轻量中转网关服务入口（零第三方依赖，支持 Docker / 云主机直接运行）
import http from 'node:http';
import { Readable } from 'node:stream';
import { createSenaRelayHandler } from './gatewayCore.mjs';

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';

const handleRelay = createSenaRelayHandler({
  onAudit(entry) {
    // 严格仅输出脱敏计数与耗时指标，绝不含任何用户文本字段
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  },
});

export function startNodeRelayServer(listenPort = port, listenHost = host, handler = handleRelay) {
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
        body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? undefined : Buffer.concat(chunks),
      });

      const webResp = await handler(webReq, process.env);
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
      res.end(JSON.stringify({ error: { code: 'internal_error', message: 'Relay gateway error.' } }));
    }
  });

  return new Promise((resolve) => {
    server.listen(listenPort, listenHost, () => resolve(server));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startNodeRelayServer().then(() => {
    process.stdout.write(
      `{"service":"sena-official-relay","listen":"${host}:${port}","zeroTextLogging":true}\n`
    );
  });
}
