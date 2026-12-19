/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Utilitas ekspor backup JSON ternormalisasi untuk skema MySQL cPanel
 * (mkversem_dataku-base) yang kompatibel dengan POST /save.php & POST /setting.php,
 * serta generator query INSERT MySQL siap tempel ke phpMyAdmin.
 */

import { AppIdentityConfig, AppState, GlobalPrintSettings, MasterWorker } from '../types';
import { getTransactionPeriodMetadata } from './datetime';
import { mapStateToDb } from '../services/appSettingsService';

export interface CpanelSavePayload {
  exported_at: string;
  source: string;
  target_database: string;
  schema_version: string;
  summary: {
    total_projects: number;
    total_transactions: number;
    total_dana_masuk: number;
    total_pengeluaran: number;
    sisa_saldo: number;
    total_material_logs: number;
    total_worker_payments: number;
    total_daily_reports: number;
  };
  users: any[];
  projects: any[];
  project_weeks: any[];
  funds: any[];
  transactions: any[];
  materials: any[];
  workers: any[];
  documents: any[];
  app_settings: Record<string, any>;
}

function sqlVal(value: any): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '0';
  }
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/\u0000/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\u001a/g, '\\Z');
  return `'${escaped}'`;
}

function normalizeWeekNumber(raw: any): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return 1;
  return Math.min(4, Math.floor(num));
}

function deriveWeekNumber(dateStr: string | undefined): number {
  try {
    if (!dateStr) return 1;
    const meta = getTransactionPeriodMetadata(dateStr);
    return normalizeWeekNumber(meta?.weekNumber);
  } catch {
    return 1;
  }
}

export function buildCpanelSavePayload(
  state: AppState,
  masterWorkers: MasterWorker[],
  identityConfig: AppIdentityConfig,
  printSettings: GlobalPrintSettings
): CpanelSavePayload {
  const nowIso = new Date().toISOString();

  // profile -> users & app_settings
  const usersDb = state.currentUser
    ? [
        {
          id: state.currentUser.id || 'default',
          username: state.currentUser.name,
          full_name: state.currentUser.name,
          phone: state.currentUser.phone || '',
          email: state.currentUser.email || '',
          role: 'mandor',
          meta_json: {
            avatar_url: state.currentUser.photo || '',
            address: state.currentUser.address || '',
            company_name: state.currentUser.company || '',
            job_title: state.currentUser.jobTitle || ''
          }
        }
      ]
    : [];

  const projectsDb = state.projects.map(p => ({
    id: p.id,
    name: p.name,
    owner_name: p.owner,
    location: p.location,
    start_date: p.startDate || null,
    target_date: p.targetDate || null,
    budget: Number(p.budget) || 0,
    description: p.notes || '',
    status: p.isArchived ? 'archived' : 'active',
    created_by: p.createdBy || state.currentUser?.id || null,
    created_at: p.createdAt || nowIso,
    updated_at: p.updatedAt || nowIso
  }));

  // dataku_project_weeks -> project_weeks (week_number 1-4)
  const projectWeeksDb = (state.projectWeeks || []).map((w: any, index: number) => ({
    id: w.id || `WK-${w.project_id || state.activeProjectId || 'PRJ'}-${normalizeWeekNumber(w.week_number ?? index + 1)}`,
    project_id: w.project_id || state.activeProjectId || '',
    week_number: normalizeWeekNumber(w.week_number ?? index + 1),
    week_start: w.week_start || null,
    week_end: w.week_end || null,
    status: w.status || 'active',
    notes: w.notes || ''
  }));

  // transactions (transaction_type, transaction_date/transaction_at, display_order)
  // -> transactions (tx_type, tx_date, display_order, meta_json)
  const financialTransactionsDb = state.transactions.map((t, index) => {
    const weekNumber = deriveWeekNumber(t.date);
    const txType = t.type === 'DANA_MASUK' ? 'income' : 'expense';
    const txDateOnly = (t.date || '').substring(0, 10) || nowIso.substring(0, 10);
    const txTime = t.date && t.date.includes('T') ? t.date.split('T')[1].substring(0, 8) : '07:00:00';
    return {
      id: t.id,
      project_id: t.projectId,
      tx_type: txType,
      tx_date: txDateOnly,
      category: t.category,
      amount: Number(t.amount) || 0,
      recipient: t.sourceOrRecipient || '',
      description: t.notes || '',
      display_order: t.displayOrder ?? index + 1,
      week_number: weekNumber,
      created_by: state.currentUser?.id || null,
      created_at: t.createdAt || nowIso,
      updated_at: nowIso,
      meta_json: {
        record_kind: 'financial',
        legacy_type: t.type,
        payment_method: t.paymentMethod || 'Kas Tunai',
        transaction_time: txTime,
        transaction_at: t.date || nowIso,
        week_number: weekNumber
      }
    };
  });

  // funds -> funds
  const fundsDb = state.transactions
    .filter(t => t.type === 'DANA_MASUK')
    .map(t => ({
      id: `FUND-${t.id}`,
      project_id: t.projectId,
      amount: Number(t.amount) || 0,
      source: t.sourceOrRecipient || 'Pemilik Proyek',
      payment_method: t.paymentMethod || 'Kas Tunai',
      transaction_date: (t.date || '').substring(0, 10) || nowIso.substring(0, 10),
      description: t.notes || '',
      created_by: state.currentUser?.id || null,
      created_at: t.createdAt || nowIso
    }));

  // materials -> materials
  const materialsDb = state.materials.map(m => ({
    id: m.id,
    project_id: m.projectId,
    name: m.name,
    category: m.category,
    unit: m.unit,
    stock: Number(m.stock) || 0,
    minimum_stock: Number(m.minStock) || 0,
    updated_at: nowIso
  }));

  // material_transactions -> transactions (meta_json)
  const materialTxRows = state.materialLogs.map((l, idx) => {
    const txType = l.type === 'MASUK' ? 'material_in' : l.type === 'KELUAR' ? 'material_out' : 'material_used';
    const txDateOnly = (l.date || '').substring(0, 10) || nowIso.substring(0, 10);
    const txTime = l.date && l.date.includes('T') ? l.date.split('T')[1].substring(0, 8) : '07:00:00';
    return {
      id: l.id,
      project_id: l.projectId,
      tx_type: txType,
      tx_date: txDateOnly,
      category: 'Material Log',
      amount: Number(l.amount || 0) * Number(l.pricePerUnit || 0),
      recipient: l.supplier || '',
      description: l.notes || l.purposeOrWork || '',
      display_order: 10000 + idx + 1,
      week_number: deriveWeekNumber(l.date),
      created_by: state.currentUser?.id || null,
      created_at: l.date || nowIso,
      updated_at: nowIso,
      meta_json: {
        record_kind: 'material',
        material_id: l.materialId,
        movement_type: l.type === 'MASUK' ? 'in' : l.type === 'KELUAR' ? 'out' : 'used',
        quantity: Number(l.amount) || 0,
        unit_price: Number(l.pricePerUnit) || 0,
        supplier: l.supplier || '',
        purpose: l.purposeOrWork || '',
        transaction_time: txTime,
        transaction_at: l.date || nowIso
      }
    };
  });

  // dataku_workers + dataku_week_workers -> workers
  const weekWorkersByMaster = new Map<string, any[]>();
  for (const w of state.workers) {
    const key = w.masterWorkerId || w.id;
    const list = weekWorkersByMaster.get(key) || [];
    list.push({
      id: w.id,
      project_id: w.projectId,
      week_number: normalizeWeekNumber(w.weekNumber),
      job_type: w.position,
      daily_rate: Number(w.dailyRate) || 0,
      work_days: Number(w.daysWorked) || 0,
      total_wage: Number(w.totalWages) || 0,
      payment_status: w.status === 'LUNAS' ? 'paid' : w.status === 'SEBAGIAN' ? 'partial' : 'unpaid',
      notes: w.notes || ''
    });
    weekWorkersByMaster.set(key, list);
  }

  const workersDb = masterWorkers.map(mw => ({
    id: mw.id,
    mandor_id: state.currentUser?.id || null,
    name: mw.name,
    job_type: mw.position || 'Tukang',
    phone: mw.phone || '',
    daily_rate: Number(mw.dailyRate) || 0,
    is_active: true,
    meta_json: {
      week_assignments: weekWorkersByMaster.get(mw.id) || []
    }
  }));

  // Sertakan week_workers yang belum punya record master agar tidak hilang saat dump
  const masterIds = new Set(masterWorkers.map(m => m.id));
  for (const w of state.workers) {
    if (!w.masterWorkerId || !masterIds.has(w.masterWorkerId)) {
      if (!workersDb.some(existing => existing.id === (w.masterWorkerId || w.id))) {
        workersDb.push({
          id: w.masterWorkerId || w.id,
          mandor_id: state.currentUser?.id || null,
          name: w.name,
          job_type: w.position || 'Tukang',
          phone: '',
          daily_rate: Number(w.dailyRate) || 0,
          is_active: true,
          meta_json: {
            week_assignments: weekWorkersByMaster.get(w.masterWorkerId || w.id) || []
          }
        });
      }
    }
  }

  // dataku_worker_payments -> transactions (meta_json)
  const workerPaymentTxRows = state.workers
    .filter(w => w.status === 'LUNAS' || w.status === 'SEBAGIAN')
    .map((w, idx) => {
      const txDateOnly = (w.paymentDate || '').substring(0, 10) || nowIso.substring(0, 10);
      return {
        id: `WPAY-${w.id}`,
        project_id: w.projectId,
        tx_type: 'worker_payment',
        tx_date: txDateOnly,
        category: 'Upah Tukang',
        amount: Number(w.totalWages) || 0,
        recipient: w.name,
        description: w.notes || `Pembayaran upah ${w.name}`,
        display_order: 20000 + idx + 1,
        week_number: normalizeWeekNumber(w.weekNumber),
        created_by: state.currentUser?.id || null,
        created_at: w.paymentDate || nowIso,
        updated_at: nowIso,
        meta_json: {
          record_kind: 'worker_payment',
          week_worker_id: w.id,
          worker_id: w.masterWorkerId || w.id,
          payment_status: w.status === 'LUNAS' ? 'paid' : 'partial',
          payment_method: w.paymentMethod || 'Kas Tunai',
          payment_at: w.paymentDate || null
        }
      };
    });

  // daily_reports -> documents (meta_json) & app_settings
  const documentsDb = state.dailyReports.map(r => {
    const reportDateOnly = (r.date || '').substring(0, 10) || nowIso.substring(0, 10);
    const reportTime = r.date && r.date.includes('T') ? r.date.split('T')[1].substring(0, 8) : '07:00:00';
    return {
      id: r.id,
      project_id: r.projectId,
      doc_type: 'daily_report',
      doc_date: reportDateOnly,
      title: `Laporan Harian ${reportDateOnly}`,
      created_by: state.currentUser?.id || null,
      created_at: r.date || nowIso,
      meta_json: {
        record_kind: 'daily_report',
        report_date: reportDateOnly,
        report_time: reportTime,
        report_at: r.date || nowIso,
        weather: r.weather,
        worker_count: Number(r.workerCount) || 0,
        work_description: r.todayWork,
        materials_used: r.materialsUsed,
        obstacles: r.challenges,
        notes: r.notes
      }
    };
  });

  // Summary dihitung murni dari transaksi keuangan (hindari double counting meta log)
  const totalDanaMasuk = financialTransactionsDb
    .filter(t => t.tx_type === 'income')
    .reduce((sum, t) => sum + t.amount, 0);
  const totalPengeluaran = financialTransactionsDb
    .filter(t => t.tx_type === 'expense')
    .reduce((sum, t) => sum + t.amount, 0);

  const settingsPayload = {
    ...mapStateToDb(identityConfig, printSettings, state.currentUser),
    profile_snapshot: usersDb[0] || null,
    daily_reports_count: documentsDb.length
  };

  return {
    exported_at: nowIso,
    source: 'DATAKU_WEB_CLIENT',
    target_database: 'mkversem_dataku-base',
    schema_version: '2.0-cpanel-flat',
    summary: {
      total_projects: projectsDb.length,
      total_transactions: financialTransactionsDb.length,
      total_dana_masuk: totalDanaMasuk,
      total_pengeluaran: totalPengeluaran,
      sisa_saldo: totalDanaMasuk - totalPengeluaran,
      total_material_logs: materialTxRows.length,
      total_worker_payments: workerPaymentTxRows.length,
      total_daily_reports: documentsDb.length
    },
    users: usersDb,
    projects: projectsDb,
    project_weeks: projectWeeksDb,
    funds: fundsDb,
    transactions: [...financialTransactionsDb, ...materialTxRows, ...workerPaymentTxRows],
    materials: materialsDb,
    workers: workersDb,
    documents: documentsDb,
    app_settings: settingsPayload
  };
}

export function buildMysqlDumpSql(payload: CpanelSavePayload): string {
  const lines: string[] = [
    '-- DATAKU MySQL Export for phpMyAdmin',
    `-- Target Database: ${payload.target_database}`,
    `-- Schema Version: ${payload.schema_version}`,
    `-- Exported At: ${payload.exported_at}`,
    `-- Summary: Projects=${payload.summary.total_projects}, FinancialTx=${payload.summary.total_transactions}, DanaMasuk=${payload.summary.total_dana_masuk}, Pengeluaran=${payload.summary.total_pengeluaran}, Saldo=${payload.summary.sisa_saldo}`,
    '',
    'SET NAMES utf8mb4;',
    'SET FOREIGN_KEY_CHECKS = 0;',
    `-- USE \`${payload.target_database}\`;`,
    'START TRANSACTION;',
    ''
  ];

  if (payload.users.length > 0) {
    lines.push('-- USERS (dari profile)');
    for (const u of payload.users) {
      lines.push(
        `INSERT INTO \`users\` (\`id\`, \`username\`, \`full_name\`, \`phone\`, \`email\`, \`role\`, \`meta_json\`) VALUES (${sqlVal(u.id)}, ${sqlVal(u.username)}, ${sqlVal(u.full_name)}, ${sqlVal(u.phone)}, ${sqlVal(u.email)}, ${sqlVal(u.role)}, ${sqlVal(u.meta_json)}) ON DUPLICATE KEY UPDATE \`full_name\`=VALUES(\`full_name\`), \`phone\`=VALUES(\`phone\`), \`email\`=VALUES(\`email\`), \`meta_json\`=VALUES(\`meta_json\`);`
      );
    }
    lines.push('');
  }

  if (payload.projects.length > 0) {
    lines.push('-- PROJECTS');
    for (const p of payload.projects) {
      lines.push(
        `INSERT INTO \`projects\` (\`id\`, \`name\`, \`owner_name\`, \`location\`, \`start_date\`, \`target_date\`, \`budget\`, \`description\`, \`status\`, \`created_by\`) VALUES (${sqlVal(p.id)}, ${sqlVal(p.name)}, ${sqlVal(p.owner_name)}, ${sqlVal(p.location)}, ${sqlVal(p.start_date)}, ${sqlVal(p.target_date)}, ${sqlVal(p.budget)}, ${sqlVal(p.description)}, ${sqlVal(p.status)}, ${sqlVal(p.created_by)}) ON DUPLICATE KEY UPDATE \`name\`=VALUES(\`name\`), \`budget\`=VALUES(\`budget\`), \`status\`=VALUES(\`status\`);`
      );
    }
    lines.push('');
  }

  if (payload.project_weeks.length > 0) {
    lines.push('-- PROJECT WEEKS (week_number 1-4)');
    for (const w of payload.project_weeks) {
      lines.push(
        `INSERT INTO \`project_weeks\` (\`id\`, \`project_id\`, \`week_number\`, \`week_start\`, \`week_end\`, \`status\`, \`notes\`) VALUES (${sqlVal(w.id)}, ${sqlVal(w.project_id)}, ${sqlVal(w.week_number)}, ${sqlVal(w.week_start)}, ${sqlVal(w.week_end)}, ${sqlVal(w.status || 'active')}, ${sqlVal(w.notes || '')}) ON DUPLICATE KEY UPDATE \`week_number\`=VALUES(\`week_number\`), \`week_start\`=VALUES(\`week_start\`), \`week_end\`=VALUES(\`week_end\`), \`status\`=VALUES(\`status\`);`
      );
    }
    lines.push('');
  }

  if (payload.funds.length > 0) {
    lines.push('-- FUNDS / DANA MASUK');
    for (const f of payload.funds) {
      lines.push(
        `INSERT INTO \`funds\` (\`id\`, \`project_id\`, \`amount\`, \`source\`, \`payment_method\`, \`transaction_date\`, \`description\`, \`created_by\`) VALUES (${sqlVal(f.id)}, ${sqlVal(f.project_id)}, ${sqlVal(f.amount)}, ${sqlVal(f.source)}, ${sqlVal(f.payment_method)}, ${sqlVal(f.transaction_date)}, ${sqlVal(f.description)}, ${sqlVal(f.created_by)}) ON DUPLICATE KEY UPDATE \`amount\`=VALUES(\`amount\`), \`source\`=VALUES(\`source\`);`
      );
    }
    lines.push('');
  }

  if (payload.transactions.length > 0) {
    lines.push('-- TRANSACTIONS (termasuk material_transactions & worker_payments via meta_json)');
    for (const t of payload.transactions) {
      lines.push(
        `INSERT INTO \`transactions\` (\`id\`, \`project_id\`, \`tx_type\`, \`tx_date\`, \`category\`, \`amount\`, \`recipient\`, \`description\`, \`display_order\`, \`week_number\`, \`meta_json\`, \`created_by\`) VALUES (${sqlVal(t.id)}, ${sqlVal(t.project_id)}, ${sqlVal(t.tx_type)}, ${sqlVal(t.tx_date)}, ${sqlVal(t.category)}, ${sqlVal(t.amount)}, ${sqlVal(t.recipient)}, ${sqlVal(t.description)}, ${sqlVal(t.display_order)}, ${sqlVal(t.week_number)}, ${sqlVal(t.meta_json)}, ${sqlVal(t.created_by)}) ON DUPLICATE KEY UPDATE \`tx_type\`=VALUES(\`tx_type\`), \`tx_date\`=VALUES(\`tx_date\`), \`amount\`=VALUES(\`amount\`), \`display_order\`=VALUES(\`display_order\`), \`week_number\`=VALUES(\`week_number\`), \`description\`=VALUES(\`description\`), \`meta_json\`=VALUES(\`meta_json\`);`
      );
    }
    lines.push('');
  }

  if (payload.materials.length > 0) {
    lines.push('-- MATERIALS');
    for (const m of payload.materials) {
      lines.push(
        `INSERT INTO \`materials\` (\`id\`, \`project_id\`, \`name\`, \`category\`, \`unit\`, \`stock\`, \`minimum_stock\`) VALUES (${sqlVal(m.id)}, ${sqlVal(m.project_id)}, ${sqlVal(m.name)}, ${sqlVal(m.category)}, ${sqlVal(m.unit)}, ${sqlVal(m.stock)}, ${sqlVal(m.minimum_stock)}) ON DUPLICATE KEY UPDATE \`stock\`=VALUES(\`stock\`), \`minimum_stock\`=VALUES(\`minimum_stock\`);`
      );
    }
    lines.push('');
  }

  if (payload.workers.length > 0) {
    lines.push('-- WORKERS (dataku_workers & dataku_week_workers)');
    for (const mw of payload.workers) {
      lines.push(
        `INSERT INTO \`workers\` (\`id\`, \`mandor_id\`, \`name\`, \`job_type\`, \`phone\`, \`daily_rate\`, \`is_active\`, \`meta_json\`) VALUES (${sqlVal(mw.id)}, ${sqlVal(mw.mandor_id)}, ${sqlVal(mw.name)}, ${sqlVal(mw.job_type)}, ${sqlVal(mw.phone)}, ${sqlVal(mw.daily_rate)}, ${sqlVal(mw.is_active)}, ${sqlVal(mw.meta_json)}) ON DUPLICATE KEY UPDATE \`name\`=VALUES(\`name\`), \`daily_rate\`=VALUES(\`daily_rate\`), \`meta_json\`=VALUES(\`meta_json\`);`
      );
    }
    lines.push('');
  }

  if (payload.documents.length > 0) {
    lines.push('-- DOCUMENTS (daily_reports via meta_json)');
    for (const dr of payload.documents) {
      lines.push(
        `INSERT INTO \`documents\` (\`id\`, \`project_id\`, \`doc_type\`, \`doc_date\`, \`title\`, \`meta_json\`, \`created_by\`) VALUES (${sqlVal(dr.id)}, ${sqlVal(dr.project_id)}, ${sqlVal(dr.doc_type)}, ${sqlVal(dr.doc_date)}, ${sqlVal(dr.title)}, ${sqlVal(dr.meta_json)}, ${sqlVal(dr.created_by)}) ON DUPLICATE KEY UPDATE \`title\`=VALUES(\`title\`), \`meta_json\`=VALUES(\`meta_json\`);`
      );
    }
    lines.push('');
  }

  lines.push('-- APP SETTINGS');
  lines.push(
    `INSERT INTO \`app_settings\` (\`mandor_id\`, \`app_name\`, \`app_tagline\`, \`settings\`) VALUES (${sqlVal(payload.users[0]?.id || 'default')}, ${sqlVal(payload.app_settings.app_name || 'DATAKU')}, ${sqlVal(payload.app_settings.app_tagline || 'SISTEM MANDOR')}, ${sqlVal(payload.app_settings)}) ON DUPLICATE KEY UPDATE \`app_name\`=VALUES(\`app_name\`), \`app_tagline\`=VALUES(\`app_tagline\`), \`settings\`=VALUES(\`settings\`);`
  );
  lines.push('');
  lines.push('COMMIT;');
  lines.push('SET FOREIGN_KEY_CHECKS = 1;');

  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
