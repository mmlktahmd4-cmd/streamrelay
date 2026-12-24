import test from 'node:test';
import assert from 'node:assert/strict';
import { onDemandVerdict } from '../src/utils/on-demand-verdict.js';

test('قناة «تعمل» وعمليتها ميتة (بعد إعادة تشغيل العامل) = dead ولو كانت القائمة حديثة', () => {
  assert.equal(onDemandVerdict({ processAlive: false, hlsAlive: true, statusAgeMs: 1000 }), 'dead');
  assert.equal(onDemandVerdict({ processAlive: false, hlsAlive: false, statusAgeMs: 4_600_000 }), 'dead');
});

test('العملية حيّة لكن البث لا يتقدّم = stalled', () => {
  assert.equal(onDemandVerdict({ processAlive: true, hlsAlive: false, statusAgeMs: 300_000 }), 'stalled');
});

test('قناة بدأت للتو ولم تكتب قائمتها بعد لا تُقطع', () => {
  assert.equal(onDemandVerdict({ processAlive: true, hlsAlive: false, statusAgeMs: 30_000 }), 'ok');
});

test('قناة سليمة تبقى كما هي', () => {
  assert.equal(onDemandVerdict({ processAlive: true, hlsAlive: true, statusAgeMs: 300_000 }), 'ok');
});
