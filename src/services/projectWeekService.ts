/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { getProjectWeeks as calcProjectWeeks } from '../utils/datetime';

export interface DatakuProjectWeek {
  id: string;
  project_id: string;
  week_number: number;
  week_start?: string | null;
  week_end?: string | null;
  status?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export function normalizeWeekNumber(num: number | undefined | null): number {
  const n = Math.floor(Number(num) || 1);
  if (n < 1) return 1;
  if (n > 4) return ((n - 1) % 4) + 1;
  return n;
}

export const projectWeekService = {
  async getProjectWeeks(projectId?: string): Promise<DatakuProjectWeek[]> {
    try {
      const res = await apiClient.get<any>(API_ENDPOINTS.WEEKS, {
        project_id: projectId || undefined
      });
      return apiClient
        .extractArray<DatakuProjectWeek>(res, 'weeks')
        .map(w => ({
          ...w,
          week_number: Number(w.week_number) || 1
        }))
        .sort((a, b) => a.week_number - b.week_number);
    } catch (err) {
      console.warn('[DATAKU] Gagal mengambil /weeks.php:', err);
      return [];
    }
  },

  async ensureProjectWeeks(projectId: string, projectStartDate?: string): Promise<DatakuProjectWeek[]> {
    if (!projectId) return [];
    const existing = await this.getProjectWeeks(projectId);
    if (existing.length > 0) return existing;

    const calculatedWeeks = calcProjectWeeks(
      projectStartDate || new Date().toISOString().substring(0, 10),
      1
    );

    const weekData = {
      project_id: String(projectId),
      week_number: 1,
      week_start: calculatedWeeks[0].startDate,
      week_end: calculatedWeeks[0].endDate,
      status: 'active',
      notes: 'Minggu 1'
    };

    try {
      await apiClient.post(API_ENDPOINTS.WEEKS, weekData);
      const refreshed = await this.getProjectWeeks(projectId);
      if (refreshed.length > 0) return refreshed;
    } catch (err) {
      console.warn('[DATAKU] Gagal membuat Minggu 1 via /weeks.php:', err);
    }

    return [{ id: `WK-${projectId}-1`, ...weekData }];
  },

  async addNextProjectWeek(projectId: string, projectStartDate?: string): Promise<DatakuProjectWeek[]> {
    if (!projectId) return [];
    const existing = await this.getProjectWeeks(projectId);
    if (existing.length === 0) {
      return this.ensureProjectWeeks(projectId, projectStartDate);
    }

    const maxWeek = Math.max(...existing.map(w => Number(w.week_number) || 0));
    const nextWeekNumber = maxWeek >= 4 ? maxWeek + 1 : maxWeek + 1;
    const calculatedWeeks = calcProjectWeeks(
      projectStartDate || new Date().toISOString().substring(0, 10),
      nextWeekNumber
    );
    const targetWeek = calculatedWeeks.find(w => w.weekNumber === nextWeekNumber);
    if (!targetWeek) {
      throw new Error(`Gagal menghitung tanggal untuk Minggu ${nextWeekNumber}`);
    }

    await apiClient.post(API_ENDPOINTS.WEEKS, {
      project_id: String(projectId),
      week_number: normalizeWeekNumber(nextWeekNumber),
      week_start: targetWeek.startDate,
      week_end: targetWeek.endDate,
      status: 'active',
      notes: `Minggu ${nextWeekNumber}`
    });

    return this.getProjectWeeks(projectId);
  },

  async updateProjectWeek(
    id: string,
    updates: { week_start?: string; week_end?: string; notes?: string }
  ): Promise<DatakuProjectWeek | null> {
    if (!id) return null;
    const res = await apiClient.post<any>(API_ENDPOINTS.WEEKS, {
      id,
      ...updates,
      updated_at: new Date().toISOString()
    });
    return apiClient.extractItem<DatakuProjectWeek>(res, 'week');
  },

  async deleteProjectWeek(id: string): Promise<void> {
    if (!id) return;
    await apiClient.delete(API_ENDPOINTS.WEEKS, { id }, { id });
  }
};
