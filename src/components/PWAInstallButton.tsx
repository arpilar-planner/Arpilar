import React, { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: Boolean(deferredPrompt), isInstalled, isIOS, install };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  return isOnline;
}

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  return (
    <div className="no-print fixed bottom-4 left-3 right-3 sm:left-4 sm:right-auto z-50 flex items-center gap-2 rounded-xl border border-[#E7D8A8] bg-[#FEFBEB] px-3.5 py-2 text-xs font-medium text-[#6B5318] shadow-sm">
      <WifiOff className="h-4 w-4 shrink-0 text-[#A37E22]" />
      <span>Sin conexión — Se requiere internet para guardar cambios.</span>
    </div>
  );
};

export const PWAInstallButton: React.FC<{ compact?: boolean; variant?: 'pill' | 'link' }> = ({
  compact = false,
  variant = 'pill',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const btnClass =
    variant === 'link'
      ? 'inline-flex items-center gap-1.5 text-xs font-medium text-[#111111] transition hover:text-[#5A684C] whitespace-nowrap shrink-0'
      : compact
      ? 'inline-flex items-center gap-1.5 rounded-full border border-[#D2D6D0] bg-white p-1.5 sm:px-3.5 sm:py-1.5 text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4] whitespace-nowrap shrink-0'
      : 'inline-flex items-center gap-2 rounded-full border border-[#D2D6D0] bg-white px-4 py-2 text-xs font-medium text-[#111111] transition hover:bg-[#F4F5F4] whitespace-nowrap shrink-0';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={btnClass}
        title="Instalar app"
        aria-label="Instalar app"
      >
        <Download className="h-3.5 w-3.5 text-[#6F7E60] shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>
          {compact ? 'Instalar' : 'Instalar app'}
        </span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={btnClass}
        title="Instalar app móvil"
        aria-label="Instalar app móvil"
      >
        <Smartphone className="h-3.5 w-3.5 text-[#6F7E60] shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>
          {compact ? 'App móvil' : 'Agregar a inicio'}
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E6E3] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <h3 className="text-base font-medium tracking-[-0.015em] text-[#111111]">
                Instalar Arpilar Planner
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-full p-1.5 text-[#525550] hover:bg-[#F4F5F4]"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-[#111111]">
              <div className={`rounded-xl border p-3.5 ${isIOS ? 'border-[#8D987F] bg-[#F1F3EE]' : 'border-[#E4E6E3] bg-[#F4F5F4]'}`}>
                <p className="font-medium text-[#111111]">iPhone (Safari)</p>
                <p className="mt-1 text-xs leading-relaxed text-[#525550]">
                  Abrí en Safari → tocá <strong>Compartir</strong> → elegí{' '}
                  <strong>Agregar a inicio</strong>.
                </p>
              </div>
              <div className={`rounded-xl border p-3.5 ${!isIOS ? 'border-[#8D987F] bg-[#F1F3EE]' : 'border-[#E4E6E3] bg-[#F4F5F4]'}`}>
                <p className="font-medium text-[#111111]">Android (Chrome)</p>
                <p className="mt-1 text-xs leading-relaxed text-[#525550]">
                  Abrí el menú del navegador → tocá <strong>Instalar app</strong> o{' '}
                  <strong>Agregar a la pantalla principal</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-full bg-[#111111] py-2.5 text-sm font-medium text-white transition hover:bg-[#232323]"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
