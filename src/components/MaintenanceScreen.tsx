import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Wrench } from 'lucide-react';
import { apiFetch, setSessionToken } from '../lib/api';
import type { UserSession } from '../types';
import { ArpilarLogo } from './ArpilarLogo';

interface MaintenanceScreenProps {
  hasAnyUsers: boolean;
  requiresBootstrapSecret?: boolean;
  message?: string;
  persistenceBlocked?: boolean;
  onAuthenticated: (user: UserSession) => void;
}

export const MaintenanceScreen: React.FC<MaintenanceScreenProps> = ({
  hasAnyUsers,
  requiresBootstrapSecret = false,
  message,
  persistenceBlocked = false,
  onAuthenticated,
}) => {
  const [showAdminAccess, setShowAdminAccess] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (!hasAnyUsers) {
        const res = await apiFetch<{ user: UserSession; sessionToken?: string }>(
          '/api/auth/bootstrap-admin',
          {
            method: 'POST',
            body: JSON.stringify({
              username,
              password,
              displayName: displayName.trim() || 'Administración Arpilar',
              ...(requiresBootstrapSecret ? { bootstrapSecret } : {}),
            }),
          }
        );
        if (res.sessionToken) setSessionToken(res.sessionToken);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ user: UserSession; sessionToken?: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        if (res.sessionToken) setSessionToken(res.sessionToken);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-8 text-center">
        <div className="flex justify-center">
          <ArpilarLogo />
        </div>

        <div className="rounded-3xl border border-[#E4E6E3] bg-white p-7 sm:p-9 shadow-[0_1px_3px_rgba(17,17,17,0.04)] space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#D2D6D0] bg-[#F4F5F4] text-[#6F7E60]">
            <Wrench className="h-5 w-5 stroke-[1.6]" />
          </div>

          <div className="space-y-2">
            <h1 className="font-serif text-2xl sm:text-3xl font-medium text-[#111111]">
              Sitio en mantenimiento
            </h1>
            <p className="text-xs sm:text-sm leading-relaxed text-[#525550]">
              {message?.trim() ||
                'Estamos realizando mejoras y ajustes en la plataforma. Por el momento el acceso se encuentra pausado. Volvé a intentarlo más tarde.'}
            </p>
          </div>

          <div className="border-t border-[#E4E6E3] pt-4">
            {persistenceBlocked ? (
              <div className="space-y-3 text-left rounded-2xl border border-[#E4E6E3] bg-[#F7F8F6] px-4 py-3.5 text-xs leading-relaxed text-[#525550]">
                <p className="font-medium text-[#111111]">
                  Tus datos están protegidos
                </p>
                <p>
                  El ingreso está pausado porque esta revisión se publicó sin la conexión configurada a PostgreSQL y Cloud Storage. No se borró ni modificó ningún usuario, evento ni archivo.
                </p>
                <p>
                  Para restablecer el acceso, redirigí el tráfico en Cloud Run a la revisión estable anterior o publicá mediante el flujo <span className="font-medium text-[#111111]">Deploy Production (Cloud Run)</span> en GitHub Actions.
                </p>
              </div>
            ) : !showAdminAccess ? (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setShowAdminAccess(true);
                }}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#727570] hover:text-[#111111] transition"
              >
                <Lock className="h-3 w-3" />
                <span>Acceso administración</span>
              </button>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3 text-left">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-[#111111]">
                    {hasAnyUsers ? 'Ingreso exclusivo administración' : 'Configurar cuenta administradora'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAdminAccess(false);
                      setError('');
                    }}
                    className="text-[11px] text-[#525550] hover:text-[#111111]"
                  >
                    Cancelar
                  </button>
                </div>

                {error && (
                  <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-3 py-2 text-xs text-[#8F3D38]">
                    {error}
                  </div>
                )}

                {!hasAnyUsers && requiresBootstrapSecret && (
                  <div>
                    <label className="block text-[11px] font-medium text-[#232323] mb-1">
                      Código de instalación
                    </label>
                    <input
                      type="password"
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      placeholder="Código configurado en el servidor"
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      required
                    />
                  </div>
                )}

                {!hasAnyUsers && (
                  <div>
                    <label className="block text-[11px] font-medium text-[#232323] mb-1">
                      Nombre visible
                    </label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Dirección Arpilar"
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      required
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-[#232323] mb-1">
                    Usuario administrador
                  </label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#232323] mb-1">
                    Contraseña
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl border border-[#D2D6D0] bg-white px-3 py-2 pr-9 text-xs text-[#111111] focus:border-[#6F7E60] focus:outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#525550] hover:text-[#111111]"
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    >
                      {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#232323] disabled:opacity-60 transition"
                >
                  {busy ? 'Verificando...' : hasAnyUsers ? 'Ingresar' : 'Crear cuenta y entrar'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
