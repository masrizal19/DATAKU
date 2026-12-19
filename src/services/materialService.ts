/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, API_ENDPOINTS } from '../lib/apiClient';
import { ApiMaterial, ApiMaterialTransaction } from '../types/api';
import { Material, MaterialLog, MaterialCategory } from '../types';

function parseMetaJson(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

export const materialService = {
  async getMaterials(projectId?: string): Promise<ApiMaterial[]> {
    try {
      const res = await apiClient.get<any>(API_ENDPOINTS.SETTING, {
        scope: 'materials',
        project_id: projectId || undefined
      });
      return apiClient.extractArray<ApiMaterial>(res, 'materials');
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat materials dari /setting.php:', err);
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
  }): Promise<ApiMaterial> {
    const payload = {
      project_id: material.project_id.trim(),
      name: material.name.trim(),
      category: material.category,
      unit: material.unit || 'pcs',
      stock: Number(material.stock) || 0,
      minimum_stock: Number(material.minimum_stock) || 5,
      created_by: material.created_by || undefined
    };

    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'materials',
      action: 'create',
      data: payload
    });
    return apiClient.extractItem<ApiMaterial>(res, 'material') || ({ id: `MAT-${Date.now()}`, ...payload } as ApiMaterial);
  },

  async updateMaterial(id: string, updates: Partial<ApiMaterial>): Promise<ApiMaterial> {
    const payload = {
      id,
      ...updates,
      updated_at: new Date().toISOString()
    };
    const res = await apiClient.post<any>(API_ENDPOINTS.SAVE, {
      entity: 'materials',
      action: 'update',
      id,
      data: payload
    });
    return apiClient.extractItem<ApiMaterial>(res, 'material') || (payload as ApiMaterial);
  },

  async updateMaterialStock(id: string, newStock: number): Promise<ApiMaterial> {
    return this.updateMaterial(id, { stock: Math.max(0, Number(newStock) || 0) });
  },

  async deleteMaterial(id: string): Promise<void> {
    await apiClient.post(API_ENDPOINTS.SAVE, {
      entity: 'materials',
      action: 'delete',
      id
    });
  },

  async getMaterialTransactions(projectId?: string): Promise<ApiMaterialTransaction[]> {
    try {
      const res = await apiClient.get<any>(API_ENDPOINTS.TRANSACTIONS, {
        project_id: projectId || undefined,
        record_kind: 'material'
      });
      const rows = apiClient.extractArray<any>(res, 'transactions');
      return rows
        .filter(r => {
          const meta = parseMetaJson(r.meta_json);
          return meta.record_kind === 'material' || Boolean(meta.material_id);
        })
        .map(r => {
          const meta = parseMetaJson(r.meta_json);
          return {
            id: String(r.id),
            project_id: String(r.project_id),
            material_id: String(meta.material_id || r.material_id || ''),
            transaction_type: meta.material_tx_type || r.tx_type || r.transaction_type || 'in',
            quantity: Number(meta.quantity ?? r.quantity ?? 0),
            unit_price: Number(meta.unit_price ?? r.unit_price ?? 0),
            supplier: meta.supplier || r.recipient || '',
            purpose: meta.purpose || '',
            transaction_date: r.tx_date || r.transaction_date || '',
            transaction_time: meta.transaction_time || r.transaction_time,
            transaction_at: meta.transaction_at || r.transaction_at,
            description: r.description || meta.description || '',
            created_by: r.created_by,
            created_at: r.created_at
          };
        });
    } catch (err) {
      console.warn('[DATAKU] Gagal memuat log material dari /transactions.php:', err);
      return [];
    }
  },

  async createMaterialTransaction(log: {
    project_id: string;
    material_id: string;
    type?: string;
    transaction_type?: string;
    quantity: number;
    unit_price?: number;
    supplier?: string;
    purpose?: string;
    transaction_date?: string;
    description?: string;
    created_by?: string;
  }): Promise<ApiMaterialTransaction> {
    const txType = log.transaction_type || log.type || 'in';
    const fullDate = log.transaction_date || new Date().toISOString();
    const txTime = fullDate.includes('T') ? fullDate.split('T')[1].substring(0, 8) : '07:00:00';
    const qty = Number(log.quantity) || 0;
    const price = Number(log.unit_price) || 0;

    const meta = {
      record_kind: 'material',
      material_id: log.material_id.trim(),
      material_tx_type: txType,
      quantity: qty,
      unit_price: price,
      supplier: log.supplier || '',
      purpose: log.purpose || '',
      transaction_time: txTime,
      transaction_at: fullDate
    };

    const res = await apiClient.post<any>(API_ENDPOINTS.TRANSACTIONS, {
      project_id: log.project_id.trim(),
      tx_type: `material_${txType}`,
      tx_date: fullDate.substring(0, 10),
      category: 'Material',
      amount: qty * price,
      recipient: log.supplier || '',
      description: log.description || '',
      meta_json: JSON.stringify(meta),
      created_by: log.created_by || undefined
    });

    const created = apiClient.extractItem<any>(res, 'transaction');
    return {
      id: String(created?.id || `MLOG-${Date.now()}`),
      project_id: log.project_id.trim(),
      material_id: log.material_id.trim(),
      transaction_type: txType,
      quantity: qty,
      unit_price: price,
      supplier: log.supplier || '',
      purpose: log.purpose || '',
      transaction_date: fullDate.substring(0, 10),
      transaction_time: txTime,
      transaction_at: fullDate,
      description: log.description || '',
      created_by: log.created_by
    };
  },

  async updateMaterialTransaction(
    id: string,
    updates: {
      quantity?: number;
      unit_price?: number;
      supplier?: string;
      purpose?: string;
      transaction_date?: string;
      description?: string;
      transaction_type?: string;
    }
  ): Promise<ApiMaterialTransaction> {
    const qty = updates.quantity !== undefined ? Number(updates.quantity) : undefined;
    const price = updates.unit_price !== undefined ? Number(updates.unit_price) : undefined;
    const meta: Record<string, any> = {
      record_kind: 'material',
      ...(qty !== undefined ? { quantity: qty } : {}),
      ...(price !== undefined ? { unit_price: price } : {}),
      ...(updates.supplier !== undefined ? { supplier: updates.supplier } : {}),
      ...(updates.purpose !== undefined ? { purpose: updates.purpose } : {}),
      ...(updates.transaction_type !== undefined ? { material_tx_type: updates.transaction_type } : {})
    };
    const payload: Record<string, any> = {
      id,
      ...(updates.description !== undefined ? { description: updates.description } : {}),
      ...(updates.transaction_date !== undefined ? { tx_date: updates.transaction_date.substring(0, 10) } : {}),
      meta_json: JSON.stringify(meta)
    };
    await apiClient.put(API_ENDPOINTS.TRANSACTIONS, payload, { id });
    return payload as ApiMaterialTransaction;
  },

  async deleteMaterialTransaction(id: string): Promise<void> {
    await apiClient.delete(API_ENDPOINTS.TRANSACTIONS, { id }, { id });
  }
};

export function mapApiMaterialToApp(sm: ApiMaterial): Material {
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

export function mapApiMaterialLogToApp(
  smt: ApiMaterialTransaction,
  materialsMap: Map<string, Material>
): MaterialLog {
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

  return {
    id: smt.id,
    projectId: smt.project_id,
    type,
    materialId: smt.material_id,
    materialName: matName,
    date:
      smt.transaction_at ||
      (smt.transaction_date && smt.transaction_time
        ? `${smt.transaction_date}T${smt.transaction_time}+07:00`
        : smt.transaction_date) ||
      smt.created_at ||
      new Date().toISOString(),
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
