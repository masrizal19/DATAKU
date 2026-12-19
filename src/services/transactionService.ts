/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { ApiTransaction } from '../types/api';
import { Transaction } from '../types';

function parseMetaJson(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

export const transactionService = {
  async getTransactions(projectId?: string): Promise<ApiTransaction[]> {
    const res = await apiClient.get<any>(API_ENDPOINTS.TRANSACTIONS, {
      project_id: projectId || undefined
    });
    const rows = apiClient.extractArray<any>(res, 'transactions');

    const normalized: ApiTransaction[] = rows.map(row => {
      const meta = parseMetaJson(row.meta_json);
      const txType = row.tx_type || row.transaction_type || row.type || 'expense';
      const txDate = row.tx_date || row.transaction_at || row.transaction_date || row.created_at || '';

      return {
        ...row,
        id: String(row.id),
        project_id: String(row.project_id || ''),
        transaction_type: txType,
        type: txType,
        category: row.category || meta.category || '',
        amount: Number(row.amount) || 0,
        recipient: row.recipient || meta.recipient || meta.source_or_recipient || '',
        description: row.description || meta.description || meta.notes || '',
        payment_method: row.payment_method || meta.payment_method || 'Kas Tunai',
        transaction_date: txDate ? String(txDate).substring(0, 10) : '',
        transaction_time:
          row.transaction_time ||
          meta.transaction_time ||
          (String(txDate).includes('T') ? String(txDate).split('T')[1].substring(0, 8) : '07:00:00'),
        transaction_at: row.transaction_at || meta.transaction_at || txDate,
        display_order: Number(row.display_order) || 0,
        week_number: Number(row.week_number || meta.week_number) || undefined,
        created_at: row.created_at
      };
    });

    return normalized.sort((a, b) => {
      const orderA = Number(a.display_order) || 0;
      const orderB = Number(b.display_order) || 0;
      if (orderA !== orderB && orderA > 0 && orderB > 0) {
        return orderA - orderB;
      }
      const timeA = new Date(a.transaction_at || a.transaction_date || a.created_at || 0).getTime();
      const timeB = new Date(b.transaction_at || b.transaction_date || b.created_at || 0).getTime();
      if (timeA !== timeB) return timeA - timeB;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  },

  async createTransaction(tx: {
    project_id: string;
    type?: string;
    transaction_type?: string;
    category: string;
    amount: number;
    recipient?: string;
    description?: string;
    transaction_date?: string;
    payment_method?: string;
    week_number?: number;
    created_by?: string;
    display_order?: number;
    meta_json?: Record<string, any>;
  }): Promise<ApiTransaction> {
    const txType = tx.transaction_type || tx.type || 'expense';
    const nowIso = new Date().toISOString();
    const txDateFull = tx.transaction_date || nowIso;
    const txTime = txDateFull.includes('T') ? txDateFull.split('T')[1].substring(0, 8) : '07:00:00';

    const meta = {
      ...(tx.meta_json || {}),
      payment_method: tx.payment_method || 'Kas Tunai',
      transaction_time: txTime,
      transaction_at: txDateFull,
      week_number: tx.week_number || undefined,
      source_or_recipient: tx.recipient || ''
    };

    const payload: Record<string, any> = {
      project_id: tx.project_id.trim(),
      tx_type: txType,
      tx_date: txDateFull.substring(0, 10),
      category: tx.category,
      amount: Number(tx.amount) || 0,
      recipient: tx.recipient || '',
      description: tx.description || '',
      payment_method: tx.payment_method || 'Kas Tunai',
      display_order: tx.display_order ?? 0,
      week_number: tx.week_number,
      created_by: tx.created_by || undefined,
      meta_json: JSON.stringify(meta)
    };

    const res = await apiClient.post<any>(API_ENDPOINTS.TRANSACTIONS, payload);
    const created = apiClient.extractItem<any>(res, 'transaction');
    return {
      id: String(created?.id || `TX-${Date.now()}`),
      project_id: payload.project_id,
      transaction_type: txType,
      type: txType,
      category: payload.category,
      amount: payload.amount,
      recipient: payload.recipient,
      description: payload.description,
      payment_method: payload.payment_method,
      transaction_date: payload.tx_date,
      transaction_time: txTime,
      transaction_at: txDateFull,
      display_order: Number(created?.display_order ?? payload.display_order) || 0,
      week_number: tx.week_number,
      created_by: payload.created_by
    };
  },

  async updateTransaction(
    id: string,
    updates: {
      category?: string;
      amount?: number;
      recipient?: string;
      description?: string;
      transaction_date?: string;
      transaction_type?: string;
      type?: string;
      display_order?: number;
      week_number?: number;
      meta_json?: Record<string, any>;
    }
  ): Promise<ApiTransaction> {
    const updateData: Record<string, any> = {
      id,
      updated_at: new Date().toISOString()
    };
    if (updates.category !== undefined) updateData.category = updates.category;
    if (updates.amount !== undefined) updateData.amount = Number(updates.amount) || 0;
    if (updates.recipient !== undefined) updateData.recipient = updates.recipient;
    if (updates.description !== undefined) updateData.description = updates.description;
    if (updates.transaction_date !== undefined) {
      updateData.tx_date = updates.transaction_date.substring(0, 10);
      updateData.transaction_date = updateData.tx_date;
      updateData.transaction_at = updates.transaction_date;
      if (updates.transaction_date.includes('T')) {
        updateData.transaction_time = updates.transaction_date.split('T')[1].substring(0, 8);
      }
    }
    const txType = updates.transaction_type || updates.type;
    if (txType !== undefined) {
      updateData.tx_type = txType;
      updateData.transaction_type = txType;
    }
    if (updates.display_order !== undefined) updateData.display_order = updates.display_order;
    if (updates.week_number !== undefined) updateData.week_number = updates.week_number;
    if (updates.meta_json !== undefined) updateData.meta_json = JSON.stringify(updates.meta_json);

    const res = await apiClient.put<any>(API_ENDPOINTS.TRANSACTIONS, updateData, { id });
    return apiClient.extractItem<ApiTransaction>(res, 'transaction') || (updateData as ApiTransaction);
  },

  /**
   * Simpan urutan drag-and-drop transaksi melalui POST /reorder.php
   */
  async updateTransactionsOrder(
    items: { id: string; display_order: number }[],
    projectId?: string
  ): Promise<void> {
    if (!items || items.length === 0) return;
    await apiClient.post(API_ENDPOINTS.REORDER, {
      project_id: projectId || undefined,
      items,
      order: items.map(i => i.id)
    });
  },

  async deleteTransaction(id: string): Promise<void> {
    await apiClient.delete(API_ENDPOINTS.TRANSACTIONS, { id }, { id });
  }
};

export function mapApiTransactionToApp(st: ApiTransaction): Transaction {
  let type: 'DANA_MASUK' | 'PENGELUARAN' | 'UPAH_TUKANG' = 'PENGELUARAN';
  const rawType = (st.transaction_type || st.type || '').toString().toUpperCase();
  if (rawType === 'INCOME' || rawType === 'DANA_MASUK' || rawType === 'MASUK') {
    type = 'DANA_MASUK';
  } else if (rawType === 'UPAH_TUKANG' || (st.category || '').toLowerCase().includes('upah')) {
    type = 'UPAH_TUKANG';
  } else {
    type = 'PENGELUARAN';
  }

  return {
    id: st.id,
    projectId: st.project_id,
    type,
    date:
      st.transaction_at ||
      (st.transaction_date && st.transaction_time
        ? `${st.transaction_date}T${st.transaction_time}+07:00`
        : st.transaction_date) ||
      st.created_at ||
      new Date().toISOString(),
    amount: Number(st.amount) || 0,
    category:
      st.category ||
      (type === 'DANA_MASUK' ? 'Dana Masuk' : type === 'UPAH_TUKANG' ? 'Upah Tukang' : 'Pengeluaran'),
    sourceOrRecipient: st.recipient || 'Lainnya',
    paymentMethod: st.payment_method || 'Kas Tunai',
    notes: st.description || '',
    photos: [],
    displayOrder: Number(st.display_order) || 0,
    createdAt: st.created_at
  };
}
