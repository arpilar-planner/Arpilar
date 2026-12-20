import React, { useEffect, useState } from 'react';
import { LogOut, User, X } from 'lucide-react';
import { apiFetch, setSessionToken } from '../lib/api';
import type { UserRole, UserSession } from '../types';

interface ProfileSettingsModalProps {
  user: UserSession;
  onClose: () => void;
  onUserUpdated?: (updated: UserSession) => void;
  onLogout: () => Promise<void>;
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administración',
  planner: 'Planner',
  executive: 'Ejecutivo/a',
  couple: 'Novios',
};

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  user,
  onClose,
  onUserUpdated,
  onLogout,
}) => {
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [email, setEmail] = useState(user.email || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileFeedback, setProfileFeedback] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordFeedback, setPasswordFeedback] = useState('');

  useEffect(() => {
    setDisplayName(user.displayName || '');
    setEmail(user.email || '');
    setPhone(user.phone || '');
  }, [user.displayName, user.email, user.phone]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileError('');
    setProfileFeedback('');
    try {
      const res = await apiFetch<{ user: UserSession }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          email: email.trim(),
          phone: phone.trim(),
        }),
      });
      if (res.user) {
        onUserUpdated?.(res.user);
      }
      setProfileFeedback('Datos del perfil actualizados correctamente.');
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'No se pudieron actualizar los datos del perfil.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    setPasswordError('');
    setPasswordFeedback('');
    try {
      const res = await apiFetch<{ ok: boolean; sessionToken?: string }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({ currentPassword, newPassword }),
        }
      );
      if (res.sessionToken) setSessionToken(res.sessionToken);
      setCurrentPassword('');
      setNewPassword('');
      setPasswordFeedback('Contraseña actualizada correctamente.');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setSavingPassword(false);
    }
  };

  const initial = (user.displayName || user.username || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E4E6E3] bg-white p-5 sm:p-6 shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-[#E4E6E3]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#D2D6D0] bg-[#F1F3EE] text-sm font-medium text-[#5A684C]">
              {initial || <User className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-medium tracking-[-0.02em] text-[#111111] truncate">
                Datos del perfil
              </h3>
              <p className="text-xs text-[#525550] truncate">
                @{user.username} · {ROLE_LABELS[user.role] || user.role}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4] hover:text-[#111111]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Profile Info Form */}
        <form onSubmit={handleSaveProfile} className="mt-5 space-y-3.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
            Información personal
          </p>

          {profileError && (
            <div className="rounded-xl bg-[#FDF2F1] border border-[#E5C6C3] px-3 py-2 text-xs text-[#8F3D38]">
              {profileError}
            </div>
          )}
          {profileFeedback && (
            <div className="rounded-xl bg-[#F1F3EE] border border-[#8D987F] px-3 py-2 text-xs text-[#111111]">
              {profileFeedback}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Nombre
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                minLength={2}
                maxLength={120}
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Correo electrónico
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={160}
                placeholder="correo@ejemplo.com"
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Teléfono
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={60}
                placeholder="+54 9 11 ..."
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] placeholder:text-[#727570] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Usuario de acceso
              </label>
              <input
                type="text"
                value={user.username}
                disabled
                className="w-full rounded-xl border border-[#E4E6E3] bg-[#F4F5F4] px-3 py-2 text-sm text-[#525550]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="rounded-full bg-[#111111] px-5 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
            >
              {savingProfile ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </form>

        {/* Password Change Form */}
        <form
          onSubmit={handleChangePassword}
          className="mt-6 space-y-3.5 border-t border-[#E4E6E3] pt-5"
        >
          <p className="text-xs font-medium uppercase tracking-wider text-[#5A684C]">
            Restablecer contraseña
          </p>

          {passwordError && (
            <div className="rounded-xl bg-[#FDF2F1] border border-[#E5C6C3] px-3 py-2 text-xs text-[#8F3D38]">
              {passwordError}
            </div>
          )}
          {passwordFeedback && (
            <div className="rounded-xl bg-[#F1F3EE] border border-[#8D987F] px-3 py-2 text-xs text-[#111111]">
              {passwordFeedback}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Contraseña actual
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#232323] mb-1">
                Nueva contraseña (mín. 6)
              </label>
              <input
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-sm text-[#111111] focus:border-[#6F7E60] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPassword}
              className="rounded-full border border-[#111111] bg-white px-5 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] disabled:opacity-60 transition"
            >
              {savingPassword ? 'Guardando...' : 'Actualizar contraseña'}
            </button>
          </div>
        </form>

        {/* Footer Actions */}
        <div className="mt-6 flex items-center justify-between gap-3 border-t border-[#E4E6E3] pt-4">
          <button
            type="button"
            onClick={() => {
              onClose();
              void onLogout();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E5C6C3] bg-white px-4 py-2 text-xs font-medium text-[#8F3D38] hover:bg-[#FDF2F1] transition"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Cerrar sesión</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:bg-[#F4F5F4] transition"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
