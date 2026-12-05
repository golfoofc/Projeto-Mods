import React, { useEffect, useRef, useState } from 'react';
import { DolphinIcon } from './DolphinIcon';
import {
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useTurnstile } from '../contexts/TurnstileContext.tsx';

interface UserAuthMenuProps {
  className?: string;
  variant?: 'topbar' | 'sidebar' | 'mobile';
}

export const UserAuthMenu: React.FC<UserAuthMenuProps> = ({
  className = '',
  variant = 'topbar',
}) => {
  const { user, loading, error, signIn, signOut, clearError } = useAuth();
  const { requestInteractiveToken } = useTurnstile();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dropdownOpen]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    clearError();
    try {
      const token = await requestInteractiveToken('login');
      await signIn(token);
    } catch {
      // Erro já gerenciado no AuthContext
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
      setDropdownOpen(false);
    } finally {
      setIsSigningOut(false);
    }
  };

  if (loading) {
    return (
      <div
        className={`flex min-h-[38px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] px-3 py-1.5 text-xs text-slate-400 animate-fade-in ${className}`}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
        <span className="hidden sm:inline font-medium">Mods Golfo...</span>
      </div>
    );
  }

  // Visualização no rodapé do Sidebar (quando variant === 'sidebar')
  if (variant === 'sidebar') {
    if (user) {
      return (
        <div className={`border-t border-[#232B3B] p-3 text-xs ${className}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Usuário Mods Golfo'}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full border border-sky-500/50 object-cover shrink-0"
                />
              ) : (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-sky-500/50 bg-[#1A2234] text-xs font-bold text-sky-300">
                  {(user.displayName || user.email || 'MG').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-100">
                  {user.displayName || 'Criador Mods Golfo'}
                </div>
                <div className="flex items-center gap-1 font-mono text-[10px] text-sky-400">
                  <DolphinIcon className="h-3 w-3 shrink-0 fill-sky-400/20" />
                  <span className="truncate">Mods Golfo</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={isSigningOut}
              aria-label="Sair do Mods Golfo"
              title="Sair do Mods Golfo"
              className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-300 transition-colors hover:border-rose-500/60 hover:bg-rose-500/20"
            >
              {isSigningOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className={`border-t border-[#232B3B] p-3 text-xs ${className}`}>
        <button
          type="button"
          onClick={handleSignIn}
          disabled={isSigningIn}
          className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-md border border-sky-500/40 bg-gradient-to-r from-sky-500/10 to-emerald-500/10 px-3 py-2 text-xs font-semibold text-sky-200 transition-all hover:border-sky-400 hover:bg-[#1E2638] disabled:opacity-50"
        >
          {isSigningIn ? (
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
          ) : (
            <DolphinIcon className="h-4 w-4 text-sky-400 fill-sky-400/20" />
          )}
          <span>Entrar no Mods Golfo</span>
        </button>
      </div>
    );
  }

  // Visualização no Drawer Mobile
  if (variant === 'mobile') {
    if (user) {
      return (
        <div className={`rounded-xl border border-sky-500/30 bg-[#121722] p-3.5 ${className}`}>
          <div className="flex items-center gap-3">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Perfil'}
                referrerPolicy="no-referrer"
                className="h-10 w-10 rounded-full border-2 border-sky-400 object-cover shrink-0"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-sky-400 bg-[#1E2638] text-sm font-bold text-sky-300">
                {(user.displayName || user.email || 'MG').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-400">
                <DolphinIcon className="h-3.5 w-3.5 fill-sky-400/30" />
                <span>Conta Mods Golfo</span>
              </div>
              <div className="truncate text-sm font-bold text-slate-100">
                {user.displayName || 'Criador Mods Golfo'}
              </div>
              <div className="truncate text-xs text-slate-400">{user.email}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
            className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20"
          >
            {isSigningOut ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
            <span>Sair do Mods Golfo</span>
          </button>
        </div>
      );
    }

    return (
      <div className={`rounded-xl border border-[#232B3B] bg-[#121722] p-3.5 ${className}`}>
        <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
          <DolphinIcon className="h-4 w-4 fill-sky-400/30" />
          <span>Autenticação Mods Golfo</span>
        </div>
        <p className="mt-1 text-xs text-slate-400 leading-relaxed">
          Conecte sua conta para sincronizar projetos e identificar sua autoria nos mods do Bedrock.
        </p>
        <button
          type="button"
          onClick={handleSignIn}
          disabled={isSigningIn}
          className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-gradient-to-r from-sky-500/15 via-[#1A2234] to-emerald-500/15 px-3 py-2 text-xs font-bold text-sky-200 transition-all hover:border-sky-400 hover:bg-[#1E2638]"
        >
          {isSigningIn ? (
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
          ) : (
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.17 21.31 7.24 24 12 24z"/>
              <path fill="#FBBC05" d="M5.27 14.24c-.25-.72-.39-1.49-.39-2.24s.14-1.52.39-2.24V6.61H1.18C.43 8.13 0 9.83 0 12s.43 3.87 1.18 5.39l4.09-3.15z"/>
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.24 0 3.17 2.69 1.18 6.61l4.09 3.15c.95-2.85 3.6-4.96 6.73-4.96z"/>
            </svg>
          )}
          <span>Entrar com Google no Mods Golfo</span>
        </button>
      </div>
    );
  }

  // Visualização padrão na barra superior (Top Bar)
  return (
    <div ref={menuRef} className={`relative shrink-0 ${className}`}>
      {user ? (
        <>
          <button
            type="button"
            onClick={() => setDropdownOpen((prev) => !prev)}
            aria-expanded={dropdownOpen}
            aria-haspopup="true"
            aria-label="Abrir perfil Mods Golfo"
            className="flex min-h-[40px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-2.5 py-1 text-xs font-medium text-slate-200 transition-all hover:border-sky-500/50 hover:bg-[#1E2638]"
          >
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Usuário'}
                referrerPolicy="no-referrer"
                className="h-6 w-6 rounded-full border border-sky-400 object-cover shrink-0"
              />
            ) : (
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-sky-400 bg-[#0E131C] text-[10px] font-bold text-sky-300">
                {(user.displayName || user.email || 'MG').charAt(0).toUpperCase()}
              </div>
            )}
            <span className="hidden lg:inline max-w-[120px] truncate font-medium text-slate-100">
              {user.displayName || 'Mods Golfo'}
            </span>
            <div className="flex items-center gap-1 font-mono text-[10px] text-sky-400 font-semibold">
              <DolphinIcon className="h-3 w-3 fill-sky-400/30" />
              <span className="hidden sm:inline">Golfo</span>
            </div>
          </button>

          {dropdownOpen && (
            <div
              role="dialog"
              aria-label="Perfil do usuário Mods Golfo"
              className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-[#232B3B] bg-[#121722] p-4 shadow-2xl backdrop-blur-md animate-scale-up"
            >
              {/* Header do Perfil com Identidade Visual Mods Golfo */}
              <div className="flex items-center justify-between border-b border-[#232B3B] pb-3">
                <div className="flex items-center gap-1.5">
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-500/20 text-sky-400 border border-sky-500/40">
                    <DolphinIcon className="h-3.5 w-3.5 fill-sky-400/40" />
                  </div>
                  <span className="text-xs font-bold text-slate-100">Mods Golfo</span>
                </div>
                <span className="flex items-center gap-1 font-mono text-[10px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                  <CheckCircle2 className="h-3 w-3" />
                  Autenticado
                </span>
              </div>

              {/* Detalhes do Usuário */}
              <div className="my-3.5 flex items-center gap-3">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Avatar'}
                    referrerPolicy="no-referrer"
                    className="h-12 w-12 rounded-full border-2 border-sky-400 object-cover shrink-0"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-sky-400 bg-[#1E2638] text-base font-bold text-sky-300">
                    {(user.displayName || user.email || 'MG').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-slate-100">
                    {user.displayName || 'Criador Mods Golfo'}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">{user.email}</div>
                  <div className="mt-1 flex items-center gap-1 font-mono text-[9px] text-slate-500 truncate">
                    <ShieldCheck className="h-3 w-3 text-emerald-400 shrink-0" />
                    <span className="truncate">UID: {user.uid.slice(0, 12)}...</span>
                  </div>
                </div>
              </div>

              {/* Botão de Logout Personalizado com a Identidade Visual Mods Golfo */}
              <div className="border-t border-[#232B3B] pt-3">
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                  className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-gradient-to-r from-rose-500/15 to-rose-600/20 px-3 py-2 text-xs font-semibold text-rose-200 transition-all hover:border-rose-400 hover:from-rose-500/25 hover:to-rose-600/30 hover:text-white disabled:opacity-50"
                >
                  {isSigningOut ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <LogOut className="h-3.5 w-3.5 text-rose-400" />
                  )}
                  <span>Sair do Mods Golfo</span>
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSignIn}
            disabled={isSigningIn}
            aria-label="Entrar com Google no Mods Golfo"
            className="flex min-h-[40px] items-center gap-2 rounded-md border border-sky-500/40 bg-gradient-to-r from-sky-500/10 via-[#171D2B] to-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 transition-all hover:border-sky-400 hover:bg-[#1E2638] whitespace-nowrap shadow-xs disabled:opacity-50"
          >
            {isSigningIn ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            ) : (
              <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.17 21.31 7.24 24 12 24z"/>
                <path fill="#FBBC05" d="M5.27 14.24c-.25-.72-.39-1.49-.39-2.24s.14-1.52.39-2.24V6.61H1.18C.43 8.13 0 9.83 0 12s.43 3.87 1.18 5.39l4.09-3.15z"/>
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.24 0 3.17 2.69 1.18 6.61l4.09 3.15c.95-2.85 3.6-4.96 6.73-4.96z"/>
              </svg>
            )}
            <span className="hidden sm:inline">Entrar no Mods Golfo</span>
            <span className="sm:hidden">Entrar</span>
          </button>
        </div>
      )}

      {error && (
        <div className="absolute right-0 top-full mt-2 w-64 rounded-md border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-300 shadow-xl animate-scale-up">
          {error}
        </div>
      )}
    </div>
  );
};
