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
 * Menghitung ringkasan kas proyek secara sinkron dari:
 * 1. Budget awal proyek (`projects.budget`) jika belum ada transaksi 'Budget Awal' / 'Modal Awal'
 * 2. Agregasi `transactions` (`project_id` atau `wallet_id`, `transaction_type`, `amount`)
 * 3. Agregasi `wallet_transfers` (`from_wallet_id`, `to_wallet_id`, `amount`)
 */
export function computeProjectFinanceSummary(
  project: Project,
  transactions: Transaction[],
  walletTransfers: WalletTransfer[] = []
): ProjectFinanceSummary {
  const budgetAwal = Math.max(0, Number(project.budget) || 0);
  const projectWalletId = project.walletId || null;

  // Deduplikasi transaksi yang terhubung lewat project_id maupun wallet_id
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

  for (const tx of projectTxs) {
    const amount = Number(tx.amount) || 0;
    if (tx.type === 'DANA_MASUK') {
      txDanaMasuk += amount;
    } else if (tx.type === 'UPAH_TUKANG') {
      totalWages += amount;
    } else {
      totalExpensesOnly += amount;
    }
  }

  // Agregasi transfer dompet masuk & keluar (tanpa menghitung ganda transfer internal)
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

  // Cegah double-counting jika sudah ada transaksi modal/budget awal di `transactions`
  const hasSeededBudgetTx = projectTxs.some(
    t =>
      t.type === 'DANA_MASUK' &&
      (
        t.referenceId === project.id ||
        /^(budget awal|modal awal)/i.test((t.category || '').trim())
      )
  );

  // Gunakan budget awal proyek sebagai saldo awal bila belum tercatat sebagai transaksi
  const initialBudgetApplied = hasSeededBudgetTx ? 0 : budgetAwal;

  const totalDanaMasuk = initialBudgetApplied + txDanaMasuk + transfersIn;
  const totalPengeluaran = totalWages + totalExpensesOnly + transfersOut;
  const saldoProyek = totalDanaMasuk - totalPengeluaran;

  const basisBudget = budgetAwal > 0 ? budgetAwal : totalDanaMasuk;
  const budgetTerpakaiPersen = basisBudget > 0
    ? Math.min(100, Math.round((totalPengeluaran / basisBudget) * 1000) / 10)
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
