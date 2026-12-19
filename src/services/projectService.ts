/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { ApiProject } from '../types/api';
import { Project } from '../types';

export interface CreateProjectPayload {
  name: string;
  owner_name: string;
  location: string;
  start_date: string;
  target_date: string;
  budget: number;
  description: string;
  status?: string;
  created_by?: string;
}

export interface UpdateProjectPayload {
  name?: string;
  owner_name?: string;
  location?: string;
  start_date?: string;
  target_date?: string;
  budget?: number;
  description?: string;
  status?: string;
}

export function mapApiProjectToProject(sp: ApiProject, activeProjectId: string | null): Project {
  return {
    id: String(sp.id),
    name: sp.name || '',
    owner: sp.owner_name || '',
    location: sp.location || '',
    startDate: sp.start_date || '',
    targetDate: sp.target_date || '',
    budget: Number(sp.budget) || 0,
    notes: sp.description || '',
    isArchived: sp.status === 'archived',
    isActive: String(sp.id) === activeProjectId,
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
    const body: Record<string, any> = {
      name: payload.name.trim(),
      owner_name: payload.owner_name.trim(),
      location: payload.location.trim(),
      start_date: payload.start_date,
      target_date: payload.target_date,
      budget: Number(payload.budget) || 0,
      description: (payload.description || '').trim(),
      status: payload.status || 'active',
      created_by: payload.created_by || undefined
    };

    const res = await apiClient.post<any>(API_ENDPOINTS.PROJECTS, body);
    const created = apiClient.extractItem<ApiProject>(res, 'project');
    if (created && created.id) {
      return created;
    }
    return {
      id: created?.id || `PRJ-${Date.now()}`,
      name: body.name,
      owner_name: body.owner_name,
      location: body.location,
      start_date: body.start_date,
      target_date: body.target_date,
      budget: body.budget,
      description: body.description,
      status: (body.status as 'active' | 'completed' | 'archived') || 'active',
      created_by: body.created_by
    };
  },

  async updateProject(id: string, updates: UpdateProjectPayload): Promise<ApiProject> {
    const body: Record<string, any> = {
      id,
      ...updates,
      updated_at: new Date().toISOString()
    };
    const res = await apiClient.put<any>(API_ENDPOINTS.PROJECTS, body, { id });
    return apiClient.extractItem<ApiProject>(res, 'project') || (body as ApiProject);
  },

  async setProjectStatus(id: string, status: 'active' | 'archived'): Promise<ApiProject> {
    return this.updateProject(id, { status });
  },

  async deleteProject(id: string): Promise<void> {
    await apiClient.delete<any>(API_ENDPOINTS.PROJECTS, { id }, { id });
  }
};
