/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient, isApiConfigured } from '../lib/apiClient';
import { isUuidFormat } from '../utils/uuid';

export { isUuidFormat };

export async function getMandorUuid(_currentUsername?: string): Promise<string | undefined> {
  const storedId = localStorage.getItem('dataku_mandor_id');
  if (storedId && storedId.trim()) {
    return storedId.trim();
  }

  if (!isApiConfigured() || !apiClient.getToken()) {
    return undefined;
  }

  try {
    const response = await apiClient.authMe<any>();
    const profile =
      apiClient.extractItem<any>(response, 'user') ||
      apiClient.extractItem<any>(response, 'mandor');
    const foundId = profile?.id || profile?.user_id || profile?.mandor_id;
    if (foundId) {
      const idStr = String(foundId).trim();
      localStorage.setItem('dataku_mandor_id', idStr);
      return idStr;
    }
  } catch (err) {
    console.warn('[DATAKU] Gagal memuat profil aktif dari /auth.php?action=me:', err);
  }

  return undefined;
}
