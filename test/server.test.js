// HTTP·WebSocket 서버 계층: IP 별 동시 접속 제한.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer, clientIp } from '../server/index.js';

function open(port, headers) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    const c = { ws, msgs: [], closed: null };
    c.closedP = new Promise((r) => ws.on('close', (code) => { c.closed = code; r(code); }));
    ws.on('message', (d) => c.msgs.push(JSON.parse(d.toString())));
    ws.on('open', () => resolve(c));
    ws.on('error', reject);
  });
}

test('server: IP 당 동시 연결이 한도를 넘으면 이유를 보내고 닫는다, 닫히면 자리가 난다', { timeout: 10_000 }, async (t) => {
  const app = createServer({ port: 0, host: '127.0.0.1', log: () => {}, maxConnectionsPerIp: 2 });
  const { port } = await app.listen();
  t.after(() => app.close());

  const a = await open(port);
  const b = await open(port);
  const c = await open(port);
  assert.equal(await c.closedP, 4000, '세 번째 연결은 닫힘');
  assert.equal(c.msgs[0]?.t, 'error');
  assert.equal(c.msgs[0]?.code, 'too_many_connections');
  assert.equal(a.closed, null);
  assert.equal(b.closed, null);

  a.ws.close();
  await a.closedP;
  await new Promise((r) => setTimeout(r, 50)); // 서버 쪽 close 처리 대기
  const d = await open(port);
  d.ws.send(JSON.stringify({ t: 'ping', ct: 1 }));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(d.closed, null, '자리가 나면 다시 접속 가능');
  assert.ok(d.msgs.some((m) => m.t === 'pong'));
  b.ws.close();
  d.ws.close();
  await Promise.all([b.closedP, d.closedP]);
});

test('server: 한도 0 은 제한 없음', { timeout: 10_000 }, async (t) => {
  const app = createServer({ port: 0, host: '127.0.0.1', log: () => {}, maxConnectionsPerIp: 0 });
  const { port } = await app.listen();
  t.after(() => app.close());
  const conns = [];
  for (let i = 0; i < 5; i++) conns.push(await open(port));
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(conns.every((c) => c.closed === null));
  for (const c of conns) c.ws.close();
  await Promise.all(conns.map((c) => c.closedP));
});

test('server: trustProxy 이면 X-Forwarded-For 의 마지막 값으로 IP 를 센다', { timeout: 10_000 }, async (t) => {
  const app = createServer({ port: 0, host: '127.0.0.1', log: () => {}, maxConnectionsPerIp: 1, trustProxy: true });
  const { port } = await app.listen();
  t.after(() => app.close());
  // 클라이언트가 앞쪽에 위조 값을 넣어도 프록시가 붙인 마지막 값으로 센다.
  const a = await open(port, { 'x-forwarded-for': '1.1.1.1, 203.0.113.5' });
  const b = await open(port, { 'x-forwarded-for': '9.9.9.9, 203.0.113.6' });
  const c = await open(port, { 'x-forwarded-for': '2.2.2.2, 203.0.113.5' });
  assert.equal(await c.closedP, 4000, '같은 프록시 관측 IP 는 한도 적용');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(a.closed, null);
  assert.equal(b.closed, null, '다른 IP 는 따로 센다');
  a.ws.close();
  b.ws.close();
  await Promise.all([a.closedP, b.closedP]);
});

test('clientIp: trustProxy 가 아니면 헤더를 무시한다', () => {
  const req = { headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '10.0.0.1' } };
  assert.equal(clientIp(req, false), '10.0.0.1');
  assert.equal(clientIp(req, true), '1.2.3.4');
  assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '10.0.0.1' } }, true), '10.0.0.1');
});
