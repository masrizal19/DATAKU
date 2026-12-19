/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { Card, Button, Input, Toast } from '../components/Common';
import { Sparkles, Loader2 } from 'lucide-react';
import { ApiError } from '../lib/apiClient';
import { authService } from '../services/authService';

interface AuthProps {
  onAuthSuccess: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const AuthScreen: React.FC<AuthProps> = ({ onAuthSuccess }) => {
  const { loginUser } = useApp();
  const [authView, setAuthView] = useState<'splash' | 'login' | 'activate'>('splash');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' | 'warning' | 'danger' } | null>(null);

  useEffect(() => {
    if (authView === 'splash') {
      const timer = setTimeout(() => {
        setAuthView('login');
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, [authView]);

  const completeAuth = (userObj: any, fallbackEmail: string, isActivateMode: boolean) => {
    const userId = String(userObj?.id || userObj?.user_id || userObj?.mandor_id || '').trim();
    const displayName = String(
      userObj?.full_name || userObj?.name || userObj?.email || fallbackEmail
    ).trim();

    localStorage.setItem('dataku_auth', 'true');
    localStorage.setItem('dataku_user', displayName);
    localStorage.removeItem('dataku_pin');
    if (userId) {
      localStorage.setItem('dataku_mandor_id', userId);
    }

    setToast({
      message: isActivateMode
        ? `Akun berhasil diaktivasi. Selamat datang, ${displayName}!`
        : `Login berhasil. Selamat datang, ${displayName}!`,
      type: 'success'
    });

    loginUser(displayName, userId || undefined, {
      ...(userObj || {}),
      email: userObj?.email || fallbackEmail
    });

    setTimeout(() => {
      onAuthSuccess();
    }, 300);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setError('Email wajib diisi.');
      return;
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setError('Format email tidak valid.');
      return;
    }
    if (!password || password.length < 4) {
      setError('Password wajib diisi (minimal 4 karakter).');
      return;
    }

    setIsSubmitting(true);
    try {
      const result =
        authView === 'activate'
          ? await authService.activate({
              email: normalizedEmail,
              password,
              fullName: fullName.trim() || undefined,
              activationCode: activationCode.trim() || undefined
            })
          : await authService.login(normalizedEmail, password);

      completeAuth(result.user, normalizedEmail, authView === 'activate');
    } catch (err: any) {
      if (err instanceof ApiError) {
        if (err.status === 401 || err.status === 422 || err.status === 403) {
          const isGenericFallback = !err.message || err.message.startsWith('Permintaan ke server gagal');
          setError(
            !isGenericFallback
              ? err.message
              : authView === 'activate'
              ? 'Kode aktivasi atau kredensial tidak valid.'
              : 'Email atau password salah.'
          );
        } else if (err.status >= 500) {
          setError(err.message || `Terjadi kesalahan pada server (HTTP ${err.status}).`);
        } else if (err.status > 0 && err.message) {
          setError(err.message);
        } else {
          setError(err.message || 'Gagal menghubungi server API.');
        }
      } else {
        setError('Gagal menghubungi server API. Periksa koneksi internet Anda.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLupaPassword = () => {
    setToast({
      message: 'Silakan hubungi administrator proyek Anda untuk mereset password.',
      type: 'info'
    });
  };

  if (authView === 'splash') {
    return (
      <div className="min-h-screen bg-[#FAF8FF] flex flex-col items-center justify-center p-6 select-none">
        <div className="text-center space-y-6 max-w-sm">
          <div className="w-28 h-28 rounded-3xl bg-white border-3.5 border-[#0F172A] shadow-neo flex items-center justify-center p-2 mx-auto">
            <img
              src="/LOGO.png"
              alt="DATAKU"
              className="w-full h-full object-contain"
              referrerPolicy="no-referrer"
            />
          </div>

          <div className="space-y-2">
            <h1 className="text-4xl font-chunky text-[#0F172A] tracking-tight uppercase">
              DATAKU
            </h1>
            <p className="text-xs font-extrabold uppercase bg-[#38BDF8] text-[#0F172A] border-2 border-[#0F172A] px-3 py-1.5 rounded-xl shadow-neo-sm inline-block">
              Aplikasi Mandor Bangunan
            </p>
          </div>

          <p className="text-sm font-bold text-[#475569] leading-relaxed uppercase">
            Catat Dana Masuk • Pantau Material • Kelola Upah Tukang Lapangan.
          </p>

          <div className="pt-6">
            <Button variant="secondary" onClick={() => setAuthView('login')} fullWidth>
              Mulai Sekarang <Sparkles className="w-4 h-4 ml-1.5" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isActivate = authView === 'activate';

  return (
    <div className="min-h-screen bg-[#FAF8FF] flex items-center justify-center p-4">
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}

      <Card className="w-full max-w-md p-6 sm:p-8">
        <div className="text-center space-y-2 mb-6 select-none">
          <div className="w-16 h-16 rounded-2xl bg-white border-2.5 border-[#0F172A] shadow-neo-sm flex items-center justify-center p-1.5 mx-auto mb-2">
            <img
              src="/LOGO.png"
              alt="DATAKU"
              className="w-full h-full object-contain"
              referrerPolicy="no-referrer"
            />
          </div>
          <h2 className="text-2xl font-chunky text-[#0F172A] uppercase">
            {isActivate ? 'Aktivasi Akun DATAKU' : 'Masuk DATAKU'}
          </h2>
          <p className="text-xs text-[#64748B] font-bold uppercase">
            {isActivate
              ? 'Aktifkan Akun Mandor di Server cPanel'
              : 'Masuk Menggunakan Email & Password Anda'}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 text-xs font-bold rounded-xl select-none">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="EMAIL *"
            type="email"
            autoComplete="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="nama@domain.com"
            disabled={isSubmitting}
          />

          {isActivate && (
            <>
              <Input
                label="NAMA LENGKAP"
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                placeholder="Nama lengkap mandor"
                disabled={isSubmitting}
              />
              <Input
                label="KODE AKTIVASI (OPSIONAL)"
                type="text"
                value={activationCode}
                onChange={e => setActivationCode(e.target.value.trim())}
                placeholder="Masukkan kode aktivasi jika ada"
                disabled={isSubmitting}
              />
            </>
          )}

          <Input
            label="PASSWORD *"
            type="password"
            autoComplete={isActivate ? 'new-password' : 'current-password'}
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="Masukkan password"
            disabled={isSubmitting}
          />

          {!isActivate && (
            <div className="flex justify-end select-none">
              <button
                type="button"
                onClick={handleLupaPassword}
                disabled={isSubmitting}
                className="text-xs font-bold text-[#0284C7] hover:underline cursor-pointer uppercase disabled:opacity-50"
              >
                Lupa Password?
              </button>
            </div>
          )}

          <Button variant="secondary" type="submit" fullWidth disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {isActivate ? 'Mengaktifkan...' : 'Memverifikasi...'}
              </>
            ) : isActivate ? (
              'Aktifkan & Masuk'
            ) : (
              'Masuk ke Dasbor'
            )}
          </Button>
        </form>

        <div className="mt-4 pt-4 border-t border-[#F1F5F9] space-y-3 select-none">
          <p className="text-center text-[11px] text-[#64748B] font-semibold uppercase">
            {isActivate ? 'Sudah punya akun aktif? ' : 'Akun belum diaktivasi? '}
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setError(null);
                setAuthView(isActivate ? 'login' : 'activate');
              }}
              className="text-[#0284C7] font-extrabold hover:underline cursor-pointer disabled:opacity-50"
            >
              {isActivate ? 'Masuk di Sini' : 'Aktivasi Akun'}
            </button>
          </p>
        </div>
      </Card>
    </div>
  );
};
