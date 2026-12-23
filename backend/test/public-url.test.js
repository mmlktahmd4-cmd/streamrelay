// اختبارات الرابط العام خلف عاكس (مثل tv.routrx.com): لا منفذ «172» ولا إفساد لمنفذ النشر في .env
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readHttpPort, normalizeConfiguredBaseUrl } from '../src/utils/public-url-build.js';

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  }
}

test('منفذ النشر المربوط بعنوان يُقرأ منفذه لا أول رقم في العنوان', () => {
  assert.equal(withEnv({ STREAMRELAY_HTTP_PORT: '172.17.0.1:8095' }, readHttpPort), 8095);
  assert.equal(withEnv({ STREAMRELAY_HTTP_PORT: '8080' }, readHttpPort), 8080);
  assert.equal(withEnv({ STREAMRELAY_HTTP_PORT: '80' }, readHttpPort), 80);
});

test('رابط https بلا منفذ خلف عاكس يبقى على 443 لا على منفذ النشر الداخلي', () => {
  assert.equal(normalizeConfiguredBaseUrl('https://tv.routrx.com', 'x', 8095), 'https://tv.routrx.com');
  assert.equal(normalizeConfiguredBaseUrl('https://tv.routrx.com:8443', 'x', 8095), 'https://tv.routrx.com:8443');
  // السلوك القديم لـ http يبقى: المنفذ من إعداد النشر
  assert.equal(normalizeConfiguredBaseUrl('http://10.33.10.1', 'x', 8080), 'http://10.33.10.1:8080');
  assert.equal(normalizeConfiguredBaseUrl('http://10.33.10.1', 'x', 80), 'http://10.33.10.1');
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncEnvPublicLinks } from '../src/utils/env-file.js';

function syncInTempEnv(initial, baseUrl, opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-env-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, initial);
  const keep = { STREAMRELAY_ENV_FILE: process.env.STREAMRELAY_ENV_FILE, STREAMRELAY_HTTP_PORT: process.env.STREAMRELAY_HTTP_PORT };
  process.env.STREAMRELAY_ENV_FILE = file;
  try {
    syncEnvPublicLinks(baseUrl, opts);
    return Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  } finally {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('المزامنة لا تكتب فوق منفذ نشر مربوط بعنوان داخلي', () => {
  const env = syncInTempEnv('STREAMRELAY_HTTP_PORT=172.17.0.1:8095\n', 'https://tv.routrx.com', { serverIp: 'tv.routrx.com', httpPort: 443 });
  assert.equal(env.STREAMRELAY_HTTP_PORT, '172.17.0.1:8095');
  assert.equal(env.PUBLIC_BASE_URL, 'https://tv.routrx.com');
  assert.equal(env.HLS_BASE_URL, 'https://tv.routrx.com/api/hls');
});

test('المزامنة على https لا تكتب منفذ النشر (443 للعاكس لا لحاوية اللوحة)', () => {
  const env = syncInTempEnv('STREAMRELAY_HTTP_PORT=80\n', 'https://tv.example.com', { serverIp: 'tv.example.com', httpPort: 443 });
  assert.equal(env.STREAMRELAY_HTTP_PORT, '80');
});

test('المزامنة على http تحدّث منفذ النشر كما كانت', () => {
  const env = syncInTempEnv('STREAMRELAY_HTTP_PORT=80\n', 'http://10.33.10.1:8080', { serverIp: '10.33.10.1', httpPort: 8080 });
  assert.equal(env.STREAMRELAY_HTTP_PORT, '8080');
  assert.equal(env.SERVER_IP, '10.33.10.1');
});
