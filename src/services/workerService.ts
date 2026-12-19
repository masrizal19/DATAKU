/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { Worker, MasterWorker } from '../types';
import { DatakuProjectWeek } from './projectWeekService';

export interface DatakuWorker {
  id: string;
  mandor_id?: string | null;
  name: string;
  job_type: string;
  phone?: string | null;
  address?: string | null;
  daily_rate: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DatakuWeekWorker {
  id: string;
  project_id: string;
  week_id: string;
  worker_id: string;
  job_type?: string | null;
  daily_rate: number;
  work_days: number;
  total_wage?: number;
  payment_status: string;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DatakuWorkerPayment {
  id: string;
  project_id: string;
  week_id?: string | null;
  week_worker_id?: string | null;
  worker_id: string;
  amount: number;
  payment_date: string;
  payment_at?: string;
  payment_method: string;
  notes?: string | null;
  receipt_attachment_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

function parseMetaJson(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

export function mapPaymentStatusToDB(status?: string): 'unpaid' | 'partial' | 'paid' {
  if (!status) return 'unpaid';
  const s = status.trim().toUpperCase();
  if (s === 'LUNAS' || s === 'PAID') return 'paid';
  if (s === 'SEBAGIAN' || s === 'PARTIAL') return 'partial';
  return 'unpaid';
}

export function mapPaymentStatusFromDB(status?: string): 'BELUM_DIBAYAR' | 'SEBAGIAN' | 'LUNAS' {
  if (!status) return 'BELUM_DIBAYAR';
  const s = status.trim().toLowerCase();
  if (s === 'paid' || s === 'lunas') return 'LUNAS';
  if (s === 'partial' || s === 'sebagian') return 'SEBAGIAN';
  return 'BELUM_DIBAYAR';
}

export const workerService = {
  async getMasterWorkers(mandorId?: string): Promise<DatakuWorker[]> {
    try {
      const res = await apiClient.get<any>(API_ENDPOINTS.SETTING, {
        scope: 'workers',
        mandor_id: mandorId || undefined
      });
      return apiClient.extractArray<DatakuWorker>(res, 'workers');
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat master tukang dari /setting.php:', err);
      return [];
    }
  },

  async createMasterWorker(worker: {
    mandor_id?: string;
    name: string;
    job_type?: string;
    phone?: string;
    address?: string;
    daily_rate: number;
    is_active?: boolean;
  }): Promise<DatakuWorker> {
    const payload = {
      mandor_id: worker.mandor_id || null,
      name: worker.name.trim(),
      job_type: worker.job_type || 'Tukang',
      phone: worker.phone || '',
      address: worker.address || '',
      daily_rate: Number(worker.daily_rate) || 0,
      is_active: worker.is_active ?? true
    };
    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'workers',
      action: 'create',
      data: payload
    });
    return apiClient.extractItem<DatakuWorker>(res, 'worker') || ({ id: `MW-${Date.now()}`, ...payload } as DatakuWorker);
  },

  async updateMasterWorker(id: string, updates: Partial<DatakuWorker>): Promise<DatakuWorker> {
    const payload: any = { ...updates, id, updated_at: new Date().toISOString() };
    delete payload.created_at;
    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'workers',
      action: 'update',
      id,
      data: payload
    });
    return apiClient.extractItem<DatakuWorker>(res, 'worker') || (payload as DatakuWorker);
  },

  async deactivateMasterWorker(id: string): Promise<void> {
    await this.updateMasterWorker(id, { is_active: false });
  },

  async deleteMasterWorker(id: string): Promise<void> {
    if (!id) throw new Error('ID worker tidak valid.');
    await apiClient.post(API_ENDPOINTS.SAVE, {
      entity: 'workers',
      action: 'delete',
      id
    });
  },

  async getWeekWorkers(projectId?: string): Promise<DatakuWeekWorker[]> {
    try {
      const res = await apiClient.get<any>(API_ENDPOINTS.SETTING, {
        scope: 'week_workers',
        project_id: projectId || undefined
      });
      return apiClient.extractArray<DatakuWeekWorker>(res, 'week_workers');
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat penugasan mingguan dari /setting.php:', err);
      return [];
    }
  },

  async assignWorkerToWeek(data: {
    project_id: string;
    week_id: string;
    worker_id: string;
    job_type?: string;
    daily_rate: number;
    work_days: number;
    total_wage?: number;
    payment_status?: string;
    notes?: string;
  }): Promise<DatakuWeekWorker> {
    const days = Number(data.work_days) || 0;
    const rate = Number(data.daily_rate) || 0;
    const payload = {
      project_id: String(data.project_id),
      week_id: data.week_id,
      worker_id: data.worker_id,
      job_type: data.job_type || 'Tukang',
      daily_rate: rate,
      work_days: days,
      total_wage: days * rate,
      payment_status: mapPaymentStatusToDB(data.payment_status),
      notes: data.notes || ''
    };
    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'week_workers',
      action: 'upsert',
      data: payload
    });
    return (
      apiClient.extractItem<DatakuWeekWorker>(res, 'week_worker') ||
      ({ id: `WW-${Date.now()}`, ...payload } as DatakuWeekWorker)
    );
  },

  async updateWeekWorker(id: string, updates: Partial<DatakuWeekWorker>): Promise<DatakuWeekWorker> {
    const payload: any = { ...updates, id, updated_at: new Date().toISOString() };
    delete payload.created_at;
    if (payload.payment_status) {
      payload.payment_status = mapPaymentStatusToDB(payload.payment_status);
    }
    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'week_workers',
      action: 'update',
      id,
      data: payload
    });
    return apiClient.extractItem<DatakuWeekWorker>(res, 'week_worker') || (payload as DatakuWeekWorker);
  },

  async deleteWeekWorker(id: string): Promise<void> {
    await apiClient.post(API_ENDPOINTS.SAVE, {
      entity: 'week_workers',
      action: 'delete',
      id
    });
  },

  async getWorkerPayments(projectId?: string): Promise<DatakuWorkerPayment[]> {
    try {
      const res = await apiClient.get<any>(API_ENDPOINTS.TRANSACTIONS, {
        project_id: projectId || undefined,
        record_kind: 'worker_payment'
      });
      const rows = apiClient.extractArray<any>(res, 'transactions');
      return rows
        .filter(r => {
          const meta = parseMetaJson(r.meta_json);
          return meta.record_kind === 'worker_payment' || String(r.category || '').toLowerCase().includes('upah');
        })
        .map(r => {
          const meta = parseMetaJson(r.meta_json);
          return {
            id: String(r.id),
            project_id: String(r.project_id),
            week_id: meta.week_id || null,
            week_worker_id: meta.week_worker_id || null,
            worker_id: String(meta.worker_id || ''),
            amount: Number(r.amount) || 0,
            payment_date: r.tx_date || r.transaction_date || '',
            payment_at: meta.transaction_at || r.transaction_at,
            payment_method: meta.payment_method || r.payment_method || 'Kas Tunai',
            notes: r.description || '',
            receipt_attachment_id: meta.receipt_attachment_id || null,
            created_at: r.created_at
          };
        });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat pembayaran upah dari /transactions.php:', err);
      return [];
    }
  },

  async createWorkerPayment(payment: {
    project_id: string;
    week_id?: string | null;
    week_worker_id?: string | null;
    worker_id: string;
    amount: number;
    payment_date?: string;
    payment_method?: string;
    notes?: string;
    receipt_attachment_id?: string | null;
  }): Promise<DatakuWorkerPayment> {
    const fullDate = payment.payment_date || new Date().toISOString();
    const meta = {
      record_kind: 'worker_payment',
      week_id: payment.week_id || null,
      week_worker_id: payment.week_worker_id || null,
      worker_id: payment.worker_id,
      payment_method: payment.payment_method || 'Kas Tunai',
      receipt_attachment_id: payment.receipt_attachment_id || null,
      transaction_at: fullDate
    };
    const res = await apiClient.post<any>(API_ENDPOINTS.TRANSACTIONS, {
      project_id: String(payment.project_id),
      tx_type: 'worker_payment',
      tx_date: fullDate.substring(0, 10),
      category: 'Upah Tukang',
      amount: Number(payment.amount) || 0,
      description: payment.notes || '',
      meta_json: JSON.stringify(meta)
    });
    const created = apiClient.extractItem<any>(res, 'transaction');
    return {
      id: String(created?.id || `WPAY-${Date.now()}`),
      project_id: String(payment.project_id),
      week_id: payment.week_id || null,
      week_worker_id: payment.week_worker_id || null,
      worker_id: payment.worker_id,
      amount: Number(payment.amount) || 0,
      payment_date: fullDate.substring(0, 10),
      payment_at: fullDate,
      payment_method: payment.payment_method || 'Kas Tunai',
      notes: payment.notes || '',
      receipt_attachment_id: payment.receipt_attachment_id || null
    };
  },

  async updateWorkerPayment(id: string, updates: Partial<DatakuWorkerPayment>): Promise<DatakuWorkerPayment> {
    const meta: Record<string, any> = {
      record_kind: 'worker_payment',
      ...(updates.payment_method ? { payment_method: updates.payment_method } : {}),
      ...(updates.receipt_attachment_id !== undefined ? { receipt_attachment_id: updates.receipt_attachment_id } : {})
    };
    const payload: Record<string, any> = {
      id,
      ...(updates.notes !== undefined ? { description: updates.notes } : {}),
      ...(updates.payment_date !== undefined ? { tx_date: updates.payment_date.substring(0, 10) } : {}),
      meta_json: JSON.stringify(meta)
    };
    await apiClient.put(API_ENDPOINTS.TRANSACTIONS, payload, { id });
    return payload as DatakuWorkerPayment;
  },

  async deleteWorkerPayment(id: string): Promise<void> {
    await apiClient.delete(API_ENDPOINTS.TRANSACTIONS, { id }, { id });
  }
};

export function mapApiToAppWorkers(
  weekWorkers: DatakuWeekWorker[],
  masterWorkers: DatakuWorker[],
  payments: DatakuWorkerPayment[],
  projectWeeks: DatakuProjectWeek[] = []
): Worker[] {
  const masterMap = new Map<string, DatakuWorker>();
  masterWorkers.forEach(mw => masterMap.set(mw.id, mw));

  const weekMap = new Map<string, DatakuProjectWeek>();
  projectWeeks.forEach(pw => weekMap.set(pw.id, pw));

  return weekWorkers.map(ww => {
    const mw = masterMap.get(ww.worker_id);
    const workerName = mw ? mw.name : 'Tukang';
    const workerPosition = ww.job_type || mw?.job_type || 'Tukang';
    const dailyRate = Number(ww.daily_rate) || (mw ? Number(mw.daily_rate) : 0);
    const workDays = Number(ww.work_days) || 0;
    const totalWages = Number(ww.total_wage) || workDays * dailyRate;

    const matchingPayments = payments.filter(
      p => p.week_worker_id === ww.id || (p.worker_id === ww.worker_id && p.project_id === ww.project_id)
    );
    const totalPaid = matchingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

    let status: 'BELUM_DIBAYAR' | 'SEBAGIAN' | 'LUNAS' = mapPaymentStatusFromDB(ww.payment_status);
    if (totalPaid >= totalWages && totalWages > 0) status = 'LUNAS';
    else if (totalPaid > 0) status = 'SEBAGIAN';

    const latestPayment = matchingPayments[0];
    let weekNumber: number | undefined;
    let weekStartDate: string | undefined;
    let weekEndDate: string | undefined;

    if (ww.week_id && weekMap.has(ww.week_id)) {
      const pw = weekMap.get(ww.week_id)!;
      weekNumber = pw.week_number;
      weekStartDate = pw.week_start || undefined;
      weekEndDate = pw.week_end || undefined;
    } else if (ww.notes) {
      const match = ww.notes.match(/Minggu\s*(\d+)/i);
      if (match && match[1]) weekNumber = parseInt(match[1], 10);
    }

    return {
      id: ww.id,
      projectId: ww.project_id,
      name: workerName,
      position: workerPosition,
      daysWorked: workDays,
      dailyRate,
      totalWages,
      status,
      paymentDate: latestPayment?.payment_at || latestPayment?.payment_date,
      paymentMethod: latestPayment?.payment_method || 'Kas Tunai',
      notes: ww.notes || undefined,
      weekNumber: weekNumber || 1,
      weekStartDate,
      weekEndDate,
      masterWorkerId: ww.worker_id
    };
  });
}

export function mapToMasterWorker(dw: DatakuWorker): MasterWorker {
  return {
    id: dw.id,
    name: dw.name,
    position: dw.job_type,
    dailyRate: Number(dw.daily_rate) || 0,
    phone: dw.phone || undefined,
    specialty: dw.job_type
  };
}
