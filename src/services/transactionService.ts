import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { SupabaseTransaction, SupabaseWalletTransfer, SupabaseWallet } from '../types/supabase';
import { Transaction, CashSummary } from '../types';
import { isUuidFormat } from '../utils/uuid';
import { MANDOR_PAUJI_UID } from './userService';

const JAKARTA_TZ = 'Asia/Jakarta';
const OPTIONAL_TX_COLUMNS = new Set([
  'user_id',
  'mandor_id',
  'created_by',
  'display_order',
  'wallet_id',
  'reference_id',
  'transaction_time',
  'transaction_at',
  'updated_at'
]);

function resolveEffectiveUserId(explicitUserId?: string | null): string {
  if (explicitUserId && isUuidFormat(explicitUserId)) {
    return explicitUserId.trim();
  }
  if (typeof window !== 'undefined') {
    const storedId = localStorage.getItem('dataku_mandor_id');
    if (storedId && isUuidFormat(storedId)) {
      return storedId.trim();
    }
  }
  return MANDOR_PAUJI_UID;
}

export function normalizeTransactionType(raw?: string | null): 'income' | 'expense' {
  const val = String(raw || '').trim().toUpperCase();
  if (val === 'INCOME' || val === 'DANA_MASUK' || val === 'MASUK') {
    return 'income';
  }
  return 'expense';
}

function normalizeTime(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace('.', ':');
  const match = cleaned.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const hh = match[1].padStart(2, '0');
  const mm = match[2];
  const ss = match[3] || '00';
  return `${hh}:${mm}:${ss}`;
}

function getCurrentJakartaDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: JAKARTA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function getCurrentJakartaTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: JAKARTA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(new Date());
}

function extractDatePart(raw?: string | null): string {
  if (!raw) return getCurrentJakartaDate();
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (str.includes('T') && (str.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(str))) {
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: JAKARTA_TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(parsed);
    }
  }
  return str.substring(0, 10);
}

function extractTimePart(raw?: string | null): string | null {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str.includes('T')) return normalizeTime(str);

  if (str.endsWith('Z') || (/[+-]\d{2}:\d{2}$/.test(str) && !str.endsWith('+07:00'))) {
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: JAKARTA_TZ,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).format(parsed);
    }
  }

  const timeSegment = str.split('T')[1];
  return normalizeTime(timeSegment);
}

function buildTransactionAt(datePart: string, timePart: string): string {
  return `${datePart}T${timePart}+07:00`;
}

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

export const transactionService = {
  async getTransactions(
    projectId?: string,
    walletId?: string | null,
    userId?: string | null
  ): Promise<SupabaseTransaction[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    const effectiveUserId = resolveEffectiveUserId(userId);
    const resolvedWallet = walletId && isUuidFormat(walletId)
      ? walletId.trim()
      : projectId && isUuidFormat(projectId)
        ? await this.resolveProjectWalletId(projectId)
        : null;

    // Query transactions TANPA project_id; scope menggunakan user_id dan wallet_id (bila tersedia)
    const applyScope = (q: any, includeWallet: boolean, includeUser: boolean) => {
      let next = q;
      if (includeUser && effectiveUserId) {
        next = next.eq('user_id', effectiveUserId);
      }
      if (includeWallet && resolvedWallet) {
        next = next.eq('wallet_id', resolvedWallet);
      }
      return next;
    };

    try {
      const { data, error } = await applyScope(supabase.from('transactions').select('*'), true, true)
        .order('display_order', { ascending: true, nullsFirst: false })
        .order('transaction_at', { ascending: true })
        .order('id', { ascending: true });

      if (error) {
        const missingCol = getMissingColumnName(error);
        if (
          error.message.includes('display_order') ||
          error.message.includes('transaction_at') ||
          missingCol === 'wallet_id' ||
          missingCol === 'user_id' ||
          error.code === '42703' ||
          error.code === 'PGRST204'
        ) {
          console.warn('Menyesuaikan query transactions karena perbedaan skema kolom:', error.message);
          const { data: fbData, error: fbError } = await applyScope(
            supabase.from('transactions').select('*'),
            missingCol !== 'wallet_id',
            missingCol !== 'user_id'
          )
            .order('created_at', { ascending: true })
            .order('id', { ascending: true });
          if (fbError) throw fbError;
          return fbData || [];
        }
        throw error;
      }

      if (data && data.length > 0) {
        const needMigration = data.some(t => t.display_order === null || t.display_order === 0);
        if (needMigration) {
          const sortedForMigration = [...data].sort((a, b) => {
            const dateA = new Date(a.transaction_at || a.transaction_date || a.created_at || 0).getTime();
            const dateB = new Date(b.transaction_at || b.transaction_date || b.created_at || 0).getTime();
            if (dateA !== dateB) return dateA - dateB;
            return (a.id || '').localeCompare(b.id || '');
          });

          const promises = sortedForMigration.map((item, idx) => {
            if (!isUuidFormat(item.id)) return Promise.resolve();
            return supabase
              .from('transactions')
              .update({ display_order: idx + 1 })
              .eq('id', item.id)
              .eq('user_id', effectiveUserId);
          });

          try {
            await Promise.all(promises);
            sortedForMigration.forEach((t, idx) => {
              t.display_order = idx + 1;
            });
            return sortedForMigration;
          } catch (mErr) {
            console.error('Error during batch display_order migration:', mErr);
          }
        }
      }

      return data || [];
    } catch (err) {
      console.error('Error fetching sorted transactions, falling back to basic created_at:', err);
      const { data, error } = await applyScope(supabase.from('transactions').select('*'), false, true)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return data || [];
    }
  },

  async getWalletTransfers(
    projectId?: string,
    walletId?: string | null,
    userId?: string | null
  ): Promise<SupabaseWalletTransfer[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    const effectiveUserId = resolveEffectiveUserId(userId);
    const cleanWalletId = walletId && isUuidFormat(walletId)
      ? walletId.trim()
      : projectId && isUuidFormat(projectId)
        ? await this.resolveProjectWalletId(projectId)
        : null;

    if (!cleanWalletId) {
      return [];
    }

    try {
      const { data, error } = await supabase
        .from('wallet_transfers')
        .select('*')
        .eq('user_id', effectiveUserId)
        .or(`from_wallet_id.eq.${cleanWalletId},to_wallet_id.eq.${cleanWalletId}`)
        .order('created_at', { ascending: false });

      if (error) {
        if (error.code === '42703' || error.code === 'PGRST204') {
          const { data: noUserFilter, error: fbErr } = await supabase
            .from('wallet_transfers')
            .select('*')
            .or(`from_wallet_id.eq.${cleanWalletId},to_wallet_id.eq.${cleanWalletId}`)
            .order('created_at', { ascending: false });
          if (!fbErr) return (noUserFilter as SupabaseWalletTransfer[]) || [];
        }
        return [];
      }
      return (data as SupabaseWalletTransfer[]) || [];
    } catch {
      return [];
    }
  },

  async findTransactionByReference(
    projectId: string,
    referenceId: string,
    walletId?: string | null,
    userId?: string | null
  ): Promise<SupabaseTransaction | null> {
    if (!isSupabaseConfigured || !isUuidFormat(referenceId)) {
      return null;
    }
    const effectiveUserId = resolveEffectiveUserId(userId);
    const cleanWalletId = walletId && isUuidFormat(walletId)
      ? walletId.trim()
      : isUuidFormat(projectId)
        ? await this.resolveProjectWalletId(projectId)
        : null;

    try {
      let query = supabase
        .from('transactions')
        .select('*')
        .eq('user_id', effectiveUserId)
        .eq('reference_id', referenceId.trim());
      if (cleanWalletId) {
        query = query.eq('wallet_id', cleanWalletId);
      }
      const { data, error } = await query.limit(1).maybeSingle();

      if (error) {
        if (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes('reference_id')) {
          return null;
        }
        return null;
      }
      return (data as SupabaseTransaction) || null;
    } catch {
      return null;
    }
  },

  async findRecentWageTransaction(
    projectId: string,
    recipient: string,
    amount: number,
    transactionDate: string,
    createdAfterIso: string,
    walletId?: string | null,
    userId?: string | null
  ): Promise<SupabaseTransaction | null> {
    if (!isSupabaseConfigured) {
      return null;
    }
    const effectiveUserId = resolveEffectiveUserId(userId);
    const cleanWalletId = walletId && isUuidFormat(walletId)
      ? walletId.trim()
      : isUuidFormat(projectId)
        ? await this.resolveProjectWalletId(projectId)
        : null;

    try {
      const datePart = extractDatePart(transactionDate);
      let query = supabase
        .from('transactions')
        .select('*')
        .eq('user_id', effectiveUserId)
        .eq('transaction_type', 'expense')
        .eq('category', 'Upah Tukang')
        .eq('recipient', recipient)
        .eq('amount', Number(amount) || 0)
        .eq('transaction_date', datePart)
        .gte('created_at', createdAfterIso);
      if (cleanWalletId) {
        query = query.eq('wallet_id', cleanWalletId);
      }
      const { data, error } = await query
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        return null;
      }
      return (data as SupabaseTransaction) || null;
    } catch {
      return null;
    }
  },

  async getAllWalletsWithStatus(): Promise<{
    wallets: SupabaseWallet[];
    isSchemaCacheMissing: boolean;
    errorMessage?: string;
  }> {
    if (!isSupabaseConfigured) {
      return { wallets: [], isSchemaCacheMissing: false };
    }
    const effectiveUserId = resolveEffectiveUserId();
    try {
      let { data, error } = await supabase
        .from('dataku_project_wallets')
        .select('*')
        .or(`user_id.eq.${effectiveUserId},user_id.is.null`);

      if (error && (error.code === '42703' || String(error.message || '').includes('user_id'))) {
        ({ data, error } = await supabase.from('dataku_project_wallets').select('*'));
      }

      if (error) {
        return { wallets: [], isSchemaCacheMissing: false, errorMessage: error.message };
      }

      const map = new Map<string, SupabaseWallet>();
      for (const row of (data as any[]) || []) {
        if (row?.wallet_id && isUuidFormat(row.wallet_id)) {
          const wid = row.wallet_id.trim();
          map.set(wid, {
            id: wid,
            project_id: row.project_id ?? null,
            name: row.project_name || row.name || `Kas Proyek ${String(row.project_id || '').slice(0, 8)}`,
            balance: 0,
            user_id: row.user_id ?? effectiveUserId,
            updated_at: row.updated_at
          });
        }
      }
      return { wallets: Array.from(map.values()), isSchemaCacheMissing: false };
    } catch (err: any) {
      return { wallets: [], isSchemaCacheMissing: false, errorMessage: err?.message };
    }
  },

  async getAllWallets(): Promise<SupabaseWallet[]> {
    const res = await this.getAllWalletsWithStatus();
    return res.wallets;
  },

  async getWallets(projectId?: string): Promise<SupabaseWallet[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    if (!projectId) {
      return this.getAllWallets();
    }
    if (!isUuidFormat(projectId)) {
      return [];
    }

    const cleanProjectId = projectId.trim();
    const effectiveUserId = resolveEffectiveUserId();
    try {
      let { data: pwRows, error: pwErr } = await supabase
        .from('dataku_project_wallets')
        .select('*')
        .eq('project_id', cleanProjectId)
        .or(`user_id.eq.${effectiveUserId},user_id.is.null`);

      if (pwErr && (pwErr.code === '42703' || String(pwErr.message || '').includes('user_id'))) {
        ({ data: pwRows, error: pwErr } = await supabase
          .from('dataku_project_wallets')
          .select('*')
          .eq('project_id', cleanProjectId));
      }

      if (pwErr || !Array.isArray(pwRows)) {
        return [];
      }

      const collected = new Map<string, SupabaseWallet>();
      for (const r of pwRows as any[]) {
        if (r?.wallet_id && isUuidFormat(r.wallet_id)) {
          const wid = r.wallet_id.trim();
          collected.set(wid, {
            id: wid,
            project_id: cleanProjectId,
            name: r.project_name || r.name || `Kas Proyek`,
            balance: 0,
            user_id: r.user_id ?? effectiveUserId,
            updated_at: r.updated_at
          });
        }
      }
      return Array.from(collected.values());
    } catch {
      return [];
    }
  },

  async resolveProjectWalletId(projectId: string, preferredWalletId?: string | null): Promise<string | null> {
    if (preferredWalletId && isUuidFormat(preferredWalletId)) {
      return preferredWalletId.trim();
    }
    if (!isSupabaseConfigured || !isUuidFormat(projectId)) {
      return null;
    }

    const cleanProjectId = projectId.trim();
    const effectiveUserId = resolveEffectiveUserId();

    try {
      let { data: pwRows, error: pwErr } = await supabase
        .from('dataku_project_wallets')
        .select('wallet_id, updated_at, created_at')
        .eq('project_id', cleanProjectId)
        .or(`user_id.eq.${effectiveUserId},user_id.is.null`);

      if (pwErr && (pwErr.code === '42703' || String(pwErr.message || '').includes('user_id'))) {
        ({ data: pwRows, error: pwErr } = await supabase
          .from('dataku_project_wallets')
          .select('wallet_id, updated_at, created_at')
          .eq('project_id', cleanProjectId));
      }

      if (!pwErr && Array.isArray(pwRows)) {
        const bestPw = [...pwRows]
          .filter((r: any) => r?.wallet_id && isUuidFormat(r.wallet_id))
          .sort((a: any, b: any) =>
            new Date(b?.updated_at || b?.created_at || 0).getTime() - new Date(a?.updated_at || a?.created_at || 0).getTime()
          )[0];
        if (bestPw?.wallet_id) {
          return bestPw.wallet_id.trim();
        }
      }
    } catch {
      // ignore if lookup unavailable
    }

    return null;
  },

  async getCashSummary(
    projectId: string,
    walletId?: string | null,
    userId?: string | null
  ): Promise<CashSummary | null> {
    if (!isSupabaseConfigured || !isUuidFormat(projectId)) {
      return null;
    }

    const cleanProjectId = projectId.trim();
    const effectiveUserId = resolveEffectiveUserId(userId);
    const cleanWalletId = walletId && isUuidFormat(walletId) ? walletId.trim() : null;

    const paramAttempts: Record<string, any>[] = [
      ...(cleanWalletId ? [{ p_wallet_id: cleanWalletId, p_user_id: effectiveUserId }] : []),
      ...(cleanWalletId ? [{ p_project_id: cleanProjectId, p_wallet_id: cleanWalletId }] : []),
      { p_user_id: effectiveUserId }
    ];

    const pickNumber = (obj: Record<string, any>, keys: string[]): number | null => {
      for (const key of keys) {
        if (obj[key] !== undefined && obj[key] !== null && !isNaN(Number(obj[key]))) {
          return Number(obj[key]);
        }
      }
      return null;
    };

    for (const params of paramAttempts) {
      try {
        const { data, error } = await supabase.rpc('get_dataku_cash_summary', params);
        if (error) {
          const code = String(error.code || '');
          const msg = String(error.message || '');
          if (code === 'PGRST202' || code === '42883' || code === '42703' || /could not find|does not exist/i.test(msg)) {
            continue;
          }
          return null;
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (!row || typeof row !== 'object') {
          return null;
        }

        const totalIncome = pickNumber(row, [
          'total_dana_masuk',
          'dana_masuk',
          'total_income',
          'income'
        ]);
        const totalExpense = pickNumber(row, [
          'total_pengeluaran',
          'pengeluaran',
          'total_expense',
          'expense'
        ]);
        const totalWages = pickNumber(row, [
          'total_upah',
          'total_upah_tukang',
          'upah_tukang',
          'total_wages',
          'wages'
        ]) ?? 0;
        const explicitBalance = pickNumber(row, [
          'sisa_saldo',
          'saldo_kas',
          'saldo_proyek',
          'saldo',
          'balance',
          'net_balance'
        ]);

        if (totalIncome === null && totalExpense === null && explicitBalance === null) {
          return null;
        }

        const safeIncome = totalIncome ?? 0;
        const safeExpense = totalExpense ?? 0;
        const safeBalance = explicitBalance !== null ? explicitBalance : (safeIncome - safeExpense);

        return {
          projectId: cleanProjectId,
          walletId: row.wallet_id || cleanWalletId || null,
          totalIncome: safeIncome,
          totalExpense: safeExpense,
          totalWages,
          totalExpensesOnly: Math.max(0, safeExpense - totalWages),
          balance: safeBalance,
          source: 'rpc',
          updatedAt: new Date().toISOString()
        };
      } catch {
        return null;
      }
    }

    return null;
  },

  async findRecentMaterialTransaction(
    projectId: string,
    recipient: string,
    amount: number,
    transactionDate: string,
    createdAfterIso: string,
    walletId?: string | null,
    userId?: string | null
  ): Promise<SupabaseTransaction | null> {
    if (!isSupabaseConfigured) {
      return null;
    }
    const effectiveUserId = resolveEffectiveUserId(userId);
    const cleanWalletId = walletId && isUuidFormat(walletId)
      ? walletId.trim()
      : isUuidFormat(projectId)
        ? await this.resolveProjectWalletId(projectId)
        : null;

    try {
      const datePart = extractDatePart(transactionDate);
      let query = supabase
        .from('transactions')
        .select('*')
        .eq('user_id', effectiveUserId)
        .eq('transaction_type', 'expense')
        .eq('category', 'Material')
        .eq('recipient', recipient)
        .eq('amount', Number(amount) || 0)
        .eq('transaction_date', datePart)
        .gte('created_at', createdAfterIso);
      if (cleanWalletId) {
        query = query.eq('wallet_id', cleanWalletId);
      }
      const { data, error } = await query
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        return null;
      }
      return (data as SupabaseTransaction) || null;
    } catch {
      return null;
    }
  },

  async createTransaction(tx: {
    project_id?: string;
    wallet_id?: string | null;
    user_id?: string | null;
    type?: string;
    transaction_type?: string;
    category: string;
    amount: number;
    recipient?: string;
    description?: string;
    transaction_date?: string;
    transaction_time?: string;
    reference_id?: string | null;
    created_by?: string;
    display_order?: number;
  }): Promise<SupabaseTransaction> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    const normalizedAmount = Number(tx.amount);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      throw new Error('Nominal transaksi harus lebih besar dari 0.');
    }

    const effectiveUserId = resolveEffectiveUserId(tx.user_id || tx.created_by);
    const resolvedWalletId = tx.wallet_id && isUuidFormat(tx.wallet_id)
      ? tx.wallet_id.trim()
      : tx.project_id && isUuidFormat(tx.project_id)
        ? await this.resolveProjectWalletId(tx.project_id)
        : null;

    let displayOrder = tx.display_order;
    if (displayOrder === undefined) {
      try {
        let maxQuery = supabase
          .from('transactions')
          .select('display_order')
          .eq('user_id', effectiveUserId);

        if (resolvedWalletId) {
          maxQuery = maxQuery.eq('wallet_id', resolvedWalletId);
        }

        const { data, error } = await maxQuery
          .order('display_order', { ascending: false })
          .limit(1);

        if (!error && data && data.length > 0) {
          displayOrder = (Number(data[0].display_order) || 0) + 1;
        } else {
          displayOrder = 1;
        }
      } catch {
        displayOrder = 1;
      }
    }

    const txType = normalizeTransactionType(tx.transaction_type || tx.type || 'expense');
    const datePart = extractDatePart(tx.transaction_date);
    const timePart = normalizeTime(tx.transaction_time) || extractTimePart(tx.transaction_date) || getCurrentJakartaTime();

    // Tabel public.transactions tidak memiliki kolom project_id; gunakan user_id & wallet_id (bila tersedia)
    const insertData: Record<string, any> = {
      user_id: effectiveUserId,
      transaction_type: txType,
      category: tx.category,
      amount: normalizedAmount,
      recipient: tx.recipient || '',
      description: tx.description || '',
      transaction_date: datePart,
      transaction_time: timePart,
      transaction_at: buildTransactionAt(datePart, timePart),
      display_order: displayOrder,
      updated_at: new Date().toISOString()
    };

    if (resolvedWalletId) {
      insertData.wallet_id = resolvedWalletId;
    }
    if (tx.reference_id && isUuidFormat(tx.reference_id)) {
      insertData.reference_id = tx.reference_id.trim();
    }

    try {
      const attemptData: Record<string, any> = { ...insertData };
      for (let attempt = 0; attempt < 8; attempt++) {
        const { data, error } = await supabase
          .from('transactions')
          .insert([attemptData])
          .select()
          .single();

        if (!error) {
          if (!data || !data.id) {
            throw new Error('Transaksi tidak mengembalikan data tersimpan dari database.');
          }
          return data as SupabaseTransaction;
        }

        const missingCol = getMissingColumnName(error);
        if (missingCol && OPTIONAL_TX_COLUMNS.has(missingCol) && missingCol in attemptData) {
          console.warn(`Kolom "${missingCol}" tidak ditemukan saat insert transactions, mencoba ulang tanpa kolom tersebut.`);
          delete attemptData[missingCol];
          continue;
        }
        throw error;
      }
      throw new Error('Gagal menyimpan transaksi setelah beberapa percobaan penyesuaian kolom.');
    } catch (err) {
      console.error('Error creating transaction:', err);
      throw err;
    }
  },

  async updateTransaction(id: string, updates: {
    project_id?: string | null;
    wallet_id?: string | null;
    user_id?: string | null;
    created_by?: string | null;
    category?: string;
    amount?: number;
    recipient?: string;
    description?: string;
    transaction_date?: string;
    transaction_time?: string;
    transaction_type?: string;
    type?: string;
    display_order?: number;
    preserveTime?: boolean;
  }): Promise<SupabaseTransaction> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(id)) {
      throw new Error('Transaction ID tidak valid.');
    }

    const effectiveUserId = resolveEffectiveUserId(updates.user_id || updates.created_by);

    const updateData: Record<string, any> = {
      user_id: effectiveUserId,
      updated_at: new Date().toISOString()
    };

    if (updates.wallet_id && isUuidFormat(updates.wallet_id)) {
      updateData.wallet_id = updates.wallet_id.trim();
    } else if (updates.project_id && isUuidFormat(updates.project_id)) {
      const resolvedWalletId = await this.resolveProjectWalletId(updates.project_id);
      if (resolvedWalletId) {
        updateData.wallet_id = resolvedWalletId;
      }
    }

    if (updates.category !== undefined) updateData.category = updates.category;
    if (updates.amount !== undefined) updateData.amount = Number(updates.amount) || 0;
    if (updates.recipient !== undefined) updateData.recipient = updates.recipient;
    if (updates.description !== undefined) updateData.description = updates.description;

    const shouldPreserveTime = updates.preserveTime !== false;
    if (updates.transaction_date !== undefined || updates.transaction_time !== undefined) {
      let existingDate: string | null = null;
      let existingTime: string | null = null;

      try {
        const { data: existingRow } = await supabase
          .from('transactions')
          .select('transaction_date, transaction_time, transaction_at')
          .eq('id', id)
          .maybeSingle();

        if (existingRow) {
          existingDate = existingRow.transaction_date ? extractDatePart(existingRow.transaction_date) : null;
          existingTime =
            normalizeTime(existingRow.transaction_time) ||
            extractTimePart(existingRow.transaction_at);
        }
      } catch {
        // Safe fallback if pre-read fails
      }

      const nextDatePart = updates.transaction_date !== undefined
        ? extractDatePart(updates.transaction_date)
        : (existingDate || getCurrentJakartaDate());

      const explicitTime = normalizeTime(updates.transaction_time);
      const timeFromDateStr = updates.transaction_date !== undefined && updates.transaction_date.includes('T')
        ? extractTimePart(updates.transaction_date)
        : null;

      let resolvedTime: string | null = null;
      if (explicitTime) {
        if (
          shouldPreserveTime &&
          existingTime &&
          existingTime.substring(0, 5) === explicitTime.substring(0, 5)
        ) {
          resolvedTime = existingTime;
        } else {
          resolvedTime = explicitTime;
        }
      } else if (timeFromDateStr) {
        if (
          shouldPreserveTime &&
          timeFromDateStr === '00:00:00' &&
          existingTime &&
          existingTime !== '00:00:00'
        ) {
          resolvedTime = existingTime;
        } else if (
          shouldPreserveTime &&
          existingTime &&
          existingTime.substring(0, 5) === timeFromDateStr.substring(0, 5)
        ) {
          resolvedTime = existingTime;
        } else {
          resolvedTime = timeFromDateStr;
        }
      } else {
        resolvedTime = existingTime || null;
      }

      updateData.transaction_date = nextDatePart;
      if (resolvedTime) {
        updateData.transaction_time = resolvedTime;
        updateData.transaction_at = buildTransactionAt(nextDatePart, resolvedTime);
      } else if (updates.transaction_date !== undefined && updates.transaction_date.includes('T')) {
        updateData.transaction_at = updates.transaction_date;
      }
    }

    const txType = updates.transaction_type || updates.type;
    if (txType !== undefined) updateData.transaction_type = normalizeTransactionType(txType);
    if (updates.display_order !== undefined) updateData.display_order = updates.display_order;

    try {
      const attemptData: Record<string, any> = { ...updateData };
      for (let attempt = 0; attempt < 8; attempt++) {
        const { data, error } = await supabase
          .from('transactions')
          .update(attemptData)
          .eq('id', id)
          .select()
          .single();

        if (!error) return data as SupabaseTransaction;

        const missingCol = getMissingColumnName(error);
        if (missingCol && OPTIONAL_TX_COLUMNS.has(missingCol) && missingCol in attemptData) {
          console.warn(`Kolom "${missingCol}" tidak ditemukan saat update transactions, mencoba ulang tanpa kolom tersebut.`);
          delete attemptData[missingCol];
          continue;
        }
        throw error;
      }
      throw new Error('Gagal memperbarui transaksi setelah beberapa percobaan penyesuaian kolom.');
    } catch (err) {
      console.error('Error updating transaction:', err);
      throw err;
    }
  },

  async updateTransactionsOrder(items: { id: string; display_order: number }[]): Promise<void> {
    if (!isSupabaseConfigured) return;
    const effectiveUserId = resolveEffectiveUserId();
    const promises = items.map(item => {
      if (!isUuidFormat(item.id)) return Promise.resolve({ error: null });
      return supabase
        .from('transactions')
        .update({ display_order: item.display_order, user_id: effectiveUserId })
        .eq('id', item.id);
    });
    const results = await Promise.all(promises);
    const failed = results.find(r => r && 'error' in r && r.error);
    if (failed && failed.error) {
      console.error('Error updating transactions order batch:', failed.error);
      throw failed.error;
    }
  },

  async deleteTransaction(
    id: string,
    scope?: { project_id?: string | null; wallet_id?: string | null; user_id?: string | null }
  ): Promise<void> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(id)) {
      throw new Error('Transaction ID tidak valid.');
    }

    const cleanId = id.trim();
    const effectiveUserId = resolveEffectiveUserId(scope?.user_id);
    const cleanWalletId = scope?.wallet_id && isUuidFormat(scope.wallet_id) ? scope.wallet_id.trim() : null;

    if (cleanWalletId) {
      const { data, error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', cleanId)
        .eq('user_id', effectiveUserId)
        .eq('wallet_id', cleanWalletId)
        .select('id');
      if (!error && Array.isArray(data) && data.length > 0) {
        return;
      }
    }

    const { data: userScopedData, error: userScopedErr } = await supabase
      .from('transactions')
      .delete()
      .eq('id', cleanId)
      .eq('user_id', effectiveUserId)
      .select('id');

    if (!userScopedErr && Array.isArray(userScopedData) && userScopedData.length > 0) {
      return;
    }

    const { error } = await supabase
      .from('transactions')
      .delete()
      .eq('id', cleanId);

    if (error) {
      console.error('Error deleting transaction:', error);
      throw error;
    }
  }
};

export function mapSupabaseTransactionToApp(st: SupabaseTransaction, fallbackProjectId?: string): Transaction {
  let type: 'DANA_MASUK' | 'PENGELUARAN' | 'UPAH_TUKANG' = 'PENGELUARAN';
  const rawType = (st.transaction_type || st.type || '').toString().toUpperCase();
  if (rawType === 'INCOME' || rawType === 'DANA_MASUK' || rawType === 'MASUK') {
    type = 'DANA_MASUK';
  } else if (rawType === 'UPAH_TUKANG' || (st.category || '').toLowerCase().includes('upah')) {
    type = 'UPAH_TUKANG';
  } else {
    type = 'PENGELUARAN';
  }

  const datePart = st.transaction_date
    ? extractDatePart(st.transaction_date)
    : st.transaction_at
      ? extractDatePart(st.transaction_at)
      : st.created_at
        ? extractDatePart(st.created_at)
        : getCurrentJakartaDate();

  const timePart =
    normalizeTime(st.transaction_time) ||
    extractTimePart(st.transaction_at) ||
    null;

  const normalizedIsoDate = timePart
    ? buildTransactionAt(datePart, timePart)
    : (st.transaction_at || datePart);

  return {
    id: st.id,
    projectId: st.project_id || fallbackProjectId || '',
    type: type,
    date: normalizedIsoDate,
    amount: Number(st.amount) || 0,
    category: st.category || (type === 'DANA_MASUK' ? 'Dana Masuk' : type === 'UPAH_TUKANG' ? 'Upah Tukang' : 'Pengeluaran'),
    sourceOrRecipient: st.recipient || 'Lainnya',
    paymentMethod: 'Kas Tunai',
    notes: st.description || '',
    photos: [],
    displayOrder: st.display_order || 0,
    walletId: st.wallet_id ?? null,
    transactionTime: timePart || undefined,
    referenceId: st.reference_id ?? null,
    createdAt: st.created_at
  };
}
