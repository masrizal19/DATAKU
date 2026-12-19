/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS, ApiError } from '../lib/apiClient';
import { ApiProject } from '../types/api';
import { Project } from '../types';

export interface CreateProjectPayload {
  name: string;
  owner_name: string;
  location: string;
  start_date: string;
  end_date?: string;
  target_date?: string;
  budget: number | string;
  description?: string;
  status?: string;
}

export interface UpdateProjectPayload {
  name?: string;
  owner_name?: string;
  location?: string;
  start_date?: string;
  end_date?: string;
  target_date?: string;
  budget?: number | string;
  description?: string;
  status?: string;
}

function normalizeDateYmd(raw?: string | null): string {
  if (!raw) return '';
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().substring(0, 10);
  }
  return '';
}

function normalizeBudgetNumber(raw: number | string | undefined | null): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  const cleaned = String(raw ?? '').replace(/[^0-9.-]/g, '').replace(/\./g, (m, offset, str) => {
    // Jika hanya satu titik dan diakhiri <=2 digit, anggap desimal; selain itu pemisah ribuan
    const parts = str.split('.');
    return parts.length === 2 && parts[1].length <= 2 ? '.' : '';
  });
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
}

function extractProjectId(res: any): string {
  const candidates = [
    res?.db_id,
    res?.id,
    res?.project?.db_id,
    res?.project?.id,
    res?.data?.db_id,
    res?.data?.id,
    res?.data?.project?.db_id,
    res?.data?.project?.id
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

export function mapApiProjectToProject(sp: ApiProject & { end_date?: string; db_id?: string | number }, activeProjectId: string | null): Project {
  const id = String(sp.db_id || sp.id || '');
  return {
    id,
    name: sp.name || '',
    owner: sp.owner_name || '',
    location: sp.location || '',
    startDate: normalizeDateYmd(sp.start_date) || sp.start_date || '',
    targetDate: normalizeDateYmd(sp.end_date || sp.target_date) || sp.end_date || sp.target_date || '',
    budget: Number(sp.budget) || 0,
    notes: sp.description || '',
    isArchived: sp.status === 'archived',
    isActive: id === activeProjectId,
    createdBy: sp.created_by,
    createdAt: sp.created_at,
    updatedAt: sp.updated_at
  };
}

export const projectService = {
  async getProjects(mandorId?: string): Promise<ApiProject[]> {
    const res = await apiClient.get<any>(API_ENDPOINTS.PROJECTS, {
      mandor_id: mandorId || undefined
    });
    return apiClient.extractArray<ApiProject>(res, 'projects');
  },

  async getProjectById(id: string): Promise<ApiProject | null> {
    const res = await apiClient.get<any>(API_ENDPOINTS.PROJECTS, { id });
    return apiClient.extractItem<ApiProject>(res, 'project');
  },

  async createProject(payload: CreateProjectPayload): Promise<ApiProject> {
    const startDate = normalizeDateYmd(payload.start_date) || new Date().toISOString().substring(0, 10);
    const endDate =
      normalizeDateYmd(payload.end_date || payload.target_date) ||
      new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().substring(0, 10);

    const body = {
      name: payload.name.trim(),
      owner_name: payload.owner_name.trim(),
      location: payload.location.trim(),
      start_date: startDate,
      end_date: endDate,
      budget: normalizeBudgetNumber(payload.budget),
      description: (payload.description || '').trim(),
      status: 'active'
    };

    const res = await apiClient.post<any>(API_ENDPOINTS.PROJECTS, body);
    const serverId = extractProjectId(res);
    const created = apiClient.extractItem<ApiProject & { end_date?: string; db_id?: string | number }>(res, 'project');

    if (!serverId) {
      throw new ApiError(
        res?.message || 'Server tidak mengembalikan ID proyek yang baru dibuat.',
        500,
        'MISSING_PROJECT_ID',
        res
      );
    }

    return {
      ...(created || {}),
      id: serverId,
      name: created?.name || body.name,
      owner_name: created?.owner_name || body.owner_name,
      location: created?.location || body.location,
      start_date: normalizeDateYmd(created?.start_date) || body.start_date,
      target_date: normalizeDateYmd(created?.end_date || created?.target_date) || body.end_date,
      budget: Number(created?.budget ?? body.budget) || 0,
      description: created?.description ?? body.description,
      status: (created?.status as 'active' | 'completed' | 'archived') || 'active'
    };
  },

  /**
   * Edit proyek via POST /projects.php?id=<id>&_method=PUT
   * TANPA header X-HTTP-Method-Override untuk mencegah CORS preflight gagal di cPanel.
   */
  async updateProject(id: string, updates: UpdateProjectPayload): Promise<ApiProject> {
    const body: Record<string, any> = { id };
    if (updates.name !== undefined) body.name = updates.name.trim();
    if (updates.owner_name !== undefined) body.owner_name = updates.owner_name.trim();
    if (updates.location !== undefined) body.location = updates.location.trim();
    if (updates.start_date !== undefined) body.start_date = normalizeDateYmd(updates.start_date);
    if (updates.end_date !== undefined || updates.target_date !== undefined) {
      body.end_date = normalizeDateYmd(updates.end_date || updates.target_date);
    }
    if (updates.budget !== undefined) body.budget = normalizeBudgetNumber(updates.budget);
    if (updates.description !== undefined) body.description = updates.description.trim();
    if (updates.status !== undefined) body.status = updates.status;

    const res = await apiClient.put<any>(API_ENDPOINTS.PROJECTS, body, { id }, {
      skipMethodOverrideHeader: true
    });
    return apiClient.extractItem<ApiProject>(res, 'project') || (body as ApiProject);
  },

  async setProjectStatus(id: string, status: 'active' | 'archived'): Promise<ApiProject> {
    return this.updateProject(id, { status });
  },

  /**
   * Hapus proyek via POST /delete.php dengan { entity: 'projects', id, hard }
   */
  async deleteProject(id: string, hard = true): Promise<void> {
    await apiClient.deleteEntity('projects', id, hard);
  }
};
