// Pure rules (no network), unit-tested in test/core.test.ts
export const PROJECT = { name: 'GIWA PUMP', preferredOwnerFeePercent: 1.5 } as const;

// Graduation incident: https://docs.ammora.org/ai/launchpad-graduation-safety.md
const BLOCKED = { id: 6n, hash: '0x6048908774397e0691bb0e19f72dabb790eb0d892d6081d3622b39e7f738e667' };

export function blockReason(c: { id: bigint; hash: string; enabled: boolean; baseThreshold: bigint; quoteIsWeth: boolean }): string | null {
  if (c.id === BLOCKED.id && c.hash.toLowerCase() === BLOCKED.hash) return 'Config dikarantina (insiden graduation)';
  if (!c.enabled) return 'Config disabled';
  if (!c.quoteIsWeth) return 'Quote token bukan WETH';
  if (c.baseThreshold === 0n) return 'migrationBaseThreshold = 0 (cadangan graduation tidak dijamin)';
  return null;
}

export const matchesPreferred = (percent: number) => Math.abs(percent - PROJECT.preferredOwnerFeePercent) < 0.005;

/**
 * Conservative heuristic: a buy must either finish the curve or leave >= 1% of the
 * remaining quote capacity, so the next buyer is not stranded with dust.
 */
export function dustRisk(amountIn: bigint, capacity: bigint): boolean {
  return amountIn < capacity && capacity - amountIn < capacity / 100n + 1n;
}

export function parseSlippage(text: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) throw new Error('Slippage harus angka, maksimal 2 desimal');
  const bps = Math.round(Number(text) * 100);
  if (bps < 1 || bps > 2000) throw new Error('Slippage harus 0.01% sampai 20%');
  return bps;
}

export function parseAmount(text: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) throw new Error(`Jumlah tidak valid (maksimal ${decimals} desimal)`);
  const raw = BigInt(match[1] + (match[2] ?? '').padEnd(decimals, '0'));
  if (raw === 0n) throw new Error('Jumlah harus lebih dari 0');
  return raw;
}

export function validateToken(name: string, symbol: string, uri: string) {
  const token = { name: name.trim(), symbol: symbol.trim(), metadataURI: uri.trim() };
  if (!token.name || token.name.length > 32) throw new Error('Nama: 1–32 karakter');
  if (!/^[A-Za-z0-9]{2,10}$/.test(token.symbol)) throw new Error('Symbol: 2–10 huruf/angka');
  if (!/^(https:\/\/|ipfs:\/\/)\S+$/.test(token.metadataURI) || token.metadataURI.length > 256) throw new Error('Metadata URI harus https:// atau ipfs://');
  return token;
}
