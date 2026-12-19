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
const OPTIONAL_PW_COLUMNS = new Set(['budget', 'created_by', 'updated_at', 'user_id']);

async function resolveFallbackUserId(explicitUserId?: string | null): Promise<string | undefined> {
  if (explicitUserId && isUUID(explicitUserId)) {
    return explicitUserId.trim();
  }
  const storedMandorId = typeof window !== 'undefined' ? localStorage.getItem('dataku_mandor_id') : null;
  if (storedMandorId && isUUID(storedMandorId)) {
    return storedMandorId.trim();
  }
  try {
    const { data } = await supabase.auth.getUser();
    if (data?.user?.id && isUUID(data.user.id)) {
      return data.user.id.trim();
    }
  } catch {
    // ignore if custom mandor auth without Supabase Auth session
  }
  return undefined;
}

function pickBestProjectWallet(rows: SupabaseProjectWallet[]): SupabaseProjectWallet | null {
  if (!rows || rows.length === 0) return null;
  return [...rows].sort((a, b) => {
    const aHasWallet = isUUID(a.wallet_id) ? 1 : 0;
    const bHasWallet = isUUID(b.wallet_id) ? 1 : 0;
    if (aHasWallet !== bHasWallet) return bHasWallet - aHasWallet;
    const aTime = new Date(a.updated_at || a.created_at || 0).getTime();
    const bTime = new Date(b.updated_at || b.created_at || 0).getTime();
    return bTime - aTime;
  })[0];
}

export const projectService = {
  isProjectsTableMissing(): boolean {
    return projectsTableMissing;
  },

  async syncAllLinkedProjectWallets(): Promise<void> {
    if (!isSupabaseConfigured) return;
    try {
      const { error } = await supabase.rpc('sync_all_linked_project_wallets');
      if (error) {
        const code = String(error.code || '');
        const msg = String(error.message || '');
        if (code === 'PGRST202' || code === '42883' || /could not find the function/i.test(msg)) {
          return;
        }
        console.warn('[projectService] RPC sync_all_linked_project_wallets notice:', error.message);
      }
    } catch (err: any) {
      console.warn('[projectService] sync_all_linked_project_wallets skipped:', err?.message || err);
    }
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
      const raw = (data as SupabaseProjectWallet[]) || [];
      const grouped = new Map<string, SupabaseProjectWallet[]>();
      for (const row of raw) {
        if (!row?.project_id) continue;
        const arr = grouped.get(row.project_id) || [];
        arr.push(row);
        grouped.set(row.project_id, arr);
      }
      const normalized: SupabaseProjectWallet[] = [];
      grouped.forEach((rows) => {
        const best = pickBestProjectWallet(rows);
        if (best) normalized.push(best);
      });
      return normalized;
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
        .eq('project_id', projectId.trim());

      if (error || !Array.isArray(data)) {
        return null;
      }
      return pickBestProjectWallet(data as SupabaseProjectWallet[]);
    } catch {
      return null;
    }
  },

  async createWalletForProject(params: {
    project_id: string;
    name: string;
    user_id?: string | null;
    initial_balance?: number;
  }): Promise<SupabaseWallet> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }
    if (!isUUID(params.project_id)) {
      throw new Error('Project ID tidak valid untuk membuat wallet.');
    }

    const effectiveUserId = await resolveFallbackUserId(params.user_id);
    const walletName = params.name.trim() || 'Kas Proyek';
    const initialBalance = Math.max(0, Number(params.initial_balance) || 0);

    const insertData: Record<string, any> = {
      name: walletName,
      balance: initialBalance
    };
    if (effectiveUserId) {
      insertData.user_id = effectiveUserId;
    }

    const optionalWalletCols = new Set(['user_id', 'balance', 'project_id']);
    const attemptData: Record<string, any> = { ...insertData };
    for (let attempt = 0; attempt < 6; attempt++) {
      const { data, error } = await supabase
        .from('wallets')
        .insert(attemptData)
        .select()
        .single();

      if (!error && data?.id) {
        return data as SupabaseWallet;
      }
      if (error) {
        const code = String(error.code || '');
        const msg = String(error.message || '');

        if (
          code === 'PGRST205' ||
          code === '42P01' ||
          /could not find the table ['"]?public\.wallets['"]?/i.test(msg)
        ) {
          throw new Error(
            "Tabel 'public.wallets' belum tersedia di schema cache Supabase (PGRST205). Pastikan tabel public.wallets sudah dibuat dan schema cache sudah di-reload."
          );
        }

        // Jika kolom project_id di public.wallets bersifat NOT NULL pada skema lama, sertakan project_id lalu ulangi
        if (code === '23502' && /"project_id"/i.test(msg) && !('project_id' in attemptData)) {
          attemptData.project_id = params.project_id.trim();
          continue;
        }

        // Jika kolom user_id di public.wallets bersifat NOT NULL namun user_id kosong
        if (code === '23502' && /"user_id"/i.test(msg) && !effectiveUserId) {
          throw new Error('User ID Mandor tidak valid untuk membuat wallet baru. Silakan login ulang.');
        }

        const missingCol = getMissingColumnName(error);
        if (missingCol && optionalWalletCols.has(missingCol) && missingCol in attemptData) {
          delete attemptData[missingCol];
          continue;
        }
        throw new Error(`Gagal membuat wallet baru: ${error.message}`);
      }
    }
    throw new Error('Gagal membuat wallet baru di database.');
  },

  async upsertProjectWalletConfig(params: {
    project_id: string;
    wallet_id: string | null;
    budget_amount: number;
    user_id?: string | null;
  }): Promise<{ project: SupabaseProject | null; projectWallet: SupabaseProjectWallet }> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }
    if (!isUUID(params.project_id)) {
      throw new Error('Project ID tidak valid.');
    }

    const cleanProjectId = params.project_id.trim();
    const cleanWalletId = params.wallet_id && isUUID(params.wallet_id) ? params.wallet_id.trim() : null;
    const safeBudget = Math.max(0, Number(params.budget_amount) || 0);
    const cleanUserId = await resolveFallbackUserId(params.user_id);

    // 1. Wajib UPSERT ke public.dataku_project_wallets (project_id, user_id, wallet_id, budget_amount)
    const pwPayload: Record<string, any> = {
      project_id: cleanProjectId,
      wallet_id: cleanWalletId,
      budget_amount: safeBudget,
      updated_at: new Date().toISOString()
    };
    if (cleanUserId) {
      pwPayload.user_id = cleanUserId;
    }

    let syncedProjectWallet: SupabaseProjectWallet | null = null;
    const attemptPW: Record<string, any> = { ...pwPayload };
    let conflictMode: 'project_id' | 'project_id,user_id' | 'manual' = 'project_id';

    for (let i = 0; i < 8; i++) {
      let data: any = null;
      let error: any = null;

      if (conflictMode === 'project_id') {
        const res = await supabase
          .from('dataku_project_wallets')
          .upsert(attemptPW, { onConflict: 'project_id' })
          .select()
          .single();
        data = res.data;
        error = res.error;
      } else if (conflictMode === 'project_id,user_id' && attemptPW.user_id) {
        const res = await supabase
          .from('dataku_project_wallets')
          .upsert(attemptPW, { onConflict: 'project_id,user_id' })
          .select()
          .single();
        data = res.data;
        error = res.error;
      } else {
        let lookup = supabase
          .from('dataku_project_wallets')
          .select('id')
          .eq('project_id', cleanProjectId);
        if (cleanUserId && 'user_id' in attemptPW) {
          lookup = lookup.eq('user_id', cleanUserId);
        }
        const { data: existingRows, error: lookupErr } = await lookup.limit(1);
        if (lookupErr) {
          error = lookupErr;
        } else if (existingRows && existingRows.length > 0) {
          const res = await supabase
            .from('dataku_project_wallets')
            .update(attemptPW)
            .eq('id', existingRows[0].id)
            .select()
            .single();
          data = res.data;
          error = res.error;
        } else {
          const res = await supabase
            .from('dataku_project_wallets')
            .insert(attemptPW)
            .select()
            .single();
          data = res.data;
          error = res.error;
        }
      }

      if (!error && data) {
        syncedProjectWallet = data as SupabaseProjectWallet;
        break;
      }

      if (error) {
        const code = String(error.code || '');
        const msg = String(error.message || '');

        if (
          code === 'PGRST205' ||
          code === '42P01' ||
          /could not find the table ['"]?public\.dataku_project_wallets['"]?/i.test(msg)
        ) {
          throw new Error(
            `PGRST205: Tabel 'public.dataku_project_wallets' belum tersedia di schema cache Supabase (${error.message}).`
          );
        }

        if (code === '42P10' || /no unique or exclusion constraint matching the ON CONFLICT/i.test(msg)) {
          if (conflictMode === 'project_id' && attemptPW.user_id) {
            conflictMode = 'project_id,user_id';
            continue;
          }
          if (conflictMode !== 'manual') {
            conflictMode = 'manual';
            continue;
          }
        }

        const missingCol = getMissingColumnName(error);
        if (missingCol && OPTIONAL_PW_COLUMNS.has(missingCol) && missingCol in attemptPW) {
          delete attemptPW[missingCol];
          continue;
        }

        throw new Error(`Gagal menyimpan dataku_project_wallets: ${error.message}`);
      }
    }

    if (!syncedProjectWallet) {
      throw new Error('Data dataku_project_wallets tidak mengembalikan hasil tersimpan.');
    }
    if (cleanWalletId && syncedProjectWallet.wallet_id !== cleanWalletId) {
      throw new Error('Wallet ID belum tersimpan ke dataku_project_wallets.');
    }

    // 2. Pastikan public.wallets ikut menunjuk ke project_id ini (jika kolom project_id ada)
    if (cleanWalletId) {
      try {
        await supabase
          .from('wallets')
          .update({ project_id: cleanProjectId, updated_at: new Date().toISOString() })
          .eq('id', cleanWalletId);
      } catch {
        // ignore jika kolom project_id / updated_at berbeda
      }
    }

    // 3. Sinkronkan juga kolom pada public.projects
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

    // 4. Jalankan sync_all_linked_project_wallets() di database setelah link wallet tersimpan
    await this.syncAllLinkedProjectWallets();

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
        const mergedWalletId =
          pw.wallet_id && isUUID(pw.wallet_id)
            ? pw.wallet_id.trim()
            : proj.wallet_id && isUUID(proj.wallet_id)
              ? proj.wallet_id.trim()
              : null;
        return {
          ...proj,
          wallet_id: mergedWalletId,
          budget: mergedBudget,
          budget_amount: mergedBudget
        };
      });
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
      resolvedWalletId = createdWallet.id.trim();
    }

    const synced = await this.upsertProjectWalletConfig({
      project_id: createdProject.id,
      wallet_id: resolvedWalletId,
      budget_amount: safeBudget,
      user_id: payload.created_by
    });

    return {
      ...(synced.project || createdProject),
      wallet_id: synced.projectWallet.wallet_id || resolvedWalletId,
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

    const existingPW = await this.getProjectWallet(id);
    const targetWalletId =
      updates.wallet_id && isUUID(updates.wallet_id)
        ? updates.wallet_id.trim()
        : existingPW?.wallet_id && isUUID(existingPW.wallet_id)
          ? existingPW.wallet_id.trim()
          : updatedProject.wallet_id && isUUID(updatedProject.wallet_id)
            ? updatedProject.wallet_id.trim()
            : null;
    const targetBudget = Math.max(
      0,
      Number(updates.budget_amount ?? updates.budget ?? updatedProject.budget_amount ?? updatedProject.budget) || 0
    );

    const synced = await this.upsertProjectWalletConfig({
      project_id: id,
      wallet_id: targetWalletId,
      budget_amount: targetBudget,
      user_id: updates.user_id
    });

    return {
      ...(synced.project || updatedProject),
      wallet_id: synced.projectWallet.wallet_id ?? targetWalletId,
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


