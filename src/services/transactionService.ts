import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { SupabaseTransaction, SupabaseWalletTransfer, SupabaseWallet } from '../types/supabase';
import { Transaction, CashSummary } from '../types';
import { isUuidFormat } from '../utils/uuid';

const JAKARTA_TZ = 'Asia/Jakarta';
const OPTIONAL_TX_COLUMNS = new Set([
  'user_id',
  'mandor_id',
  'display_order',
  'wallet_id',
  'reference_id',
  'transaction_time',
  'transaction_at'
]);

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

  // Convert UTC / non-WIB offset timestamps into Asia/Jakarta wall-clock HH:mm:ss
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
  async getTransactions(projectId?: string, walletId?: string | null): Promise<SupabaseTransaction[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    const cleanProjectId = projectId && isUuidFormat(projectId) ? projectId.trim() : null;
    const cleanWalletId = walletId && isUuidFormat(walletId) ? walletId.trim() : null;

    const applyScope = (q: any, includeWallet: boolean) => {
      if (cleanProjectId && cleanWalletId && includeWallet) {
        return q.or(`project_id.eq.${cleanProjectId},wallet_id.eq.${cleanWalletId}`);
      }
      if (cleanProjectId) {
        return q.eq('project_id', cleanProjectId);
      }
      if (cleanWalletId && includeWallet) {
        return q.eq('wallet_id', cleanWalletId);
      }
      return q;
    };

    try {
      // 1. Prioritas sorting: display_order ASC, transaction_at ASC, id ASC as fallback
      const { data, error } = await applyScope(supabase.from('transactions').select('*'), true)
        .order('display_order', { ascending: true, nullsFirst: false })
        .order('transaction_at', { ascending: true })
        .order('id', { ascending: true });

      if (error) {
        const missingCol = getMissingColumnName(error);
        // Fallback jika kolom display_order atau wallet_id belum ada di db pengguna
        if (error.message.includes('display_order') || missingCol === 'wallet_id' || error.code === '42703') {
          console.warn('Menyesuaikan query transactions karena perbedaan skema kolom:', error.message);
          const { data: fbData, error: fbError } = await applyScope(
            supabase.from('transactions').select('*'),
            missingCol !== 'wallet_id'
          )
            .order('created_at', { ascending: true })
            .order('id', { ascending: true });
          if (fbError) throw fbError;
          return fbData || [];
        }
        throw error;
      }

      // Self-healing migration: Jika ada transaksi yang belum memiliki display_order (> 0)
      if (data && data.length > 0) {
        const needMigration = data.some(t => t.display_order === null || t.display_order === 0);
        if (needMigration) {
          console.log(`Migrating display_order sequentially for project ${projectId}...`);
          const sortedForMigration = [...data].sort((a, b) => {
            const dateA = new Date(a.transaction_at || a.transaction_date || a.created_at || 0).getTime();
            const dateB = new Date(b.transaction_at || b.transaction_date || b.created_at || 0).getTime();
            if (dateA !== dateB) return dateA - dateB;
            return (a.id || '').localeCompare(b.id || '');
          });

          const updates = sortedForMigration.map((t, idx) => ({
            id: t.id,
            display_order: idx + 1
          }));

          const promises = updates.map(item => {
            if (!isUuidFormat(item.id)) return Promise.resolve();
            return supabase
              .from('transactions')
              .update({ display_order: item.display_order })
              .eq('id', item.id);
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
      const { data, error } = await applyScope(supabase.from('transactions').select('*'), false)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return data || [];
    }
  },

  async getWalletTransfers(projectId?: string, walletId?: string | null): Promise<SupabaseWalletTransfer[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    const cleanProjectId = projectId && isUuidFormat(projectId) ? projectId.trim() : null;
    const cleanWalletId = walletId && isUuidFormat(walletId) ? walletId.trim() : null;
    try {
      let query = supabase.from('wallet_transfers').select('*');
      if (cleanProjectId && cleanWalletId) {
        query = query.or(`project_id.eq.${cleanProjectId},from_wallet_id.eq.${cleanWalletId},to_wallet_id.eq.${cleanWalletId}`);
      } else if (cleanProjectId) {
        query = query.eq('project_id', cleanProjectId);
      } else if (cleanWalletId) {
        query = query.or(`from_wallet_id.eq.${cleanWalletId},to_wallet_id.eq.${cleanWalletId}`);
      }
      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205' || error.message?.includes('wallet_transfers')) {
          return [];
        }
        // Jangan fallback ke semua wallet_transfers proyek lain jika filter kolom tidak ada
        if (error.code === '42703') {
          if (cleanProjectId) {
            const { data: projOnly, error: projErr } = await supabase
              .from('wallet_transfers')
              .select('*')
              .eq('project_id', cleanProjectId)
              .order('created_at', { ascending: false });
            if (!projErr) return (projOnly as SupabaseWalletTransfer[]) || [];
          }
          return [];
        }
        console.warn('Error fetching wallet_transfers:', error.message);
        return [];
      }
      return (data as SupabaseWalletTransfer[]) || [];
    } catch (err: any) {
      console.warn('wallet_transfers lookup skipped:', err?.message || err);
      return [];
    }
  },

  async findTransactionByReference(projectId: string, referenceId: string): Promise<SupabaseTransaction | null> {
    if (!isSupabaseConfigured || !isUuidFormat(projectId) || !isUuidFormat(referenceId)) {
      return null;
    }
    try {
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('project_id', projectId.trim())
        .eq('reference_id', referenceId.trim())
        .limit(1)
        .maybeSingle();

      if (error) {
        if (error.code === '42703' || error.message?.includes('reference_id')) {
          return null;
        }
        console.warn('Error checking transaction by reference_id:', error.message);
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
    createdAfterIso: string
  ): Promise<SupabaseTransaction | null> {
    if (!isSupabaseConfigured || !isUuidFormat(projectId)) {
      return null;
    }
    try {
      const datePart = extractDatePart(transactionDate);
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('project_id', projectId.trim())
        .eq('transaction_type', 'expense')
        .eq('category', 'Upah Tukang')
        .eq('recipient', recipient)
        .eq('amount', Number(amount) || 0)
        .eq('transaction_date', datePart)
        .gte('created_at', createdAfterIso)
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
    try {
      const { data, error } = await supabase.from('wallets').select('*').order('name', { ascending: true });
      if (error) {
        const code = String(error.code || '');
        const msg = String(error.message || '');
        if (
          code === '42P01' ||
          code === 'PGRST205' ||
          /could not find the table ['"]?public\.wallets['"]?/i.test(msg)
        ) {
          return {
            wallets: [],
            isSchemaCacheMissing: true,
            errorMessage: `PGRST205: Tabel 'public.wallets' belum tersedia di schema cache Supabase (${error.message}).`
          };
        }
        const { data: fbData, error: fbErr } = await supabase.from('wallets').select('*');
        if (fbErr) {
          const fbCode = String(fbErr.code || '');
          const fbMsg = String(fbErr.message || '');
          if (fbCode === '42P01' || fbCode === 'PGRST205' || /could not find the table ['"]?public\.wallets['"]?/i.test(fbMsg)) {
            return {
              wallets: [],
              isSchemaCacheMissing: true,
              errorMessage: `PGRST205: Tabel 'public.wallets' belum tersedia di schema cache Supabase (${fbErr.message}).`
            };
          }
          return { wallets: [], isSchemaCacheMissing: false, errorMessage: fbErr.message };
        }
        return { wallets: (fbData as SupabaseWallet[]) || [], isSchemaCacheMissing: false };
      }
      return { wallets: (data as SupabaseWallet[]) || [], isSchemaCacheMissing: false };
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
    const collected = new Map<string, SupabaseWallet>();

    // 1. Cek wallet yang terikat langsung lewat wallets.project_id
    try {
      const { data, error } = await supabase
        .from('wallets')
        .select('*')
        .eq('project_id', cleanProjectId);

      if (!error && Array.isArray(data)) {
        for (const w of data as SupabaseWallet[]) {
          if (w?.id) collected.set(w.id, w);
        }
      }
    } catch {
      // ignore if column project_id does not exist on wallets
    }

    // 2. Cek wallet eksplisit dari dataku_project_wallets / projects.wallet_id (hanya milik projectId ini)
    const explicitIds = new Set<string>();
    try {
      const { data: pwRows, error: pwErr } = await supabase
        .from('dataku_project_wallets')
        .select('wallet_id, updated_at, created_at')
        .eq('project_id', cleanProjectId);
      if (!pwErr && Array.isArray(pwRows)) {
        const sortedPw = [...pwRows].sort((a: any, b: any) => {
          const aValid = isUuidFormat(a?.wallet_id) ? 1 : 0;
          const bValid = isUuidFormat(b?.wallet_id) ? 1 : 0;
          if (aValid !== bValid) return bValid - aValid;
          return new Date(b?.updated_at || b?.created_at || 0).getTime() - new Date(a?.updated_at || a?.created_at || 0).getTime();
        });
        for (const r of sortedPw) {
          if (r?.wallet_id && isUuidFormat(r.wallet_id)) {
            explicitIds.add(r.wallet_id.trim());
          }
        }
      }
    } catch {
      // table dataku_project_wallets may not exist yet
    }

    try {
      const { data: projRow, error: projErr } = await supabase
        .from('projects')
        .select('wallet_id')
        .eq('id', cleanProjectId)
        .maybeSingle();
      if (!projErr && projRow?.wallet_id && isUuidFormat(projRow.wallet_id)) {
        explicitIds.add(projRow.wallet_id.trim());
      }
    } catch {
      // ignore if column wallet_id does not exist on projects
    }

    if (explicitIds.size > 0) {
      try {
        const { data: explicitWallets, error: ewErr } = await supabase
          .from('wallets')
          .select('*')
          .in('id', Array.from(explicitIds));
        if (!ewErr && Array.isArray(explicitWallets)) {
          for (const w of explicitWallets as SupabaseWallet[]) {
            if (w?.id) collected.set(w.id, w);
          }
        }
      } catch {
        // ignore if wallets table missing
      }
    }

    return Array.from(collected.values());
  },

  async resolveProjectWalletId(projectId: string, preferredWalletId?: string | null): Promise<string | null> {
    if (preferredWalletId && isUuidFormat(preferredWalletId)) {
      return preferredWalletId.trim();
    }
    if (!isSupabaseConfigured || !isUuidFormat(projectId)) {
      return null;
    }

    const cleanProjectId = projectId.trim();

    // 1. Cek dataku_project_wallets secara eksplisit berdasarkan project_id
    try {
      const { data: pwRows, error: pwErr } = await supabase
        .from('dataku_project_wallets')
        .select('wallet_id, updated_at, created_at')
        .eq('project_id', cleanProjectId);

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
      // continue check
    }

    // 2. Cek kolom wallet_id pada public.projects
    try {
      const { data: projRow, error: projErr } = await supabase
        .from('projects')
        .select('wallet_id')
        .eq('id', cleanProjectId)
        .maybeSingle();

      if (!projErr && projRow?.wallet_id && isUuidFormat(projRow.wallet_id)) {
        return projRow.wallet_id.trim();
      }
    } catch {
      // continue check
    }

    // 3. Cek public.wallets yang eksplisit memiliki project_id === cleanProjectId (JANGAN fallback ke proyek lain)
    try {
      const { data: walletRows, error: walletErr } = await supabase
        .from('wallets')
        .select('id, project_id')
        .eq('project_id', cleanProjectId)
        .limit(1);

      if (!walletErr && Array.isArray(walletRows) && walletRows[0]?.id && isUuidFormat(walletRows[0].id)) {
        return walletRows[0].id.trim();
      }
    } catch {
      // ignore if project_id column missing on wallets
    }

    return null;
  },

  async getCashSummary(projectId: string, walletId?: string | null): Promise<CashSummary | null> {
    if (!isSupabaseConfigured || !isUuidFormat(projectId)) {
      return null;
    }

    const cleanProjectId = projectId.trim();
    const cleanWalletId = walletId && isUuidFormat(walletId) ? walletId.trim() : null;

    const paramAttempts: Record<string, any>[] = [
      ...(cleanWalletId ? [{ p_project_id: cleanProjectId, p_wallet_id: cleanWalletId }] : []),
      { p_project_id: cleanProjectId },
      ...(cleanWalletId ? [{ project_id: cleanProjectId, wallet_id: cleanWalletId }] : []),
      { project_id: cleanProjectId }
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
          if (code === 'PGRST202' || /could not find the function/i.test(msg)) {
            continue;
          }
          if (code === '42883') {
            continue;
          }
          console.warn('[transactionService] RPC get_dataku_cash_summary error:', error.message);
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
      } catch (err: any) {
        console.warn('[transactionService] get_dataku_cash_summary skipped:', err?.message || err);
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
    createdAfterIso: string
  ): Promise<SupabaseTransaction | null> {
    if (!isSupabaseConfigured || !isUuidFormat(projectId)) {
      return null;
    }
    try {
      const datePart = extractDatePart(transactionDate);
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('project_id', projectId.trim())
        .eq('transaction_type', 'expense')
        .eq('category', 'Material')
        .eq('recipient', recipient)
        .eq('amount', Number(amount) || 0)
        .eq('transaction_date', datePart)
        .gte('created_at', createdAfterIso)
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
    project_id: string;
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
    if (!isUuidFormat(tx.project_id)) {
      throw new Error('Project ID tidak valid.');
    }
    const normalizedAmount = Number(tx.amount);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      throw new Error('Nominal transaksi harus lebih besar dari 0.');
    }

    const cleanProjectId = tx.project_id.trim();

    // Pastikan user_id terisi dari parameter eksplisit, created_by, atau sesi auth Supabase
    let effectiveUserId: string | undefined =
      tx.user_id && isUuidFormat(tx.user_id)
        ? tx.user_id.trim()
        : tx.created_by && isUuidFormat(tx.created_by)
          ? tx.created_by.trim()
          : undefined;

    if (!effectiveUserId) {
      try {
        const { data: authData } = await supabase.auth.getUser();
        if (authData?.user?.id && isUuidFormat(authData.user.id)) {
          effectiveUserId = authData.user.id.trim();
        }
      } catch {
        // ignore if using custom mandor auth
      }
    }

    // Pastikan wallet_id proyek aktif selalu terisi jika tersedia di database
    const resolvedWalletId = await this.resolveProjectWalletId(cleanProjectId, tx.wallet_id);

    // Hitung display_order otomatis jika tidak diberikan (mencari max + 1)
    let displayOrder = tx.display_order;
    if (displayOrder === undefined) {
      try {
        let maxQuery = supabase
          .from('transactions')
          .select('display_order')
          .eq('project_id', cleanProjectId);

        if (effectiveUserId) {
          maxQuery = maxQuery.eq('created_by', effectiveUserId);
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

    const insertData: Record<string, any> = {
      project_id: cleanProjectId,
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
    if (effectiveUserId) {
      insertData.user_id = effectiveUserId;
      insertData.created_by = effectiveUserId;
      insertData.mandor_id = effectiveUserId;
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

    const updateData: Record<string, any> = {
      updated_at: new Date().toISOString()
    };

    let resolvedWalletId: string | null | undefined = undefined;
    if (updates.wallet_id !== undefined) {
      if (updates.wallet_id && isUuidFormat(updates.wallet_id)) {
        resolvedWalletId = updates.wallet_id.trim();
      } else if (updates.project_id && isUuidFormat(updates.project_id)) {
        resolvedWalletId = await this.resolveProjectWalletId(updates.project_id);
      } else {
        resolvedWalletId = null;
      }
      if (resolvedWalletId !== undefined) {
        updateData.wallet_id = resolvedWalletId;
      }
    } else if (updates.project_id && isUuidFormat(updates.project_id)) {
      const explicitWallet = await this.resolveProjectWalletId(updates.project_id);
      if (explicitWallet) {
        updateData.wallet_id = explicitWallet;
      }
    }

    const explicitUserId =
      updates.user_id && isUuidFormat(updates.user_id)
        ? updates.user_id.trim()
        : updates.created_by && isUuidFormat(updates.created_by)
          ? updates.created_by.trim()
          : undefined;
    if (explicitUserId) {
      updateData.user_id = explicitUserId;
    }

    if (updates.category !== undefined) updateData.category = updates.category;
    if (updates.amount !== undefined) updateData.amount = Number(updates.amount) || 0;
    if (updates.recipient !== undefined) updateData.recipient = updates.recipient;
    if (updates.description !== undefined) updateData.description = updates.description;

    const shouldPreserveTime = updates.preserveTime !== false;
    if (updates.transaction_date !== undefined || updates.transaction_time !== undefined) {
      // Ambil transaction_date & transaction_time lama agar jam tidak reset ke 00:00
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
        // Jika caller hanya mengirim HH:mm:00 yang sama dengan jam lama berdetik, pertahankan detiknya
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
        // Jangan timpa jam lama yang valid dengan 00:00:00 kecuali memang jam lama kosong/00:00:00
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
    const promises = items.map(item => {
      if (!isUuidFormat(item.id)) return Promise.resolve({ error: null });
      return supabase
        .from('transactions')
        .update({ display_order: item.display_order })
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
    const cleanProjectId = scope?.project_id && isUuidFormat(scope.project_id) ? scope.project_id.trim() : null;
    const cleanWalletId = scope?.wallet_id && isUuidFormat(scope.wallet_id) ? scope.wallet_id.trim() : null;

    if (cleanProjectId) {
      const { data, error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', cleanId)
        .eq('project_id', cleanProjectId)
        .select('id');
      if (error) {
        console.error('Error deleting transaction (project scoped):', error);
        throw error;
      }
      if (Array.isArray(data) && data.length > 0) {
        return;
      }
    }

    if (cleanWalletId) {
      const { data, error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', cleanId)
        .eq('wallet_id', cleanWalletId)
        .select('id');
      if (!error && Array.isArray(data) && data.length > 0) {
        return;
      }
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

export function mapSupabaseTransactionToApp(st: SupabaseTransaction): Transaction {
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
    projectId: st.project_id,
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


