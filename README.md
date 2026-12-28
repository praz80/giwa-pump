# GIWA PUMP

Launchpad testnet di GIWA Sepolia (91342), SDK `@ammora-protocol/sdk@0.4.4`.

## Setup
Butuh Node 22.12+ (disarankan 24) dan wallet EIP-1193.

```bash
npm install
cp .env.example .env
npm run verify   # unit test, typecheck, build
npm run dev      # buka URL yang tampil
```

## Walkthrough testnet
1. Ambil test ETH di https://faucet.giwa.io, lalu **Connect wallet**.
2. **Muat preset**. Operator memilih satu preset, salin dua baris `.env`, restart `npm run dev`.
3. Cek alamat penerima fee owner. Fee mengalir ke `partnerRecipient` milik Config, bukan otomatis ke wallet Anda.
4. **Buat token**: preview, periksa, konfirmasi. Alamat curve terisi otomatis. Simpan alamatnya.
5. Isi jumlah, **Preview wrap ETH**, konfirmasi.
6. **Preview beli**: transaksi pertama approve, lalu preview lagi untuk swap.
7. **Preview jual** dengan jumlah token.
8. **Lihat progres graduation**. Saat "Siap migrasi", preview migrasi. Saat "Graduated", link pool muncul.

## Fee owner 1.5%
"Fee owner" diartikan sebagai bagian Partner dari nilai trade, dihitung dengan
`previewAmmoraLaunchFeeDistribution`. Untuk fee yang mengalir ke wallet sendiri, daftarkan Config
sendiri (`launch:team-config` / `launch:fee-config` di AmmoraLabs/ammora-examples), lalu pakai ID dan hash-nya.

## Batasan
- Preset = 30 Config terbaru di registry, bukan allowlist resmi Ammora.
- Guard dust bersifat heuristik (sisa minimal 1%). `inspectExactInputAtBlock` dari 0.4.3 tidak ada di 0.4.4.
- Kecukupan cadangan graduation tidak direkonsiliasi penuh. Validasi policy sebelum dibuka ke publik:
  https://docs.ammora.org/ai/launchpad-graduation-safety.md
- Trading di pool setelah graduation dan klaim fee belum ada.
