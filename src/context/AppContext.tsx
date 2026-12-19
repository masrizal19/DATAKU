/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  apiClient,
  API_ENDPOINTS,
  clearLocalAuthSession,
  setUnauthorizedHandler
} from '../lib/apiClient';
import { projectService, mapApiProjectToProject } from '../services/projectService';
import {
  workerService,
  mapApiToAppWorkers,
  mapToMasterWorker
} from '../services/workerService';
import { projectWeekService } from '../services/projectWeekService';
import { transactionService, mapApiTransactionToApp } from '../services/transactionService';
import { materialService, mapApiMaterialToApp, mapApiMaterialLogToApp } from '../services/materialService';
import { reportService, mapApiDailyReportToApp } from '../services/reportService';
import { fundService } from '../services/fundService';
import { getMandorUuid } from '../services/userService';
import {
  AppState,
  User,
  Project,
  Transaction,
  Material,
  MaterialLog,
  Worker,
  MasterWorker,
  DailyReport,
  Notification,
  MaterialCategory,
  AppIdentityConfig
} from '../types';
import { identityService } from '../services/identityService';
import { appSettingsService, mapDbToIdentity, mapDbToPrintSettings, APP_SETTINGS_STORAGE_KEY } from '../services/appSettingsService';
import { printSettingsService } from '../services/printSettingsService';
import { buildCpanelSavePayload, CpanelSavePayload } from '../utils/migrationExport';

export interface ActiveToastState {
  id: number;
  message: string;
  type: 'success' | 'info' | 'warning' | 'danger';
}

interface AppContextType {
  state: AppState;
  activeToast: ActiveToastState | null;
  dismissToast: () => void;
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
  loginUser: (username: string, mandorIdFromAuth?: string, profileData?: any) => void;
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
  updateCurrentUser: (user: User) => Promise<void>;
  restoreAllState: (newState: AppState) => void;
  syncAllToCpanel: () => Promise<{ success: boolean; payload: CpanelSavePayload; message: string }>;
  importDumpToCpanel: (dumpPayload?: any) => Promise<{ success: boolean; message: string }>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LOCAL_STORAGE_KEY = 'DATAKU_APP_STATE';
const ACTIVE_PROJECT_KEY = 'dataku_active_project_id';

function loadCachedState(): Partial<AppState> | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AppState>(() => {
    const cached = loadCachedState();
    const isAuthenticated = localStorage.getItem('dataku_auth') === 'true';
    const loggedUser = localStorage.getItem('dataku_user') || '';
    const savedActiveProject = localStorage.getItem(ACTIVE_PROJECT_KEY) || cached?.activeProjectId || null;
    const storedMandorId = localStorage.getItem('dataku_mandor_id') || '';

    const currentUser: User | null = isAuthenticated
      ? {
          id: storedMandorId || cached?.currentUser?.id || '',
          name: loggedUser || cached?.currentUser?.name || '',
          photo: cached?.currentUser?.photo || '',
          phone: cached?.currentUser?.phone || '',
          email: cached?.currentUser?.email || '',
          address: cached?.currentUser?.address || '',
          company: cached?.currentUser?.company || '',
          jobTitle: cached?.currentUser?.jobTitle || ''
        }
      : null;

    return {
      currentUser,
      projects: Array.isArray(cached?.projects) ? cached!.projects : [],
      activeProjectId: savedActiveProject,
      transactions: Array.isArray(cached?.transactions) ? cached!.transactions : [],
      materials: Array.isArray(cached?.materials) ? cached!.materials : [],
      materialLogs: Array.isArray(cached?.materialLogs) ? cached!.materialLogs : [],
      workers: Array.isArray(cached?.workers) ? cached!.workers : [],
      dailyReports: Array.isArray(cached?.dailyReports) ? cached!.dailyReports : [],
      notifications: Array.isArray(cached?.notifications) ? cached!.notifications : [],
      projectWeeks: Array.isArray(cached?.projectWeeks) ? cached!.projectWeeks : []
    };
  });

  const [masterWorkers, setMasterWorkers] = useState<MasterWorker[]>([]);
  const [identityConfig, setIdentityConfig] = useState<AppIdentityConfig>(() => identityService.loadConfig());
  const [printSettings, setPrintSettings] = useState<any>(() => printSettingsService.loadSettings());
  const [activeToast, setActiveToast] = useState<ActiveToastState | null>(null);

  const activeProjectIdRef = useRef(state.activeProjectId);
  useEffect(() => {
    activeProjectIdRef.current = state.activeProjectId;
  }, [state.activeProjectId]);

  // Persist snapshot to localStorage cache so backup/restore and offline inspection stay safe
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Abaikan jika kuota penyimpanan browser penuh
    }
  }, [state]);

  const dismissToast = useCallback(() => {
    setActiveToast(null);
  }, []);

  const triggerNotification = useCallback((message: string, type: 'WARNING' | 'ALERT' | 'INFO') => {
    const newNotif: Notification = {
      id: `NT-${Date.now()}`,
      projectId: activeProjectIdRef.current || 'GENERAL',
      message,
      date: new Date().toISOString(),
      isRead: false,
      type
    };
    setState(prev => ({
      ...prev,
      notifications: [newNotif, ...prev.notifications].slice(0, 100)
    }));

    const toastType: ActiveToastState['type'] =
      type === 'ALERT' ? 'danger' : type === 'WARNING' ? 'warning' : 'success';

    setActiveToast({
      id: Date.now(),
      message,
      type: toastType
    });
  }, []);

  // Cegah redirect loop di dalam iframe saat 401 / sesi habis
  useEffect(() => {
    setUnauthorizedHandler(() => {
      localStorage.removeItem(ACTIVE_PROJECT_KEY);
      setState(prev => (prev.currentUser ? { ...prev, currentUser: null } : prev));
      triggerNotification('Sesi berakhir atau tidak valid. Silakan login kembali.', 'WARNING');
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [triggerNotification]);

  const applySettingsToState = useCallback((dbRow: any) => {
    if (!dbRow) return;
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(dbRow));

    setIdentityConfig(mapDbToIdentity(dbRow));
    setPrintSettings(mapDbToPrintSettings(dbRow));

    setState(prev => {
      if (!prev.currentUser) return prev;
      const updatedUser: User = {
        ...prev.currentUser,
        id: dbRow.mandor_id || prev.currentUser.id,
        name: dbRow.full_name || dbRow.username || prev.currentUser.name,
        photo: dbRow.settings?.avatar_url || dbRow.avatar_url || dbRow.logo_url || prev.currentUser.photo,
        phone: dbRow.phone || prev.currentUser.phone,
        email: dbRow.email || prev.currentUser.email,
        address: dbRow.address || prev.currentUser.address || '',
        company: dbRow.company_name || prev.currentUser.company || '',
        jobTitle: dbRow.job_title || prev.currentUser.jobTitle || ''
      };
      if (
        prev.currentUser.name === updatedUser.name &&
        prev.currentUser.phone === updatedUser.phone &&
        prev.currentUser.email === updatedUser.email &&
        prev.currentUser.address === updatedUser.address &&
        prev.currentUser.company === updatedUser.company &&
        prev.currentUser.jobTitle === updatedUser.jobTitle &&
        prev.currentUser.photo === updatedUser.photo
      ) {
        return prev;
      }
      if (updatedUser.name) {
        localStorage.setItem('dataku_user', updatedUser.name);
      }
      return { ...prev, currentUser: updatedUser };
    });
  }, []);

  useEffect(() => {
    const mandorId = state.currentUser?.id;
    if (!mandorId) return;
    let cancelled = false;
    appSettingsService.fetchSettings(mandorId).then(dbRow => {
      if (!cancelled && dbRow) applySettingsToState(dbRow);
    });
    return () => {
      cancelled = true;
    };
  }, [state.currentUser?.id, applySettingsToState]);

  const updateIdentityConfig = useCallback((cfg: Partial<AppIdentityConfig>) => {
    setIdentityConfig(prev => {
      const next = { ...prev, ...cfg };
      identityService.saveConfig(next);
      return next;
    });
  }, []);

  const resetIdentityConfig = useCallback(() => {
    setIdentityConfig(identityService.resetConfig());
  }, []);

  const saveIdentityConfig = useCallback(
    async (cfg?: AppIdentityConfig): Promise<boolean> => {
      const configToSave = cfg || identityConfig;
      setIdentityConfig(configToSave);
      const mandorId = state.currentUser?.id || '';
      const success = await appSettingsService.saveSettings(
        mandorId,
        configToSave,
        printSettings,
        state.currentUser
      );
      if (!success) {
        triggerNotification('Gagal menyimpan pengaturan identitas ke server cPanel.', 'ALERT');
      } else {
        triggerNotification('Pengaturan identitas berhasil disimpan.', 'INFO');
      }
      return success;
    },
    [identityConfig, printSettings, state.currentUser, triggerNotification]
  );

  const updatePrintSettings = useCallback((cfg: any) => {
    setPrintSettings(cfg);
  }, []);

  const savePrintSettings = useCallback(
    async (cfg?: any): Promise<boolean> => {
      const configToSave = cfg || printSettings;
      setPrintSettings(configToSave);
      const mandorId = state.currentUser?.id || '';
      const success = await appSettingsService.saveSettings(
        mandorId,
        identityConfig,
        configToSave,
        state.currentUser
      );
      if (!success) {
        triggerNotification('Gagal menyimpan pengaturan cetak ke server cPanel.', 'ALERT');
      } else {
        triggerNotification('Pengaturan cetak berhasil disimpan.', 'INFO');
      }
      return success;
    },
    [identityConfig, printSettings, state.currentUser, triggerNotification]
  );

  const loadTransactions = useCallback(async (projectId: string) => {
    if (!projectId) return;
    try {
      const data = await transactionService.getTransactions(projectId);
      const mapped = data.map(mapApiTransactionToApp);
      setState(prev => {
        if (
          prev.transactions.length === mapped.length &&
          JSON.stringify(prev.transactions) === JSON.stringify(mapped)
        ) {
          return prev;
        }
        return { ...prev, transactions: mapped };
      });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat transaksi dari cPanel API:', err);
    }
  }, []);

  const loadMaterials = useCallback(async (projectId: string) => {
    if (!projectId) return;
    try {
      const data = await materialService.getMaterials(projectId);
      const mapped = data.map(mapApiMaterialToApp);
      setState(prev => {
        if (
          prev.materials.length === mapped.length &&
          JSON.stringify(prev.materials) === JSON.stringify(mapped)
        ) {
          return prev;
        }
        return { ...prev, materials: mapped };
      });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat material dari cPanel API:', err);
    }
  }, []);

  const loadMaterialLogs = useCallback(async (projectId: string) => {
    if (!projectId) return;
    try {
      const [logsData, materialsData] = await Promise.all([
        materialService.getMaterialTransactions(projectId),
        materialService.getMaterials(projectId)
      ]);
      const appMaterials = materialsData.map(mapApiMaterialToApp);
      const materialsMap = new Map<string, Material>(appMaterials.map(m => [m.id, m]));
      const mapped = logsData.map(l => mapApiMaterialLogToApp(l, materialsMap));
      setState(prev => {
        if (
          prev.materialLogs.length === mapped.length &&
          JSON.stringify(prev.materialLogs) === JSON.stringify(mapped) &&
          prev.materials.length === appMaterials.length &&
          JSON.stringify(prev.materials) === JSON.stringify(appMaterials)
        ) {
          return prev;
        }
        return { ...prev, materials: appMaterials, materialLogs: mapped };
      });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat log material dari cPanel API:', err);
    }
  }, []);

  const loadDailyReports = useCallback(async (projectId: string) => {
    if (!projectId) return;
    try {
      const data = await reportService.getDailyReports(projectId);
      const mapped = data.map(mapApiDailyReportToApp);
      setState(prev => {
        if (
          prev.dailyReports.length === mapped.length &&
          JSON.stringify(prev.dailyReports) === JSON.stringify(mapped)
        ) {
          return prev;
        }
        return { ...prev, dailyReports: mapped };
      });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat laporan harian dari cPanel API:', err);
    }
  }, []);

  const loadWorkers = useCallback(async () => {
    try {
      const activeProjId = activeProjectIdRef.current || undefined;
      const [rawMasterWorkers, weekWorkers, payments, projectWeeks] = await Promise.all([
        workerService.getMasterWorkers(),
        workerService.getWeekWorkers(activeProjId),
        workerService.getWorkerPayments(activeProjId),
        projectWeekService.getProjectWeeks(activeProjId)
      ]);

      const mappedWorkers = mapApiToAppWorkers(weekWorkers, rawMasterWorkers, payments, projectWeeks);
      const mappedMasterWorkers = rawMasterWorkers.map(mapToMasterWorker);

      setMasterWorkers(mappedMasterWorkers);
      setState(prev => {
        if (
          prev.workers.length === mappedWorkers.length &&
          JSON.stringify(prev.workers) === JSON.stringify(mappedWorkers) &&
          prev.projectWeeks.length === projectWeeks.length &&
          JSON.stringify(prev.projectWeeks) === JSON.stringify(projectWeeks)
        ) {
          return prev;
        }
        return { ...prev, workers: mappedWorkers, projectWeeks };
      });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat pekerja dari cPanel API:', err);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    if (!apiClient.getToken() && localStorage.getItem('dataku_auth') !== 'true') {
      return;
    }
    try {
      const mandorId = await getMandorUuid();
      const data = await projectService.getProjects(mandorId);
      const storedActiveId = localStorage.getItem(ACTIVE_PROJECT_KEY);
      const mapped = data.map(p => mapApiProjectToProject(p, storedActiveId));

      if (mapped.length === 0) {
        return;
      }

      let nextActiveId = storedActiveId || activeProjectIdRef.current;
      const activeExists = mapped.some(p => p.id === nextActiveId && !p.isArchived);
      if (!activeExists) {
        const firstActive = mapped.find(p => !p.isArchived);
        nextActiveId = firstActive ? firstActive.id : mapped[0]?.id || null;
      }

      if (nextActiveId) {
        localStorage.setItem(ACTIVE_PROJECT_KEY, nextActiveId);
      }

      const updatedProjects = mapped.map(p => ({ ...p, isActive: p.id === nextActiveId }));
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
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat proyek dari cPanel API:', err);
    }
  }, [loadTransactions, loadMaterials, loadMaterialLogs, loadDailyReports, loadWorkers]);

  const setActiveProject = useCallback(
    (id: string) => {
      localStorage.setItem(ACTIVE_PROJECT_KEY, id);
      setState(prev => ({
        ...prev,
        activeProjectId: id,
        projects: prev.projects.map(p => ({ ...p, isActive: p.id === id }))
      }));
      if (id) {
        loadTransactions(id);
        loadMaterials(id);
        loadMaterialLogs(id);
        loadDailyReports(id);
        loadWorkers();
      }
    },
    [loadTransactions, loadMaterials, loadMaterialLogs, loadDailyReports, loadWorkers]
  );

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const loginUser = (username: string, mandorIdFromAuth?: string, profileData?: any) => {
    localStorage.setItem('dataku_auth', 'true');
    localStorage.setItem('dataku_user', username);
    if (mandorIdFromAuth) {
      localStorage.setItem('dataku_mandor_id', mandorIdFromAuth);
    }
    const validMandorId = mandorIdFromAuth || localStorage.getItem('dataku_mandor_id') || '';

    setState(prev => ({
      ...prev,
      currentUser: {
        id: validMandorId,
        name: username,
        photo: profileData?.avatar_url || prev.currentUser?.photo || '',
        phone: profileData?.phone || prev.currentUser?.phone || '',
        email: profileData?.email || prev.currentUser?.email || '',
        address: profileData?.address || prev.currentUser?.address || '',
        company: profileData?.company_name || prev.currentUser?.company || '',
        jobTitle: profileData?.job_title || prev.currentUser?.jobTitle || ''
      }
    }));
    loadProjects();
  };

  const logoutUser = () => {
    apiClient.authLogout().catch(() => {});
    clearLocalAuthSession();
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
    setState(prev => ({
      ...prev,
      currentUser: null
    }));
  };

  const addProject = async (proj: Omit<Project, 'id' | 'isArchived' | 'isActive'>) => {
    try {
      const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));
      const created = await projectService.createProject({
        name: proj.name,
        owner_name: proj.owner,
        location: proj.location,
        start_date: proj.startDate,
        target_date: proj.targetDate,
        budget: Number(proj.budget) || 0,
        description: proj.notes || '',
        status: 'active',
        created_by: mandorId
      });

      const mapped = mapApiProjectToProject(created, created.id);
      localStorage.setItem(ACTIVE_PROJECT_KEY, mapped.id);
      setState(prev => ({
        ...prev,
        activeProjectId: mapped.id,
        projects: [
          { ...mapped, isActive: true },
          ...prev.projects.map(p => ({ ...p, isActive: false }))
        ]
      }));
      triggerNotification(`Proyek "${created.name}" berhasil disimpan.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal membuat proyek: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const archiveProject = async (id: string) => {
    try {
      const targetProj = state.projects.find(p => p.id === id);
      const newStatus = targetProj?.isArchived ? 'active' : 'archived';
      await projectService.setProjectStatus(id, newStatus);
      setState(prev => ({
        ...prev,
        projects: prev.projects.map(p =>
          p.id === id ? { ...p, isArchived: newStatus === 'archived' } : p
        )
      }));
      triggerNotification(
        newStatus === 'archived' ? 'Proyek berhasil diarsipkan.' : 'Proyek diaktifkan kembali.',
        'INFO'
      );
    } catch (err: any) {
      triggerNotification(`Gagal mengubah status proyek: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const updateProject = async (proj: Project) => {
    try {
      await projectService.updateProject(proj.id, {
        name: proj.name,
        owner_name: proj.owner,
        location: proj.location,
        start_date: proj.startDate,
        target_date: proj.targetDate,
        budget: proj.budget,
        description: proj.notes,
        status: proj.isArchived ? 'archived' : 'active'
      });
      setState(prev => ({
        ...prev,
        projects: prev.projects.map(p => (p.id === proj.id ? proj : p))
      }));
      triggerNotification(`Proyek "${proj.name}" berhasil diperbarui.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal memperbarui proyek: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const deleteProject = async (id: string) => {
    try {
      await projectService.deleteProject(id);
      setState(prev => {
        const remaining = prev.projects.filter(p => p.id !== id);
        const nextActive = prev.activeProjectId === id ? remaining[0]?.id || null : prev.activeProjectId;
        if (nextActive) localStorage.setItem(ACTIVE_PROJECT_KEY, nextActive);
        else localStorage.removeItem(ACTIVE_PROJECT_KEY);
        return {
          ...prev,
          projects: remaining.map(p => ({ ...p, isActive: p.id === nextActive })),
          activeProjectId: nextActive
        };
      });
      triggerNotification('Proyek berhasil dihapus.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menghapus proyek: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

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
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const created = await transactionService.createTransaction({
        project_id: activeProjId,
        type: 'income',
        category: tx.category || 'Dana Masuk',
        amount: Number(tx.amount) || 0,
        recipient: tx.sourceOrRecipient || 'Pemilik Proyek',
        description: tx.notes || '',
        payment_method: tx.paymentMethod || 'Kas Tunai',
        transaction_date: tx.date || new Date().toISOString(),
        created_by: mandorId
      });

      fundService
        .createFund({
          project_id: activeProjId,
          amount: Number(tx.amount) || 0,
          source: tx.sourceOrRecipient || 'Pemilik Proyek',
          payment_method: tx.paymentMethod || 'Kas Tunai',
          transaction_date: tx.date || new Date().toISOString(),
          description: tx.notes || '',
          created_by: mandorId
        })
        .catch(() => {});

      const mapped = mapApiTransactionToApp(created);
      setState(prev => ({
        ...prev,
        transactions: [...prev.transactions, { ...mapped, displayOrder: prev.transactions.length + 1 }]
      }));
      triggerNotification(`Dana Masuk Rp ${tx.amount.toLocaleString('id-ID')} berhasil disimpan.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mencatat Dana Masuk: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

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
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const created = await transactionService.createTransaction({
        project_id: activeProjId,
        type: 'expense',
        category: tx.category || 'Pengeluaran',
        amount: Number(tx.amount) || 0,
        recipient: tx.sourceOrRecipient || 'Penerima',
        description: tx.notes || '',
        payment_method: tx.paymentMethod || 'Kas Tunai',
        transaction_date: tx.date || new Date().toISOString(),
        created_by: mandorId
      });
      const mapped = mapApiTransactionToApp(created);
      setState(prev => ({
        ...prev,
        transactions: [...prev.transactions, { ...mapped, displayOrder: prev.transactions.length + 1 }]
      }));
      triggerNotification(`Pengeluaran Rp ${tx.amount.toLocaleString('id-ID')} berhasil disimpan.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mencatat Pengeluaran: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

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
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const existingMaterials = await materialService.getMaterials(activeProjId);
      let material = existingMaterials.find(
        m => m.name.trim().toLowerCase() === log.name.trim().toLowerCase()
      );

      if (!material) {
        material = await materialService.createMaterial({
          project_id: activeProjId,
          name: log.name.trim(),
          category: log.category,
          unit: log.unit || 'pcs',
          stock: Number(log.amount) || 0,
          minimum_stock: log.category === 'Semen' ? 20 : log.category === 'Besi' ? 30 : 5,
          created_by: mandorId
        });
      } else {
        const newStock = Number(material.stock || 0) + Number(log.amount || 0);
        await materialService.updateMaterialStock(material.id, newStock);
      }

      await materialService.createMaterialTransaction({
        project_id: activeProjId,
        material_id: material.id,
        type: 'in',
        quantity: Number(log.amount) || 0,
        unit_price: Number(log.pricePerUnit) || 0,
        supplier: log.supplier || '',
        purpose: log.notes || '',
        transaction_date: log.date || new Date().toISOString(),
        description: log.notes || '',
        created_by: mandorId
      });

      if (log.payWithProjectFunds && log.amount > 0 && log.pricePerUnit > 0) {
        await transactionService.createTransaction({
          project_id: activeProjId,
          type: 'expense',
          category: 'Material',
          amount: Number(log.amount) * Number(log.pricePerUnit),
          recipient: log.supplier || 'Toko Material',
          description: `Pembelian ${log.amount} ${log.unit} ${log.name}`,
          transaction_date: log.date || new Date().toISOString(),
          created_by: mandorId
        });
      }

      await Promise.all([
        loadMaterials(activeProjId),
        loadMaterialLogs(activeProjId),
        loadTransactions(activeProjId)
      ]);
      triggerNotification(`Barang Masuk: ${log.amount} ${log.unit} ${log.name} berhasil disimpan.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mencatat Barang Masuk: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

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
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const material = state.materials.find(m => m.id === log.materialId);
      if (!material) {
        throw new Error('Material tidak ditemukan.');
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
        created_by: mandorId
      });
      await Promise.all([loadMaterials(activeProjId), loadMaterialLogs(activeProjId)]);
      triggerNotification('Barang Keluar berhasil dicatat.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mencatat Barang Keluar: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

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
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const material = state.materials.find(m => m.id === log.materialId);
      if (!material) {
        throw new Error('Material tidak ditemukan.');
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
        created_by: mandorId
      });
      await Promise.all([loadMaterials(activeProjId), loadMaterialLogs(activeProjId)]);
      triggerNotification('Barang Terpakai berhasil dicatat.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mencatat Barang Terpakai: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const payWorker = async (workerId: string, amountPaid: number, method: string, dateStr?: string) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      return;
    }
    const activeProjId = state.activeProjectId;
    const worker = state.workers.find(w => w.id === workerId);
    if (!worker) return;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    let newStatus: 'BELUM_DIBAYAR' | 'SEBAGIAN' | 'LUNAS' = worker.status;
    if (amountPaid >= worker.totalWages) newStatus = 'LUNAS';
    else if (amountPaid > 0) newStatus = 'SEBAGIAN';

    try {
      const weeks = await projectWeekService.ensureProjectWeeks(activeProjId);
      const targetWeekNum = worker.weekNumber || 1;
      const matchedWeek = weeks.find(w => w.week_number === targetWeekNum) || weeks[0];

      await workerService.createWorkerPayment({
        project_id: activeProjId,
        week_id: matchedWeek?.id || null,
        week_worker_id: worker.id,
        worker_id: worker.masterWorkerId || worker.id,
        amount: Number(amountPaid) || 0,
        payment_date: dateStr || new Date().toISOString(),
        payment_method: method || 'Kas Tunai',
        notes: `Pembayaran Upah untuk ${worker.name} (${worker.position})`
      });

      await workerService.updateWeekWorker(worker.id, { payment_status: newStatus });

      await transactionService.createTransaction({
        project_id: activeProjId,
        type: 'expense',
        category: 'Upah Tukang',
        amount: Number(amountPaid) || 0,
        recipient: worker.name,
        description: `Pembayaran Upah untuk ${worker.name} (${worker.position})`,
        payment_method: method || 'Kas Tunai',
        transaction_date: dateStr || new Date().toISOString(),
        created_by: mandorId
      });

      setState(prev => ({
        ...prev,
        workers: prev.workers.map(w => (w.id === workerId ? { ...w, status: newStatus } : w))
      }));
      await Promise.all([loadWorkers(), loadTransactions(activeProjId)]);
      triggerNotification(`Pembayaran upah ${worker.name} berhasil dicatat.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mencatat pembayaran: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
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
      triggerNotification(`Gagal membuat minggu baru: ${err?.message || 'Kesalahan server'}`, 'ALERT');
    }
  };

  const addWorker = async (worker: Omit<Worker, 'id' | 'projectId' | 'totalWages'>) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const mWorker = masterWorkers.find(
        mw => mw.name.trim().toLowerCase() === worker.name.trim().toLowerCase()
      );
      let mWorkerId = worker.masterWorkerId || mWorker?.id;

      if (!mWorkerId) {
        const createdMW = await workerService.createMasterWorker({
          mandor_id: mandorId,
          name: worker.name.trim(),
          job_type: worker.position || 'Tukang',
          daily_rate: Number(worker.dailyRate) || 0,
          is_active: true
        });
        mWorkerId = createdMW.id;
      }

      const targetWeekNum = worker.weekNumber || 1;
      const activeProj = state.projects.find(p => p.id === activeProjId);
      const pWeeks = await projectWeekService.ensureProjectWeeks(activeProjId, activeProj?.startDate);
      const targetWeek = pWeeks.find(pw => pw.week_number === targetWeekNum) || pWeeks[0];

      if (targetWeek && (worker.weekStartDate || worker.weekEndDate)) {
        await projectWeekService.updateProjectWeek(targetWeek.id, {
          week_start: worker.weekStartDate || targetWeek.week_start || undefined,
          week_end: worker.weekEndDate || targetWeek.week_end || undefined
        });
      }

      await workerService.assignWorkerToWeek({
        project_id: activeProjId,
        week_id: targetWeek?.id || `WK-${activeProjId}-${targetWeekNum}`,
        worker_id: mWorkerId,
        job_type: worker.position,
        daily_rate: Number(worker.dailyRate) || 0,
        work_days: Number(worker.daysWorked) || 0,
        payment_status: worker.status || 'BELUM_DIBAYAR',
        notes: worker.notes || `Minggu ${targetWeekNum}`
      });

      await loadWorkers();
      triggerNotification(`Pekerja ${worker.name} berhasil ditambahkan.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menambahkan pekerja: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const addDailyReport = async (report: Omit<DailyReport, 'id' | 'projectId'>) => {
    if (!state.activeProjectId) {
      triggerNotification('Pilih proyek terlebih dahulu.', 'WARNING');
      return;
    }
    const activeProjId = state.activeProjectId;
    const mandorId = state.currentUser?.id || (await getMandorUuid(state.currentUser?.name));

    try {
      const created = await reportService.createDailyReport({
        project_id: activeProjId,
        report_date: report.date || new Date().toISOString().substring(0, 10),
        weather: report.weather || 'Cerah',
        worker_count: Number(report.workerCount) || 0,
        work_description: report.todayWork || '',
        materials_used: report.materialsUsed || report.materialsIn || '',
        obstacles: report.challenges || '',
        notes: report.notes || '',
        created_by: mandorId
      });
      const mapped = mapApiDailyReportToApp(created);
      setState(prev => ({
        ...prev,
        dailyReports: [mapped, ...prev.dailyReports]
      }));
      triggerNotification('Laporan harian berhasil disimpan.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menyimpan laporan harian: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const deleteTransaction = async (id: string) => {
    try {
      await transactionService.deleteTransaction(id);
      setState(prev => {
        const filtered = prev.transactions.filter(t => t.id !== id);
        return {
          ...prev,
          transactions: filtered.map((t, idx) => ({ ...t, displayOrder: idx + 1 }))
        };
      });
      triggerNotification('Transaksi berhasil dihapus.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menghapus transaksi: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const updateTransactionsOrder = async (orderedItems: Transaction[]) => {
    const previousTransactions = state.transactions;

    // Optimistic UI update preserving exact display_order
    setState(prev => {
      const updatedMap = new Map(orderedItems.map((item, idx) => [item.id, { ...item, displayOrder: idx + 1 }]));
      return {
        ...prev,
        transactions: prev.transactions.map(t => updatedMap.get(t.id) || t)
      };
    });

    try {
      const payload = orderedItems.map((item, idx) => ({
        id: item.id,
        display_order: idx + 1
      }));
      await transactionService.updateTransactionsOrder(payload, state.activeProjectId || undefined);
      if (state.activeProjectId) {
        await loadTransactions(state.activeProjectId);
      }
      triggerNotification('Urutan transaksi berhasil disimpan ke server cPanel.', 'INFO');
    } catch (err: any) {
      // Rollback state jika POST /reorder.php gagal
      setState(prev => ({
        ...prev,
        transactions: previousTransactions
      }));
      triggerNotification(
        `Gagal menyimpan urutan ke server cPanel (${err?.message || 'Error'}). Urutan dikembalikan.`,
        'ALERT'
      );
      throw err;
    }
  };

  const updateTransaction = async (tx: Partial<Transaction> & { id: string }) => {
    try {
      let dbType: string | undefined;
      if (tx.type === 'DANA_MASUK') dbType = 'income';
      else if (tx.type === 'PENGELUARAN' || tx.type === 'UPAH_TUKANG') dbType = 'expense';

      await transactionService.updateTransaction(tx.id, {
        category: tx.category,
        amount: tx.amount !== undefined ? Number(tx.amount) : undefined,
        recipient: tx.sourceOrRecipient,
        description: tx.notes,
        transaction_date: tx.date,
        transaction_type: dbType
      });

      setState(prev => ({
        ...prev,
        transactions: prev.transactions.map(t => (t.id === tx.id ? { ...t, ...tx } : t))
      }));
      triggerNotification('Transaksi berhasil diperbarui.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mengedit transaksi: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const updateMaterialLog = async (log: Partial<MaterialLog> & { id: string }) => {
    try {
      const existingLog = state.materialLogs.find(l => l.id === log.id);
      if (!existingLog) throw new Error('Log material tidak ditemukan.');

      const materialId = log.materialId || existingLog.materialId;
      const oldQty = existingLog.amount;
      const newQty = log.amount !== undefined ? Number(log.amount) : oldQty;
      const logType = log.type || existingLog.type;

      const existingMaterial = state.materials.find(m => m.id === materialId);
      if (existingMaterial) {
        const stockDelta = logType === 'MASUK' ? newQty - oldQty : -(newQty - oldQty);
        if (stockDelta !== 0) {
          await materialService.updateMaterialStock(
            existingMaterial.id,
            Math.max(0, (existingMaterial.stock || 0) + stockDelta)
          );
        }
      }

      const dbTxType = logType === 'MASUK' ? 'in' : logType === 'KELUAR' ? 'out' : 'used';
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
      triggerNotification('Log material berhasil diperbarui.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal mengedit log material: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const deleteMaterialLog = async (id: string) => {
    try {
      const existingLog = state.materialLogs.find(l => l.id === id);
      if (existingLog) {
        const existingMaterial = state.materials.find(m => m.id === existingLog.materialId);
        if (existingMaterial) {
          const revertDelta = existingLog.type === 'MASUK' ? -existingLog.amount : existingLog.amount;
          await materialService.updateMaterialStock(
            existingMaterial.id,
            Math.max(0, (existingMaterial.stock || 0) + revertDelta)
          );
        }
      }

      await materialService.deleteMaterialTransaction(id);
      if (state.activeProjectId) {
        await Promise.all([loadMaterials(state.activeProjectId), loadMaterialLogs(state.activeProjectId)]);
      }
      triggerNotification('Log material berhasil dihapus.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menghapus log material: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const deleteDailyReport = async (id: string) => {
    try {
      await reportService.deleteDailyReport(id);
      setState(prev => ({
        ...prev,
        dailyReports: prev.dailyReports.filter(r => r.id !== id)
      }));
      triggerNotification('Laporan harian berhasil dihapus.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menghapus laporan harian: ${err?.message || 'Kesalahan server'}`, 'ALERT');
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
    setMasterWorkers([]);
    setState(prev => ({
      currentUser: prev.currentUser,
      projects: [],
      activeProjectId: null,
      transactions: [],
      materials: [],
      materialLogs: [],
      workers: [],
      dailyReports: [],
      projectWeeks: [],
      notifications: []
    }));
    triggerNotification('State lokal berhasil dikosongkan.', 'INFO');
  };

  const updateWorker = async (updatedWorker: Worker) => {
    try {
      let targetWeekId: string | undefined;
      if (updatedWorker.weekNumber && updatedWorker.projectId) {
        const weeks = await projectWeekService.ensureProjectWeeks(updatedWorker.projectId);
        const matchedWeek = weeks.find(w => w.week_number === updatedWorker.weekNumber);
        if (matchedWeek) {
          targetWeekId = matchedWeek.id;
          if (updatedWorker.weekStartDate || updatedWorker.weekEndDate) {
            await projectWeekService.updateProjectWeek(matchedWeek.id, {
              week_start: updatedWorker.weekStartDate || matchedWeek.week_start || undefined,
              week_end: updatedWorker.weekEndDate || matchedWeek.week_end || undefined
            });
          }
        }
      }

      await workerService.updateWeekWorker(updatedWorker.id, {
        work_days: updatedWorker.daysWorked,
        daily_rate: updatedWorker.dailyRate,
        payment_status: updatedWorker.status,
        notes: updatedWorker.notes,
        job_type: updatedWorker.position,
        ...(targetWeekId ? { week_id: targetWeekId } : {})
      });

      const existingPayments = await workerService.getWorkerPayments(updatedWorker.projectId);
      const matchedPayment = existingPayments.find(
        p =>
          p.week_worker_id === updatedWorker.id ||
          (updatedWorker.masterWorkerId &&
            p.worker_id === updatedWorker.masterWorkerId &&
            p.project_id === updatedWorker.projectId)
      );

      const netWages =
        updatedWorker.daysWorked * updatedWorker.dailyRate +
        (updatedWorker.bonus || 0) -
        (updatedWorker.potongan || 0);

      if (matchedPayment) {
        await workerService.updateWorkerPayment(matchedPayment.id, {
          payment_date: updatedWorker.paymentDate || matchedPayment.payment_date,
          payment_method: updatedWorker.paymentMethod || matchedPayment.payment_method,
          notes: updatedWorker.notes || matchedPayment.notes,
          receipt_attachment_id:
            updatedWorker.attachmentUrl !== undefined
              ? updatedWorker.attachmentUrl
              : matchedPayment.receipt_attachment_id
        });
      } else if (
        updatedWorker.paymentDate ||
        updatedWorker.status === 'LUNAS' ||
        updatedWorker.status === 'SEBAGIAN'
      ) {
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

      setState(prev => ({
        ...prev,
        workers: prev.workers.map(w => (w.id === updatedWorker.id ? updatedWorker : w))
      }));
      await loadWorkers();
      triggerNotification(`Data upah ${updatedWorker.name} berhasil diperbarui.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal memperbarui data pekerja: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const deleteWorker = async (id: string) => {
    try {
      await workerService.deleteWeekWorker(id);
      setState(prev => ({
        ...prev,
        workers: prev.workers.filter(w => w.id !== id)
      }));
      triggerNotification('Pekerja berhasil dihapus dari daftar.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menghapus pekerja: ${err?.message || 'Kesalahan server'}`, 'ALERT');
    }
  };

  const deleteMasterWorker = async (id: string) => {
    try {
      await workerService.deleteMasterWorker(id);
      setMasterWorkers(prev => prev.filter(mw => mw.id !== id));
      triggerNotification('Data master tukang berhasil dihapus.', 'INFO');
    } catch (err: any) {
      triggerNotification(err?.message || 'Gagal menghapus data master tukang.', 'ALERT');
      throw err;
    }
  };

  const updateMaterial = async (updatedMat: Material) => {
    try {
      await materialService.updateMaterial(updatedMat.id, {
        name: updatedMat.name,
        category: updatedMat.category,
        stock: updatedMat.stock,
        unit: updatedMat.unit,
        minimum_stock: updatedMat.minStock
      });
      setState(prev => ({
        ...prev,
        materials: prev.materials.map(m => (m.id === updatedMat.id ? updatedMat : m))
      }));
      triggerNotification(`Data stok ${updatedMat.name} diperbarui.`, 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal memperbarui material: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const deleteMaterial = async (id: string) => {
    try {
      await materialService.deleteMaterial(id);
      setState(prev => ({
        ...prev,
        materials: prev.materials.filter(m => m.id !== id),
        materialLogs: prev.materialLogs.filter(l => l.materialId !== id)
      }));
      triggerNotification('Material berhasil dihapus.', 'INFO');
    } catch (err: any) {
      triggerNotification(`Gagal menghapus material: ${err?.message || 'Kesalahan server'}`, 'ALERT');
      throw err;
    }
  };

  const updateCurrentUser = async (user: User) => {
    setState(prev => ({
      ...prev,
      currentUser: user
    }));
    localStorage.setItem('dataku_user', user.name);

    try {
      await appSettingsService.saveSettings(user.id || '', identityConfig, printSettings, user);
    } catch (err) {
      console.warn('[DATAKU] Gagal menyinkronkan profil ke cPanel:', err);
    }
  };

  const restoreAllState = (newState: AppState) => {
    setState(newState);
  };

  const syncAllToCpanel = async (): Promise<{
    success: boolean;
    payload: CpanelSavePayload;
    message: string;
  }> => {
    const payload = buildCpanelSavePayload(state, masterWorkers, identityConfig, printSettings);
    try {
      await apiClient.post(API_ENDPOINTS.SAVE, {
        entity: 'full_sync',
        action: 'sync',
        data: payload
      });

      await apiClient.post(API_ENDPOINTS.SETTING, {
        mandor_id: state.currentUser?.id || undefined,
        settings: payload.app_settings
      });

      const msg = `Sinkronisasi berhasil: ${payload.summary.total_projects} proyek & ${payload.summary.total_transactions} transaksi terkirim ke cPanel.`;
      triggerNotification(msg, 'INFO');
      return { success: true, payload, message: msg };
    } catch (err: any) {
      const msg = `Gagal sinkron ke cPanel: ${err?.message || 'Periksa endpoint /save.php & CORS server.'}`;
      triggerNotification(msg, 'ALERT');
      return { success: false, payload, message: msg };
    }
  };

  const importDumpToCpanel = async (dumpPayload?: any): Promise<{ success: boolean; message: string }> => {
    const payload =
      dumpPayload && typeof dumpPayload === 'object'
        ? dumpPayload
        : buildCpanelSavePayload(state, masterWorkers, identityConfig, printSettings);
    try {
      const res = await apiClient.importDump<any>(payload);
      const msg =
        res?.message ||
        `Import dump berhasil dikirim ke /import_dump.php.`;
      await loadProjects();
      triggerNotification(msg, 'INFO');
      return { success: true, message: msg };
    } catch (err: any) {
      const msg = `Gagal import dump ke cPanel: ${err?.message || 'Periksa endpoint /import_dump.php & CORS server.'}`;
      triggerNotification(msg, 'ALERT');
      return { success: false, message: msg };
    }
  };

  return (
    <AppContext.Provider
      value={{
        state,
        activeToast,
        dismissToast,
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
        restoreAllState,
        syncAllToCpanel,
        importDumpToCpanel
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
