import test from 'node:test';
import assert from 'node:assert/strict';
import { startRetryDelayMs, DEFER_ERR } from '../src/utils/start-backoff.js';

test('إعادة تشغيل القناة تتباعد حتى 30 ثانية فلا تُغرق المزوّد بالطلبات', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 20].map((n) => startRetryDelayMs(n, new Error('403'))), [2500, 5000, 10000, 20000, 30000, 30000]);
});

test('مهمة تنتظر السيرفر المستهدف لا تتباعد', () => {
  assert.equal(startRetryDelayMs(12, new Error(DEFER_ERR)), 2500);
});
