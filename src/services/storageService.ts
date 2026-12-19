/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient } from '../lib/apiClient';
import { ApiAttachment } from '../types/api';

export const storageService = {
  async uploadFile(
    file: File | Blob,
    folder: 'profiles' | 'projects' | 'materials' | 'transactions' | 'worker-payments' | 'daily-reports',
    fileName: string
  ): Promise<string> {
    const formData = new FormData();
    formData.append('file', file, fileName);
    formData.append('folder', folder);

    const res = await apiClient.upload<any>('/upload.php', formData);
    const url = res?.url || res?.file_url || res?.data?.url || res?.data?.file_url;
    if (!url) {
      throw new Error('Server cPanel tidak mengembalikan URL file.');
    }
    return url;
  },

  async saveAttachment(attachment: Omit<ApiAttachment, 'id' | 'created_at'>): Promise<ApiAttachment> {
    const res = await apiClient.post<any>('/save.php', {
      entity: 'attachments',
      action: 'create',
      data: attachment
    });
    return (
      apiClient.extractItem<ApiAttachment>(res, 'attachment') ||
      ({ id: `ATT-${Date.now()}`, ...attachment } as ApiAttachment)
    );
  },

  async getAttachments(referenceType: string, referenceId: string): Promise<ApiAttachment[]> {
    const res = await apiClient.get<any>('/attachments.php', {
      reference_type: referenceType,
      reference_id: referenceId
    });
    return apiClient.extractArray<ApiAttachment>(res, 'attachments');
  }
};
