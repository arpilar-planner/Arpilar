import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { apiFetch, setSessionToken } from '../lib/api';
import type { UserSession } from '../types';
import { ArpilarLogo } from './ArpilarLogo';

interface AuthScreenProps {
  hasAnyUsers: boolean;
  requiresBootstrapSecret?: boolean;
  initialToken: string | null;
  onAuthenticated: (user: UserSession) => void;
  onOpenPublicPreview: (code: string) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  hasAnyUsers,
  requiresBootstrapSecret = false,
  initialToken,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'activate' | 'bootstrap'>(
    initialToken ? 'activate' : !hasAnyUsers ? 'bootstrap' : 'login'
  );

  // Real login fields — NEVER pre-filled
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Activation token flow
  const [tokenInput, setTokenInput] = useState(initialToken || '');
  const [tokenInfo, setTokenInfo] = useState<{
    checked: boolean;
    valid: boolean;
    username?: string;
    displayName?: string;
    role?: string;
    error?: string;
  }>({ checked: false, valid: false });
  const [activateUsername, setActivateUsername] = useState('');
  const [activatePassword, setActivatePassword] = useState('');
  const [activatePasswordConfirm, setActivatePasswordConfirm] = useState('');
  const [showActivatePassword, setShowActivatePassword] = useState(false);
  const [showActivatePasswordConfirm, setShowActivatePasswordConfirm] = useState(false);

  // First-time Admin bootstrap
  const [adminDisplayName, setAdminDisplayName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [bootstrapSecret, setBootstrapSecret] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialToken) {
      setMode('activate');
      setTokenInput(initialToken);
      verifyToken(initialToken);
    }
  }, [initialToken]);

  const extractActivationTokenInput = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      if (/^https?:\/\//i.test(trimmed) || trimmed.includes('?')) {
        const parsed = new URL(
          trimmed.startsWith('http') ? trimmed : `https://placeholder.local/${trimmed.replace(/^\/+/, '')}`
        );
        const fromParam = parsed.searchParams.get('activar') || parsed.searchParams.get('token');
        if (fromParam) return fromParam.trim();
      }
    } catch {
      // fall through to regex
    }
    const match = trimmed.match(/(?:activar|token)=([^&\s]+)/i);
    return match ? decodeURIComponent(match[1]).trim() : trimmed;
  };

  const verifyToken = async (raw: string) => {
    const clean = extractActivationTokenInput(raw);
    if (!clean) return;
    setLoading(true);
    setError('');
    try {
      const info = await apiFetch<{
        valid: boolean;
        username?: string;
        displayName?: string;
        role?: string;
        error?: string;
      }>(`/api/auth/token-info?token=${encodeURIComponent(clean)}`);
      setTokenInfo({ checked: true, ...info });
      if (info.valid && info.username) {
        setActivateUsername(info.username);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo validar el enlace.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ user: UserSession; sessionToken?: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      if (data.sessionToken) setSessionToken(data.sessionToken);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setLoading(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = extractActivationTokenInput(tokenInput);
    if (!clean) {
      setError('Ingresá tu código o enlace de activación.');
      return;
    }
    if (activatePassword.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (activatePassword !== activatePasswordConfirm) {
      setError('Las contraseñas ingresadas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<{ user: UserSession; sessionToken?: string }>('/api/auth/activate-token', {
        method: 'POST',
        body: JSON.stringify({
          token: clean,
          username: activateUsername,
          password: activatePassword,
        }),
      });
      if (data.sessionToken) setSessionToken(data.sessionToken);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo activar la cuenta.');
    } finally {
      setLoading(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ user: UserSession; sessionToken?: string }>('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({
          displayName: adminDisplayName,
          username: adminUsername,
          password: adminPassword,
          ...(requiresBootstrapSecret ? { bootstrapSecret } : {}),
        }),
      });
      if (data.sessionToken) setSessionToken(data.sessionToken);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la cuenta inicial.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#111111] flex flex-col">
      {/* Main Centered Frame */}
      <main className="flex-1 flex items-center justify-center px-3.5 py-5 sm:px-8 sm:py-10">
        <div className="w-full max-w-[460px] rounded-2xl border border-[#E4E6E3] bg-white p-5 sm:p-10 shadow-[0_24px_60px_-32px_rgba(17,17,17,0.08)]">
          {/* Logo Header */}
          <div className="mb-7 sm:mb-8 flex justify-center">
            <ArpilarLogo size="lg" />
          </div>

          {/* Access Panel */}
          <div className="w-full">
            {/* Clean Underline Navigation Tabs */}
            <div className="flex items-center justify-center gap-5 sm:gap-7 border-b border-[#E4E6E3] mb-6 sm:mb-7">
              {hasAnyUsers && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`pb-3 text-sm font-medium transition whitespace-nowrap border-b-2 -mb-px ${
                    mode === 'login'
                      ? 'border-[#6F7E60] text-[#111111]'
                      : 'border-transparent text-[#525550] hover:text-[#111111]'
                  }`}
                >
                  Ingresar
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('activate');
                  setError('');
                }}
                className={`pb-3 text-sm font-medium transition whitespace-nowrap border-b-2 -mb-px ${
                  mode === 'activate'
                    ? 'border-[#6F7E60] text-[#111111]'
                    : 'border-transparent text-[#525550] hover:text-[#111111]'
                }`}
              >
                Activar cuenta
              </button>
              {!hasAnyUsers && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('bootstrap');
                    setError('');
                  }}
                  className={`pb-3 text-sm font-medium transition whitespace-nowrap border-b-2 -mb-px ${
                    mode === 'bootstrap'
                      ? 'border-[#6F7E60] text-[#111111]'
                      : 'border-transparent text-[#525550] hover:text-[#111111]'
                  }`}
                >
                  Configuración inicial
                </button>
              )}
            </div>

            {error && (
              <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] px-4 py-3 text-xs text-[#8F3D38]">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="login-username" className="block text-xs font-medium text-[#111111] mb-1.5">
                    Usuario
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Ingresá tu usuario"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-3 text-base sm:text-sm text-[#111111] placeholder:text-[#727570] transition focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-[#111111] mb-1.5">
                    Contraseña
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Ingresá tu contraseña"
                      className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-3 pr-11 text-base sm:text-sm text-[#111111] placeholder:text-[#727570] transition focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-2 text-[#525550] hover:text-[#111111]"
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 w-full rounded-full bg-[#111111] px-5 py-3 text-sm font-medium text-white transition hover:bg-[#232323] disabled:opacity-60"
                >
                  {loading ? 'Ingresando...' : 'Ingresar'}
                </button>

                <p className="pt-2 text-xs text-[#525550]">
                  ¿Primera vez con un enlace de Arpilar?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('activate');
                      setError('');
                    }}
                    className="font-medium text-[#111111] underline decoration-[#6F7E60] underline-offset-4 hover:text-[#232323]"
                  >
                    Activá tu cuenta
                  </button>
                </p>
              </form>
            )}

            {mode === 'activate' && (
              <div className="space-y-4">
                <p className="text-xs leading-relaxed text-[#232323]/80">
                  Pegá el código o enlace enviado por Arpilar para definir tu contraseña.
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="Código o enlace de activación"
                    className="flex-1 rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 text-base sm:text-sm text-[#111111] placeholder:text-[#727570] transition focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => verifyToken(tokenInput)}
                    disabled={loading || !tokenInput.trim()}
                    className="rounded-full border border-[#D2D6D0] bg-[#F4F5F4] px-4 py-2.5 text-xs font-medium text-[#111111] transition hover:bg-[#E4E6E3] whitespace-nowrap"
                  >
                    Verificar
                  </button>
                </div>

                {tokenInfo.checked && !tokenInfo.valid && (
                  <div className="rounded-xl border border-[#E5C6C3] bg-[#FDF2F1] p-3.5 text-xs text-[#8F3D38]">
                    {tokenInfo.error}
                  </div>
                )}

                {tokenInfo.checked && tokenInfo.valid && (
                  <form onSubmit={handleActivate} className="space-y-4 border-t border-[#E4E6E3] pt-4">
                    <div className="flex items-center gap-2 rounded-xl border border-[#8D987F] bg-[#F1F3EE] px-3.5 py-2.5 text-xs text-[#111111]">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#6F7E60]" />
                      <span>
                        Enlace válido para <strong>{tokenInfo.displayName}</strong>
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#111111] mb-1.5">
                        Usuario (sin tildes ni espacios)
                      </label>
                      <input
                        type="text"
                        value={activateUsername}
                        onChange={(e) => setActivateUsername(e.target.value)}
                        className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#111111] mb-1.5">
                        Contraseña (mínimo 6 caracteres)
                      </label>
                      <div className="relative">
                        <input
                          type={showActivatePassword ? 'text' : 'password'}
                          value={activatePassword}
                          onChange={(e) => setActivatePassword(e.target.value)}
                          placeholder="Mínimo 6 caracteres"
                          autoComplete="new-password"
                          className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 pr-11 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                          required
                          minLength={6}
                        />
                        <button
                          type="button"
                          onClick={() => setShowActivatePassword((prev) => !prev)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-2 text-[#525550] hover:text-[#111111]"
                          aria-label={showActivatePassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        >
                          {showActivatePassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#111111] mb-1.5">
                        Confirmar contraseña
                      </label>
                      <div className="relative">
                        <input
                          type={showActivatePasswordConfirm ? 'text' : 'password'}
                          value={activatePasswordConfirm}
                          onChange={(e) => setActivatePasswordConfirm(e.target.value)}
                          placeholder="Repetí la contraseña"
                          autoComplete="new-password"
                          className={`w-full rounded-xl border bg-[#F4F5F4]/55 px-4 py-2.5 pr-11 text-base sm:text-sm text-[#111111] focus:bg-white focus:outline-none ${
                            activatePasswordConfirm && activatePassword !== activatePasswordConfirm
                              ? 'border-[#C86B63] focus:border-[#C86B63]'
                              : 'border-[#D2D6D0] focus:border-[#6F7E60]'
                          }`}
                          required
                          minLength={6}
                        />
                        <button
                          type="button"
                          onClick={() => setShowActivatePasswordConfirm((prev) => !prev)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-2 text-[#525550] hover:text-[#111111]"
                          aria-label={showActivatePasswordConfirm ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        >
                          {showActivatePasswordConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {activatePasswordConfirm && activatePassword !== activatePasswordConfirm && (
                        <p className="mt-1 text-[11px] text-[#8F3D38]">Las contraseñas no coinciden.</p>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-full bg-[#111111] px-5 py-3 text-sm font-medium text-white transition hover:bg-[#232323]"
                    >
                      {loading ? 'Activando...' : 'Activar acceso e ingresar'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {mode === 'bootstrap' && !hasAnyUsers && (
              <form onSubmit={handleBootstrapAdmin} className="space-y-4">
                <p className="text-xs leading-relaxed text-[#232323]/80">
                  Creá la primera cuenta de Administración para comenzar a gestionar tus eventos.
                </p>
                {requiresBootstrapSecret && (
                  <div>
                    <label className="block text-xs font-medium text-[#111111] mb-1.5">
                      Código de instalación
                    </label>
                    <input
                      type="password"
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      placeholder="Ingresá el código configurado en el servidor"
                      className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                      required
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-[#111111] mb-1.5">
                    Nombre visible
                  </label>
                  <input
                    type="text"
                    value={adminDisplayName}
                    onChange={(e) => setAdminDisplayName(e.target.value)}
                    placeholder="Ej. Dirección Arpilar"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#111111] mb-1.5">
                    Usuario de administración
                  </label>
                  <input
                    type="text"
                    value={adminUsername}
                    onChange={(e) => setAdminUsername(e.target.value)}
                    placeholder="Ej. admin.arpilar"
                    className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#111111] mb-1.5">
                    Contraseña (mínimo 6 caracteres)
                  </label>
                  <div className="relative">
                    <input
                      type={showAdminPassword ? 'text' : 'password'}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      className="w-full rounded-xl border border-[#D2D6D0] bg-[#F4F5F4]/55 px-4 py-2.5 pr-11 text-base sm:text-sm text-[#111111] focus:border-[#6F7E60] focus:bg-white focus:outline-none"
                      required
                      minLength={6}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPassword((prev) => !prev)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-2 text-[#525550] hover:text-[#111111]"
                      aria-label={showAdminPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    >
                      {showAdminPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-full bg-[#111111] px-5 py-3 text-sm font-medium text-white transition hover:bg-[#232323]"
                >
                  {loading ? 'Configurando...' : 'Crear cuenta de administración'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
