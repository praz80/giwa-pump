import {
  AmmoraV4LaunchCurveClient, buildCreateAmmoraV4Config, buildCreateAmmoraV4Launch, classifyAmmoraV4ExactInputFill,
  getAmmoraV4ConfigAtBlock, getAmmoraV4NextConfigId, giwaSepoliaAutoRouteDeploymentCatalog,
  previewAmmoraLaunchFeeDistribution, verifyAmmoraV4CoreAtBlock,
} from '@ammora-protocol/sdk';
import { createPublicClient, createWalletClient, custom, defineChain, encodeFunctionData, erc20Abi, formatEther, formatUnits, http, parseAbi, type Address, type Hex, type PublicClient } from 'viem';
import { chainConfig, estimateTotalFee } from 'viem/op-stack';
import { blockReason, dustRisk, parseAmount, validateToken } from './core.ts';

export const WETH: Address = '0x4200000000000000000000000000000000000006';
const deployment = giwaSepoliaAutoRouteDeploymentCatalog[91342];
if (!deployment?.contracts.launch) throw new Error('Deployment GIWA Sepolia tidak ada di catalog SDK');
const { feePolicy, ...contracts } = deployment.contracts.launch;
if (!feePolicy) throw new Error('feePolicy tidak ada di catalog SDK');
const launch = { ...contracts, feePolicy };
export const explorer = 'https://sepolia-explorer.giwa.io';
const rpc = import.meta.env.VITE_RPC_URL || deployment.chain.rpcUrls[0];
export const chain = defineChain({
  ...chainConfig, id: 91342, name: 'GIWA Sepolia', testnet: true,
  nativeCurrency: deployment.chain.nativeCurrency, rpcUrls: { default: { http: [rpc] } },
  blockExplorers: { default: { name: 'Explorer', url: explorer } },
});
export const client = createPublicClient({ chain, transport: http(rpc, { retryCount: 6, retryDelay: 600 }) });
const sdkClient = client as unknown as PublicClient;

type Provider = { request(a: { method: string; params?: unknown[] }): Promise<unknown>; on?(e: string, f: () => void): void };
export const provider = () => {
  const p = (window as unknown as { ethereum?: Provider }).ethereum;
  if (!p) throw new Error('Wallet tidak ditemukan. Buka lewat browser dengan extension atau in-app browser wallet.');
  return p;
};
const wallet = () => createWalletClient({ chain, transport: custom(provider()) });

export async function connect(): Promise<Address> {
  const w = wallet();
  const [account] = await w.requestAddresses();
  if (!account) throw new Error('Tidak ada account yang diizinkan');
  try { await w.switchChain({ id: chain.id }); }
  catch { await w.addChain({ chain }); await w.switchChain({ id: chain.id }); }
  return account;
}

async function verifiedBlock() {
  if (await client.getChainId() !== chain.id) throw new Error('RPC bukan GIWA Sepolia (91342)');
  const block = await client.getBlockNumber();
  await verifyAmmoraV4CoreAtBlock(sdkClient, {
    configRegistry: launch.configRegistry, launchFactory: launch.factory,
    graduationAdapter: launch.graduationAdapter, feePolicy: launch.feePolicy,
  }, block);
  return block;
}

async function readPreset(id: bigint, block: bigint) {
  const entry = await getAmmoraV4ConfigAtBlock(sdkClient, launch.configRegistry, id, block);
  const c = entry.config;
  // 100_000_000 notional units, so cliffFeeBps maps to an exact integer fee.
  const notional = 100_000_000n;
  const split = previewAmmoraLaunchFeeDistribution(BigInt(c.cliffFeeBps) * 10_000n, c.creatorShareOfNonProtocolBps, false);
  return {
    entry, id, hash: entry.configHash,
    totalPercent: c.cliffFeeBps / 100,
    ownerPercent: Number(split.partnerFee) * 100 / Number(notional),
    variableFee: c.dynamicFeeEnabled || c.rateLimiterEnabled || c.feeNumberOfPeriods > 0,
    blocked: blockReason({ id, hash: entry.configHash, enabled: entry.enabled, baseThreshold: c.migrationBaseThreshold, quoteIsWeth: c.quoteToken.toLowerCase() === WETH.toLowerCase() }),
  };
}
export type Preset = Awaited<ReturnType<typeof readPreset>>;

export async function listPresets() {
  const block = await verifiedBlock();
  const next = await getAmmoraV4NextConfigId(sdkClient, launch.configRegistry, block);
  const presets: Preset[] = [];
  let failed = 0;
  for (let id = next - 1n; id >= 1n && id >= next - 30n; id--) {
    try { presets.push(await readPreset(id, block)); } catch { failed++; }
  }
  return { presets, failed };
}

/** A plan is one unsigned transaction plus what the user must review. */
export type Plan = { title: string; lines: string[]; account: Address; to: Address; data: Hex; value: bigint; createdAt: number };

async function plan(account: Address, title: string, lines: string[], tx: { to: Address; data: Hex; value?: bigint }): Promise<Plan> {
  const value = tx.value ?? 0n;
  const balance = await client.getBalance({ address: account });
  if (balance === 0n || balance < value) {
    throw new Error(`Saldo ETH GIWA Sepolia kurang (ada ${formatEther(balance)} ETH). Klaim di https://faucet.giwa.io`);
  }
  const request = { account, to: tx.to, data: tx.data, value };
  await client.call(request); // simulate: reverts surface here, before any signature
  const gas = await estimateTotalFee(client, request);
  if (balance < value + gas) throw new Error(`ETH kurang: butuh sekitar ${formatEther(value + gas)} ETH`);
  return { title, account, to: tx.to, data: tx.data, value, createdAt: Date.now(), lines: [
    ...lines, `Ke kontrak: ${tx.to}`, `ETH dikirim: ${formatEther(value)}`,
    `Estimasi biaya network (L2 + L1): ${formatEther(gas)} ETH`,
  ] };
}

export async function send(p: Plan): Promise<{ hash: Hex; receipt: Awaited<ReturnType<typeof client.waitForTransactionReceipt>> }> {
  if (Date.now() - p.createdAt > 60_000) throw new Error('Preview kedaluwarsa (60 detik). Buat preview baru.');
  const w = wallet();
  const [current] = await w.getAddresses();
  if (current?.toLowerCase() !== p.account.toLowerCase()) throw new Error('Account wallet berubah. Buat preview baru.');
  if (await w.getChainId() !== chain.id) throw new Error('Network wallet bukan GIWA Sepolia');
  const request = { account: p.account, to: p.to, data: p.data, value: p.value };
  await client.call(request);
  const hash = await w.sendTransaction({ ...request, chain });
  try {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== 'success') throw new Error('Transaksi revert');
    return { hash, receipt };
  } catch (error) {
    throw new Error(`Status tx ${hash} belum pasti/gagal. Cek explorer sebelum kirim ulang. ${(error as Error).message}`);
  }
}

export async function planCreate(account: Address, configId: bigint, configHash: string, name: string, symbol: string, uri: string) {
  const token = validateToken(name, symbol, uri);
  const preset = await readPreset(configId, await verifiedBlock());
  if (preset.hash.toLowerCase() !== configHash.toLowerCase()) throw new Error('Config hash tidak cocok dengan approved configuration');
  if (preset.blocked) throw new Error(preset.blocked);
  const c = preset.entry.config;
  const tx = buildCreateAmmoraV4Launch({ ...token, creatorMetadataURI: token.metadataURI, tokenDecimals: c.tokenDecimals }, configId, c.poolCreationFee);
  return plan(account, `Buat token ${token.symbol}`, [
    `Config #${configId} (${preset.hash})`,
    `Supply: ${formatUnits(c.totalSupply, c.tokenDecimals)} (${c.tokenDecimals} desimal)`,
    `Target graduation: ${formatEther(c.migrationQuoteThreshold)} WETH`,
    `Trading fee awal ${preset.totalPercent}%, bagian owner ${preset.ownerPercent}%`,
    `Penerima fee owner: ${c.partnerRecipient}`,
    `Creation fee: ${formatEther(c.poolCreationFee)} ETH`,
  ], { to: launch.factory, ...tx });
}

/** Copies the approved Config; only the fee recipient, leftover receiver and owner become `account`. */
export async function planCreateConfig(account: Address, templateId: bigint, templateHash: string) {
  const template = await readPreset(templateId, await verifiedBlock());
  if (template.hash.toLowerCase() !== templateHash.toLowerCase()) throw new Error('Hash template tidak cocok');
  if (template.blocked) throw new Error(template.blocked);
  const config = { ...template.entry.config, partnerRecipient: account, leftoverReceiver: account };
  const tx = buildCreateAmmoraV4Config(config, template.entry.segments, account);
  return plan(account, 'Buat Config sendiri', [
    `Disalin dari Config #${templateId}`,
    `Trading fee awal ${template.totalPercent}%, bagian owner ${template.ownerPercent}%`,
    `Owner Config, penerima fee owner, dan sisa token: ${account}`,
    `Target graduation: ${formatEther(config.migrationQuoteThreshold)} WETH`,
  ], { to: launch.configRegistry, ...tx });
}

export async function planWrap(account: Address, amount: string) {
  const value = parseAmount(amount, 18);
  return plan(account, `Wrap ${amount} ETH → WETH`, ['Wrap 1:1, tanpa protocol fee'], {
    to: WETH, value, data: encodeFunctionData({ abi: parseAbi(['function deposit() payable']), functionName: 'deposit' }),
  });
}

const curveClient = (curve: Address) => new AmmoraV4LaunchCurveClient(sdkClient, curve, { launchFactory: launch.factory, feePolicy: launch.feePolicy });
const tokenInfo = async (address: Address) => Promise.all([
  client.readContract({ address, abi: erc20Abi, functionName: 'decimals' }),
  client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
]);

export async function marketView(curve: Address) {
  await verifiedBlock();
  const sdk = curveClient(curve);
  const state = await sdk.getState();
  const progress = await sdk.getMigrationProgressAtBlock(state.asOfBlock);
  const [decimals, symbol] = await tokenInfo(state.baseToken);
  return { state, progress, decimals, symbol };
}

export async function planTrade(account: Address, curve: Address, side: 'buy' | 'sell', amount: string, slippageBps: number): Promise<Plan> {
  const { state, decimals, symbol } = await marketView(curve);
  if (state.status !== 1) throw new Error('Curve tidak aktif (siap migrasi atau sudah graduated)');
  if (state.quoteToken.toLowerCase() !== WETH.toLowerCase()) throw new Error('Quote token bukan WETH');
  const baseForQuote = side === 'sell';
  const sdk = curveClient(curve);
  const amountIn = parseAmount(amount, baseForQuote ? decimals : 18);
  const tokenIn = baseForQuote ? state.baseToken : state.quoteToken;
  const balance = await client.readContract({ address: tokenIn, abi: erc20Abi, functionName: 'balanceOf', args: [account] });
  if (balance < amountIn) throw new Error(baseForQuote ? 'Saldo token kurang' : 'Saldo WETH kurang, wrap ETH dulu');

  const quote = await sdk.quoteExactInput(amountIn, baseForQuote);
  const fill = classifyAmmoraV4ExactInputFill(quote, baseForQuote);
  if (fill.kind === 'terminal-dust') throw new Error('terminal-dust: hentikan, hubungi operator');
  if (!baseForQuote && fill.kind === 'full') {
    const probe = await sdk.quoteExactInput(10n ** 24n, false); // 1,000,000 WETH probe
    if (probe.amountLeft > 0n && dustRisk(amountIn, probe.amountIn)) {
      throw new Error(`Buy ini menyisakan dust. Sisa kapasitas curve ${formatEther(probe.amountIn)} WETH: beli lebih kecil atau habiskan seluruhnya.`);
    }
  }
  const trade = await sdk.planSwapExactInput({
    includedAmountIn: amountIn, baseForQuote, allowPartialFill: fill.allowPartialFill,
    slippageBps, recipient: account, deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
  });
  const outDecimals = baseForQuote ? 18 : decimals;
  const [inName, outName] = baseForQuote ? [symbol, 'WETH'] : ['WETH', symbol];
  const fees = previewAmmoraLaunchFeeDistribution(trade.quote.fee, (await readPreset(state.configId, state.asOfBlock)).entry.config.creatorShareOfNonProtocolBps, false);
  const lines = [
    `Bayar: ${formatUnits(trade.quote.amountIn, baseForQuote ? decimals : 18)} ${inName}`,
    `Estimasi terima: ${formatUnits(trade.quote.amountOut, outDecimals)} ${outName}`,
    `Minimum terima: ${formatUnits(trade.quote.minimumAmountOut, outDecimals)} ${outName}`,
    `Tidak terpakai: ${formatUnits(trade.quote.amountLeft, baseForQuote ? decimals : 18)} ${inName}`,
    `Fee kurva saat ini ${state.currentFeeBps / 100}% + dynamic ${state.currentDynamicFeeBps / 100}%`,
    `Fee (raw units): total ${fees.totalFee}, owner ${fees.partnerFee}, creator ${fees.creatorFee}, protocol ${fees.protocolFeeNet}`,
  ];
  const need = trade.approvalRequirement;
  const allowance = await client.readContract({ address: need.token, abi: erc20Abi, functionName: 'allowance', args: [account, need.spender] });
  if (allowance < need.amount) {
    const value = need.resetToZero && allowance > 0n ? 0n : need.amount;
    return plan(account, `Approve ${inName} (langkah 1, preview lagi setelahnya)`, [...lines, `Spender: ${need.spender}`, `Allowance: ${formatUnits(value, baseForQuote ? decimals : 18)} ${inName}`], {
      to: need.token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [need.spender, value] }),
    });
  }
  return plan(account, `${side === 'buy' ? 'Beli' : 'Jual'} ${symbol}`, lines, trade.transaction);
}

export async function planGraduate(account: Address, curve: Address) {
  const { state } = await marketView(curve);
  if (state.status !== 2) throw new Error('Migrasi hanya untuk curve berstatus siap migrasi');
  const { transaction } = await curveClient(curve).planMigrate();
  return plan(account, 'Migrasi ke liquidity pool', ['Transaksi terpisah dari buy terakhir', `Cadangan quote: ${formatEther(state.quoteReserve)} WETH`], transaction);
}
