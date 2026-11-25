import type { Express } from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

export type TestServer = { url: string; close: () => Promise<void> };

export function startServer(app: Express): Promise<TestServer> {
  return new Promise(resolve => {
    const server: Server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise(done => server.close(() => done())) });
    });
  });
}

// `ip` is sent as X-Forwarded-For; the test apps trust exactly one proxy hop,
// so it becomes req.ip — the same way the deployed reverse proxy works.
export async function call(base: string, path: string, options: { method?: string; body?: unknown; token?: string; ip?: string } = {}) {
  const response = await fetch(base + path, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.ip ? { 'x-forwarded-for': options.ip } : {})
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await response.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* non-JSON body */ }
  return { status: response.status, body, headers: response.headers };
}
