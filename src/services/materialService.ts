import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { SupabaseMaterial, SupabaseMaterialTransaction } from '../types/supabase';
import { Material, MaterialLog, MaterialCategory } from '../types';
import { isUuidFormat } from '../utils/uuid';

const JAKARTA_TZ = 'Asia/Jakarta';

function normalizeTime(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace('.', ':');
  const match = cleaned.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  return `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}`;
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
  return normalizeTime(str.split('T')[1]);
}

function buildTransactionAt(datePart: string, timePart: string): string {
  return `${datePart}T${timePart}+07:00`;
}

export const materialService = {
  async getMaterials(projectId?: string): Promise<SupabaseMaterial[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    try {
      let query = supabase.from('materials').select('*');
      if (projectId && isUuidFormat(projectId)) {
        query = query.eq('project_id', String(projectId));
      }
      const { data, error } = await query.order('name', { ascending: true });

      if (error) {
        console.warn('Error getting materials:', error.message);
        return [];
      }
      return data || [];
    } catch (err: any) {
      console.warn('Network error getting materials:', err?.message || err);
      return [];
    }
  },

  async createMaterial(material: {
    project_id: string;
    name: string;
    category: string;
    unit: string;
    stock: number;
    minimum_stock?: number;
    created_by?: string;
  }): Promise<SupabaseMaterial> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(material.project_id)) {
      throw new Error('Project ID tidak valid.');
    }
    const insertData: Record<string, any> = {
      project_id: material.project_id.trim(),
      name: material.name.trim(),
      category: material.category,
      unit: material.unit || 'pcs',
      stock: Number(material.stock) || 0,
      minimum_stock: Number(material.minimum_stock) || 5
    };

    if (material.created_by && isUuidFormat(material.created_by)) {
      insertData.created_by = material.created_by.trim();
    }

    const { data, error } = await supabase
      .from('materials')
      .insert([insertData])
      .select()
      .single();

    if (error) {
      console.error('Error creating material:', error);
      throw error;
    }
    return data;
  },

  async updateMaterialStock(id: string, newStock: number): Promise<SupabaseMaterial> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(id)) {
      throw new Error('Material ID tidak valid.');
    }
    const { data, error } = await supabase
      .from('materials')
      .update({ stock: Math.max(0, Number(newStock) || 0) })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Error updating material stock:', error);
      throw error;
    }
    return data;
  },

  async getMaterialTransactions(projectId?: string): Promise<SupabaseMaterialTransaction[]> {
    if (!isSupabaseConfigured) {
      return [];
    }
    try {
      let query = supabase.from('material_transactions').select('*');
      if (projectId && isUuidFormat(projectId)) {
        query = query.eq('project_id', String(projectId));
      }
      const { data, error } = await query.order('transaction_date', { ascending: false });

      if (error) {
        console.warn('Error getting material transactions:', error.message);
        return [];
      }
      return data || [];
    } catch (err: any) {
      console.warn('Network error getting material transactions:', err?.message || err);
      return [];
    }
  },

  async createMaterialTransaction(log: {
    project_id: string;
    material_id: string;
    wallet_id?: string | null;
    user_id?: string | null;
    type?: string;
    transaction_type?: string;
    quantity: number;
    unit_price?: number;
    supplier?: string;
    purpose?: string;
    transaction_date?: string;
    transaction_time?: string;
    description?: string;
    created_by?: string;
  }): Promise<SupabaseMaterialTransaction> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(log.project_id)) {
      throw new Error('Project ID tidak valid.');
    }
    if (!isUuidFormat(log.material_id)) {
      throw new Error('Material ID tidak valid.');
    }

    const txType = log.transaction_type || log.type || 'in';
    const datePart = extractDatePart(log.transaction_date);
    const timePart = normalizeTime(log.transaction_time) || extractTimePart(log.transaction_date) || getCurrentJakartaTime();

    const insertData: Record<string, any> = {
      project_id: log.project_id.trim(),
      material_id: log.material_id.trim(),
      transaction_type: txType,
      quantity: Number(log.quantity) || 0,
      unit_price: Number(log.unit_price) || 0,
      supplier: log.supplier || '',
      purpose: log.purpose || '',
      transaction_date: datePart,
      transaction_time: timePart,
      transaction_at: buildTransactionAt(datePart, timePart),
      description: log.description || ''
    };

    const effectiveUserId =
      log.user_id && isUuidFormat(log.user_id)
        ? log.user_id.trim()
        : log.created_by && isUuidFormat(log.created_by)
          ? log.created_by.trim()
          : undefined;
    if (effectiveUserId) {
      insertData.user_id = effectiveUserId;
      insertData.created_by = effectiveUserId;
    }
    if (log.wallet_id && isUuidFormat(log.wallet_id)) {
      insertData.wallet_id = log.wallet_id.trim();
    }

    const optionalCols = ['transaction_time', 'transaction_at', 'wallet_id', 'user_id', 'created_by'];
    const attemptData: Record<string, any> = { ...insertData };
    for (let attempt = 0; attempt < 6; attempt++) {
      const { data, error } = await supabase
        .from('material_transactions')
        .insert([attemptData])
        .select()
        .single();

      if (!error) return data;

      if (error.code === '42703' || error.code === 'PGRST204') {
        const msg = String(error.message || '');
        let removed = false;
        for (const col of optionalCols) {
          if (msg.includes(col) && col in attemptData) {
            delete attemptData[col];
            removed = true;
            break;
          }
        }
        if (removed) continue;
      }
      console.error('Error creating material transaction:', error);
      throw error;
    }
    throw new Error('Gagal menyimpan transaksi material.');
  },

  async updateMaterialTransaction(id: string, updates: {
    wallet_id?: string | null;
    user_id?: string | null;
    quantity?: number;
    unit_price?: number;
    supplier?: string;
    purpose?: string;
    transaction_date?: string;
    transaction_time?: string;
    description?: string;
    transaction_type?: string;
  }): Promise<SupabaseMaterialTransaction> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(id)) {
      throw new Error('Material transaction ID tidak valid.');
    }

    const payload: Record<string, any> = {};
    if (updates.wallet_id && isUuidFormat(updates.wallet_id)) payload.wallet_id = updates.wallet_id.trim();
    if (updates.user_id && isUuidFormat(updates.user_id)) payload.user_id = updates.user_id.trim();
    if (updates.quantity !== undefined) payload.quantity = Number(updates.quantity) || 0;
    if (updates.unit_price !== undefined) payload.unit_price = Number(updates.unit_price) || 0;
    if (updates.supplier !== undefined) payload.supplier = updates.supplier;
    if (updates.purpose !== undefined) payload.purpose = updates.purpose;

    if (updates.transaction_date !== undefined || updates.transaction_time !== undefined) {
      let existingDate: string | null = null;
      let existingTime: string | null = null;
      try {
        const { data: existingRow } = await supabase
          .from('material_transactions')
          .select('transaction_date, transaction_time, transaction_at')
          .eq('id', id)
          .maybeSingle();
        if (existingRow) {
          existingDate = existingRow.transaction_date ? extractDatePart(existingRow.transaction_date) : null;
          existingTime = normalizeTime(existingRow.transaction_time) || extractTimePart(existingRow.transaction_at);
        }
      } catch {
        // Fallback aman jika pre-read gagal
      }

      const nextDatePart = updates.transaction_date !== undefined
        ? extractDatePart(updates.transaction_date)
        : (existingDate || getCurrentJakartaDate());
      const explicitTime = normalizeTime(updates.transaction_time);
      const timeFromDate = updates.transaction_date !== undefined && updates.transaction_date.includes('T')
        ? extractTimePart(updates.transaction_date)
        : null;

      let resolvedTime: string | null = explicitTime || timeFromDate || existingTime;
      if (timeFromDate === '00:00:00' && existingTime && existingTime !== '00:00:00' && !explicitTime) {
        resolvedTime = existingTime;
      }

      payload.transaction_date = nextDatePart;
      if (resolvedTime) {
        payload.transaction_time = resolvedTime;
        payload.transaction_at = buildTransactionAt(nextDatePart, resolvedTime);
      }
    }

    if (updates.description !== undefined) payload.description = updates.description;
    if (updates.transaction_type !== undefined) payload.transaction_type = updates.transaction_type;

    const optionalCols = ['transaction_time', 'transaction_at', 'wallet_id', 'user_id'];
    const attemptPayload: Record<string, any> = { ...payload };
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await supabase
        .from('material_transactions')
        .update(attemptPayload)
        .eq('id', id)
        .select()
        .single();

      if (!error) return data;

      if (error.code === '42703' || error.code === 'PGRST204') {
        const msg = String(error.message || '');
        let removed = false;
        for (const col of optionalCols) {
          if (msg.includes(col) && col in attemptPayload) {
            delete attemptPayload[col];
            removed = true;
            break;
          }
        }
        if (removed) continue;
      }
      console.error('Error updating material transaction:', error);
      throw error;
    }
    throw new Error('Gagal memperbarui transaksi material.');
  },

  async deleteMaterialTransaction(id: string): Promise<void> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase database is not configured.');
    }
    if (!isUuidFormat(id)) {
      throw new Error('Material transaction ID tidak valid.');
    }

    const { error } = await supabase
      .from('material_transactions')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Error deleting material transaction:', error);
      throw error;
    }
  }
};

export function mapSupabaseMaterialToApp(sm: SupabaseMaterial): Material {
  return {
    id: sm.id,
    projectId: sm.project_id,
    name: sm.name || '',
    category: (sm.category || 'Lainnya') as MaterialCategory,
    stock: Number(sm.stock) || 0,
    unit: sm.unit || 'pcs',
    minStock: Number(sm.minimum_stock) || 5
  };
}

export function mapSupabaseMaterialLogToApp(smt: SupabaseMaterialTransaction, materialsMap: Map<string, Material>): MaterialLog {
  const mat = materialsMap.get(smt.material_id);
  const matName = mat ? mat.name : 'Material';
  const matUnit = mat ? mat.unit : 'pcs';

  let type: 'MASUK' | 'KELUAR' | 'TERPAKAI' = 'MASUK';
  const rawType = (smt.transaction_type || smt.type || '').toString().toLowerCase();
  if (rawType === 'out' || rawType === 'keluar') {
    type = 'KELUAR';
  } else if (rawType === 'used' || rawType === 'terpakai') {
    type = 'TERPAKAI';
  } else {
    type = 'MASUK';
  }

  const qty = Number(smt.quantity) || 0;
  const price = Number(smt.unit_price) || 0;

  const datePart = smt.transaction_date
    ? extractDatePart(smt.transaction_date)
    : smt.transaction_at
      ? extractDatePart(smt.transaction_at)
      : smt.created_at
        ? extractDatePart(smt.created_at)
        : getCurrentJakartaDate();
  const timePart = normalizeTime(smt.transaction_time) || extractTimePart(smt.transaction_at);
  const normalizedDate = timePart ? buildTransactionAt(datePart, timePart) : (smt.transaction_at || datePart);

  return {
    id: smt.id,
    projectId: smt.project_id,
    type: type,
    materialId: smt.material_id,
    materialName: matName,
    date: normalizedDate,
    amount: qty,
    unit: matUnit,
    pricePerUnit: price,
    totalPrice: qty * price,
    supplier: smt.supplier || '',
    purposeOrWork: smt.purpose || '',
    usedBy: '',
    location: '',
    notes: smt.description || '',
    photos: []
  };
}


