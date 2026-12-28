import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockReason, dustRisk, matchesPreferred, parseAmount, parseSlippage, validateToken } from '../src/core.ts';

const ok = { id: 7n, hash: '0x01', enabled: true, baseThreshold: 1n, quoteIsWeth: true };

test('config guards', () => {
  assert.equal(blockReason(ok), null);
  assert.ok(blockReason({ ...ok, id: 6n, hash: '0x6048908774397e0691bb0e19f72dabb790eb0d892d6081d3622b39e7f738e667' }));
  assert.ok(blockReason({ ...ok, enabled: false }));
  assert.ok(blockReason({ ...ok, baseThreshold: 0n }));
  assert.ok(blockReason({ ...ok, quoteIsWeth: false }));
});
test('preferred fee is exact', () => { assert.ok(matchesPreferred(1.5)); assert.ok(!matchesPreferred(1.4)); });
test('dust guard', () => {
  assert.ok(dustRisk(999n, 1000n));
  assert.ok(!dustRisk(1000n, 1000n));
  assert.ok(!dustRisk(500n, 1000n));
});
test('input validation', () => {
  assert.equal(parseAmount('1.5', 18), 1_500_000_000_000_000_000n);
  for (const bad of ['', '0', '-1', '1e3', '1.1234567']) assert.throws(() => parseAmount(bad, 6));
  assert.equal(parseSlippage('1'), 100);
  for (const bad of ['0', '50', 'abc']) assert.throws(() => parseSlippage(bad));
  assert.throws(() => validateToken('A', 'AB', 'javascript:alert(1)'));
});
