import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { SupabaseProject, SupabaseProjectWallet, SupabaseWallet } from '../types/supabase';
import { Project } from '../types';

export interface CreateProjectPayload {
  name: string;
  owner_name: string;
  location: string;
  start_date: string;
  target_date: string;
  budget: number;
  budget_amount?: number;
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
  budget_amount?: number;
  description?: string;
  status?: string;
  wallet_id?: string | null;
  user_id?: string | null;
}

const isUUID = (str?: string | null): boolean => {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
};

const isMissingRelationOrColumnError = (error: any): boolean => {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return (
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    code === '42P01' ||
    code === '42703' ||
    /could not find/i.test(msg) ||
    /does not exist/i.test(msg)
  );
};

function getMissingColumnName(error: any): string | null {
  if (!error) return null;
  const msg = String(error.message || '');
  const pgCacheMatch = msg.match(/Could not find the '([^']+)' column/i);
  if (pgCacheMatch && pgCacheMatch[1]) return pgCacheMatch[1];
  const pgQuotedMatch = msg.match(/column "([^"]+)"(?: of relation "[^"]+")? does not exist/i);
  if (pgQuotedMatch && pgQuotedMatch[1]) return pgQuotedMatch[1];
  const pgDotMatch = msg.match(/column [a-zA-Z0-9_]+\.([a-zA-Z0-9_]+) does not exist/i);
  if (pgDotMatch && pgDotMatch[1]) return pgDotMatch[1];
  return null;
}

export function mapSupabaseProjectToProject(
  sp: SupabaseProject,
  activeProjectId: string | null,
  projectWallet?: SupabaseProjectWallet | null
): Project {
  const pwBudgetAmount = Number(projectWallet?.budget_amount);
  const pwBudget = Number(projectWallet?.budget);
  const spBudgetAmount = Number(sp.budget_amount);
  const rawBudget = Number(sp.budget);
  const rawInitial = Number(sp.initial_budget);

  const candidates = [pwBudgetAmount, pwBudget, spBudgetAmount, rawBudget, rawInitial];
  let resolvedBudget = 0;
  for (const val of candidates) {
    if (!isNaN(val) && val > 0) {
      resolvedBudget = val;
      break;
    }
  }

  const resolvedWalletId =
    projectWallet?.wallet_id && isUUID(projectWallet.wallet_id)
      ? projectWallet.wallet_id.trim()
      : sp.wallet_id && isUUID(sp.wallet_id)
        ? sp.wallet_id.trim()
        : null;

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
    walletId: resolvedWalletId,
    createdBy: sp.created_by,
    createdAt: sp.created_at,
    updatedAt: sp.updated_at
  };
}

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

const OPTIONAL_PROJECT_COLUMNS = new Set(['wallet_id', 'budget_amount', 'created_by']);
const OPTIONAL_PW_COLUMNS = new Set(['budget_amount', 'budget', 'user_id', 'created_by', 'updated_at']);

export const projectService = {
  isProjectsTableMissing(): boolean {
    return projectsTableMissing;
  },

  async getProjectWallets(projectIds?: string[]): Promise<SupabaseProjectWallet[]> {
    if (!isSupabaseConfigured) return [];
    try {
      let query = supabase.from('dataku_project_wallets').select('*');
      const validIds = (projectIds || []).filter(id => isUUID(id)).map(id => id.trim());
      if (validIds.length > 0) {
        query = query.in('project_id', validIds);
      }
      const { data, error } = await query;
      if (error) {
        if (isMissingRelationOrColumnError(error)) {
          return [];
        }
        console.warn('Gagal mengambil dataku_project_wallets:', error.message);
        return [];
      }
      return (data as SupabaseProjectWallet[]) || [];
    } catch {
      return [];
    }
  },

  async getProjectWallet(projectId: string): Promise<SupabaseProjectWallet | null> {
    if (!isSupabaseConfigured || !isUUID(projectId)) return null;
    try {
      const { data, error } = await supabase
        .from('dataku_project_wallets')
        .select('*')
        .eq('project_id', projectId.trim())
        .limit(1)
        .maybeSingle();

      if (error) {
        return null;
      }
      return (data as SupabaseProjectWallet) || null;
    } catch {
      return null;
    }
  },

  async createWalletForProject(params: {
    project_id: string;
    name: string;
    user_id?: string | null;
    initial_balance?: number;
  }): Promise<SupabaseWallet | null> {
    if (!isSupabaseConfigured || !isUUID(params.project_id)) return null;
    const insertData: Record<string, any> = {
      project_id: params.project_id.trim(),
      name: params.name.trim() || 'Kas Proyek',
      balance: 0,
      initial_balance: Math.max(0, Number(params.initial_balance) || 0)
    };
    if (params.user_id && isUUID(params.user_id)) {
      insertData.user_id = params.user_id.trim();
      insertData.created_by = params.user_id.trim();
    }

    const attemptData: Record<string, any> = { ...insertData };
    for (let attempt = 0; attempt < 6; attempt++) {
      const { data, error } = await supabase
        .from('wallets')
        .insert(attemptData)
        .select()
        .single();

      if (!error) return data as SupabaseWallet;
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return null;
      }
      const missingCol = getMissingColumnName(error);
      if (missingCol && missingCol in attemptData && missingCol !== 'name') {
        delete attemptData[missingCol];
        continue;
      }
      console.warn('Tidak dapat membuat wallet baru di public.wallets:', error.message);
      return null;
    }
    return null;
  },

  async upsertProjectWalletConfig(params: {
    project_id: string;
    wallet_id: string | null;
    budget_amount: number;
    user_id?: string | null;
  }): Promise<{ project: SupabaseProject | null; projectWallet: SupabaseProjectWallet | null }> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }
    if (!isUUID(params.project_id)) {
      throw new Error('Project ID tidak valid.');
    }

    const cleanProjectId = params.project_id.trim();
    const cleanWalletId = params.wallet_id && isUUID(params.wallet_id) ? params.wallet_id.trim() : null;
    const safeBudget = Math.max(0, Number(params.budget_amount) || 0);
    const cleanUserId = params.user_id && isUUID(params.user_id) ? params.user_id.trim() : undefined;

    // 1. Update public.projects (wallet_id, budget, budget_amount)
    const projectUpdateData: Record<string, any> = {
      budget: safeBudget,
      budget_amount: safeBudget,
      wallet_id: cleanWalletId,
      updated_at: new Date().toISOString()
    };

    let updatedProject: SupabaseProject | null = null;
    const projAttempt = { ...projectUpdateData };
    for (let i = 0; i < 4; i++) {
      const { data, error } = await supabase
        .from('projects')
        .update(projAttempt)
        .eq('id', cleanProjectId)
        .select()
        .single();

      if (!error) {
        updatedProject = data as SupabaseProject;
        break;
      }
      if (isMissingProjectsTableError(error)) {
        projectsTableMissing = true;
        throw new Error(MISSING_PROJECTS_TABLE_MSG);
      }
      const missingCol = getMissingColumnName(error);
      if (missingCol && OPTIONAL_PROJECT_COLUMNS.has(missingCol) && missingCol in projAttempt) {
        delete projAttempt[missingCol];
        continue;
      }
      throw error;
    }

    // 2. Sync explicit wallet_id + budget_amount ke public.dataku_project_wallets (jika tabel ada)
    let syncedProjectWallet: SupabaseProjectWallet | null = null;
    try {
      const existingPW = await this.getProjectWallet(cleanProjectId);
      const pwPayload: Record<string, any> = {
        project_id: cleanProjectId,
        wallet_id: cleanWalletId,
        budget_amount: safeBudget,
        budget: safeBudget,
        updated_at: new Date().toISOString()
      };
      if (cleanUserId) {
        pwPayload.user_id = cleanUserId;
        pwPayload.created_by = cleanUserId;
      }

      const attemptPW = { ...pwPayload };
      for (let i = 0; i < 6; i++) {
        const query = existingPW
          ? supabase
              .from('dataku_project_wallets')
              .update(attemptPW)
              .eq('project_id', cleanProjectId)
              .select()
              .maybeSingle()
          : supabase
              .from('dataku_project_wallets')
              .insert(attemptPW)
              .select()
              .maybeSingle();

        const { data, error } = await query;
        if (!error) {
          syncedProjectWallet = (data as SupabaseProjectWallet) || null;
          break;
        }
        if (error.code === '42P01' || error.code === 'PGRST205') {
          break;
        }
        const missingCol = getMissingColumnName(error);
        if (missingCol && OPTIONAL_PW_COLUMNS.has(missingCol) && missingCol in attemptPW) {
          delete attemptPW[missingCol];
          continue;
        }
        console.warn('Gagal menyinkronkan dataku_project_wallets:', error.message);
        break;
      }
    } catch (pwErr: any) {
      console.warn('dataku_project_wallets sync notice:', pwErr?.message || pwErr);
    }

    return { project: updatedProject, projectWallet: syncedProjectWallet };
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

    const projectsList = (data || []) as SupabaseProject[];
    if (projectsList.length > 0) {
      const projectWallets = await this.getProjectWallets(projectsList.map(p => p.id));
      if (projectWallets.length > 0) {
        const pwMap = new Map<string, SupabaseProjectWallet>();
        for (const pw of projectWallets) {
          if (pw.project_id) pwMap.set(pw.project_id, pw);
        }
        return projectsList.map(proj => {
          const pw = pwMap.get(proj.id);
          if (!pw) return proj;
          const pwBudget = Number(pw.budget_amount ?? pw.budget);
          const mergedBudget =
            !isNaN(pwBudget) && pwBudget > 0
              ? pwBudget
              : Number(proj.budget_amount ?? proj.budget ?? 0);
          return {
            ...proj,
            wallet_id: pw.wallet_id && isUUID(pw.wallet_id) ? pw.wallet_id.trim() : proj.wallet_id ?? null,
            budget: mergedBudget,
            budget_amount: mergedBudget
          };
        });
      }
    }

    return projectsList;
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

    const safeBudget = Math.max(0, Number(payload.budget_amount ?? payload.budget) || 0);
    const insertData: Record<string, any> = {
      name: payload.name.trim(),
      owner_name: payload.owner_name.trim(),
      location: payload.location.trim(),
      start_date: payload.start_date,
      target_date: payload.target_date,
      budget: safeBudget,
      budget_amount: safeBudget,
      description: (payload.description || '').trim(),
      status: payload.status || 'active'
    };

    if (payload.created_by && isUUID(payload.created_by)) {
      insertData.created_by = payload.created_by.trim();
    }
    if (payload.wallet_id && isUUID(payload.wallet_id)) {
      insertData.wallet_id = payload.wallet_id.trim();
    }

    let createdProject: SupabaseProject | null = null;
    const attemptData: Record<string, any> = { ...insertData };
    for (let i = 0; i < 5; i++) {
      const { data, error } = await supabase
        .from('projects')
        .insert(attemptData)
        .select()
        .single();

      if (!error) {
        createdProject = data as SupabaseProject;
        break;
      }
      if (isMissingProjectsTableError(error)) {
        projectsTableMissing = true;
        throw new Error(MISSING_PROJECTS_TABLE_MSG);
      }
      const missingCol = getMissingColumnName(error);
      if (missingCol && OPTIONAL_PROJECT_COLUMNS.has(missingCol) && missingCol in attemptData) {
        delete attemptData[missingCol];
        continue;
      }
      console.error('Gagal menambahkan proyek ke public.projects:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }

    if (!createdProject) {
      throw new Error('Gagal membuat proyek di database.');
    }

    projectsTableMissing = false;

    // Pastikan proyek baru memiliki wallet_id & budget_amount eksplisit di public.wallets + dataku_project_wallets
    let resolvedWalletId =
      payload.wallet_id && isUUID(payload.wallet_id)
        ? payload.wallet_id.trim()
        : createdProject.wallet_id && isUUID(createdProject.wallet_id)
          ? createdProject.wallet_id.trim()
          : null;

    if (!resolvedWalletId) {
      const createdWallet = await this.createWalletForProject({
        project_id: createdProject.id,
        name: `Kas ${createdProject.name}`,
        user_id: payload.created_by,
        initial_balance: 0
      });
      if (createdWallet?.id && isUUID(createdWallet.id)) {
        resolvedWalletId = createdWallet.id.trim();
      }
    }

    const synced = await this.upsertProjectWalletConfig({
      project_id: createdProject.id,
      wallet_id: resolvedWalletId,
      budget_amount: safeBudget,
      user_id: payload.created_by
    });

    return {
      ...(synced.project || createdProject),
      wallet_id: resolvedWalletId,
      budget: safeBudget,
      budget_amount: safeBudget
    };
  },

  async updateProject(id: string, updates: UpdateProjectPayload): Promise<SupabaseProject> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const updateData: Record<string, any> = {
      ...updates,
      updated_at: new Date().toISOString()
    };
    delete updateData.user_id;

    if (updates.budget !== undefined || updates.budget_amount !== undefined) {
      const safeBudget = Math.max(0, Number(updates.budget_amount ?? updates.budget) || 0);
      updateData.budget = safeBudget;
      updateData.budget_amount = safeBudget;
    }
    if (updates.wallet_id !== undefined) {
      updateData.wallet_id = updates.wallet_id && isUUID(updates.wallet_id) ? updates.wallet_id.trim() : null;
    }

    let updatedProject: SupabaseProject | null = null;
    const attemptData: Record<string, any> = { ...updateData };
    for (let i = 0; i < 5; i++) {
      const { data, error } = await supabase
        .from('projects')
        .update(attemptData)
        .eq('id', id)
        .select()
        .single();

      if (!error) {
        updatedProject = data as SupabaseProject;
        break;
      }
      if (isMissingProjectsTableError(error)) {
        projectsTableMissing = true;
        throw new Error(MISSING_PROJECTS_TABLE_MSG);
      }
      const missingCol = getMissingColumnName(error);
      if (missingCol && OPTIONAL_PROJECT_COLUMNS.has(missingCol) && missingCol in attemptData) {
        delete attemptData[missingCol];
        continue;
      }
      console.error('Gagal memperbarui proyek di public.projects:', {
        code: error.code,
        message: error.message
      });
      throw error;
    }

    if (!updatedProject) {
      throw new Error('Gagal memperbarui proyek di database.');
    }

    const targetWalletId =
      updates.wallet_id !== undefined
        ? (updates.wallet_id && isUUID(updates.wallet_id) ? updates.wallet_id.trim() : null)
        : updatedProject.wallet_id ?? null;
    const targetBudget = Math.max(
      0,
      Number(updates.budget_amount ?? updates.budget ?? updatedProject.budget_amount ?? updatedProject.budget) || 0
    );

    await this.upsertProjectWalletConfig({
      project_id: id,
      wallet_id: targetWalletId,
      budget_amount: targetBudget,
      user_id: updates.user_id
    });

    return {
      ...updatedProject,
      wallet_id: targetWalletId,
      budget: targetBudget,
      budget_amount: targetBudget
    };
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


