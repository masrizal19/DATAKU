import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { SupabaseProject } from '../types/supabase';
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
  wallet_id?: string | null;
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
  wallet_id?: string | null;
}

export function mapSupabaseProjectToProject(sp: SupabaseProject, activeProjectId: string | null): Project {
  const rawBudget = Number(sp.budget);
  const rawInitial = Number(sp.initial_budget);
  const resolvedBudget =
    !isNaN(rawBudget) && rawBudget > 0
      ? rawBudget
      : !isNaN(rawInitial) && rawInitial > 0
        ? rawInitial
        : Math.max(0, rawBudget || 0);

  return {
    id: sp.id,
    name: sp.name || '',
    owner: sp.owner_name || '',
    location: sp.location || '',
    startDate: sp.start_date || '',
    targetDate: sp.target_date || '',
    budget: resolvedBudget,
    notes: sp.description || '',
    isArchived: sp.status === 'archived',
    isActive: sp.id === activeProjectId,
    walletId: sp.wallet_id ?? null,
    createdBy: sp.created_by,
    createdAt: sp.created_at,
    updatedAt: sp.updated_at
  };
}

const isUUID = (str?: string): boolean => {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
};

const isMissingProjectsTableError = (error: any): boolean => {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    /could not find the table ['"]?public\.projects['"]?/i.test(msg)
  );
};

let projectsTableMissing = false;
let hasWarnedMissingProjectsTable = false;

const MISSING_PROJECTS_TABLE_MSG =
  "Tabel 'public.projects' belum tersedia di schema cache Supabase. Jalankan supabase-schema.sql lalu NOTIFY pgrst, 'reload schema'; di Supabase SQL Editor.";

export const projectService = {
  isProjectsTableMissing(): boolean {
    return projectsTableMissing;
  },

  async getProjects(mandorId?: string): Promise<SupabaseProject[]> {
    if (!isSupabaseConfigured) {
      console.warn('Supabase belum terkonfigurasi. Memeriksa kredensial...');
      return [];
    }
    let query = supabase.from('projects').select('*');
    if (mandorId && isUUID(mandorId)) {
      query = query.or(`created_by.eq.${mandorId},created_by.is.null`);
    }
    const { data, error } = await query.order('created_at', { ascending: false });

    if (error) {
      if (isMissingProjectsTableError(error)) {
        projectsTableMissing = true;
        if (!hasWarnedMissingProjectsTable) {
          hasWarnedMissingProjectsTable = true;
          console.warn(`[DATAKU] ${MISSING_PROJECTS_TABLE_MSG}`);
        }
        return [];
      }
      console.error('Gagal mengambil data proyek dari Supabase:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }
    projectsTableMissing = false;
    hasWarnedMissingProjectsTable = false;
    return data || [];
  },

  async getProjectById(id: string): Promise<SupabaseProject | null> {
    if (!isSupabaseConfigured) return null;
    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116' || isMissingProjectsTableError(error)) {
        return null;
      }
      console.error('Gagal mengambil detail proyek:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }
    return data;
  },

  async createProject(payload: CreateProjectPayload): Promise<SupabaseProject> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const insertData: Record<string, any> = {
      name: payload.name.trim(),
      owner_name: payload.owner_name.trim(),
      location: payload.location.trim(),
      start_date: payload.start_date,
      target_date: payload.target_date,
      budget: Number(payload.budget) || 0,
      description: (payload.description || '').trim(),
      status: payload.status || 'active'
    };

    // Validasi created_by agar hanya menyertakan format UUID valid
    if (payload.created_by && isUUID(payload.created_by)) {
      insertData.created_by = payload.created_by.trim();
    }
    if (payload.wallet_id && isUUID(payload.wallet_id)) {
      insertData.wallet_id = payload.wallet_id.trim();
    }

    const { data, error } = await supabase
      .from('projects')
      .insert(insertData)
      .select()
      .single();

    if (error) {
      if (isMissingProjectsTableError(error)) {
        projectsTableMissing = true;
        throw new Error(MISSING_PROJECTS_TABLE_MSG);
      }
      if ((error.code === '42703' || error.message?.includes('wallet_id')) && 'wallet_id' in insertData) {
        const { wallet_id, ...fallbackData } = insertData;
        const { data: fbData, error: fbError } = await supabase
          .from('projects')
          .insert(fallbackData)
          .select()
          .single();
        if (fbError) throw fbError;
        return fbData;
      }
      console.error('Gagal menambahkan proyek ke public.projects:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }
    projectsTableMissing = false;
    return data;
  },

  async updateProject(id: string, updates: UpdateProjectPayload): Promise<SupabaseProject> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const updateData: Record<string, any> = {
      ...updates,
      updated_at: new Date().toISOString()
    };
    if (updates.budget !== undefined) {
      updateData.budget = Math.max(0, Number(updates.budget) || 0);
    }

    const { data, error } = await supabase
      .from('projects')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (isMissingProjectsTableError(error)) {
        projectsTableMissing = true;
        throw new Error(MISSING_PROJECTS_TABLE_MSG);
      }
      if ((error.code === '42703' || error.message?.includes('wallet_id')) && 'wallet_id' in updateData) {
        const { wallet_id, ...fallbackData } = updateData;
        const { data: fbData, error: fbError } = await supabase
          .from('projects')
          .update(fallbackData)
          .eq('id', id)
          .select()
          .single();
        if (fbError) throw fbError;
        return fbData;
      }
      console.error('Gagal memperbarui proyek di public.projects:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }
    return data;
  },

  async setProjectStatus(id: string, status: 'active' | 'archived'): Promise<SupabaseProject> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const { data, error } = await supabase
      .from('projects')
      .update({
        status,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Gagal mengubah status proyek di public.projects:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }
    return data;
  },

  async deleteProject(id: string): Promise<void> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const { error } = await supabase
      .from('projects')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Gagal menghapus proyek dari public.projects:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }
  }
};

