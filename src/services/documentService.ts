/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient } from '../lib/apiClient';

export interface DocumentMetadata {
  id?: string;
  fileName: string;
  fileType: string;
  fileUrl: string;
  fileSize?: number;
  uploadedAt: string;
  category?: 'SLIP_GAJI' | 'BUKTI_PEMBAYARAN' | 'MATERIAL' | 'LAPORAN';
}

export const documentService = {
  async uploadDocument(
    file: File,
    category: 'SLIP_GAJI' | 'BUKTI_PEMBAYARAN' | 'MATERIAL' | 'LAPORAN' = 'BUKTI_PEMBAYARAN'
  ): Promise<DocumentMetadata> {
    const uploadedAt = new Date().toISOString();
    const formData = new FormData();
    formData.append('file', file);
    formData.append('category', category);

    try {
      const res = await apiClient.upload<any>('/upload.php', formData);
      const uploadedUrl = res?.url || res?.file_url || res?.data?.url || res?.data?.file_url;
      if (uploadedUrl) {
        return {
          id: res?.id || res?.data?.id,
          fileName: file.name,
          fileType: file.type || 'application/octet-stream',
          fileUrl: uploadedUrl,
          fileSize: file.size,
          uploadedAt,
          category
        };
      }
    } catch (err) {
      console.warn('[documentService] Upload ke cPanel gagal, menggunakan Data URL lokal:', err);
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = err => reject(err);
      reader.readAsDataURL(file);
    });

    return {
      fileName: file.name,
      fileType: file.type || 'image/jpeg',
      fileUrl: dataUrl,
      fileSize: file.size,
      uploadedAt,
      category
    };
  }
};
