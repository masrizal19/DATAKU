/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { ApiDailyReport } from '../types/api';
import { DailyReport } from '../types';

export const reportService = {
  async getDailyReports(projectId?: string): Promise<ApiDailyReport[]> {
    const res = await apiClient.get<any>(API_ENDPOINTS.SETTING, {
      scope: 'daily_reports',
      project_id: projectId || undefined
    });
    return apiClient.extractArray<ApiDailyReport>(res, 'documents');
  },

  async createDailyReport(report: {
    project_id: string;
    report_date?: string;
    weather?: string;
    worker_count?: number;
    work_description?: string;
    materials_used?: string;
    obstacles?: string;
    notes?: string;
    created_by?: string;
  }): Promise<ApiDailyReport> {
    const fullDate = report.report_date || new Date().toISOString();
    const reportTime = fullDate.includes('T') ? fullDate.split('T')[1].substring(0, 8) : '07:00:00';
    const meta = {
      record_kind: 'daily_report',
      weather: report.weather || 'Cerah',
      worker_count: Number(report.worker_count) || 0,
      work_description: report.work_description || '',
      materials_used: report.materials_used || '',
      obstacles: report.obstacles || '',
      notes: report.notes || '',
      report_time: reportTime,
      report_at: fullDate
    };
    const payload = {
      project_id: report.project_id.trim(),
      report_date: fullDate.substring(0, 10),
      report_time: reportTime,
      report_at: fullDate,
      weather: meta.weather,
      worker_count: meta.worker_count,
      work_description: meta.work_description,
      materials_used: meta.materials_used,
      obstacles: meta.obstacles,
      notes: meta.notes,
      created_by: report.created_by || undefined,
      meta_json: JSON.stringify(meta)
    };

    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'documents',
      action: 'create',
      data: payload
    });
    return (
      apiClient.extractItem<ApiDailyReport>(res, 'document') ||
      ({ id: `REP-${Date.now()}`, ...payload } as ApiDailyReport)
    );
  },

  async deleteDailyReport(id: string): Promise<void> {
    await apiClient.post(API_ENDPOINTS.SAVE, {
      entity: 'documents',
      action: 'delete',
      id
    });
  }
};

export function mapApiDailyReportToApp(sdr: ApiDailyReport): DailyReport {
  return {
    id: sdr.id,
    projectId: sdr.project_id,
    date:
      sdr.report_at ||
      (sdr.report_date && sdr.report_time ? `${sdr.report_date}T${sdr.report_time}+07:00` : sdr.report_date) ||
      sdr.created_at ||
      new Date().toISOString(),
    weather: sdr.weather || 'Cerah',
    workerCount: Number(sdr.worker_count) || 0,
    todayWork: sdr.work_description || '',
    materialsIn: '',
    materialsUsed: sdr.materials_used || '',
    challenges: sdr.obstacles || '',
    notes: sdr.notes || '',
    photos: []
  };
}
