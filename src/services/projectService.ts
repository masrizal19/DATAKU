import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { SupabaseProject, SupabaseProjectWallet } from '../types/supabase';
import { Project } from '../types';
import { MANDOR_PAUJI_UID } from './userService';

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

interface StoredProjectMeta {
  id: string;
  name?: string;
  owner_name?: string;
  location?: string;
  start_date?: string;
  target_date?: string;
  budget?: number;
  description?: string;
  status?: 'active' | 'completed' | 'archived';
  wallet_id?: string | null;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

const PROJECT_META_STORAGE_KEY = 'dataku_projects_meta_v1';

const isUUID = (str?: string | null): boolean => {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
};

const generateUuid = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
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

function readStoredProjectMetaMap(): Record<string, StoredProjectMeta> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PROJECT_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredProjectMetaMap(map: Record<string, StoredProjectMeta>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PROJECT_META_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function upsertStoredProjectMeta(meta: StoredProjectMeta): void {
  if (!meta?.id) return;
  const map = readStoredProjectMetaMap();
  const prev = map[meta.id] || { id: meta.id };
  map[meta.id] = { ...prev, ...meta, id: meta.id };
  writeStoredProjectMetaMap(map);
}

function removeStoredProjectMeta(projectId: string): void {
  if (!projectId) return;
  const map = readStoredProjectMetaMap();
  if (projectId in map) {
    delete map[projectId];
    writeStoredProjectMetaMap(map);
  }
}

async function resolveFallbackUserId(explicitUserId?: string | null): Promise<string> {
  if (explicitUserId && isUUID(explicitUserId)) {
    return explicitUserId.trim();
  }
  const storedMandorId = typeof window !== 'undefined' ? localStorage.getItem('dataku_mandor_id') : null;
  if (storedMandorId && isUUID(storedMandorId)) {
    return storedMandorId.trim();
  }
  return MANDOR_PAUJI_UID;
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

function mapProjectWalletRowToSupabaseProject(
  pw: SupabaseProjectWallet,
  meta?: StoredProjectMeta | null
): SupabaseProject {
  const pwAny = pw as Record<string, any>;
  const resolvedBudget = Math.max(
    0,
    Number(pw.budget_amount ?? pw.budget ?? pwAny.initial_budget ?? meta?.budget ?? 0) || 0
  );
  const resolvedWalletId =
    pw.wallet_id && isUUID(pw.wallet_id)
      ? pw.wallet_id.trim()
      : meta?.wallet_id && isUUID(meta.wallet_id)
        ? meta.wallet_id.trim()
        : null;

  const fallbackDate = pw.created_at
    ? String(pw.created_at).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const rawStatus = String(pwAny.status || meta?.status || 'active').toLowerCase();
  const status: 'active' | 'completed' | 'archived' =
    rawStatus === 'archived'
      ? 'archived'
      : rawStatus === 'completed'
        ? 'completed'
        : 'active';

  const resolvedName = String(
    pwAny.project_name ||
    pwAny.name ||
    pwAny.title ||
    pwAny.nama_proyek ||
    meta?.name ||
    pwAny.wallet_name ||
    `Proyek ${pw.project_id.slice(0, 8)}`
  );

  return {
    id: pw.project_id,
    name: resolvedName,
    owner_name: String(pwAny.owner_name || pwAny.owner || meta?.owner_name || 'Pemilik Proyek'),
    location: String(pwAny.location_text || pwAny.location || pwAny.alamat || meta?.location || 'Lapangan Proyek'),
    start_date: String(pwAny.start_date || meta?.start_date || fallbackDate),
    target_date: String(pwAny.target_date || pwAny.end_date || meta?.target_date || fallbackDate),
    budget: resolvedBudget,
    budget_amount: resolvedBudget,
    initial_budget: resolvedBudget,
    description: String(pwAny.description ?? pwAny.notes ?? meta?.description ?? ''),
    status,
    wallet_id: resolvedWalletId,
    created_by: String(pw.user_id || pw.created_by || meta?.created_by || MANDOR_PAUJI_UID),
    created_at: pw.created_at || meta?.created_at,
    updated_at: pw.updated_at || meta?.updated_at
  };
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

const OPTIONAL_PW_COLUMNS = new Set([
  'budget',
  'created_by',
  'updated_at',
  'user_id',
  'project_name',
  'name',
  'location_text',
  'owner_name',
  'location',
  'start_date',
  'target_date',
  'end_date',
  'description',
  'notes',
  'status',
  'wallet_id'
]);

export const projectService = {
  isProjectsTableMissing(): boolean {
    return false;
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

  async getProjectWalletsWithDiagnostics(
    projectIds?: string[],
    userId?: string | null
  ): Promise<{
    projectWallets: SupabaseProjectWallet[];
    errorMessage: string | null;
    hadError: boolean;
  }> {
    if (!isSupabaseConfigured) {
      return {
        projectWallets: [],
        errorMessage: 'Koneksi Supabase belum terkonfigurasi.',
        hadError: true
      };
    }

    const effectiveUserId = await resolveFallbackUserId(userId);
    const validIds = (projectIds || []).filter(id => isUUID(id)).map(id => id.trim());

    const normalizeRows = (raw: SupabaseProjectWallet[]): SupabaseProjectWallet[] => {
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
      normalized.sort(
        (a, b) =>
          new Date(b.updated_at || b.created_at || 0).getTime() -
          new Date(a.updated_at || a.created_at || 0).getTime()
      );
      return normalized;
    };

    const runQuery = async (scopeMode: 'user_or_null' | 'user_only' | 'all') => {
      let query = supabase.from('dataku_project_wallets').select('*');
      if (scopeMode === 'user_or_null' && isUUID(effectiveUserId)) {
        query = query.or(`user_id.eq.${effectiveUserId},user_id.is.null`);
      } else if (scopeMode === 'user_only' && isUUID(effectiveUserId)) {
        query = query.eq('user_id', effectiveUserId);
      }
      if (validIds.length > 0) {
        query = query.in('project_id', validIds);
      }
      return await query;
    };

    try {
      let { data, error } = await runQuery('user_or_null');
      let usedDiagnosticMsg: string | null = null;

      if (error && (error.code === '42703' || error.code === 'PGRST204' || String(error.message || '').includes('user_id'))) {
        console.warn('[DATAKU] Kolom user_id belum tersedia di dataku_project_wallets, mencoba query tanpa filter user_id:', error.message);
        ({ data, error } = await runQuery('all'));
      }

      if (error) {
        const msg = `Gagal memuat daftar proyek dari dataku_project_wallets (${error.code || 'ERR'}): ${error.message}`;
        console.error('[DATAKU] Error fetch dataku_project_wallets:', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
          userId: effectiveUserId
        });
        return { projectWallets: [], errorMessage: msg, hadError: true };
      }

      let rawRows = (data as SupabaseProjectWallet[]) || [];

      if (rawRows.length === 0) {
        console.error(
          `[DATAKU] Query dataku_project_wallets dengan filter user_id = ${effectiveUserId} mengembalikan 0 baris.`
        );
        const fbRes = await runQuery('all');
        if (fbRes.error) {
          const fbMsg = `Query dataku_project_wallets untuk user_id = ${effectiveUserId} kosong dan fallback gagal: ${fbRes.error.message}`;
          console.error('[DATAKU] Error fallback query dataku_project_wallets:', fbRes.error);
          return { projectWallets: [], errorMessage: fbMsg, hadError: true };
        }
        const fbRows = (fbRes.data as SupabaseProjectWallet[]) || [];
        if (fbRows.length > 0) {
          console.warn(
            `[DATAKU] Ditemukan ${fbRows.length} baris di dataku_project_wallets lewat fallback tanpa filter user_id=${effectiveUserId}.`
          );
          rawRows = fbRows;
        } else {
          usedDiagnosticMsg = `Query dataku_project_wallets (user_id = ${effectiveUserId}) mengembalikan 0 baris. Periksa RLS atau isi tabel dataku_project_wallets di Supabase.`;
          console.error(`[DATAKU] ${usedDiagnosticMsg}`);
        }
      }

      return {
        projectWallets: normalizeRows(rawRows),
        errorMessage: usedDiagnosticMsg,
        hadError: false
      };
    } catch (err: any) {
      const errMsg = `Exception saat mengambil dataku_project_wallets: ${err?.message || String(err)}`;
      console.error('[DATAKU]', errMsg, err);
      return { projectWallets: [], errorMessage: errMsg, hadError: true };
    }
  },

  async getProjectWallets(projectIds?: string[], userId?: string | null): Promise<SupabaseProjectWallet[]> {
    const res = await this.getProjectWalletsWithDiagnostics(projectIds, userId);
    return res.projectWallets;
  },

  async getProjectWallet(projectId: string, userId?: string | null): Promise<SupabaseProjectWallet | null> {
    if (!isSupabaseConfigured || !isUUID(projectId)) return null;
    const rows = await this.getProjectWallets([projectId.trim()], userId);
    return rows[0] || null;
  },

  async upsertProjectWalletConfig(params: {
    project_id: string;
    wallet_id?: string | null;
    budget_amount: number;
    user_id?: string | null;
    metadata?: Partial<StoredProjectMeta>;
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

    const pwPayload: Record<string, any> = {
      project_id: cleanProjectId,
      user_id: cleanUserId,
      budget_amount: safeBudget,
      updated_at: new Date().toISOString()
    };
    if (cleanWalletId) {
      pwPayload.wallet_id = cleanWalletId;
    }

    if (params.metadata) {
      if (params.metadata.name !== undefined) {
        pwPayload.project_name = params.metadata.name;
        pwPayload.name = params.metadata.name;
      }
      if (params.metadata.owner_name !== undefined) pwPayload.owner_name = params.metadata.owner_name;
      if (params.metadata.location !== undefined) {
        pwPayload.location_text = params.metadata.location;
        pwPayload.location = params.metadata.location;
      }
      if (params.metadata.start_date !== undefined) pwPayload.start_date = params.metadata.start_date;
      if (params.metadata.target_date !== undefined) {
        pwPayload.target_date = params.metadata.target_date;
        pwPayload.end_date = params.metadata.target_date;
      }
      if (params.metadata.description !== undefined) {
        pwPayload.description = params.metadata.description;
        pwPayload.notes = params.metadata.description;
      }
      if (params.metadata.status !== undefined) pwPayload.status = params.metadata.status;
    }

    let syncedProjectWallet: SupabaseProjectWallet | null = null;
    const attemptPW: Record<string, any> = { ...pwPayload };
    let conflictMode: 'project_id' | 'project_id,user_id' | 'manual' = 'project_id';

    for (let i = 0; i < 24; i++) {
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

    upsertStoredProjectMeta({
      id: cleanProjectId,
      ...(params.metadata || {}),
      budget: safeBudget,
      wallet_id: syncedProjectWallet.wallet_id ?? cleanWalletId ?? null,
      created_by: cleanUserId,
      updated_at: new Date().toISOString()
    });

    const metaMap = readStoredProjectMetaMap();
    const mappedProject = mapProjectWalletRowToSupabaseProject(syncedProjectWallet, metaMap[cleanProjectId]);

    await this.syncAllLinkedProjectWallets();

    return { project: mappedProject, projectWallet: syncedProjectWallet };
  },

  async fetchProjectsFromWallets(mandorId?: string): Promise<{
    projects: SupabaseProject[];
    projectWallets: SupabaseProjectWallet[];
    errorMessage: string | null;
    hadError: boolean;
  }> {
    if (!isSupabaseConfigured) {
      return {
        projects: [],
        projectWallets: [],
        errorMessage: 'Supabase belum terkonfigurasi.',
        hadError: true
      };
    }

    const effectiveUserId = await resolveFallbackUserId(mandorId);
    const walletRes = await this.getProjectWalletsWithDiagnostics(undefined, effectiveUserId);
    if (walletRes.hadError) {
      return {
        projects: [],
        projectWallets: [],
        errorMessage: walletRes.errorMessage,
        hadError: true
      };
    }

    const metaMap = readStoredProjectMetaMap();
    const mappedProjects = walletRes.projectWallets.map((pw) => {
      const mapped = mapProjectWalletRowToSupabaseProject(pw, metaMap[pw.project_id]);
      upsertStoredProjectMeta({
        id: mapped.id,
        name: mapped.name,
        owner_name: mapped.owner_name,
        location: mapped.location,
        start_date: mapped.start_date,
        target_date: mapped.target_date,
        budget: mapped.budget,
        description: mapped.description,
        status: mapped.status,
        wallet_id: mapped.wallet_id,
        created_by: mapped.created_by
      });
      return mapped;
    });

    return {
      projects: mappedProjects,
      projectWallets: walletRes.projectWallets,
      errorMessage: walletRes.errorMessage,
      hadError: false
    };
  },

  async getProjects(mandorId?: string): Promise<SupabaseProject[]> {
    const res = await this.fetchProjectsFromWallets(mandorId);
    return res.projects;
  },

  async getProjectById(id: string): Promise<SupabaseProject | null> {
    if (!isSupabaseConfigured || !isUUID(id)) return null;
    const pw = await this.getProjectWallet(id.trim());
    if (!pw) return null;
    const metaMap = readStoredProjectMetaMap();
    return mapProjectWalletRowToSupabaseProject(pw, metaMap[pw.project_id]);
  },

  async createProject(payload: CreateProjectPayload): Promise<SupabaseProject> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const newProjectId = generateUuid();
    const safeBudget = Math.max(0, Number(payload.budget_amount ?? payload.budget) || 0);
    const effectiveUserId = await resolveFallbackUserId(payload.created_by);
    const resolvedWalletId = payload.wallet_id && isUUID(payload.wallet_id) ? payload.wallet_id.trim() : null;

    const meta: StoredProjectMeta = {
      id: newProjectId,
      name: payload.name.trim(),
      owner_name: payload.owner_name.trim(),
      location: payload.location.trim(),
      start_date: payload.start_date,
      target_date: payload.target_date,
      budget: safeBudget,
      description: (payload.description || '').trim(),
      status: (payload.status as 'active' | 'completed' | 'archived') || 'active',
      wallet_id: resolvedWalletId,
      created_by: effectiveUserId,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const synced = await this.upsertProjectWalletConfig({
      project_id: newProjectId,
      wallet_id: resolvedWalletId,
      budget_amount: safeBudget,
      user_id: effectiveUserId,
      metadata: meta
    });

    return (
      synced.project ||
      mapProjectWalletRowToSupabaseProject(synced.projectWallet, meta)
    );
  },

  async updateProject(id: string, updates: UpdateProjectPayload): Promise<SupabaseProject> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }
    if (!isUUID(id)) {
      throw new Error('Project ID tidak valid.');
    }

    const existingPW = await this.getProjectWallet(id, updates.user_id);
    const metaMap = readStoredProjectMetaMap();
    const prevMeta = metaMap[id] || { id };

    const targetWalletId =
      updates.wallet_id && isUUID(updates.wallet_id)
        ? updates.wallet_id.trim()
        : existingPW?.wallet_id && isUUID(existingPW.wallet_id)
          ? existingPW.wallet_id.trim()
          : prevMeta.wallet_id && isUUID(prevMeta.wallet_id)
            ? prevMeta.wallet_id.trim()
            : undefined;

    const targetBudget = Math.max(
      0,
      Number(
        updates.budget_amount ??
        updates.budget ??
        existingPW?.budget_amount ??
        existingPW?.budget ??
        prevMeta.budget
      ) || 0
    );

    const effectiveUserId = await resolveFallbackUserId(updates.user_id);

    const nextMeta: StoredProjectMeta = {
      ...prevMeta,
      id,
      ...(updates.name !== undefined ? { name: updates.name } : {}),
      ...(updates.owner_name !== undefined ? { owner_name: updates.owner_name } : {}),
      ...(updates.location !== undefined ? { location: updates.location } : {}),
      ...(updates.start_date !== undefined ? { start_date: updates.start_date } : {}),
      ...(updates.target_date !== undefined ? { target_date: updates.target_date } : {}),
      ...(updates.description !== undefined ? { description: updates.description } : {}),
      ...(updates.status !== undefined ? { status: updates.status as 'active' | 'completed' | 'archived' } : {}),
      budget: targetBudget,
      ...(targetWalletId ? { wallet_id: targetWalletId } : {}),
      created_by: effectiveUserId,
      updated_at: new Date().toISOString()
    };

    const synced = await this.upsertProjectWalletConfig({
      project_id: id,
      wallet_id: targetWalletId,
      budget_amount: targetBudget,
      user_id: effectiveUserId,
      metadata: nextMeta
    });

    return (
      synced.project ||
      mapProjectWalletRowToSupabaseProject(synced.projectWallet, nextMeta)
    );
  },

  async setProjectStatus(id: string, status: 'active' | 'archived'): Promise<SupabaseProject> {
    return await this.updateProject(id, { status });
  },

  async deleteProject(id: string): Promise<void> {
    if (!isSupabaseConfigured) {
      throw new Error('Koneksi Supabase belum terkonfigurasi.');
    }

    const effectiveUserId = await resolveFallbackUserId();
    const { error } = await supabase
      .from('dataku_project_wallets')
      .delete()
      .eq('project_id', id)
      .eq('user_id', effectiveUserId);

    if (error) {
      if (error.code === '42703' || String(error.message || '').includes('user_id')) {
        const { error: fbErr } = await supabase
          .from('dataku_project_wallets')
          .delete()
          .eq('project_id', id);
        if (fbErr) throw fbErr;
      } else {
        console.error('Gagal menghapus proyek dari dataku_project_wallets:', {
          code: error.code,
          message: error.message
        });
        throw error;
      }
    }
    removeStoredProjectMeta(id);
  }
};
