'use strict';

const http = require('node:http');
const https = require('node:https');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PORT = 7337;
const DEFAULT_UPSTREAM_PORT = 8090;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const API_PATHS = new Set([
  '/v1/models',
  '/v1/chat/completions',
  '/v1/audio/speech',
  '/v1/audio/transcriptions',
]);

function isLoopbackHost(host) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(host || '').toLowerCase());
}

function isOriginFormRequestTarget(requestTarget) {
  return requestTarget.startsWith('/') && !requestTarget.startsWith('//') && !requestTarget.includes('\\');
}

function json(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'Connection': 'close',
    ...headers,
  });
  res.end(body);
}

function errorResponse(res, status, code, message, headers) {
  json(res, status, {error: {code, message}}, headers);
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error);
      req.destroy();
    };
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        fail(Object.assign(new Error('Request body is too large'), {statusCode: 413}));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on('error', error => fail(error));
  });
}

function requestModule(url) {
  return url.protocol === 'https:' ? https : http;
}

function proxyRequest({req, res, upstreamUrl, body}) {
  const target = new URL(req.url, upstreamUrl);
  const headers = {...req.headers};
  delete headers.connection;
  delete headers['transfer-encoding'];
  headers.host = target.host;
  headers.connection = 'close';
  headers['content-length'] = String(body.length);
  const request = requestModule(target).request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || undefined,
    method: req.method,
    path: `${target.pathname}${target.search}`,
    headers,
  }, upstream => {
    const responseHeaders = {...upstream.headers, connection: 'close'};
    res.writeHead(upstream.statusCode || 502, responseHeaders);
    upstream.pipe(res);
  });
  request.setTimeout(30_000, () => request.destroy(new Error('Upstream request timed out')));
  request.on('error', error => {
    if (res.headersSent) {
      res.destroy(error);
      return;
    }
    errorResponse(res, 502, 'UPSTREAM_UNAVAILABLE', error.message);
  });
  if (body.length) request.write(body);
  request.end();
}

function parseArgs(argv) {
  const args = {
    host: '127.0.0.1',
    port: DEFAULT_PORT,
    upstreamPort: DEFAULT_UPSTREAM_PORT,
    allowLan: false,
    model: '',
    server: '',
    token: '',
    upstreamUrl: '',
    audioUpstreamUrl: '',
  };
  const valueOptions = new Set(['host', 'port', 'upstream-port', 'model', 'server', 'token', 'upstream-url', 'audio-upstream-url']);
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (raw === '--allow-lan') { args.allowLan = true; continue; }
    if (raw === '--help' || raw === '-h') { args.help = true; continue; }
    if (!raw.startsWith('--')) throw new Error(`Unknown argument: ${raw}`);
    const key = raw.slice(2);
    if (!valueOptions.has(key)) throw new Error(`Unknown argument: ${raw}`);
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for --${key}`);
    if (key === 'upstream-port') args.upstreamPort = Number(value);
    else if (key === 'port') args.port = Number(value);
    else args[{host: 'host', model: 'model', server: 'server', token: 'token', 'upstream-url': 'upstreamUrl', 'audio-upstream-url': 'audioUpstreamUrl'}[key]] = value;
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error('Port must be an integer from 0 to 65535');
  if (!Number.isInteger(args.upstreamPort) || args.upstreamPort < 1 || args.upstreamPort > 65535) throw new Error('Upstream port must be an integer from 1 to 65535');
  return args;
}

function findServer(explicit) {
  const root = path.resolve(__dirname, '..');
  const candidates = [
    explicit,
    process.env.OLIVE_LLAMA_SERVER,
    path.resolve(root, 'build/llama-server'),
    path.resolve(root, 'build/llama-server-arm64/bin/llama-server'),
    path.resolve(root, '../src/native-macos/vendor/llama-server'),
    '/opt/homebrew/bin/llama-server',
    '/usr/local/bin/llama-server',
  ].filter(Boolean);
  return candidates.find(candidate => candidate === explicit || fs.existsSync(candidate)) || 'llama-server';
}

function spawnUpstream({server, model, host, port, token}) {
  const argumentsList = ['-m', model, '--host', host, '--port', String(port), '--reasoning', 'off'];
  if (token) argumentsList.push('--api-key', token);
  const child = spawn(findServer(server), argumentsList, {stdio: ['ignore', 'ignore', 'pipe']});
  const stderr = [];
  let stderrBytes = 0;
  child.stderr?.on('data', data => {
    stderrBytes += data.length;
    stderr.push(data);
    while (stderrBytes > 64 * 1024 && stderr.length) stderrBytes -= stderr.shift().length;
  });
  child.on('error', error => { child.spawnError = error; });
  child.getStartupError = () => child.spawnError || (stderr.length ? Buffer.concat(stderr).toString('utf8') : '');
  return child;
}

async function startServer(options = {}) {
  const config = {
    host: options.host ?? '127.0.0.1',
    port: options.port ?? DEFAULT_PORT,
    upstreamPort: options.upstreamPort ?? DEFAULT_UPSTREAM_PORT,
    allowLan: !!options.allowLan,
    model: options.model || '',
    server: options.server || '',
    token: options.token || '',
    upstreamUrl: options.upstreamUrl || `http://127.0.0.1:${options.upstreamPort ?? DEFAULT_UPSTREAM_PORT}`,
    audioUpstreamUrl: options.audioUpstreamUrl || '',
  };
  if (!isLoopbackHost(config.host) && !config.allowLan) throw new Error('Non-loopback binding requires --allow-lan');
  if (!isLoopbackHost(config.host) && !config.token) throw new Error('LAN binding requires --token');
  if (config.model && !options.upstreamUrl) config.child = spawnUpstream({server: config.server, model: config.model, host: '127.0.0.1', port: config.upstreamPort, token: config.token});

  const server = http.createServer(async (req, res) => {
    const requestTarget = req.url || '/';
    if (!isOriginFormRequestTarget(requestTarget)) {
      errorResponse(res, 400, 'REQUEST_TARGET_INVALID', 'Olive only accepts origin-form request targets');
      return;
    }
    let url;
    try {
      if (req.headers.host) new URL(`http://${req.headers.host}`);
      url = new URL(requestTarget, 'http://127.0.0.1');
    }
    catch { errorResponse(res, 400, 'REQUEST_TARGET_INVALID', 'Olive received an invalid request target'); return; }
    if (url.origin !== 'http://127.0.0.1') {
      errorResponse(res, 400, 'REQUEST_TARGET_INVALID', 'Olive only accepts origin-form request targets');
      return;
    }
    if (url.pathname === '/health' && req.method === 'GET') {
      json(res, 200, {
        status: 'ok',
        service: 'olive',
        api_version: 'v1',
        bind: config.host,
        port: server.address()?.port ?? config.port,
        capabilities: {chat: true, speech: !!config.audioUpstreamUrl},
      });
      return;
    }
    if (!API_PATHS.has(url.pathname)) {
      errorResponse(res, 404, 'NOT_FOUND', 'Olive does not expose this route');
      return;
    }
    if (config.token) {
      const authorization = req.headers.authorization || '';
      if (!authorization.startsWith('Bearer ')) {
        errorResponse(res, 401, 'AUTH_REQUIRED', 'Use Authorization: Bearer <token>', {'WWW-Authenticate': 'Bearer'});
        return;
      }
      if (authorization.slice(7) !== config.token) {
        errorResponse(res, 403, 'AUTH_INVALID', 'The access token is invalid');
        return;
      }
    }
    if (url.pathname.startsWith('/v1/audio/') && !config.audioUpstreamUrl) {
      errorResponse(res, 501, 'AUDIO_UNAVAILABLE', 'This developer preview exposes chat; configure --audio-upstream-url for speech routes');
      return;
    }
    try {
      const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
      const upstreamUrl = url.pathname.startsWith('/v1/audio/') ? config.audioUpstreamUrl : config.upstreamUrl;
      proxyRequest({req, res, upstreamUrl, body});
    } catch (error) {
      errorResponse(res, error.statusCode || 400, 'REQUEST_INVALID', error.message);
    }
  });
  await new Promise((resolve, reject) => {
    const onError = error => { server.off('listening', onListening); reject(error); };
    const onListening = () => { server.off('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(config.port, config.host);
  });
  const stop = async () => {
    if (config.child && !config.child.killed) config.child.kill('SIGTERM');
    await new Promise(resolve => server.close(() => resolve()));
  };
  return {server, child: config.child || null, config, stop, address: server.address()};
}

function usage() {
  return [
    'Olive developer preview server',
    '',
    '  npm run serve -- --model /path/to/model.gguf',
    '  npm run serve -- --upstream-url http://127.0.0.1:8090',
    '',
    'Options: --host --port --model --server --upstream-port --upstream-url --audio-upstream-url --token --allow-lan',
    'LAN mode requires both --allow-lan and --token. Loopback is the default.',
  ].join('\n');
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) { console.log(usage()); return; }
    const runtime = await startServer(args);
    const address = runtime.address;
    console.log(JSON.stringify({service: 'olive', host: args.host, port: typeof address === 'object' ? address.port : args.port, api: '/v1', authenticated: !!args.token}));
    const shutdown = () => runtime.stop().finally(() => process.exit(0));
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (error) {
    console.error(`olive serve: ${error.message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = {API_PATHS, isLoopbackHost, parseArgs, startServer};
