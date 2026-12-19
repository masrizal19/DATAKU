/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Layanan autentikasi DATAKU terpusat ke endpoint flat cPanel PHP:
 * - POST /auth.php?action=login
 * - POST /auth.php?action=activate
 * - GET  /auth.php?action=me
 * - POST /auth.php?action=logout
 */

import { apiClient, setAuthToken, clearLocalAuthSession, ApiError } from '../lib/apiClient';

export interface AuthUserProfile {
  id?: string;
  user_id?: string;
  mandor_id?: string;
  username?: string;
  full_name?: string;
  email?: string;
  phone?: string;
  avatar_url?: string;
  address?: string;
  company_name?: string;
  job_title?: string;
  role?: string;
  [key: string]: any;
}

export interface AuthSessionResult {
  token: string | null;
  user: AuthUserProfile | null;
  raw: any;
}

function extractToken(response: any): string | null {
  const token =
    response?.token ||
    response?.access_token ||
    response?.bearer_token ||
    response?.data?.token ||
    response?.data?.access_token ||
    null;
  return token ? String(token).trim() : null;
}

function extractUser(response: any): AuthUserProfile | null {
  const userObj =
    response?.user ||
    response?.mandor ||
    response?.profile ||
    response?.data?.user ||
    response?.data?.mandor ||
    response?.data?.profile ||
    null;
  return userObj && typeof userObj === 'object' ? (userObj as AuthUserProfile) : null;
}

export const authService = {
  /**
   * Login dengan payload { identifier, username, password, pin },
   * simpan bearer token ke localStorage 'dataku_auth_token', lalu panggil /auth.php?action=me.
   */
  async login(identifierRaw: string, secretRaw: string): Promise<AuthSessionResult> {
    const trimmedIdentifier = identifierRaw.trim();
    const isEmail = trimmedIdentifier.includes('@');
    const identifier = isEmail ? trimmedIdentifier.toLowerCase() : trimmedIdentifier.toUpperCase();
    const secret = secretRaw.trim();

    const response = await apiClient.authLogin<any>({
      identifier,
      username: identifier,
      email: isEmail ? identifier : undefined,
      password: secret,
      pin: secret
    });

    const token = extractToken(response);
    let user = extractUser(response);

    if (!token && !user && response?.success !== true) {
      throw new ApiError(
        response?.message || response?.error || 'Username/email atau PIN/password salah.',
        401,
        'AUTH_FAILED',
        response
      );
    }

    if (token) {
      setAuthToken(token);
    }

    // Verifikasi sesi & lengkapi profil user melalui GET /auth.php?action=me
    if (token) {
      try {
        const meRes = await apiClient.authMe<any>();
        const meUser = extractUser(meRes);
        if (meUser) {
          user = { ...(user || {}), ...meUser };
        }
      } catch (meErr: any) {
        if (meErr instanceof ApiError && meErr.status === 401) {
          clearLocalAuthSession();
          throw meErr;
        }
        // Jika /me gagal sementara selain 401, tetap pakai data user dari respons login
        console.warn('[authService] Gagal memuat /auth.php?action=me:', meErr?.message || meErr);
      }
    }

    return { token, user, raw: response };
  },

  /**
   * Aktivasi akun via POST /auth.php?action=activate lalu sinkronisasi /auth.php?action=me.
   */
  async activate(params: {
    identifier: string;
    password: string;
    fullName?: string;
    activationCode?: string;
  }): Promise<AuthSessionResult> {
    const trimmedIdentifier = params.identifier.trim();
    const isEmail = trimmedIdentifier.includes('@');
    const identifier = isEmail ? trimmedIdentifier.toLowerCase() : trimmedIdentifier.toUpperCase();
    const secret = params.password.trim();

    const response = await apiClient.authActivate<any>({
      identifier,
      username: identifier,
      email: isEmail ? identifier : undefined,
      password: secret,
      pin: secret,
      full_name: params.fullName?.trim() || undefined,
      activation_code: params.activationCode?.trim() || undefined
    });

    const token = extractToken(response);
    let user = extractUser(response);

    if (!token && !user && response?.success !== true) {
      throw new ApiError(
        response?.message || response?.error || 'Kode aktivasi atau kredensial tidak valid.',
        422,
        'ACTIVATE_FAILED',
        response
      );
    }

    if (token) {
      setAuthToken(token);
      try {
        const meRes = await apiClient.authMe<any>();
        const meUser = extractUser(meRes);
        if (meUser) {
          user = { ...(user || {}), ...meUser };
        }
      } catch (meErr: any) {
        if (meErr instanceof ApiError && meErr.status === 401) {
          clearLocalAuthSession();
          throw meErr;
        }
      }
    }

    return { token, user, raw: response };
  },

  async me(): Promise<AuthUserProfile | null> {
    const res = await apiClient.authMe<any>();
    return extractUser(res);
  },

  async logout(): Promise<void> {
    try {
      await apiClient.authLogout();
    } finally {
      clearLocalAuthSession();
    }
  }
};
