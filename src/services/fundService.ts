/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { ApiFund } from '../types/api';

export const fundService = {
  async getFunds(projectId?: string): Promise<ApiFund[]> {
    const res = await apiClient.get<any>(API_ENDPOINTS.TRANSACTIONS, {
      project_id: projectId || undefined,
      tx_type: 'income'
    });
    const rows = apiClient.extractArray<any>(res, 'transactions');
    return rows
      .filter(r => ['income', 'dana_masuk', 'masuk'].includes(String(r.tx_type || r.transaction_type || '').toLowerCase()))
      .map(r => ({
        id: String(r.id),
        project_id: String(r.project_id),
        amount: Number(r.amount) || 0,
        source: r.recipient || r.source || 'Pemilik Proyek',
        payment_method: r.payment_method || 'Kas Tunai',
        transaction_date: r.tx_date || r.transaction_date || '',
        description: r.description || '',
        created_by: r.created_by,
        created_at: r.created_at
      }));
  },

  async createFund(fund: Omit<ApiFund, 'id' | 'created_at'>): Promise<ApiFund> {
    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'funds',
      action: 'create',
      data: fund
    });
    return (
      apiClient.extractItem<ApiFund>(res, 'fund') ||
      ({ id: `FUND-${Date.now()}`, ...fund } as ApiFund)
    );
  }
};
