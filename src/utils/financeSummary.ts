/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Project, Transaction, WalletTransfer } from '../types';

export interface ProjectFinanceSummary {
  budgetAwal: number;
  initialBudgetApplied: number;
  hasSeededBudgetTx: boolean;
  txDanaMasuk: number;
  transfersIn: number;
  transfersOut: number;
  totalDanaMasuk: number;
  totalPengeluaran: number;
  totalWages: number;
  totalExpensesOnly: number;
  saldoProyek: number;
  budgetTerpakaiPersen: number;
}

/**
 * Menghitung arus kas proyek secara murni (terpisah dari budget proyek):
 * - Dana Masuk = total transaksi `income` (tanpa menggabungkan `projects.budget`) + transfer masuk
 * - Pengeluaran = total transaksi `expense` (operasional/material + upah tukang tanpa double-count) + transfer keluar
 * - Saldo Kas = Dana Masuk - Pengeluaran
 * - Budget proyek (`projects.budget`) dipakai khusus untuk progress bar & rekap budget
 */
export function computeProjectFinanceSummary(
  project: Project,
  transactions: Transaction[],
  walletTransfers: WalletTransfer[] = []
): ProjectFinanceSummary {
  const budgetAwal = Math.max(0, Number(project.budget) || 0);
  const projectWalletId = project.walletId || null;

  // Deduplikasi transaksi berdasarkan ID agar tidak terjadi double-count
  const txMap = new Map<string, Transaction>();
  for (const tx of transactions) {
    const matchesProject = tx.projectId === project.id;
    const matchesWallet = Boolean(projectWalletId && tx.walletId === projectWalletId);
    if (matchesProject || matchesWallet) {
      txMap.set(tx.id, tx);
    }
  }
  const projectTxs = Array.from(txMap.values());

  let txDanaMasuk = 0;
  let totalWages = 0;
  let totalExpensesOnly = 0;
  let hasSeededBudgetTx = false;

  for (const tx of projectTxs) {
    const amount = Number(tx.amount) || 0;
    if (tx.type === 'DANA_MASUK') {
      // Abaikan transaksi seed otomatis 'Budget Awal' yang reference_id-nya menunjuk ke project.id
      if (tx.referenceId && tx.referenceId === project.id) {
        hasSeededBudgetTx = true;
        continue;
      }
      txDanaMasuk += amount;
    } else if (tx.type === 'UPAH_TUKANG') {
      totalWages += amount;
    } else {
      totalExpensesOnly += amount;
    }
  }

  // Agregasi transfer dompet masuk & keluar (tanpa menghitung transfer internal)
  let transfersIn = 0;
  let transfersOut = 0;
  for (const tr of walletTransfers) {
    const amount = Math.max(0, Number(tr.amount) || 0);
    if (amount <= 0) continue;

    if (projectWalletId) {
      const isTo = tr.toWalletId === projectWalletId;
      const isFrom = tr.fromWalletId === projectWalletId;
      if (isTo && !isFrom) transfersIn += amount;
      else if (isFrom && !isTo) transfersOut += amount;
    } else if (tr.projectId === project.id) {
      if (tr.toWalletId && !tr.fromWalletId) transfersIn += amount;
      else if (tr.fromWalletId && !tr.toWalletId) transfersOut += amount;
    }
  }

  // Saldo kas murni dari arus kas, terpisah dari budget proyek
  const initialBudgetApplied = 0;
  const totalDanaMasuk = txDanaMasuk + transfersIn;
  const totalPengeluaran = totalExpensesOnly + totalWages + transfersOut;
  const saldoProyek = totalDanaMasuk - totalPengeluaran;

  // Budget proyek hanya digunakan untuk menghitung persentase progress budget
  const budgetTerpakaiPersen = budgetAwal > 0
    ? Math.min(100, Math.round((totalPengeluaran / budgetAwal) * 1000) / 10)
    : 0;

  return {
    budgetAwal,
    initialBudgetApplied,
    hasSeededBudgetTx,
    txDanaMasuk,
    transfersIn,
    transfersOut,
    totalDanaMasuk,
    totalPengeluaran,
    totalWages,
    totalExpensesOnly,
    saldoProyek,
    budgetTerpakaiPersen
  };
}
