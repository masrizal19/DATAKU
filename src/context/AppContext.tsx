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
import {
  getMandorUuid,
  MANDOR_PAUJI_UID,
  DEFAULT_MANDOR_USERNAME,
  resolveMandorDisplayName
} from '../services/userService';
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
  loginUser: (emailOrPhone: string, mandorIdFromAuth?: string, displayNameFromAuth?: string) => void;
  logoutUser: () => void;
  addProject: (proj: Omit<Project, 'id' | 'isArchived' | 'isActive'>) => Promise<void>;
  refreshProjects: () => Promise<void>;
  setActiveProject: (id: string) => void;
  archiveProject: (id: string) => Promise<void>;
  updateProject: (proj: Project) => Promise<void>;
  configureProjectWalletAndBudget: (params: {
    projectId: string;
    walletId?: string | null;
    budgetAmount: number;
    createNewWallet?: boolean;
    newWalletName?: string;
  }) => Promise<{ walletId: string | null; budget: number }>;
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
    const loggedUsername = (localStorage.getItem("dataku_user") || DEFAULT_MANDOR_USERNAME).trim();
    const savedActiveProject = localStorage.getItem(ACTIVE_PROJECT_KEY) || null;

    const storedMandorId = localStorage.getItem("dataku_mandor_id");
    const initialMandorId = (storedMandorId && isUuidFormat(storedMandorId))
      ? storedMandorId
      : (loggedUsername.toUpperCase() === DEFAULT_MANDOR_USERNAME ? MANDOR_PAUJI_UID : '');
    const initialDisplayName = resolveMandorDisplayName(
      localStorage.getItem("dataku_display_name") || loggedUsername,
      initialMandorId
    );

    return {
      currentUser: isAuthenticated ? {
        id: initialMandorId,
        username: loggedUsername,
        displayName: initialDisplayName,
        name: initialDisplayName,
        photo: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?w=150&auto=format&fit=crop&q=80',
        phone: '0812-3456-7890',
        email: 'pauji.mandor@dataku.com'
      } : null,
      projects: [],
      activeProjectId: savedActiveProject,
      transactions: [],
      walletTransfers: [],
      wallets: [],
      projectWallets: [],
      cashSummary: null,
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

      const resolvedUid = dbRow.mandor_id || prev.currentUser.id;
      const authUsername =
        prev.currentUser.username ||
        localStorage.getItem('dataku_user') ||
        DEFAULT_MANDOR_USERNAME;
      const nextDisplayName = resolveMandorDisplayName(
        dbRow.full_name || dbRow.username || prev.currentUser.displayName || prev.currentUser.name,
        resolvedUid,
        dbRow.display_name || dbRow.settings?.display_name
      );

      const updatedUser: User = {
        ...prev.currentUser,
        id: resolvedUid,
        username: authUsername,
        displayName: nextDisplayName,
        name: nextDisplayName,
        photo: dbRow.settings?.avatar_url || dbRow.avatar_url || dbRow.logo_url || prev.currentUser.photo || 'https://images.unsplash.com/photo-1560250097-0b93528c311a?w=150&auto=format&fit=crop&q=80',
        phone: dbRow.phone || prev.currentUser.phone || '0812-3456-7890',
        email: dbRow.email || prev.currentUser.email || 'pauji.mandor@dataku.com',
        address: dbRow.address || prev.currentUser.address || '',
        company: dbRow.company_name || prev.currentUser.company || '',
        jobTitle: dbRow.job_title || prev.currentUser.jobTitle || ''
      };

      const hasChanged = 
        prev.currentUser.name !== updatedUser.name ||
        prev.currentUser.displayName !== updatedUser.displayName ||
        prev.currentUser.username !== updatedUser.username ||
        prev.currentUser.phone !== updatedUser.phone ||
        prev.currentUser.email !== updatedUser.email ||
        prev.currentUser.address !== updatedUser.address ||
        prev.currentUser.company !== updatedUser.company ||
        prev.currentUser.jobTitle !== updatedUser.jobTitle ||
        prev.currentUser.photo !== updatedUser.photo;

      if (hasChanged) {
        if (updatedUser.displayName) {
          localStorage.setItem("dataku_display_name", updatedUser.displayName);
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

  // Helper untuk memisahkan transaction_date (YYYY-MM-DD) & transaction_time (HH:mm:ss WIB)
  const extractDateAndTime = useCallback((raw?: string) => {
    const now = new Date();
    const fallbackDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now);
    const fallbackTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(now);

    if (!raw) {
      return { datePart: fallbackDate, timePart: fallbackTime };
    }
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      return { datePart: str, timePart: fallbackTime };
    }
    const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})T(\d{1,2}:\d{2}(?::\d{2})?)/);
    if (isoMatch && (str.endsWith('+07:00') || !/(Z|[+-]\d{2}:\d{2})$/.test(str))) {
      const tParts = isoMatch[2].split(':');
      const normalizedTime = `${tParts[0].padStart(2, '0')}:${tParts[1]}:${tParts[2] || '00'}`;
      return { datePart: isoMatch[1], timePart: normalizedTime };
    }
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      const datePart = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(parsed);
      const timePart = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).format(parsed);
      return { datePart, timePart };
    }
    return { datePart: str.substring(0, 10) || fallbackDate, timePart: fallbackTime };
  }, []);

  // Domain loader for authoritative cash summary via RPC get_dataku_cash_summary
  const loadCashSummary = useCallback(async (projectId: string, walletId?: string | null) => {
    if (!isSupabaseConfigured || !projectId) return;
    try {
      const currentUser = currentUserRef.current;
      const effectiveUserId = (currentUser?.id && isUuidFormat(currentUser.id))
        ? currentUser.id
        : MANDOR_PAUJI_UID;
      const resolvedWalletId = await transactionService.resolveProjectWalletId(projectId, walletId);
      const summary = await transactionService.getCashSummary(projectId, resolvedWalletId, effectiveUserId);
      setState(prev => {
        if (
          prev.cashSummary?.projectId === summary?.projectId &&
          prev.cashSummary?.totalIncome === summary?.totalIncome &&
          prev.cashSummary?.totalExpense === summary?.totalExpense &&
          prev.cashSummary?.balance === summary?.balance &&
          prev.cashSummary?.walletId === summary?.walletId &&
          prev.cashSummary?.source === summary?.source
        ) {
          return prev;
        }
        return {
          ...prev,
          cashSummary: summary
        };
      });
    } catch (err) {
      console.warn('Error loading cash summary via RPC:', err);
    }
  }, []);

  // Domain loader for Notifications (gracefully preserves local notifications if table missing)
  const loadNotifications = useCallback(async (projectId: string) => {
    if (!isSupabaseConfigured || !projectId || !isUuidFormat(projectId)) return;
    try {
      const currentUser = currentUserRef.current;
      const effectiveUserId = (currentUser?.id && isUuidFormat(currentUser.id))
        ? currentUser.id
        : MANDOR_PAUJI_UID;

      let { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error && (error.code === '42703' || error.code === 'PGRST204' || String(error.message || '').includes('project_id'))) {
        ({ data, error } = await supabase
          .from('notifications')
          .select('*')
          .eq('user_id', effectiveUserId)
          .order('created_at', { ascending: false })
          .limit(50));
      }

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return;
        }
        return;
      }

      if (Array.isArray(data) && data.length > 0) {
        const dbNotifs: Notification[] = data.map((n: any) => ({
          id: String(n.id),
          projectId: n.project_id || projectId,
          message: n.message || n.title || '',
          date: n.created_at || n.date || new Date().toISOString(),
          isRead: Boolean(n.is_read ?? n.read ?? false),
          type: (String(n.type || 'INFO').toUpperCase() as 'WARNING' | 'ALERT' | 'INFO')
        }));

        setState(prev => {
          const existingIds = new Set(dbNotifs.map(n => n.id));
          const localOnly = prev.notifications.filter(n => !existingIds.has(n.id) && n.id.startsWith('NT-'));
          return {
            ...prev,
            notifications: [...localOnly, ...dbNotifs]
          };
        });
      }
    } catch {
      // ignore if notifications table not deployed
    }
  }, []);

  // Domain loader for Transactions, Wallet Transfers, Wallets & Cash Summary
  const loadTransactions = useCallback(async (projectId: string, preferredWalletId?: string | null) => {
    if (!isSupabaseConfigured || !projectId) return;
    try {
      const currentUser = currentUserRef.current;
      const effectiveUserId = (currentUser?.id && isUuidFormat(currentUser.id))
        ? currentUser.id
        : MANDOR_PAUJI_UID;
      const explicitWalletId = await transactionService.resolveProjectWalletId(projectId, preferredWalletId);
      const [data, rawTransfers, rawWallets] = await Promise.all([
        transactionService.getTransactions(projectId, explicitWalletId, effectiveUserId),
        transactionService.getWalletTransfers(projectId, explicitWalletId, effectiveUserId),
        transactionService.getWallets(projectId)
      ]);
      const mapped = data.map(st => mapSupabaseTransactionToApp(st, projectId));
      const mappedTransfers: WalletTransfer[] = rawTransfers.map(tr => ({
        id: tr.id,
        projectId: tr.project_id ?? projectId,
        fromWalletId: tr.from_wallet_id ?? null,
        toWalletId: tr.to_wallet_id ?? null,
        amount: Number(tr.amount) || 0,
        date: tr.transaction_date || tr.transfer_date || tr.created_at || new Date().toISOString(),
        description: tr.description || '',
        createdAt: tr.created_at
      }));
      const mappedWallets: Wallet[] = rawWallets.map(w => ({
        id: w.id,
        projectId: w.project_id ?? projectId,
        name: w.name || '',
        balance: Number(w.balance) || 0,
        initialBalance: w.initial_balance !== undefined ? Number(w.initial_balance) || 0 : undefined,
        updatedAt: w.updated_at
      }));

      const matchedWalletId = explicitWalletId || mappedWallets[0]?.id || null;
      const summary = await transactionService.getCashSummary(projectId, matchedWalletId, effectiveUserId);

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
        const sameSummary =
          prev.cashSummary?.projectId === summary?.projectId &&
          prev.cashSummary?.totalIncome === summary?.totalIncome &&
          prev.cashSummary?.totalExpense === summary?.totalExpense &&
          prev.cashSummary?.balance === summary?.balance &&
          prev.cashSummary?.walletId === summary?.walletId;

        if (sameTx && sameTransfers && sameWallets && sameSummary) {
          return prev;
        }
        return {
          ...prev,
          transactions: mapped,
          walletTransfers: mappedTransfers,
          wallets: mappedWallets,
          cashSummary: summary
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

      const mandorUuid =
        (currentUser?.id && isUuidFormat(currentUser.id))
          ? currentUser.id
          : ((await getMandorUuid(currentUser?.username || currentUser?.name)) || MANDOR_PAUJI_UID);
      const [data, projectWalletsList] = await Promise.all([
        projectService.getProjects(mandorUuid),
        projectService.getProjectWallets(undefined, mandorUuid)
      ]);

      const storedActiveId = localStorage.getItem(ACTIVE_PROJECT_KEY);
      const pwByProjectId = new Map(
        projectWalletsList.map(pw => [pw.project_id, pw])
      );

      const mapped = data.map(p => mapSupabaseProjectToProject(p, storedActiveId, pwByProjectId.get(p.id) || null));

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
        projectWallets: projectWalletsList,
        activeProjectId: nextActiveId
      }));

      if (nextActiveId) {
        const nextActiveProj = updatedProjects.find(p => p.id === nextActiveId);
        await Promise.all([
          loadTransactions(nextActiveId, nextActiveProj?.walletId ?? null),
          loadMaterials(nextActiveId),
          loadMaterialLogs(nextActiveId),
          loadDailyReports(nextActiveId),
          loadNotifications(nextActiveId),
          loadWorkers()
        ]);
      }
    } catch (err: any) {
      console.error('Error loading projects from dataku_project_wallets:', err);
    }
  }, [loadTransactions, loadMaterials, loadMaterialLogs, loadDailyReports, loadNotifications, loadWorkers]);

  const refreshProjectState = useCallback(async (
    projectId: string,
    opts?: { includeMaterials?: boolean; includeWorkers?: boolean; walletId?: string | null }
  ) => {
    if (!isSupabaseConfigured || !projectId) return;
    await projectService.syncAllLinkedProjectWallets();
    const resolvedWalletId = await transactionService.resolveProjectWalletId(projectId, opts?.walletId);
    const tasks: Promise<any>[] = [
      loadProjects(),
      loadTransactions(projectId, resolvedWalletId),
      loadCashSummary(projectId, resolvedWalletId),
      loadNotifications(projectId)
    ];
    if (opts?.includeMaterials) {
      tasks.push(loadMaterials(projectId), loadMaterialLogs(projectId));
    }
    if (opts?.includeWorkers) {
      tasks.push(loadWorkers());
    }
    await Promise.all(tasks);
  }, [loadProjects, loadTransactions, loadCashSummary, loadNotifications, loadMaterials, loadMaterialLogs, loadWorkers]);

  // Set Active Project handler: bersihkan state proyek sebelumnya agar wallet/transaksi tidak bocor lintas proyek
  const setActiveProject = useCallback((id: string) => {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    activeProjectIdRef.current = id;
    setState(prev => ({
      ...prev,
      activeProjectId: id,
      transactions: [],
      walletTransfers: [],
      wallets: [],
      cashSummary: null,
      materials: [],
      materialLogs: [],
      dailyReports: [],
      projects: prev.projects.map(p => ({
        ...p,
        isActive: p.id === id
      }))
    }));
    if (isSupabaseConfigured && id) {
      loadProjects();
    }
  }, [loadProjects]);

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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_project_wallets' }, () => {
        if (activeProjectIdRef.current) {
          refreshProjectState(activeProjectIdRef.current);
        } else {
          loadProjects();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => {
        if (activeProjectIdRef.current) {
          refreshProjectState(activeProjectIdRef.current);
        } else {
          loadProjects();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wallet_transfers' }, () => {
        if (activeProjectIdRef.current) {
          refreshProjectState(activeProjectIdRef.current);
        } else {
          loadProjects();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'funds' }, () => {
        if (activeProjectIdRef.current) {
          refreshProjectState(activeProjectIdRef.current);
        } else {
          loadProjects();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'materials' }, () => {
        if (activeProjectIdRef.current) loadMaterials(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'material_transactions' }, () => {
        if (activeProjectIdRef.current) {
          refreshProjectState(activeProjectIdRef.current, { includeMaterials: true });
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_reports' }, () => {
        if (activeProjectIdRef.current) loadDailyReports(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
        if (activeProjectIdRef.current) loadNotifications(activeProjectIdRef.current);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_workers' }, () => {
        loadWorkers();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_week_workers' }, () => {
        loadWorkers();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_worker_payments' }, () => {
        if (activeProjectIdRef.current) {
          refreshProjectState(activeProjectIdRef.current, { includeWorkers: true });
        } else {
          loadWorkers();
          loadProjects();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dataku_project_weeks' }, () => {
        loadWorkers();
      })
      .subscribe();
      
    return () => {
        supabase.removeChannel(channel);
    };
  }, [loadProjects, loadMaterials, loadDailyReports, loadNotifications, loadWorkers, refreshProjectState]);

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

  const loginUser = (username: string, mandorIdFromAuth?: string, displayNameFromAuth?: string) => {
    const authUsername = (username || DEFAULT_MANDOR_USERNAME).trim().toUpperCase();
    localStorage.setItem("dataku_auth", "true");
    localStorage.setItem("dataku_user", authUsername);
    const preferredUid =
      authUsername === DEFAULT_MANDOR_USERNAME
        ? MANDOR_PAUJI_UID
        : (mandorIdFromAuth && isUuidFormat(mandorIdFromAuth) ? mandorIdFromAuth : '');
    if (preferredUid && isUuidFormat(preferredUid)) {
      localStorage.setItem("dataku_mandor_id", preferredUid);
    }
    const storedId = localStorage.getItem("dataku_mandor_id");
    const validMandorId = (storedId && isUuidFormat(storedId))
      ? storedId
      : preferredUid;
    const resolvedDisplayName = resolveMandorDisplayName(authUsername, validMandorId, displayNameFromAuth);
    localStorage.setItem("dataku_display_name", resolvedDisplayName);

    setState(prev => ({
      ...prev,
      currentUser: {
        id: validMandorId,
        username: authUsername,
        displayName: resolvedDisplayName,
        name: resolvedDisplayName,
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
    localStorage.removeItem("dataku_display_name");
    localStorage.removeItem("dataku_mandor_id");
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
    setState(prev => ({ ...prev, currentUser: null, projects: [], projectWallets: [], activeProjectId: null }));
    window.location.reload();
  };

  // 1. BUAT PROYEK BARU
  const addProject = async (proj: Omit<Project, 'id' | 'isArchived' | 'isActive'>) => {
    try {
      const mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
      const initialBudget = Math.max(0, Number(proj.budget) || 0);
      const created = await projectService.createProject({
        name: proj.name,
        owner_name: proj.owner,
        location: proj.location,
        start_date: proj.startDate,
        target_date: proj.targetDate,
        budget: initialBudget,
        budget_amount: initialBudget,
        wallet_id: proj.walletId || null,
        description: proj.notes || '',
        status: 'active',
        created_by: mandorUuid
      });

      localStorage.setItem(ACTIVE_PROJECT_KEY, created.id);
      triggerNotification(`Proyek "${created.name}" berhasil dibuat.`, 'INFO');
      await refreshProjectState(created.id, { walletId: created.wallet_id ?? null });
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
      let mandorUuid = state.currentUser?.id;
      if (!mandorUuid || !isUuidFormat(mandorUuid)) {
        mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
      }
      const normalizedBudget = Math.max(0, Number(proj.budget) || 0);
      const updated = await projectService.updateProject(proj.id, {
        name: proj.name,
        owner_name: proj.owner,
        location: proj.location,
        start_date: proj.startDate,
        target_date: proj.targetDate,
        budget: normalizedBudget,
        budget_amount: normalizedBudget,
        wallet_id: proj.walletId ?? undefined,
        user_id: mandorUuid || null,
        description: proj.notes,
        status: proj.isArchived ? 'archived' : 'active'
      });

      triggerNotification(`Proyek "${proj.name}" berhasil diperbarui.`, 'INFO');
      if (state.activeProjectId === proj.id) {
        await refreshProjectState(proj.id, { walletId: updated.wallet_id ?? proj.walletId ?? null });
      } else {
        await loadProjects();
      }
    } catch (err: any) {
      console.error('Gagal memperbarui proyek:', err);
      triggerNotification(`Gagal memperbarui proyek: ${err?.message || 'Terjadi kesalahan sistem'}`, 'ALERT');
      throw err;
    }
  };

  const configureProjectWalletAndBudget = async (params: {
    projectId: string;
    walletId?: string | null;
    budgetAmount: number;
    createNewWallet?: boolean;
    newWalletName?: string;
  }): Promise<{ walletId: string | null; budget: number }> => {
    if (!params.projectId || !isUuidFormat(params.projectId)) {
      throw new Error('ID Proyek tidak valid.');
    }

    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
    }

    const safeBudget = Math.max(0, Number(params.budgetAmount) || 0);
    const targetProj = state.projects.find(p => p.id === params.projectId);
    let finalWalletId = params.walletId && isUuidFormat(params.walletId) ? params.walletId.trim() : null;

    if (params.createNewWallet || !finalWalletId) {
      const createdWallet = await projectService.createWalletForProject({
        project_id: params.projectId,
        name: (params.newWalletName || `Kas ${targetProj?.name || 'Proyek'}`).trim(),
        user_id: mandorUuid || null,
        initial_balance: 0
      });
      if (!createdWallet?.id || !isUuidFormat(createdWallet.id)) {
        throw new Error('Gagal membuat wallet baru: ID wallet tidak valid dari database.');
      }
      finalWalletId = createdWallet.id.trim();
    }

    if (!finalWalletId || !isUuidFormat(finalWalletId)) {
      throw new Error('Wallet ID tidak valid atau belum dipilih.');
    }

    const synced = await projectService.upsertProjectWalletConfig({
      project_id: params.projectId,
      wallet_id: finalWalletId,
      budget_amount: safeBudget,
      user_id: mandorUuid || null
    });

    const resolvedWallet = synced.projectWallet?.wallet_id || synced.project?.wallet_id || finalWalletId;
    if (!resolvedWallet || !isUuidFormat(resolvedWallet)) {
      throw new Error('Wallet belum terhubung di database (dataku_project_wallets).');
    }

    const freshProjectWallets = await projectService.getProjectWallets();
    setState(prev => ({
      ...prev,
      projectWallets: freshProjectWallets,
      projects: prev.projects.map(p =>
        p.id === params.projectId
          ? { ...p, walletId: resolvedWallet, budget: safeBudget }
          : p
      )
    }));

    if (state.activeProjectId === params.projectId) {
      await refreshProjectState(params.projectId, { walletId: resolvedWallet });
    } else {
      await Promise.all([
        loadProjects(),
        loadNotifications(params.projectId),
        state.activeProjectId ? loadTransactions(state.activeProjectId) : Promise.resolve()
      ]);
    }

    triggerNotification(
      `Wallet & Budget proyek "${targetProj?.name || ''}" berhasil dihubungkan & disimpan.`,
      'INFO'
    );

    return { walletId: resolvedWallet, budget: safeBudget };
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
    const normalizedAmount = Number(tx.amount);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      triggerNotification('Nominal Dana Masuk harus lebih besar dari 0.', 'WARNING');
      throw new Error('Nominal Dana Masuk harus lebih besar dari 0.');
    }

    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
        const dbPwWalletId = state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId);
        const { datePart, timePart } = extractDateAndTime(tx.date);

        const savedTx = await transactionService.createTransaction({
          project_id: activeProjId,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid,
          transaction_type: 'income',
          category: tx.category || 'Dana Masuk',
          amount: normalizedAmount,
          recipient: tx.sourceOrRecipient || 'Pemilik Proyek',
          description: tx.notes || '',
          transaction_date: datePart,
          transaction_time: timePart,
          created_by: mandorUuid
        });

        if (!savedTx?.id) {
          throw new Error('Transaksi Dana Masuk tidak tersimpan di database.');
        }

        try {
          await fundService.createFund({
            project_id: activeProjId,
            amount: normalizedAmount,
            source: tx.sourceOrRecipient || 'Pemilik Proyek',
            payment_method: tx.paymentMethod || 'Kas Tunai',
            transaction_date: datePart,
            description: tx.notes || '',
            created_by: mandorUuid
          });
        } catch (fErr) {
          console.warn('Optional fund record insert notice:', fErr);
        }

        await refreshProjectState(activeProjId, { walletId: resolvedWalletId });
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

      triggerNotification(`Dana Masuk sebesar Rp ${normalizedAmount.toLocaleString('id-ID')} berhasil disimpan ke database.`, 'INFO');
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
    const normalizedAmount = Number(tx.amount);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      triggerNotification('Nominal Pengeluaran harus lebih besar dari 0.', 'WARNING');
      throw new Error('Nominal Pengeluaran harus lebih besar dari 0.');
    }

    const activeProjId = state.activeProjectId;
    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
        const dbPwWalletId = state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId);
        const { datePart, timePart } = extractDateAndTime(tx.date);

        const savedTx = await transactionService.createTransaction({
          project_id: activeProjId,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid,
          transaction_type: 'expense',
          category: tx.category || 'Pengeluaran',
          amount: normalizedAmount,
          recipient: tx.sourceOrRecipient || 'Penerima',
          description: tx.notes || '',
          transaction_date: datePart,
          transaction_time: timePart,
          created_by: mandorUuid
        });

        if (!savedTx?.id) {
          throw new Error('Transaksi Pengeluaran tidak tersimpan di database.');
        }

        await refreshProjectState(activeProjId, { walletId: resolvedWalletId });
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

      triggerNotification(`Pengeluaran sebesar Rp ${normalizedAmount.toLocaleString('id-ID')} berhasil disimpan ke database.`, 'INFO');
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
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
      let resolvedWalletId: string | null = null;
      if (isSupabaseConfigured) {
        const activeProj = state.projects.find(p => p.id === activeProjId);
        const dbPwWalletId = state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        resolvedWalletId = await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId);
        const { datePart, timePart } = extractDateAndTime(log.date);
        const txTimestamp = `${datePart}T${timePart}+07:00`;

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

        const beforeInsertIso = new Date(Date.now() - 5000).toISOString();

        const createdMatLog = await materialService.createMaterialTransaction({
          project_id: activeProjId,
          material_id: material.id,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid,
          type: 'in',
          quantity: Number(log.amount) || 0,
          unit_price: Number(log.pricePerUnit) || 0,
          supplier: log.supplier || '',
          purpose: log.notes || '',
          transaction_date: datePart,
          transaction_time: timePart,
          description: log.notes || '',
          created_by: mandorUuid
        });

        if (log.payWithProjectFunds && log.amount > 0 && log.pricePerUnit > 0) {
          const totalCost = Number(log.amount) * Number(log.pricePerUnit);
          const recipientName = log.supplier || 'Toko Material';

          // Cegah transaksi ganda jika trigger DB sudah membuat pengeluaran pembelian barang
          const existingByRef = await transactionService.findTransactionByReference(
            activeProjId,
            createdMatLog.id,
            resolvedWalletId,
            mandorUuid
          );
          const existingByTrigger = existingByRef
            ? existingByRef
            : await transactionService.findRecentMaterialTransaction(
                activeProjId,
                recipientName,
                totalCost,
                txTimestamp,
                beforeInsertIso,
                resolvedWalletId,
                mandorUuid
              );

          if (!existingByTrigger) {
            const savedTx = await transactionService.createTransaction({
              project_id: activeProjId,
              wallet_id: resolvedWalletId,
              user_id: mandorUuid,
              transaction_type: 'expense',
              category: 'Material',
              amount: totalCost,
              recipient: recipientName,
              description: `Pembelian ${log.amount} ${log.unit} ${log.name}`,
              transaction_date: datePart,
              transaction_time: timePart,
              reference_id: createdMatLog.id,
              created_by: mandorUuid
            });
            if (!savedTx?.id) {
              throw new Error('Transaksi pembelian material tidak tersimpan di database.');
            }
          }
        }

        await refreshProjectState(activeProjId, { includeMaterials: true, walletId: resolvedWalletId });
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
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
        const activeProj = state.projects.find(p => p.id === activeProjId);
        const dbPwWalletId = state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId);
        const existingMaterials = await materialService.getMaterials(activeProjId);
        const material = existingMaterials.find(m => m.id === log.materialId);

        if (!material) {
          throw new Error('Material tidak ditemukan di database.');
        }

        const { datePart, timePart } = extractDateAndTime(log.date);
        const newStock = Math.max(0, Number(material.stock || 0) - Number(log.amount || 0));
        await materialService.updateMaterialStock(material.id, newStock);

        await materialService.createMaterialTransaction({
          project_id: activeProjId,
          material_id: material.id,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid,
          type: 'out',
          quantity: Number(log.amount) || 0,
          purpose: log.purposeOrWork || '',
          transaction_date: datePart,
          transaction_time: timePart,
          description: `Penggunaan oleh ${log.usedBy || 'Tukang'}: ${log.notes || ''}`.trim(),
          created_by: mandorUuid
        });

        await refreshProjectState(activeProjId, { includeMaterials: true, walletId: resolvedWalletId });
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
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
        const activeProj = state.projects.find(p => p.id === activeProjId);
        const dbPwWalletId = state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId);
        const existingMaterials = await materialService.getMaterials(activeProjId);
        const material = existingMaterials.find(m => m.id === log.materialId);

        if (!material) {
          throw new Error('Material tidak ditemukan di database.');
        }

        const { datePart, timePart } = extractDateAndTime(log.date);
        const newStock = Math.max(0, Number(material.stock || 0) - Number(log.amount || 0));
        await materialService.updateMaterialStock(material.id, newStock);

        await materialService.createMaterialTransaction({
          project_id: activeProjId,
          material_id: material.id,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid,
          type: 'used',
          quantity: Number(log.amount) || 0,
          purpose: log.purposeOrWork || '',
          transaction_date: datePart,
          transaction_time: timePart,
          description: `Pemakaian di ${log.location || 'Lokasi'}: ${log.notes || ''}`.trim(),
          created_by: mandorUuid
        });

        await refreshProjectState(activeProjId, { includeMaterials: true, walletId: resolvedWalletId });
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
    const normalizedAmount = Number(amountPaid);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      triggerNotification('Nominal pembayaran upah harus lebih besar dari 0.', 'WARNING');
      throw new Error('Nominal pembayaran upah harus lebih besar dari 0.');
    }

    const activeProjId = state.activeProjectId;
    const worker = state.workers.find(w => w.id === workerId);
    if (!worker) {
      triggerNotification('Data tukang tidak ditemukan.', 'ALERT');
      throw new Error('Data tukang tidak ditemukan.');
    }

    let mandorUuid = state.currentUser?.id;
    if (!mandorUuid || !isUuidFormat(mandorUuid)) {
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
    if (normalizedAmount >= worker.totalWages) {
      newStatus = 'LUNAS';
    } else if (normalizedAmount > 0) {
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
        const dbPwWalletId = state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId);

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
        const { datePart, timePart } = extractDateAndTime(dateStr);
        const paymentTimestamp = `${datePart}T${timePart}+07:00`;
        const beforeInsertIso = new Date(Date.now() - 5000).toISOString();

        const createdPayment = await workerService.createWorkerPayment({
          project_id: activeProjId,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid,
          week_id: weekId,
          week_worker_id: worker.id,
          worker_id: worker.masterWorkerId || worker.id,
          amount: normalizedAmount,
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
          createdPayment.id,
          resolvedWalletId,
          mandorUuid
        );
        const existingByTrigger = existingByRef
          ? existingByRef
          : await transactionService.findRecentWageTransaction(
              activeProjId,
              worker.name,
              normalizedAmount,
              paymentTimestamp,
              beforeInsertIso,
              resolvedWalletId,
              mandorUuid
            );

        if (!existingByTrigger) {
          const savedTx = await transactionService.createTransaction({
            project_id: activeProjId,
            wallet_id: resolvedWalletId,
            user_id: mandorUuid,
            transaction_type: 'expense',
            category: 'Upah Tukang',
            amount: normalizedAmount,
            recipient: worker.name,
            description: `Pembayaran Upah untuk ${worker.name} (${worker.position})`,
            transaction_date: datePart,
            transaction_time: timePart,
            reference_id: createdPayment.id,
            created_by: mandorUuid
          });
          if (!savedTx?.id) {
            throw new Error('Transaksi pembayaran upah tidak tersimpan di database.');
          }
        }

        await refreshProjectState(activeProjId, { includeWorkers: true, walletId: resolvedWalletId });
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
    const mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);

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
      mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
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
        const activeProjId = state.activeProjectId;
        let mandorUuid = state.currentUser?.id;
        if (!mandorUuid || !isUuidFormat(mandorUuid)) {
          mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
        }
        const activeProj = activeProjId ? state.projects.find(p => p.id === activeProjId) : null;
        const dbPwWalletId = activeProjId ? (state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null) : null;
        const preferredWalletId = dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = activeProjId
          ? await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId)
          : preferredWalletId;

        await transactionService.deleteTransaction(id, {
          project_id: activeProjId,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid || null
        });
        if (activeProjId) {
          // Normalisasi display_order transaksi yang tersisa
          const remainingData = await transactionService.getTransactions(activeProjId, resolvedWalletId);
          const updates = remainingData.map((t, idx) => ({
            id: t.id,
            display_order: idx + 1
          }));
          if (updates.length > 0) {
            await transactionService.updateTransactionsOrder(updates);
          }
          await refreshProjectState(activeProjId, { walletId: resolvedWalletId });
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
          const activeProj = state.projects.find(p => p.id === state.activeProjectId);
          await loadTransactions(state.activeProjectId, activeProj?.walletId ?? null);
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
        const activeProjId = state.activeProjectId;
        let mandorUuid = state.currentUser?.id;
        if (!mandorUuid || !isUuidFormat(mandorUuid)) {
          mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
        }
        const activeProj = activeProjId ? state.projects.find(p => p.id === activeProjId) : null;
        const dbPwWalletId = activeProjId ? (state.projectWallets?.find(pw => pw.project_id === activeProjId && isUuidFormat(pw.wallet_id))?.wallet_id || null) : null;
        const preferredWalletId = tx.walletId || dbPwWalletId || activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = activeProjId
          ? await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId)
          : preferredWalletId;

        let dbType: string | undefined = undefined;
        if (tx.type === 'DANA_MASUK') dbType = 'income';
        else if (tx.type === 'PENGELUARAN') dbType = 'expense';
        else if (tx.type === 'UPAH_TUKANG') dbType = 'expense';

        await transactionService.updateTransaction(tx.id, {
          project_id: activeProjId,
          wallet_id: resolvedWalletId,
          user_id: mandorUuid || null,
          created_by: mandorUuid || null,
          category: tx.category,
          amount: tx.amount !== undefined ? Number(tx.amount) : undefined,
          recipient: tx.sourceOrRecipient,
          description: tx.notes,
          transaction_date: tx.date,
          transaction_time: tx.transactionTime,
          transaction_type: dbType,
          preserveTime: true
        });

        if (activeProjId) {
          await refreshProjectState(activeProjId, { walletId: resolvedWalletId });
        } else {
          await loadProjects();
        }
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
        const activeProjId = state.activeProjectId || existingLog.projectId;
        let mandorUuid = state.currentUser?.id;
        if (!mandorUuid || !isUuidFormat(mandorUuid)) {
          mandorUuid = await getMandorUuid(state.currentUser?.username || state.currentUser?.name);
        }
        const activeProj = activeProjId ? state.projects.find(p => p.id === activeProjId) : null;
        const preferredWalletId = activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = activeProjId
          ? await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId)
          : preferredWalletId;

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
          wallet_id: resolvedWalletId,
          user_id: mandorUuid || null,
          quantity: newQty,
          unit_price: log.pricePerUnit !== undefined ? Number(log.pricePerUnit) : existingLog.pricePerUnit,
          supplier: log.supplier !== undefined ? log.supplier : existingLog.supplier,
          purpose: log.purposeOrWork || log.notes || existingLog.purposeOrWork || existingLog.notes,
          transaction_date: log.date || existingLog.date,
          description: log.notes !== undefined ? log.notes : existingLog.notes,
          transaction_type: dbTxType
        });

        if (activeProjId) {
          await refreshProjectState(activeProjId, { includeMaterials: true, walletId: resolvedWalletId });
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
        const activeProjId = state.activeProjectId || existingLog?.projectId || null;
        const activeProj = activeProjId ? state.projects.find(p => p.id === activeProjId) : null;
        const preferredWalletId = activeProj?.walletId || state.wallets?.find(w => w.projectId === activeProjId)?.id || null;
        const resolvedWalletId = activeProjId
          ? await transactionService.resolveProjectWalletId(activeProjId, preferredWalletId)
          : preferredWalletId;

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

        if (activeProjId) {
          await refreshProjectState(activeProjId, { includeMaterials: true, walletId: resolvedWalletId });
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
      walletTransfers: [],
      wallets: [],
      projectWallets: [],
      cashSummary: null,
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
          let mandorUuid = state.currentUser?.id;
          if (!mandorUuid || !isUuidFormat(mandorUuid)) {
            mandorUuid = (await getMandorUuid(state.currentUser?.username || state.currentUser?.name)) || MANDOR_PAUJI_UID;
          }
          await workerService.createWorkerPayment({
            project_id: updatedWorker.projectId,
            user_id: mandorUuid,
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

        if (state.activeProjectId) {
          await refreshProjectState(state.activeProjectId, { includeWorkers: true });
        } else {
          await Promise.all([loadProjects(), loadWorkers()]);
        }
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
    const authUsername =
      user.username ||
      state.currentUser?.username ||
      localStorage.getItem("dataku_user") ||
      DEFAULT_MANDOR_USERNAME;
    const resolvedDisplayName = resolveMandorDisplayName(
      user.displayName || user.name,
      user.id || state.currentUser?.id,
      user.displayName || user.name
    );
    const normalizedUser: User = {
      ...user,
      username: authUsername,
      displayName: resolvedDisplayName,
      name: resolvedDisplayName
    };
    setState(prev => ({
      ...prev,
      currentUser: normalizedUser
    }));
    localStorage.setItem("dataku_user", authUsername);
    localStorage.setItem("dataku_display_name", resolvedDisplayName);

    if (isSupabaseConfigured && normalizedUser.id) {
      try {
        await appSettingsService.saveSettings(normalizedUser.id, identityConfig, printSettings, normalizedUser);
        // Refetch and re-apply newest settings record to ensure state is single-source
        const dbRow = await appSettingsService.fetchSettings(normalizedUser.id);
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
        refreshProjects: loadProjects,
        setActiveProject,
        archiveProject,
        updateProject,
        configureProjectWalletAndBudget,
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
