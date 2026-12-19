/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tipe data API cPanel (MySQL/PHP) untuk aplikasi DATAKU.
 */

export interface ApiProfile {
  id: string;
  username: string;
  full_name: string;
  phone: string;
  email: string;
  avatar_url: string;
  role: string;
  address?: string;
  company_name?: string;
  job_title?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ApiProject {
  id: string;
  name: string;
  owner_name: string;
  location: string;
  start_date: string;
  target_date: string;
  budget: number;
  description: string;
  status: 'active' | 'completed' | 'archived';
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ApiFund {
  id: string;
  project_id: string;
  amount: number;
  source: string;
  payment_method: string;
  transaction_date: string;
  description: string;
  created_by?: string;
  created_at?: string;
}

export interface ApiTransaction {
  id: string;
  project_id: string;
  transaction_type: 'income' | 'expense' | string;
  type?: string;
  category: string;
  amount: number;
  recipient: string;
  description: string;
  transaction_date: string;
  transaction_time?: string;
  transaction_at?: string;
  reference_id?: string;
  display_order?: number;
  week_number?: number;
  payment_method?: string;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ApiMaterial {
  id: string;
  project_id: string;
  name: string;
  category: string;
  unit: string;
  stock: number;
  minimum_stock: number;
  created_at?: string;
  updated_at?: string;
}

export interface ApiMaterialTransaction {
  id: string;
  project_id: string;
  material_id: string;
  transaction_type: 'in' | 'out' | 'used' | string;
  type?: string;
  quantity: number;
  unit_price?: number;
  supplier?: string;
  purpose?: string;
  transaction_date: string;
  transaction_time?: string;
  transaction_at?: string;
  description: string;
  created_by?: string;
  created_at?: string;
}

export interface ApiWorker {
  id: string;
  project_id: string;
  name: string;
  position: string;
  phone: string;
  daily_rate: number;
  status: 'active' | 'inactive';
  created_at?: string;
  updated_at?: string;
}

export interface ApiWorkerPayment {
  id: string;
  project_id: string;
  worker_id: string;
  work_days: number;
  daily_rate: number;
  bonus: number;
  deduction: number;
  total_amount: number;
  payment_date: string;
  payment_at?: string;
  payment_method: string;
  status: 'unpaid' | 'partial' | 'paid';
  notes: string;
  created_by?: string;
  created_at?: string;
}

export interface ApiDailyReport {
  id: string;
  project_id: string;
  report_date: string;
  report_time?: string;
  report_at?: string;
  weather: string;
  worker_count: number;
  work_description: string;
  materials_used: string;
  obstacles: string;
  notes: string;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ApiAttachment {
  id: string;
  project_id: string;
  reference_type: 'fund' | 'material' | 'transaction' | 'worker_payment' | 'daily_report' | 'profile';
  reference_id: string;
  file_url: string;
  file_name: string;
  file_type: string;
  created_by?: string;
  created_at?: string;
}

export interface ApiResponse<T = any> {
  success?: boolean;
  data?: T;
  message?: string;
  error?: string;
  token?: string;
  user?: any;
  mandor?: any;
}
