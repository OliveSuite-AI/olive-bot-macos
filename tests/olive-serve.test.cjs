const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const {startServer} = require('../scripts/olive-serve.cjs');

function request(port, path, {method = 'GET', headers = {}, body = ''} = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({hostname: '127.0.0.1', port, path, method, headers: {...headers, ...(body ? {'Content-Length': Buffer.byteLength(body)} : {})}}, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function fakeUpstream() {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({host: req.headers.host, url: req.url, authorization: req.headers.authorization});
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({object: 'list', data: [{id: 'tinyolive', object: 'model'}]}));
      return;
    }
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      res.end('data: {"choices":[{"delta":{"content":"ନମସ୍କାର"}}]}\n\ndata: [DONE]\n');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {server, url: `http://127.0.0.1:${server.address().port}`, requests};
}

test('olive serve is loopback by default and exposes the compatible chat routes', async () => {
  const upstream = await fakeUpstream();
  const runtime = await startServer({port: 0, upstreamUrl: upstream.url});
  const port = runtime.address.port;
  try {
    const health = await request(port, '/health');
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).service, 'olive');

    const models = await request(port, '/v1/models');
    assert.equal(models.status, 200);
    assert.equal(JSON.parse(models.body).data[0].id, 'tinyolive');

    const chat = await request(port, '/v1/chat/completions', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({messages: [{role: 'user', content: 'ନମସ୍କାର'}], stream: true})});
    assert.equal(chat.status, 200);
    assert.match(chat.body, /ନମସ୍କାର/);
  } finally {
    await runtime.stop();
    await new Promise(resolve => upstream.server.close(resolve));
  }
});

test('olive serve enforces exact bearer tokens for LAN-style exposure', async () => {
  const upstream = await fakeUpstream();
  const runtime = await startServer({host: '127.0.0.1', port: 0, token: 'olive-test-token', upstreamUrl: upstream.url});
  const port = runtime.address.port;
  try {
    assert.equal((await request(port, '/v1/models')).status, 401);
    assert.equal((await request(port, '/v1/models', {headers: {Authorization: 'Bearer wrong'}})).status, 403);
    assert.equal((await request(port, '/v1/models', {headers: {Authorization: 'Bearer olive-test-token'}})).status, 200);
  } finally {
    await runtime.stop();
    await new Promise(resolve => upstream.server.close(resolve));
  }
});

test('olive serve rejects absolute and authority-form targets without changing the configured upstream', async () => {
  const upstream = await fakeUpstream();
  const malicious = await fakeUpstream();
  const runtime = await startServer({port: 0, token: 'olive-test-token', upstreamUrl: upstream.url});
  const port = runtime.address.port;
  try {
    const absolute = await request(port, `${malicious.url}/v1/models`, {
      headers: {Authorization: 'Bearer olive-test-token'},
    });
    assert.equal(absolute.status, 400);
    assert.match(absolute.body, /REQUEST_TARGET_INVALID/);

    const authority = await request(port, `127.0.0.1:${new URL(malicious.url).port}`, {
      headers: {Authorization: 'Bearer olive-test-token'},
    });
    assert.equal(authority.status, 400);

    const networkPath = await request(port, `//127.0.0.1:${new URL(malicious.url).port}/v1/models`, {
      headers: {Authorization: 'Bearer olive-test-token'},
    });
    assert.equal(networkPath.status, 400);
    assert.match(networkPath.body, /REQUEST_TARGET_INVALID/);

    const backslashPath = await request(port, '/\\attacker.example/v1/models', {
      headers: {Authorization: 'Bearer olive-test-token'},
    });
    assert.equal(backslashPath.status, 400);

    assert.equal(malicious.requests.length, 0);
    assert.equal(upstream.requests.length, 0);
    assert.equal((await request(port, '/v1/models', {
      headers: {Authorization: 'Bearer olive-test-token'},
    })).status, 200);
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].host, new URL(upstream.url).host);
    assert.equal(upstream.requests[0].authorization, 'Bearer olive-test-token');
  } finally {
    await runtime.stop();
    await new Promise(resolve => upstream.server.close(resolve));
    await new Promise(resolve => malicious.server.close(resolve));
  }
});

test('malformed Host headers return 400 without crashing the server', async () => {
  const upstream = await fakeUpstream();
  const runtime = await startServer({port: 0, upstreamUrl: upstream.url, token: 'secret'});
  try {
    const response = await new Promise((resolve, reject) => {
      const socket = net.connect(runtime.address.port, '127.0.0.1', () => socket.write('GET /v1/models HTTP/1.1\r\nHost: [\r\nConnection: close\r\n\r\n'));
      let data = '';
      socket.setEncoding('utf8');
      socket.on('data', chunk => { data += chunk; });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });
    assert.match(response, /^HTTP\/1\.1 400/);
    assert.match(response, /REQUEST_TARGET_INVALID/);
    assert.equal((await request(runtime.address.port, '/health')).status, 200);
  } finally {
    await runtime.stop();
    await new Promise(resolve => upstream.server.close(resolve));
  }
});

test('olive serve rejects non-loopback binding without explicit LAN policy and token', async () => {
  await assert.rejects(startServer({host: '0.0.0.0', port: 0}), /--allow-lan/);
  await assert.rejects(startServer({host: '0.0.0.0', port: 0, allowLan: true}), /--token/);
});

test('audio routes are explicit when the preview has no speech upstream', async () => {
  const upstream = await fakeUpstream();
  const runtime = await startServer({port: 0, upstreamUrl: upstream.url});
  try {
    const response = await request(runtime.address.port, '/v1/audio/speech', {method: 'POST', body: '{}'});
    assert.equal(response.status, 501);
    assert.match(response.body, /AUDIO_UNAVAILABLE/);
  } finally {
    await runtime.stop();
    await new Promise(resolve => upstream.server.close(resolve));
  }
});
