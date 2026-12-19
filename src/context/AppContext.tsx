/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { projectService, mapSupabaseProjectToProject } from '../services/projectService';
import {
  workerService,
  mapSupabaseToAppWorkers,
  mapToMasterWorker
} from '../services/workerService';
import { projectWeekService } from '../services/projectWeekService';
import { transactionService, mapSupabaseTransactionToApp } from '../services/transactionService';
import { materialService, mapSupabaseMaterialToApp, mapSupabaseMaterialLogToApp } from '../services/materialService';
import { reportService, mapSupabaseDailyReportToApp } from '../services/reportService';
import { fundService } from '../services/fundService';
import { getMandorUuid } from '../services/userService';
import { isUuidFormat } from '../utils/uuid';
import { AppState, User, Project, Transaction, WalletTransfer, Wallet, Material, MaterialLog, Worker, MasterWorker, DailyReport, Notification, MaterialCategory, AppIdentityConfig } from '../types';
import { identityService, DEFAULT_IDENTITY_CONFIG } from '../services/identityService';
import { appSettingsService, mapDbToIdentity, mapDbToPrintSettings, APP_SETTINGS_STORAGE_KEY } from '../services/appSettingsService';
import { printSettingsService } from '../services/printSettingsService';
import {
  initialCurrentUser,
  initialNotifications
} from '../mock/data';

interface AppContextType {
  state: AppState;
  identityConfig: AppIdentityConfig;
  updateIdentityConfig: (cfg: Partial<AppIdentityConfig>) => void;
  resetIdentityConfig: () => void;
  saveIdentityConfig: (cfg?: AppIdentityConfig) => Promise<boolean>;
  printSettings: any;
  updatePrintSettings: (cfg: any) => void;
  savePrintSettings: (cfg?: any) => Promise<boolean>;
  masterWorkers: MasterWorker[];
  loadWorkers: () => Promise<void>;
  addNextWeek: () => Promise<void>;
  loginUser: (emailOrPhone: string, mandorIdFromAuth?: string) => void;
  logoutUser: () => void;
  addProject: (proj: Omit<Project, 'id' | 'isArchived' | 'isActive'>) => Promise<void>;
  setActiveProject: (id: string) => void;
  archiveProject: (id: string) => Promise<void>;
  updateProject: (proj: Project) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  addDanaMasuk: (tx: { amount: number; category: string; sourceOrRecipient: string; paymentMethod: string; notes: string; photos: string[]; date: string }) => Promise<void>;
  addPengeluaran: (tx: { amount: number; category: string; sourceOrRecipient: string; paymentMethod: string; notes: string; photos: string[]; date: string }) => Promise<void>;
  addBarangMasuk: (log: { name: string; category: MaterialCategory; amount: number; unit: string; pricePerUnit: number; supplier: string; notes: string; photos: string[]; date: string; payWithProjectFunds: boolean }) => Promise<void>;
  addBarangKeluar: (log: { materialId: string; amount: number; purposeOrWork: string; usedBy: string; notes: string; photos: string[]; date: string }) => Promise<void>;
  addBarangTerpakai: (log: { materialId: string; amount: number; purposeOrWork: string; location: string; notes: string; photos: string[]; date: string }) => Promise<void>;
  payWorker: (workerId: string, amountPaid: number, method: string, date?: string) => Promise<void>;
  addWorker: (worker: Omit<Worker, 'id' | 'projectId' | 'totalWages'>) => Promise<void>;
  addDailyReport: (report: Omit<DailyReport, 'id' | 'projectId'>) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  updateTransaction: (tx: Partial<Transaction> & { id: string }) => Promise<void>;
  updateTransactionsOrder: (orderedItems: Transaction[]) => Promise<void>;
  updateMaterialLog: (log: Partial<MaterialLog> & { id: string }) => Promise<void>;
  deleteMaterialLog: (id: string) => Promise<void>;
  deleteDailyReport: (id: string) => Promise<void>;
  markNotificationsRead: () => void;
  triggerNotification: (message: string, type: 'WARNING' | 'ALERT' | 'INFO') => void;
  clearAllState: () => void;
  updateWorker: (worker: Worker) => Promise<void>;
  deleteWorker: (id: string) => Promise<void>;
  deleteMasterWorker: (id: string) => Promise<void>;
  updateMaterial: (mat: Material) => Promise<void>;
  deleteMaterial: (id: string) => Promise<void>;
  updateCurrentUser: (user: User) => void;
  restoreAllState: (newState: AppState) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LOCAL_STORAGE_KEY = 'DATAKU_APP_STATE';
const ACTIVE_PROJECT_KEY = 'dataku_active_project_id';

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {

  const [state, setState] = useState<AppState>(() => {
    const isAuthenticated = localStorage.getItem("dataku_auth") === "true";
    const loggedUser = localStorage.getItem("dataku_user") || "PAUJI";
    const savedActiveProject = localStorage.getItem(ACTIVE_PROJECT_KEY) || null;

    const storedMandorId = localStorage.getItem("dataku_mandor_id");
    const initialMandorId = (storedMandorId && isUuidFormat(storedMandorId)) ? storedMandorId : '';

    return {
      currentUser: isAuthenticated ? {
        id: initialMandorId,
        name: loggedUser,
        photo: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?w=150&auto=format&fit=crop&q=80',
        phone: '0812-3456-7890',
        email: 'pauji.mandor@dataku.com'
      } : null,
      projects: [],
      activeProjectId: savedActiveProject,
      transactions: [],
      walletTransfers: [],
      wallets: [],
      materials: [],
      materialLogs: [],
      workers: [],
      dailyReports: [],
      notifications: initialNotifications,
      projectWeeks: []
    };
  });
  const [masterWorkers, setMasterWorkers] = useState<MasterWorker[]>([]);
  const [identityConfig, setIdentityConfig] = useState<AppIdentityConfig>(() => identityService.loadConfig());
  const [printSettings, setPrintSettings] = useState<any>(() => printSettingsService.loadSettings());
  const payingWorkersRef = React.useRef<Set<string>>(new Set());
  const inFlightActionsRef = React.useRef<Set<string>>(new Set());
  const currentUserRef = React.useRef<User | null>(state.currentUser);
  React.useEffect(() => {
    currentUserRef.current = state.currentUser;
  }, [state.currentUser]);

  // Method to apply settings received from DB (or Realtime) into React state & localStorage
  const applySettingsToState = useCallback((dbRow: any) => {
    if (!dbRow) return;

    // Cache to localStorage
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(dbRow));

    // Map and update state for Identity Config
    const mappedIdentity = mapDbToIdentity(dbRow);
    setIdentityConfig(mappedIdentity);

    // Map and update state for Print Settings
    const mappedPrint = mapDbToPrintSettings(dbRow);
    setPrintSettings(mappedPrint);

    // Synchronize current user profile details
    setState(prev => {
      if (!prev.currentUser) return prev;

      const updatedUser = {
        ...prev.currentUser,
        id: dbRow.mandor_id || prev.currentUser.id,
        name: dbRow.full_name || dbRow.username || prev.currentUser.name || 'PAUJI',
        photo: dbRow.settings?.avatar_url || dbRow.avatar_url || dbRow.logo_url || prev.currentUser.photo || 'https://images.unsplash.com/photo-1560250097-0b93528c311a?w=150&auto=format&fit=crop&q=80',
        phone: dbRow.phone || prev.currentUser.phone || '0812-3456-7890',
        email: dbRow.email || prev.currentUser.email || 'pauji.mandor@dataku.com',
        address: dbRow.address || prev.currentUser.address || '',
        company: dbRow.company_name || prev.currentUser.company || '',
        jobTitle: dbRow.job_title || prev.currentUser.jobTitle || ''
      };

      const hasChanged = 
        prev.currentUser.name !== updatedUser.name ||
        prev.currentUser.phone !== updatedUser.phone ||
        prev.currentUser.email !== updatedUser.email ||
        prev.currentUser.address !== updatedUser.address ||
        prev.currentUser.company !== updatedUser.company ||
        prev.currentUser.jobTitle !== updatedUser.jobTitle ||
        prev.currentUser.photo !== updatedUser.photo;

      if (hasChanged) {
        if (updatedUser.name) {
          localStorage.setItem("dataku_user", updatedUser.name);
        }
        return {
          ...prev,
          currentUser: updatedUser
        };
      }
      return prev;
    });
  }, []);

  // Fetch settings on boot or user login
  useEffect(() => {
    const fetchSettings = async () => {
      if (state.currentUser?.id) {
        const dbRow = await appSettingsService.fetchSettings(state.currentUser.id);
        if (dbRow) {
          applySettingsToState(dbRow);
        }
      }
    };
    fetchSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.currentUser?.id]);

  // Realtime subscription for public.app_settings
  useEffect(() => {
    const mandorId = state.currentUser?.id;
    if (!isSupabaseConfigured || !mandorId) return;

    console.log(`[DATAKU] Subscribing to realtime app_settings updates for mandorId: ${mandorId}`);
    
    const channel = supabase
      .channel(`realtime_settings_${mandorId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_settings',
          filter: `mandor_id=eq.${mandorId}`
        },
        (payload: any) => {
          console.log('[DATAKU] Realtime app_settings update received:', payload);
          if (payload.new) {
            applySettingsToState(payload.new);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.currentUser?.id]);

  const updateIdentityConfig = useCallback((cfg: Partial<AppIdentityConfig>) => {
    setIdentityConfig(prev => {
      const next = { ...prev, ...cfg };
      identityService.saveConfig(next);
      return next;
    });
  }, []);

  const resetIdentityConfig = useCallback(() => {
    const defaultCfg = identityService.resetConfig();
    setIdentityConfig(defaultCfg);
  }, []);

  const saveIdentityConfig = useCallback(async (cfg?: AppIdentityConfig): Promise<boolean> => {
    const configToSave = cfg || identityConfig;
    setIdentityConfig(configToSave);
    if (state.currentUser?.id) {
      const success = await appSettingsService.saveSettings(state.currentUser.id, configToSave, printSettings, state.currentUser);
      if (!success) {
        triggerNotification('Gagal menyimpan pengaturan identitas.', 'ALERT');
      } else {
        // Fetch newest copy from DB to trigger update
        const dbRow = await appSettingsService.fetchSettings(state.currentUser.id);
        if (dbRow) applySettingsToState(dbRow);
      }
      return success;
    }
    return true;
  }, [identityConfig, printSettings, state.currentUser, applySettingsToState]);

  const updatePrintSettings = useCallback((cfg: any) => {
    setPrintSettings(cfg);
  }, []);

  const savePrintSettings = useCallback(async (cfg?: any): Promise<boolean> => {
    const configToSave = cfg || printSettings;
    setPrintSettings(configToSave);
    if (state.currentUser?.id) {
      const success = await appSettingsService.saveSettings(state.currentUser.id, identityConfig, configToSave, state.currentUser);
      if (!success) {
        triggerNotification('Gagal menyimpan pengaturan cetak.', 'ALERT');
      } else {
        // Fetch newest copy from DB to trigger update
        const dbRow = await appSettingsService.fetchSettings(state.currentUser.id);
        if (dbRow) applySettingsToState(dbRow);
      }
      return success;
    }
    return true;
  }, [identityConfig, printSettings, state.currentUser, applySettingsToState]);

  // Domain loader for Transactions, Wallet Transfers & Wallets
  const loadTransactions = useCallback(async (projectId: string) => {
    if (!isSupabaseConfigured || !projectId) return;
    try {
      const [data, rawTransfers, rawWallets] = await Promise.all([
        transactionService.getTransactions(projectId),
        transactionService.getWalletTransfers(projectId),
        transactionService.getWallets(projectId)
      ]);
      const mapped = data.map(mapSupabaseTransactionToApp);
      const mappedTransfers: WalletTransfer[] = rawTransfers.map(tr => ({
        id: tr.id,
        projectId: tr.project_id ?? null,
        fromWalletId: tr.from_wallet_id ?? null,
        toWalletId: tr.to_wallet_id ?? null,
        amount: Number(tr.amount) || 0,
        date: tr.transaction_date || tr.transfer_date || tr.created_at || new Date().toISOString(),
        description: tr.description || '',
        createdAt: tr.created_at
      }));
      const mappedWallets: Wallet[] = rawWallets.map(w => ({
        id: w.id,
        projectId: w.project_id ?? null,
        name: w.name || '',
        balance: Number(w.balance) || 0,
        initialBalance: w.initial_balance !== undefined ? Number(w.initial_balance) || 0 : undefined,
        updatedAt: w.updated_at
      }));

      setState(prev => {
        const sameTx =
          prev.transactions.length === mapped.length &&
          JSON.stringify(prev.transactions) === JSON.stringify(mapped);
        const prevTransfers = prev.walletTransfers || [];
        const sameTransfers =
          prevTransfers.length === mappedTransfers.length &&
          JSON.stringify(prevTransfers) === JSON.stringify(mappedTransfers);
        const prevWallets = prev.wallets || [];
        const sameWallets =
          prevWallets.length === mappedWallets.length &&
          JSON.stringify(prevWallets) === JSON.stringify(mappedWallets);
        if (sameTx && sameTransfers && sameWallets) {
          return prev;
        }
        return {
          ...prev,
          transactions: mapped,
          walletTransfers: mappedTransfers,
          wallets: mappedWallets
        };
      });
    } catch (err) {
      console.error('Error loading transactions from Supabase:', err);
    }
  }, []);

  // Domain loader for Materials
  const loadMaterials = useCallback(async (projectId: string) => {
    if (!isSupabaseConfigured || !projectId) return;
    try {
      const data = await materialService.getMaterials(projectId);
      const mapped = data.map(mapSupabaseMaterialToApp);
      
      setState(prev => {
        if (prev.materials.length === mapped.length && JSON.stringify(prev.materials) === JSON.stringify(mapped)) return prev;
        return { ...prev, materials: mapped };
      });
    } catch (err) {
      console.error('Error loading materials from Supabase:', err);
    }
  }, []);

  // Domain loader for Material Logs
  const loadMaterialLogs = useCallback(async (projectId: string) => {
    if (!isSupabaseConfigured || !projectId) return;
    try {
      const [logsData, materialsData] = await Promise.all([
        materialService.getMaterialTransactions(projectId),
        materialService.getMaterials(projectId)
      ]);
      const appMaterials = materialsData.map(mapSupabaseMaterialToApp);
      const materialsMap = new Map<string, Material>(appMaterials.map(m => [m.id, m]));
      const mapped = logsData.map(l => mapSupabaseMaterialLogToApp(l, materialsMap));

      setState(prev => {
        if (prev.materialLogs.length === mapped.length && JSON.stringify(prev.materialLogs) === JSON.stringify(mapped) &&
            prev.materials.length === appMaterials.length && JSON.stringify(prev.materials) === JSON.stringify(appMaterials)) return prev;
        return { ...prev, materials: appMaterials, materialLogs: mapped };
      });
    } catch (err) {
      console.error('Error loading material logs from Supabase:', err);
    }
  }, []);

  // Domain loader for Daily Reports
  const loadDailyReports = useCallback(async (projectId: string) => {
    if (!isSupabaseConfigured || !projectId) return;
    try {
      const data = await reportService.getDailyReports(projectId);
      const mapped = data.map(mapSupabaseDailyReportToApp);
      setState(prev => {
        if (prev.dailyReports.length === mapped.length && JSON.stringify(prev.dailyReports) === JSON.stringify(mapped)) return prev;
        return { ...prev, dailyReports: mapped };
      });
    } catch (err) {
      console.error('Error loading daily reports from Supabase:', err);
    }
  }, []);

  // Domain loader for Workers and Master Workers
  const loadWorkers = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const activeProjId = state.activeProjectId || undefined;
      const [rawMasterWorkers, weekWorkers, payments, projectWeeks] = await Promise.all([
        workerService.getMasterWorkers(),
        workerService.getWeekWorkers(),
        workerService.getWorkerPayments(),
        projectWeekService.getProjectWeeks(activeProjId)
      ]);

      const mappedWorkers = mapSupabaseToAppWorkers(weekWorkers, rawMasterWorkers, payments, projectWeeks);
      const mappedMasterWorkers = rawMasterWorkers.map(mapToMasterWorker);

      setMasterWorkers(mappedMasterWorkers);
      setState(prev => {
        if (prev.workers.length === mappedWorkers.length && JSON.stringify(prev.workers) === JSON.stringify(mappedWorkers) &&
            prev.projectWeeks.length === projectWeeks.length && JSON.stringify(prev.projectWeeks) === JSON.stringify(projectWeeks)) return prev;
        return { ...prev, workers: mappedWorkers, projectWeeks: projectWeeks };
      });
    } catch (err) {
      console.error('Error loading workers from Supabase:', err);
    }
  }, [state.activeProjectId]);

  const loadProjects = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const currentUser = currentUserRef.current;
      const activeProjectId = activeProjectIdRef.current;

      const mandorUuid = await getMandorUuid(currentUser?.name);
      const data = await projectService.getProjects(mandorUuid);
      if (projectService.isProjectsTableMissing()) {
        setState(prev =>
          prev.projects.length > 0
            ? prev
            : { ...prev, projects: [], activeProjectId: null }
        );
        return;
      }
      const storedActiveId = localStorage.getItem(ACTIVE_PROJECT_KEY);

      const mapped = data.map(p => mapSupabaseProjectToProject(p, storedActiveId));

      let nextActiveId = storedActiveId || activeProjectId;
      const activeExists = mapped.some(p => p.id === nextActiveId && !p.isArchived);
      if (!activeExists) {
        const firstActive = mapped.find(p => !p.isArchived);
        nextActiveId = firstActive ? firstActive.id : (mapped[0]?.id || null);
      }

      if (nextActiveId) {
        localStorage.setItem(ACTIVE_PROJECT_KEY, nextActiveId);
      } else {
        localStorage.removeItem(ACTIVE_PROJECT_KEY);
      }

      const updatedProjects = mapped.map(p => ({
        ...p,
        isActive: p.id === nextActiveId
      }));

      setState(prev => ({
        ...prev,
        projects: updatedProjects,
        activeProjectId: nextActiveId
      }));

      if (nextActiveId) {
        await Promise.all([
          loadTransactions(nextActiveId),
          loadMaterials(nextActiveId),
          loadMaterialLogs(nextActiveId),
          loadDailyReports(nextActiveId),
          loadWorkers()
        ]);
      }
    } catch (err: any) {
      if (err?.code === 'PGRST205' || err?.code === '42P01') {
        console.warn('[DATAKU] Tabel public.projects belum tersedia di schema cache Supabase.');
        return;
      }
      console.error('Error loading projects from Supabase:', err);
    }
  }, [loadTransactions, loadMaterials, loadMaterialLogs, loadDailyReports, loadWorkers]);

  // Set Active Project handler
  const setActiveProject = useCallback((id: string) => {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    setState(prev => ({
      ...prev,
      activeProjectId: id,
      projects: prev.projects.map(p => ({
        ...p,
        isActive: p.id === id
      }))
    }));
    if (isSupabaseConfigured && id) {
      loadTransactions(id);
      loadMaterials(id);
      loadMaterialLogs(id);
      loadDailyReports(id);
      loadWorkers();
    }
  }, [loadTransactions, loadMaterials, loadMaterialLogs, loadDailyReports, loadWorkers]);

  const activeProjectIdRef = React.useRef(state.activeProjectId);
  React.useEffect(() => {
    activeProjectIdRef.current = state.activeProjectId;
  }, [state.activeProjectId]);

  // Realtime listener for cross-device database changes
  useEffect(() => {
    loadProjects();

    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('dataku_realtime_sync_all')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, () => {
        loadProjects();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => {
        loadProjects();
        if (activeProjectIdRef.current) loadTransactions(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wallets' }, () => {
        loadProjects();
        if (activeProjectIdRef.current) loadTransactions(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wallet_transfers' }, () => {
        loadProjects();
        if (activeProjectIdRef.current) loadTransactions(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'funds' }, () => {
        loadProjects();
        if (activeProjectIdRef.current) loadTransactions(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'materials' }, () => {
        if (activeProjectIdRef.current) loadMaterials(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'material_transactions' }, () => {
        if (activeProjectIdRef.current) {
          loadProjects();
          loadMaterialLogs(activeProjectIdRef.current);
          loadMaterials(activeProjectIdRef.current);
          loadTransactions(activeProjectIdRef.current);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_reports' }, () => {
        if (activeProjectIdRef.current) loadDailyReports(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_workers' }, () => {
        loadWorkers();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_week_workers' }, () => {
        loadWorkers();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_worker_payments' }, () => {
        loadWorkers();
        loadProjects();
        if (activeProjectIdRef.current) loadTransactions(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_project_weeks' }, () => {
        loadWorkers();
      })
      .subscribe();
      
    return () => {
        supabase.removeChannel(channel);
    };
  }, [loadProjects, loadTransactions, loadMaterials, loadMaterialLogs, loadDailyReports, loadWorkers]);

  const triggerNotification = (message: string, type: 'WARNING' | 'ALERT' | 'INFO') => {
    const newNotif: Notification = {
      id: `NT-${Date.now()}`,
      projectId: state.activeProjectId || 'GENERAL',
      message,
      date: new Date().toISOString(),
      isRead: false,
      type
    };
    setState(prev => ({
      ...prev,
      notifications: [newNotif, ...prev.notifications]
    }));
  };

  const loginUser = (username: string, mandorIdFromAuth?: string) => {
    localStorage.setItem("dataku_auth", "true");
    localStorage.setItem("dataku_user", username);
    if (mandorIdFromAuth && isUuidFormat(mandorIdFromAuth)) {
      localStorage.setItem("dataku_mandor_id", mandorIdFromAuth);
    }
    const storedId = localStorage.getItem("dataku_mandor_id");
    const validMandorId = (storedId && isUuidFormat(storedId))
      ? storedId
      : (mandorIdFromAuth && isUuidFormat(mandorIdFromAuth)) ? mandorIdFromAuth : '';

    setState(prev => ({
      ...prev,
      currentUser: {
        id: validMandorId,
        name: username,
        photo: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?w=150&auto=format&fit=crop&q=80',
        phone: '0812-3456-7890',
        email: 'pauji.mandor@dataku.com'
      }
    }));
    loadProjects();
  };

  const logoutUser = () => {
    localStorage.removeItem("dataku_auth");
    localStorage.removeItem("dataku_user");
    localStorage.removeItem("dataku_mandor_id");
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
    setState(prev => ({ ...prev, currentUser: null, projects: [], activeProjectId: null }));
    window.location.reload();
  };

  // 1. BUAT PROYEK BARU
  const addProject = async (proj: Omit<Project, 'id' | 'isArchived' | 'isActive'>) => {
    try {
      const mandorUuid = await getMandorUuid(state.currentUser?.name);
      const initialBudget = Math.max(0, Number(proj.budget) || 0);
      const created = await projectService.createProject({
        name: proj.name,
        owner_name: proj.owner,
        location: proj.location,
        start_date: proj.startDate,
        target_date: proj.targetDate,
        budget: initialBudget,
        description: proj.notes || '',
        status: 'active',
        created_by: mandorUuid
      });

      localStorage.setItem(ACTIVE_PROJECT_KEY, created.id);
      triggerNotification(`Proyek "${created.name}" berhasil dibuat.`, 'INFO');
      await loadProjects();
    } catch (err: any) {
      console.error('Gagal menambahkan proyek:', err);
      triggerNotification(`Gagal membuat proyek: ${err?.message || 'Terjadi kesalahan sistem'}`, 'ALERT');
      throw err;
    }
  };

  const archiveProject = async (id: string) => {
    try {
      const targetProj = state.projects.find(p => p.id === id);
      const newStatus = targetProj?.isArchived ? 'active' : 'archived';

      await projectService.setProjectStatus(id, newStatus);
      triggerNotification(newStatus === 'archived' ? 'Proyek berhasil diarsipkan.' : 'Proyek berhasil diaktifkan kembali.', 'INFO');
      await loadProjects();
    } catch (err: any) {
      console.error('Gagal mengubah status proyek:', err);
      triggerNotification(`Gagal mengubah status proyek: ${err?.message || 'Terjadi kesalahan sistem'}`, 'ALERT');
      throw err;
    }
  };

  const updateProject = async (proj: Project) => {
    try {
      const normalizedBudget = Math.max(0, Number(proj.budget) || 0);
      await projectService.updateProject(proj.id, {
        name: proj.name,
        owner_name: proj.owner,
        location: proj.location,
        start_date: proj.startDate,
        target_date: proj.targetDate,
        budget: normalizedBudget,
        description: proj.notes,
        status: proj.isArchived ? 'archived' : 'active'
      });

      triggerNotification(`Proyek "${proj.name}" berhasil diperbarui.`, 'INFO');
      await Promise.all([
        loadProjects(),
        state.activeProjectId === proj.id ? loadTransactions(proj.id) : Promise.resolve()
      ]);
    } catch (err: any) {
      console.error('Gagal memperbarui proyek:', err);
      triggerNotification(`Gagal memperbarui proyek: ${err?.message || 'Terjadi kesalahan sistem'}`, 'ALERT');
      throw err;
    }
  };

  const deleteProject = async (id: string) => {
    try {
      await projectService.deleteProject(id);
      triggerNotification('Proyek berhasil dihapus permanen.', 'INFO');
      await loadProjects();
    } catch (err: any) {
      console.error('Gagal menghapus proyek:', err);
      triggerNotification(`Gagal menghapus proyek: ${err?.message || 'Terjadi kesalahan sistem'}`, 'ALERT');
      throw err;
    }
  };

  // 1. ADD DANA MASUK
  const addDanaMasuk = async (tx: {
    amount: number;
    category: string;
    sourceOrRecipient: string;
    paymentMethod: string;
    notes: string;
    photos: string[];
    date: string;
  }) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      throw new Error('Pilih proyek terlebih dahulu.');
    }
    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - addDanaMasuk] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Dana Masuk: ID Mandor tidak valid.', 'ALERT');
      throw new Error('ID Mandor tidak valid.');
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - addDanaMasuk] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Dana Masuk: ID Proyek tidak valid.', 'ALERT');
      throw new Error('ID Proyek tidak valid.');
    }

    const lockKey = `dana_masuk:${activeProjId}`;
    if (inFlightActionsRef.current.has(lockKey)) return;
    inFlightActionsRef.current.add(lockKey);

    try {
      if (isSupabaseConfigured) {
        const activeProj = state.projects.find(p => p.id === activeProjId);
        await transactionService.createTransaction({
          project_id: activeProjId,
          wallet_id: activeProj?.walletId ?? null,
          transaction_type: 'income',
          category: tx.category || 'Dana Masuk',
          amount: Number(tx.amount) || 0,
          recipient: tx.sourceOrRecipient || 'Pemilik Proyek',
          description: tx.notes || '',
          transaction_date: tx.date || new Date().toISOString(),
          created_by: mandorUuid
        });

        try {
          await fundService.createFund({
            project_id: activeProjId,
            amount: Number(tx.amount) || 0,
            source: tx.sourceOrRecipient || 'Pemilik Proyek',
            payment_method: tx.paymentMethod || 'Kas Tunai',
            transaction_date: (tx.date || new Date().toISOString()).substring(0, 10),
            description: tx.notes || '',
            created_by: mandorUuid
          });
        } catch (fErr) {
          console.warn('Optional fund record insert notice:', fErr);
        }

        await Promise.all([
          loadProjects(),
          loadTransactions(activeProjId)
        ]);
      } else {
        const newTx: Transaction = {
          id: `TX-${Date.now().toString().slice(-5)}`,
          projectId: activeProjId,
          type: 'DANA_MASUK',
          ...tx
        };
        setState(prev => ({
          ...prev,
          transactions: [newTx, ...prev.transactions]
        }));
      }

      triggerNotification(`Dana Masuk sebesar Rp ${tx.amount.toLocaleString('id-ID')} berhasil disimpan ke database.`, 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal menambah Dana Masuk (Fitur: Akses Cepat - Dana Masuk, Tabel: transactions/funds, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: createTransaction/createFund)`, err);
      triggerNotification(`Gagal mencatat Dana Masuk: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    } finally {
      inFlightActionsRef.current.delete(lockKey);
    }
  };

  // 2. ADD PENGELUARAN
  const addPengeluaran = async (tx: {
    amount: number;
    category: string;
    sourceOrRecipient: string;
    paymentMethod: string;
    notes: string;
    photos: string[];
    date: string;
  }) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      throw new Error('Pilih proyek terlebih dahulu.');
    }
    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - addPengeluaran] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Pengeluaran: ID Mandor tidak valid.', 'ALERT');
      throw new Error('ID Mandor tidak valid.');
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - addPengeluaran] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Pengeluaran: ID Proyek tidak valid.', 'ALERT');
      throw new Error('ID Proyek tidak valid.');
    }

    const lockKey = `pengeluaran:${activeProjId}`;
    if (inFlightActionsRef.current.has(lockKey)) return;
    inFlightActionsRef.current.add(lockKey);

    try {
      if (isSupabaseConfigured) {
        const activeProj = state.projects.find(p => p.id === activeProjId);
        await transactionService.createTransaction({
          project_id: activeProjId,
          wallet_id: activeProj?.walletId ?? null,
          transaction_type: 'expense',
          category: tx.category || 'Pengeluaran',
          amount: Number(tx.amount) || 0,
          recipient: tx.sourceOrRecipient || 'Penerima',
          description: tx.notes || '',
          transaction_date: tx.date || new Date().toISOString(),
          created_by: mandorUuid
        });

        await Promise.all([
          loadProjects(),
          loadTransactions(activeProjId)
        ]);
      } else {
        const newTx: Transaction = {
          id: `TX-${Date.now().toString().slice(-5)}`,
          projectId: activeProjId,
          type: 'PENGELUARAN',
          ...tx
        };
        setState(prev => ({
          ...prev,
          transactions: [newTx, ...prev.transactions]
        }));
      }

      triggerNotification(`Pengeluaran sebesar Rp ${tx.amount.toLocaleString('id-ID')} berhasil disimpan ke database.`, 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal menambah Pengeluaran (Fitur: Akses Cepat - Pengeluaran, Tabel: transactions, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: createTransaction)`, err);
      triggerNotification(`Gagal mencatat Pengeluaran: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    } finally {
      inFlightActionsRef.current.delete(lockKey);
    }
  };

  // 3. BARANG MASUK
  const addBarangMasuk = async (log: {
    name: string;
    category: MaterialCategory;
    amount: number;
    unit: string;
    pricePerUnit: number;
    supplier: string;
    notes: string;
    photos: string[];
    date: string;
    payWithProjectFunds: boolean;
  }) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      throw new Error('Pilih proyek terlebih dahulu.');
    }
    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - addBarangMasuk] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Barang Masuk: ID Mandor tidak valid.', 'ALERT');
      throw new Error('ID Mandor tidak valid.');
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - addBarangMasuk] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Barang Masuk: ID Proyek tidak valid.', 'ALERT');
      throw new Error('ID Proyek tidak valid.');
    }

    const lockKey = `barang_masuk:${activeProjId}`;
    if (inFlightActionsRef.current.has(lockKey)) return;
    inFlightActionsRef.current.add(lockKey);

    try {
      if (isSupabaseConfigured) {
        const existingMaterials = await materialService.getMaterials(activeProjId);
        let material = existingMaterials.find(m => m.name.trim().toLowerCase() === log.name.trim().toLowerCase());

        if (!material) {
          material = await materialService.createMaterial({
            project_id: activeProjId,
            name: log.name.trim(),
            category: log.category,
            unit: log.unit || 'pcs',
            stock: Number(log.amount) || 0,
            minimum_stock: log.category === 'Semen' ? 20 : log.category === 'Besi' ? 30 : 5,
            created_by: mandorUuid
          });
        } else {
          const newStock = Number(material.stock || 0) + Number(log.amount || 0);
          await materialService.updateMaterialStock(material.id, newStock);
        }

        const txTimestamp = log.date || new Date().toISOString();
        const beforeInsertIso = new Date(Date.now() - 5000).toISOString();

        const createdMatLog = await materialService.createMaterialTransaction({
          project_id: activeProjId,
          material_id: material.id,
          type: 'in',
          quantity: Number(log.amount) || 0,
          unit_price: Number(log.pricePerUnit) || 0,
          supplier: log.supplier || '',
          purpose: log.notes || '',
          transaction_date: txTimestamp,
          description: log.notes || '',
          created_by: mandorUuid
        });

        if (log.payWithProjectFunds && log.amount > 0 && log.pricePerUnit > 0) {
          const activeProj = state.projects.find(p => p.id === activeProjId);
          const totalCost = Number(log.amount) * Number(log.pricePerUnit);
          const recipientName = log.supplier || 'Toko Material';

          // Cegah transaksi ganda jika trigger DB sudah membuat pengeluaran pembelian barang
          const existingByRef = await transactionService.findTransactionByReference(
            activeProjId,
            createdMatLog.id
          );
          const existingByTrigger = existingByRef
            ? existingByRef
            : await transactionService.findRecentMaterialTransaction(
                activeProjId,
                recipientName,
                totalCost,
                txTimestamp,
                beforeInsertIso
              );

          if (!existingByTrigger) {
            await transactionService.createTransaction({
              project_id: activeProjId,
              wallet_id: activeProj?.walletId ?? null,
              transaction_type: 'expense',
              category: 'Material',
              amount: totalCost,
              recipient: recipientName,
              description: `Pembelian ${log.amount} ${log.unit} ${log.name}`,
              transaction_date: txTimestamp,
              reference_id: createdMatLog.id,
              created_by: mandorUuid
            });
          }
        }

        await Promise.all([
          loadProjects(),
          loadMaterials(activeProjId),
          loadMaterialLogs(activeProjId),
          loadTransactions(activeProjId)
        ]);
      }

      triggerNotification(`Barang Masuk: ${log.amount} ${log.unit} ${log.name} berhasil disimpan ke database.`, 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal mencatat Barang Masuk (Fitur: Akses Cepat - Barang Masuk, Tabel: materials/material_transactions/transactions, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: createMaterial/createMaterialTransaction)`, err);
      triggerNotification(`Gagal mencatat Barang Masuk: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    } finally {
      inFlightActionsRef.current.delete(lockKey);
    }
  };

  // 4. BARANG KELUAR
  const addBarangKeluar = async (log: {
    materialId: string;
    amount: number;
    purposeOrWork: string;
    usedBy: string;
    notes: string;
    photos: string[];
    date: string;
  }) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      throw new Error('Pilih proyek terlebih dahulu.');
    }
    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - addBarangKeluar] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Barang Keluar: ID Mandor tidak valid.', 'ALERT');
      throw new Error('ID Mandor tidak valid.');
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - addBarangKeluar] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Barang Keluar: ID Proyek tidak valid.', 'ALERT');
      throw new Error('ID Proyek tidak valid.');
    }

    const lockKey = `barang_keluar:${activeProjId}`;
    if (inFlightActionsRef.current.has(lockKey)) return;
    inFlightActionsRef.current.add(lockKey);

    try {
      if (isSupabaseConfigured) {
        const existingMaterials = await materialService.getMaterials(activeProjId);
        const material = existingMaterials.find(m => m.id === log.materialId);

        if (!material) {
          throw new Error('Material tidak ditemukan di database.');
        }

        const newStock = Math.max(0, Number(material.stock || 0) - Number(log.amount || 0));
        await materialService.updateMaterialStock(material.id, newStock);

        await materialService.createMaterialTransaction({
          project_id: activeProjId,
          material_id: material.id,
          type: 'out',
          quantity: Number(log.amount) || 0,
          purpose: log.purposeOrWork || '',
          transaction_date: log.date || new Date().toISOString(),
          description: `Penggunaan oleh ${log.usedBy || 'Tukang'}: ${log.notes || ''}`.trim(),
          created_by: mandorUuid
        });

        await Promise.all([
          loadProjects(),
          loadMaterials(activeProjId),
          loadMaterialLogs(activeProjId),
          loadTransactions(activeProjId)
        ]);
      }

      triggerNotification('Barang Keluar berhasil dicatat ke database.', 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal mencatat Barang Keluar (Fitur: Akses Cepat - Barang Keluar, Tabel: materials/material_transactions, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: updateMaterialStock/createMaterialTransaction)`, err);
      triggerNotification(`Gagal mencatat Barang Keluar: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    } finally {
      inFlightActionsRef.current.delete(lockKey);
    }
  };

  // 5. BARANG TERPAKAI
  const addBarangTerpakai = async (log: {
    materialId: string;
    amount: number;
    purposeOrWork: string;
    location: string;
    notes: string;
    photos: string[];
    date: string;
  }) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      throw new Error('Pilih proyek terlebih dahulu.');
    }
    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - addBarangTerpakai] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Barang Terpakai: ID Mandor tidak valid.', 'ALERT');
      throw new Error('ID Mandor tidak valid.');
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - addBarangTerpakai] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Barang Terpakai: ID Proyek tidak valid.', 'ALERT');
      throw new Error('ID Proyek tidak valid.');
    }

    const lockKey = `barang_terpakai:${activeProjId}`;
    if (inFlightActionsRef.current.has(lockKey)) return;
    inFlightActionsRef.current.add(lockKey);

    try {
      if (isSupabaseConfigured) {
        const existingMaterials = await materialService.getMaterials(activeProjId);
        const material = existingMaterials.find(m => m.id === log.materialId);

        if (!material) {
          throw new Error('Material tidak ditemukan di database.');
        }

        const newStock = Math.max(0, Number(material.stock || 0) - Number(log.amount || 0));
        await materialService.updateMaterialStock(material.id, newStock);

        await materialService.createMaterialTransaction({
          project_id: activeProjId,
          material_id: material.id,
          type: 'used',
          quantity: Number(log.amount) || 0,
          purpose: log.purposeOrWork || '',
          transaction_date: log.date || new Date().toISOString(),
          description: `Pemakaian di ${log.location || 'Lokasi'}: ${log.notes || ''}`.trim(),
          created_by: mandorUuid
        });

        await Promise.all([
          loadProjects(),
          loadMaterials(activeProjId),
          loadMaterialLogs(activeProjId),
          loadTransactions(activeProjId)
        ]);
      }

      triggerNotification('Barang Terpakai berhasil dicatat ke database.', 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal mencatat Barang Terpakai (Fitur: Akses Cepat - Barang Terpakai, Tabel: materials/material_transactions, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: updateMaterialStock/createMaterialTransaction)`, err);
      triggerNotification(`Gagal mencatat Barang Terpakai: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    } finally {
      inFlightActionsRef.current.delete(lockKey);
    }
  };

  // 6. PAY WORKER
  const payWorker = async (workerId: string, amountPaid: number, method: string, dateStr?: string) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      throw new Error('Pilih proyek terlebih dahulu.');
    }
    const activeProjId = state.activeProjectId;
    const worker = state.workers.find(w => w.id === workerId);
    if (!worker) {
      triggerNotification('Data tukang tidak ditemukan.', 'ALERT');
      throw new Error('Data tukang tidak ditemukan.');
    }

    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - payWorker] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Bayar Upah: ID Mandor tidak valid.', 'ALERT');
      throw new Error('ID Mandor tidak valid.');
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - payWorker] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Bayar Upah: ID Proyek tidak valid.', 'ALERT');
      throw new Error('ID Proyek tidak valid.');
    }

    let newStatus: 'BELUM_DIBAYAR' | 'SEBAGIAN' | 'LUNAS' = worker.status;
    if (amountPaid >= worker.totalWages) {
      newStatus = 'LUNAS';
    } else if (amountPaid > 0) {
      newStatus = 'SEBAGIAN';
    }

    const lockKey = `${activeProjId}:${workerId}`;
    if (payingWorkersRef.current.has(lockKey)) {
      return;
    }
    payingWorkersRef.current.add(lockKey);

    try {
      if (isSupabaseConfigured) {
        const activeProj = state.projects.find(p => p.id === activeProjId);
        const weeks = await projectWeekService.ensureProjectWeeks(activeProjId);
        const targetWeekNum = worker.weekNumber || 2;
        let matchedWeek = weeks.find(w => w.week_number === targetWeekNum);
        if (!matchedWeek && weeks.length > 0) {
          matchedWeek = weeks[0];
        }
        if (!matchedWeek || !matchedWeek.id) {
          throw new Error('Minggu kerja proyek tidak ditemukan di database.');
        }

        const weekId = matchedWeek.id;
        const paymentTimestamp = dateStr || new Date().toISOString();
        const beforeInsertIso = new Date(Date.now() - 5000).toISOString();

        const createdPayment = await workerService.createWorkerPayment({
          project_id: activeProjId,
          week_id: weekId,
          week_worker_id: worker.id,
          worker_id: worker.masterWorkerId || worker.id,
          amount: Number(amountPaid) || 0,
          payment_date: paymentTimestamp,
          payment_method: method || 'Kas Tunai',
          notes: `Pembayaran Upah untuk ${worker.name} (${worker.position})`
        });

        await workerService.updateWeekWorker(worker.id, {
          payment_status: newStatus
        });

        // Cegah transaksi ganda: cek apakah trigger DB atau retry sudah membuat row di transactions
        const existingByRef = await transactionService.findTransactionByReference(
          activeProjId,
          createdPayment.id
        );
        const existingByTrigger = existingByRef
          ? existingByRef
          : await transactionService.findRecentWageTransaction(
              activeProjId,
              worker.name,
              Number(amountPaid) || 0,
              paymentTimestamp,
              beforeInsertIso
            );

        if (!existingByTrigger) {
          await transactionService.createTransaction({
            project_id: activeProjId,
            wallet_id: activeProj?.walletId ?? null,
            transaction_type: 'expense',
            category: 'Upah Tukang',
            amount: Number(amountPaid) || 0,
            recipient: worker.name,
            description: `Pembayaran Upah untuk ${worker.name} (${worker.position})`,
            transaction_date: paymentTimestamp,
            reference_id: createdPayment.id,
            created_by: mandorUuid
          });
        }

        await Promise.all([
          loadProjects(),
          loadWorkers(),
          loadTransactions(activeProjId)
        ]);
      } else {
        setState(prev => ({
          ...prev,
          workers: prev.workers.map(w => w.id === workerId ? { ...w, status: newStatus } : w)
        }));
      }

      triggerNotification(`Pembayaran upah ${worker.name} berhasil dicatat ke database.`, 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal mencatat pembayaran (Fitur: Akses Cepat - Bayar Upah, Tabel: worker_payments/transactions, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: createWorkerPayment/updateWeekWorker/createTransaction)`, err);
      triggerNotification(`Gagal mencatat pembayaran: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    } finally {
      payingWorkersRef.current.delete(lockKey);
    }
  };

  const addNextWeek = async () => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      return;
    }
    try {
      const activeProj = state.projects.find(p => p.id === state.activeProjectId);
      await projectWeekService.addNextProjectWeek(state.activeProjectId, activeProj?.startDate);
      await loadWorkers();
      triggerNotification('Minggu kerja berikutnya berhasil dibuat.', 'INFO');
    } catch (err: any) {
      console.error('Failed to add next week:', err);
      triggerNotification(`Gagal membuat minggu baru: ${err.message || 'Error'}`, 'ALERT');
    }
  };

  // 7. TAMBAH PEKERJA
  const addWorker = async (worker: Omit<Worker, 'id' | 'projectId' | 'totalWages'>) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorUuid = await getMandorUuid(state.currentUser?.name);

    try {
      if (isSupabaseConfigured) {
        let mWorker = masterWorkers.find(
          mw => mw.name.trim().toLowerCase() === worker.name.trim().toLowerCase()
        );
        let mWorkerId = worker.masterWorkerId || mWorker?.id;

        if (!mWorkerId) {
          const createdMW = await workerService.createMasterWorker({
            mandor_id: mandorUuid,
            name: worker.name.trim(),
            job_type: worker.position || 'Tukang',
            daily_rate: Number(worker.dailyRate) || 0,
            is_active: true
          });
          mWorkerId = createdMW.id;
        }

        const targetWeekNum = worker.weekNumber || 2;
        const activeProj = state.projects.find(p => p.id === activeProjId);

        const pWeeks = await projectWeekService.ensureProjectWeeks(
          activeProjId,
          activeProj?.startDate
        );

        let targetWeek = pWeeks.find(pw => pw.week_number === targetWeekNum);
        if (!targetWeek && pWeeks.length > 0) {
          targetWeek = pWeeks[0];
        }

        if (!targetWeek || !targetWeek.id) {
          throw new Error('Minggu proyek belum memiliki week_id dari database.');
        }

        if (worker.weekStartDate || worker.weekEndDate) {
          await projectWeekService.updateProjectWeek(targetWeek.id, {
            week_start: worker.weekStartDate || targetWeek.week_start || undefined,
            week_end: worker.weekEndDate || targetWeek.week_end || undefined
          });
        }

        const weekId = targetWeek.id;
        const notes = worker.notes || `Minggu ${targetWeekNum}`;

        await workerService.assignWorkerToWeek({
          project_id: activeProjId,
          week_id: weekId,
          worker_id: mWorkerId,
          job_type: worker.position,
          daily_rate: Number(worker.dailyRate) || 0,
          work_days: Number(worker.daysWorked) || 0,
          payment_status: worker.status || 'BELUM_DIBAYAR',
          notes: notes
        });

        await loadWorkers();
      }

      triggerNotification(`Pekerja ${worker.name} berhasil ditambahkan ke database.`, 'INFO');
    } catch (err: any) {
      console.error('Failed to add worker:', err);
      triggerNotification(`Gagal menambahkan pekerja: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  // 8. DAILY REPORT
  const addDailyReport = async (report: Omit<DailyReport, 'id' | 'projectId'>) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      return;
    }
    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.name);
    }

    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      console.error('[DATAKU - addDailyReport] ID Mandor tidak valid atau kosong. Mohon coba login kembali.');
      triggerNotification('Gagal mencatat Laporan Harian: ID Mandor tidak valid.', 'ALERT');
      return;
    }

    if (!activeProjId || !isUuidFormat(activeProjId)) {
      console.error('[DATAKU - addDailyReport] ID Proyek aktif tidak valid.');
      triggerNotification('Gagal mencatat Laporan Harian: ID Proyek tidak valid.', 'ALERT');
      return;
    }

    try {
      if (isSupabaseConfigured) {
        await reportService.createDailyReport({
          project_id: activeProjId,
          report_date: report.date || new Date().toISOString().substring(0, 10),
          weather: report.weather || 'Cerah',
          worker_count: Number(report.workerCount) || 0,
          work_description: report.todayWork || '',
          materials_used: report.materialsUsed || report.materialsIn || '',
          obstacles: report.challenges || '',
          notes: report.notes || '',
          created_by: mandorUuid
        });

        await loadDailyReports(activeProjId);
      }

      triggerNotification('Laporan harian berhasil disimpan ke database.', 'INFO');
    } catch (err: any) {
      console.error(`[DATAKU ERROR] Gagal menyimpan laporan harian (Fitur: Akses Cepat - Laporan Harian, Tabel: daily_reports, ProjectID: ${activeProjId}, MandorID: ${mandorUuid}, Operasi: createDailyReport)`, err);
      triggerNotification(`Gagal menyimpan laporan harian: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  // 9. DELETE TRANSACTION
  const deleteTransaction = async (id: string) => {
    try {
      if (isSupabaseConfigured) {
        await transactionService.deleteTransaction(id);
        if (state.activeProjectId) {
          // Normalisasi display_order transaksi yang tersisa
          const remainingData = await transactionService.getTransactions(state.activeProjectId);
          const updates = remainingData.map((t, idx) => ({
            id: t.id,
            display_order: idx + 1
          }));
          if (updates.length > 0) {
            await transactionService.updateTransactionsOrder(updates);
          }
          await Promise.all([
            loadProjects(),
            loadTransactions(state.activeProjectId)
          ]);
        } else {
          await loadProjects();
        }
      } else {
        setState(prev => {
          const filtered = prev.transactions.filter(t => t.id !== id);
          return {
            ...prev,
            transactions: filtered.map((t, idx) => ({ ...t, displayOrder: idx + 1 }))
          };
        });
      }
      triggerNotification('Transaksi berhasil dihapus dari database.', 'INFO');
    } catch (err: any) {
      console.error('Error deleting transaction:', err);
      triggerNotification(`Gagal menghapus transaksi: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const updateTransactionsOrder = async (orderedItems: Transaction[]) => {
    // Update local state immediately for instant, responsive feedback (Optimistic UI)
    // We only update the transactions that were actually reordered
    setState(prev => {
      const updatedMap = new Map(orderedItems.map((item, idx) => [item.id, { ...item, displayOrder: idx + 1 }]));
      const newTransactions = prev.transactions.map(t => {
        const updated = updatedMap.get(t.id);
        return updated ? updated : t;
      });
      
      return {
        ...prev,
        transactions: newTransactions
      };
    });

    if (isSupabaseConfigured) {
      try {
        const payload = orderedItems.map((item, idx) => ({
          id: item.id,
          display_order: idx + 1
        }));
        await transactionService.updateTransactionsOrder(payload);
        // Silent reload to ensure server-side consistency
        if (state.activeProjectId) {
          await loadTransactions(state.activeProjectId);
        }
      } catch (err) {
        console.error('Failed to save manual drag display order:', err);
      }
    }
  };

  const updateTransaction = async (tx: Partial<Transaction> & { id: string }) => {
    try {
      if (!isUuidFormat(tx.id)) {
        throw new Error('Transaction ID tidak valid.');
      }
      if (isSupabaseConfigured) {
        let dbType: string | undefined = undefined;
        if (tx.type === 'DANA_MASUK') dbType = 'income';
        else if (tx.type === 'PENGELUARAN') dbType = 'expense';
        else if (tx.type === 'UPAH_TUKANG') dbType = 'expense';

        await transactionService.updateTransaction(tx.id, {
          wallet_id: tx.walletId,
          category: tx.category,
          amount: tx.amount !== undefined ? Number(tx.amount) : undefined,
          recipient: tx.sourceOrRecipient,
          description: tx.notes,
          transaction_date: tx.date,
          transaction_time: tx.transactionTime,
          transaction_type: dbType,
          preserveTime: true
        });

        await Promise.all([
          loadProjects(),
          state.activeProjectId ? loadTransactions(state.activeProjectId) : Promise.resolve()
        ]);
      } else {
        setState(prev => ({
          ...prev,
          transactions: prev.transactions.map(t => t.id === tx.id ? { ...t, ...tx } : t)
        }));
      }
      triggerNotification('Transaksi berhasil diperbarui.', 'INFO');
    } catch (err: any) {
      console.error('Error updating transaction:', err);
      triggerNotification(`Gagal mengedit transaksi: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const updateMaterialLog = async (log: Partial<MaterialLog> & { id: string }) => {
    try {
      if (!isUuidFormat(log.id)) {
        throw new Error('Material Log ID tidak valid.');
      }
      const existingLog = state.materialLogs.find(l => l.id === log.id);
      if (!existingLog) {
        throw new Error('Log material tidak ditemukan.');
      }

      if (isSupabaseConfigured) {
        const materialId = log.materialId || existingLog.materialId;
        const oldQty = existingLog.amount;
        const newQty = log.amount !== undefined ? Number(log.amount) : oldQty;
        const logType = log.type || existingLog.type;

        // Recalculate stock
        const existingMaterial = state.materials.find(m => m.id === materialId);
        if (existingMaterial) {
          let stockDelta = 0;
          if (logType === 'MASUK') {
            stockDelta = newQty - oldQty;
          } else {
            stockDelta = -(newQty - oldQty);
          }
          if (stockDelta !== 0) {
            const updatedStock = Math.max(0, (existingMaterial.stock || 0) + stockDelta);
            await materialService.updateMaterialStock(existingMaterial.id, updatedStock);
          }
        }

        let dbTxType: string | undefined = undefined;
        if (logType === 'MASUK') dbTxType = 'in';
        else if (logType === 'KELUAR') dbTxType = 'out';
        else if (logType === 'TERPAKAI') dbTxType = 'used';

        await materialService.updateMaterialTransaction(log.id, {
          quantity: newQty,
          unit_price: log.pricePerUnit !== undefined ? Number(log.pricePerUnit) : existingLog.pricePerUnit,
          supplier: log.supplier !== undefined ? log.supplier : existingLog.supplier,
          purpose: log.purposeOrWork || log.notes || existingLog.purposeOrWork || existingLog.notes,
          transaction_date: log.date || existingLog.date,
          description: log.notes !== undefined ? log.notes : existingLog.notes,
          transaction_type: dbTxType
        });

        if (state.activeProjectId) {
          await Promise.all([
            loadMaterials(state.activeProjectId),
            loadMaterialLogs(state.activeProjectId),
            loadTransactions(state.activeProjectId)
          ]);
        }
      }
      triggerNotification('Log material berhasil diperbarui.', 'INFO');
    } catch (err: any) {
      console.error('Error updating material log:', err);
      triggerNotification(`Gagal mengedit log material: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const deleteMaterialLog = async (id: string) => {
    try {
      if (!isUuidFormat(id)) {
        throw new Error('Material Log ID tidak valid.');
      }
      const existingLog = state.materialLogs.find(l => l.id === id);

      if (isSupabaseConfigured) {
        if (existingLog) {
          const existingMaterial = state.materials.find(m => m.id === existingLog.materialId);
          if (existingMaterial) {
            let revertDelta = 0;
            if (existingLog.type === 'MASUK') {
              revertDelta = -existingLog.amount;
            } else {
              revertDelta = existingLog.amount;
            }
            const revertedStock = Math.max(0, (existingMaterial.stock || 0) + revertDelta);
            await materialService.updateMaterialStock(existingMaterial.id, revertedStock);
          }
        }

        await materialService.deleteMaterialTransaction(id);

        if (state.activeProjectId) {
          await Promise.all([
            loadMaterials(state.activeProjectId),
            loadMaterialLogs(state.activeProjectId)
          ]);
        }
      } else {
        setState(prev => ({
          ...prev,
          materialLogs: prev.materialLogs.filter(l => l.id !== id)
        }));
      }
      triggerNotification('Log material berhasil dihapus.', 'INFO');
    } catch (err: any) {
      console.error('Error deleting material log:', err);
      triggerNotification(`Gagal menghapus log material: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  // 10. DELETE DAILY REPORT
  const deleteDailyReport = async (id: string) => {
    try {
      if (isSupabaseConfigured) {
        const { error } = await supabase.from('daily_reports').delete().eq('id', id);
        if (error) throw error;
        if (state.activeProjectId) {
          await loadDailyReports(state.activeProjectId);
        }
      } else {
        setState(prev => ({
          ...prev,
          dailyReports: prev.dailyReports.filter(r => r.id !== id)
        }));
      }
      triggerNotification('Laporan harian berhasil dihapus dari database.', 'INFO');
    } catch (err: any) {
      console.error('Error deleting daily report:', err);
      triggerNotification(`Gagal menghapus laporan harian: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const markNotificationsRead = () => {
    setState(prev => ({
      ...prev,
      notifications: prev.notifications.map(n => ({ ...n, isRead: true }))
    }));
  };

  const clearAllState = () => {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
    setState({
      currentUser: initialCurrentUser,
      projects: [],
      activeProjectId: null,
      transactions: [],
      materials: [],
      materialLogs: [],
      workers: [],
      dailyReports: [],
      projectWeeks: [],
      notifications: initialNotifications
    });
    loadProjects();
    loadWorkers();
  };

  const updateWorker = async (updatedWorker: Worker) => {
    try {
      if (isSupabaseConfigured) {
        let targetWeekId: string | undefined = undefined;
        if (updatedWorker.weekNumber && updatedWorker.projectId) {
          const weeks = await projectWeekService.ensureProjectWeeks(updatedWorker.projectId);
          const matchedWeek = weeks.find(w => w.week_number === updatedWorker.weekNumber);
          if (!matchedWeek) {
            throw new Error('Minggu kerja belum tersedia untuk proyek ini.');
          }
          targetWeekId = matchedWeek.id;

          if (updatedWorker.weekStartDate || updatedWorker.weekEndDate) {
            await projectWeekService.updateProjectWeek(matchedWeek.id, {
              week_start: updatedWorker.weekStartDate || matchedWeek.week_start || undefined,
              week_end: updatedWorker.weekEndDate || matchedWeek.week_end || undefined
            });
          }
        }

        const weekWorkerPayload: any = {
          work_days: updatedWorker.daysWorked,
          daily_rate: updatedWorker.dailyRate,
          payment_status: updatedWorker.status,
          notes: updatedWorker.notes,
          job_type: updatedWorker.position
        };

        if (targetWeekId) {
          weekWorkerPayload.week_id = targetWeekId;
        }

        await workerService.updateWeekWorker(updatedWorker.id, weekWorkerPayload);

        const existingPayments = await workerService.getWorkerPayments(updatedWorker.projectId);
        const matchedPayment = existingPayments.find(p =>
          p.week_worker_id
            ? p.week_worker_id === updatedWorker.id
            : Boolean(updatedWorker.masterWorkerId && p.worker_id === updatedWorker.masterWorkerId && p.project_id === updatedWorker.projectId)
        );

        const netWages = (updatedWorker.daysWorked * updatedWorker.dailyRate) + (updatedWorker.bonus || 0) - (updatedWorker.potongan || 0);

        if (matchedPayment) {
          await workerService.updateWorkerPayment(matchedPayment.id, {
            payment_date: updatedWorker.paymentDate || matchedPayment.payment_date,
            payment_method: updatedWorker.paymentMethod || matchedPayment.payment_method,
            notes: updatedWorker.notes || matchedPayment.notes,
            receipt_attachment_id: updatedWorker.attachmentUrl !== undefined ? updatedWorker.attachmentUrl : matchedPayment.receipt_attachment_id
          });
        } else if (updatedWorker.paymentDate || updatedWorker.status === 'LUNAS' || updatedWorker.status === 'SEBAGIAN') {
          await workerService.createWorkerPayment({
            project_id: updatedWorker.projectId,
            week_id: targetWeekId || null,
            week_worker_id: updatedWorker.id,
            worker_id: updatedWorker.masterWorkerId || '',
            amount: netWages,
            payment_date: updatedWorker.paymentDate || new Date().toISOString().substring(0, 10),
            payment_method: updatedWorker.paymentMethod || 'Kas Tunai',
            notes: updatedWorker.notes || '',
            receipt_attachment_id: updatedWorker.attachmentUrl || null
          });
        }

        if (updatedWorker.masterWorkerId) {
          await workerService.updateMasterWorker(updatedWorker.masterWorkerId, {
            name: updatedWorker.name,
            daily_rate: updatedWorker.dailyRate,
            job_type: updatedWorker.position
          });
        }

        await Promise.all([
          loadProjects(),
          loadWorkers(),
          state.activeProjectId ? loadTransactions(state.activeProjectId) : Promise.resolve()
        ]);
      } else {
        setState(prev => ({
          ...prev,
          workers: prev.workers.map(w => w.id === updatedWorker.id ? updatedWorker : w)
        }));
      }
      triggerNotification(`Data upah ${updatedWorker.name} berhasil diperbarui.`, 'INFO');
    } catch (err: any) {
      console.error('Failed to update worker:', err);
      triggerNotification(`Gagal memperbarui data pekerja: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const deleteWorker = async (id: string) => {
    try {
      if (isSupabaseConfigured) {
        await workerService.deleteWeekWorker(id);
        await loadWorkers();
      } else {
        setState(prev => ({
          ...prev,
          workers: prev.workers.filter(w => w.id !== id)
        }));
      }
      triggerNotification('Pekerja berhasil dihapus dari daftar.', 'INFO');
    } catch (err: any) {
      console.error('Failed to delete worker:', err);
      triggerNotification(`Gagal menghapus pekerja: ${err.message || 'Error'}`, 'ALERT');
    }
  };

  const deleteMasterWorker = async (id: string) => {
    try {
      if (isSupabaseConfigured) {
        await workerService.deleteMasterWorker(id);
        await loadWorkers();
      } else {
        setMasterWorkers(prev => prev.filter(mw => mw.id !== id));
      }
      triggerNotification('Data master tukang berhasil dihapus.', 'INFO');
    } catch (err: any) {
      console.error('Failed to delete master worker:', err);
      triggerNotification(err.message || 'Gagal menghapus data master tukang.', 'ALERT');
      throw err;
    }
  };

  const updateMaterial = async (updatedMat: Material) => {
    try {
      if (isSupabaseConfigured) {
        const { error } = await supabase
          .from('materials')
          .update({
            name: updatedMat.name,
            category: updatedMat.category,
            stock: updatedMat.stock,
            unit: updatedMat.unit,
            minimum_stock: updatedMat.minStock,
            updated_at: new Date().toISOString()
          })
          .eq('id', updatedMat.id);

        if (error) throw error;
        if (state.activeProjectId) {
          await loadMaterials(state.activeProjectId);
        }
      } else {
        setState(prev => ({
          ...prev,
          materials: prev.materials.map(m => m.id === updatedMat.id ? updatedMat : m)
        }));
      }
      triggerNotification(`Data stok ${updatedMat.name} diperbarui.`, 'INFO');
    } catch (err: any) {
      console.error('Gagal memperbarui material:', err);
      triggerNotification(`Gagal memperbarui material: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const deleteMaterial = async (id: string) => {
    try {
      if (isSupabaseConfigured) {
        const { error } = await supabase.from('materials').delete().eq('id', id);
        if (error) throw error;
        if (state.activeProjectId) {
          await Promise.all([
            loadMaterials(state.activeProjectId),
            loadMaterialLogs(state.activeProjectId)
          ]);
        }
      } else {
        setState(prev => ({
          ...prev,
          materials: prev.materials.filter(m => m.projectId !== id),
          materialLogs: prev.materialLogs.filter(l => l.materialId !== id)
        }));
      }
      triggerNotification('Material berhasil dihapus.', 'INFO');
    } catch (err: any) {
      console.error('Gagal menghapus material:', err);
      triggerNotification(`Gagal menghapus material: ${err.message || 'Error'}`, 'ALERT');
      throw err;
    }
  };

  const updateCurrentUser = async (user: User) => {
    setState(prev => ({
      ...prev,
      currentUser: user
    }));
    localStorage.setItem("dataku_user", user.name);

    if (isSupabaseConfigured && user.id) {
      try {
        await appSettingsService.saveSettings(user.id, identityConfig, printSettings, user);
        // Refetch and re-apply newest settings record to ensure state is single-source
        const dbRow = await appSettingsService.fetchSettings(user.id);
        if (dbRow) applySettingsToState(dbRow);
      } catch (err) {
        console.error('[DATAKU] Failed to sync updated profile to app_settings:', err);
      }
    }
  };

  const restoreAllState = (newState: AppState) => {
    setState(newState);
  };

  return (
    <AppContext.Provider
      value={{
        state,
        identityConfig,
        updateIdentityConfig,
        resetIdentityConfig,
        saveIdentityConfig,
        printSettings,
        updatePrintSettings,
        savePrintSettings,
        masterWorkers,
        loadWorkers,
        addNextWeek,
        loginUser,
        logoutUser,
        addProject,
        setActiveProject,
        archiveProject,
        updateProject,
        deleteProject,
        addDanaMasuk,
        addPengeluaran,
        addBarangMasuk,
        addBarangKeluar,
        addBarangTerpakai,
        payWorker,
        addWorker,
        addDailyReport,
        deleteTransaction,
        updateTransaction,
        updateTransactionsOrder,
        updateMaterialLog,
        deleteMaterialLog,
        deleteDailyReport,
        markNotificationsRead,
        triggerNotification,
        clearAllState,
        updateWorker,
        deleteWorker,
        deleteMasterWorker,
        updateMaterial,
        deleteMaterial,
        updateCurrentUser,
        restoreAllState
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
