import { type Address, isAddress, getAddress, formatEther } from 'viem';
import { parseAmmoraV4ConfigCreatedReceipt, parseAmmoraV4LaunchCreatedReceipt, giwaSepoliaAutoRouteDeploymentCatalog } from '@ammora-protocol/sdk';
import * as chain from './chain.ts';
import { PROJECT, matchesPreferred, parseSlippage } from './core.ts';

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const value = (id: string) => $<HTMLInputElement>(id).value;
const factory = giwaSepoliaAutoRouteDeploymentCatalog[91342]!.contracts.launch!.factory;
const registry = giwaSepoliaAutoRouteDeploymentCatalog[91342]!.contracts.launch!.configRegistry;
const configId = import.meta.env.VITE_CONFIG_ID ?? '';
const configHash = import.meta.env.VITE_CONFIG_HASH ?? '';
let account: Address | null = null;
let pending: chain.Plan | null = null;
let busy = false;

const status = (text: string) => { $('status').textContent = text; };
const clearPlan = () => { pending = null; $('plan').hidden = true; };
const needAccount = () => { if (!account) throw new Error('Connect wallet dulu'); return account; };
const curveAddress = () => {
  const text = value('curve').trim();
  if (!isAddress(text)) throw new Error('Alamat curve tidak valid');
  return getAddress(text);
};

function on(id: string, task: () => Promise<void>) {
  $(id).addEventListener('click', async () => {
    if (busy) return;
    busy = true; status('Memproses…');
    try { await task(); }
    catch (error) { const e = error as Error & { shortMessage?: string }; status(`${e.shortMessage ?? e.message} ${(e as { details?: string }).details ?? ''}`.trim()); }
    finally { busy = false; }
  });
}

function preview(id: string, build: () => Promise<chain.Plan>) {
  on(id, async () => {
    clearPlan();
    const p = await build();
    pending = p;
    $('planTitle').textContent = p.title;
    $('planLines').replaceChildren(...p.lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    $('plan').hidden = false;
    $('dock').scrollTop = 0;
    status('Preview siap. Belum ada tanda tangan.');
  });
}

async function showMarket() {
  const { state, progress, symbol } = await chain.marketView(curveAddress());
  const label = ['', 'Aktif di bonding curve', 'Siap migrasi', 'Graduated'][state.status] ?? `Status ${state.status}`;
  $('market').textContent = `${symbol}: ${label}. ${formatEther(progress.current)} / ${formatEther(progress.target)} WETH (${progress.progressBps / 100}%)`;
  $<HTMLProgressElement>('bar').value = Math.min(progress.progressBps, 10_000);
  $('graduate').hidden = state.status !== 2;
  const pool = $<HTMLAnchorElement>('pool');
  pool.hidden = state.status !== 3;
  pool.href = `${chain.explorer}/address/${state.canonicalPool}`;
  pool.textContent = `Pool: ${state.canonicalPool}`;
  status('Market diperbarui');
}

on('connect', async () => {
  account = await chain.connect();
  $('connect').textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
  const reset = () => { account = null; clearPlan(); $('connect').textContent = 'Connect wallet'; };
  chain.provider().on?.('accountsChanged', reset);
  chain.provider().on?.('chainChanged', reset);
  status('Wallet terhubung di GIWA Sepolia');
});

on('load', async () => {
  const { presets, failed } = await chain.listPresets();
  const usable = presets.filter((p) => !p.blocked);
  $('presets').replaceChildren(...presets.map((p) => {
    const item = document.createElement('li');
    item.textContent = `#${p.id}: owner ${p.ownerPercent}% dari total ${p.totalPercent}%${p.variableFee ? ' (fee bisa berubah)' : ''}. Penerima: ${p.entry.config.partnerRecipient}. ${p.blocked ?? 'Bisa dipilih'}\n`;
    if (!p.blocked) {
      const pick = Object.assign(document.createElement('button'), { textContent: `Tampilkan .env untuk #${p.id}` });
      pick.onclick = () => { $('env').textContent = `VITE_CONFIG_ID=${p.id}\nVITE_CONFIG_HASH=${p.hash}`; };
      item.append(pick);
    }
    return item;
  }));
  const found = usable.some((p) => matchesPreferred(p.ownerPercent));
  status(`${found ? 'Ada' : 'Tidak ada'} preset dengan fee owner ${PROJECT.preferredOwnerFeePercent}%. Operator memilih dari daftar.${failed ? ` ${failed} config gagal dibaca.` : ''}`);
});

preview('create', () => {
  if (!/^[1-9]\d*$/.test(configId) || !/^0x[0-9a-fA-F]{64}$/.test(configHash)) throw new Error('Operator belum set VITE_CONFIG_ID dan VITE_CONFIG_HASH');
  return chain.planCreate(needAccount(), BigInt(configId), configHash, value('name'), value('symbol'), value('uri'));
});
preview('cfg', async () => {
  if (!/^[1-9]\d*$/.test(configId) || !configHash) throw new Error('Set VITE_CONFIG_ID dan VITE_CONFIG_HASH template di .env');
  return chain.planCreateConfig(needAccount(), BigInt(configId), configHash);
});
preview('wrap', async () => chain.planWrap(needAccount(), value('amount')));
preview('buy', async () => chain.planTrade(needAccount(), curveAddress(), 'buy', value('amount'), parseSlippage(value('slippage'))));
preview('sell', async () => chain.planTrade(needAccount(), curveAddress(), 'sell', value('amount'), parseSlippage(value('slippage'))));
preview('graduate', async () => chain.planGraduate(needAccount(), curveAddress()));
on('refresh', showMarket);
on('cancel', async () => { clearPlan(); status('Dibatalkan'); });
on('confirm', async () => {
  const p = pending;
  if (!p) throw new Error('Tidak ada preview');
  clearPlan(); // one confirmation, one signature
  status('Menunggu tanda tangan dan receipt…');
  const { hash, receipt } = await chain.send(p);
  if (p.to.toLowerCase() === factory.toLowerCase()) {
    const made = parseAmmoraV4LaunchCreatedReceipt(receipt, factory);
    $<HTMLInputElement>('curve').value = made.curve;
    saveCurve(made.curve);
    status(`Token ${made.token} dibuat. Curve ${made.curve}. Tx ${hash}`);
  } else if (p.to.toLowerCase() === registry.toLowerCase()) {
    const made = parseAmmoraV4ConfigCreatedReceipt(receipt, registry);
    $('env').textContent = `VITE_CONFIG_ID=${made.configId}\nVITE_CONFIG_HASH=${made.configHash}`;
    status(`Config #${made.configId} dibuat. Salin ke .env: VITE_CONFIG_ID=${made.configId} VITE_CONFIG_HASH=${made.configHash}`);
  } else if (p.title.startsWith('Approve')) {
    status(`Approve berhasil, BELUM ada trade. Tekan Preview beli/jual sekali lagi. Tx ${hash}`);
  } else status(`${p.title}: berhasil. Tx ${hash}`);
});

const CURVE_KEY = 'giwa-pump:curve';
function saveCurve(text: string) {
  if (!isAddress(text.trim())) return;
  try { localStorage.setItem(CURVE_KEY, text.trim()); } catch { /* storage unavailable: field stays manual */ }
}
try {
  const saved = localStorage.getItem(CURVE_KEY);
  if (saved && isAddress(saved)) $<HTMLInputElement>('curve').value = saved;
} catch { /* storage unavailable */ }
$('curve').addEventListener('input', () => saveCurve(value('curve')));

document.querySelectorAll('input').forEach((input) => input.addEventListener('input', clearPlan));
