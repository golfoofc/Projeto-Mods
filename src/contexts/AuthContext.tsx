import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  AccountSuspendedError,
  auth,
  checkFirestoreAccessBansForContext,
  checkSuspensionInProfile,
  clearLocalSuspensionCache,
  completeUserOnboarding,
  db,
  formatFriendlyFirebaseError,
  loginWithGoogle,
  logoutUser,
  readLocalSuspensionCache,
  saveLocalSuspensionCache,
  setPendingDeveloperUnlockToken,
  subscribeToContextAccessBans,
  syncUserProfile,
  testConnection,
  type SuspensionInfo,
  type UserProfileData,
} from '../services/firebase.ts';
import { checkServerSuspension, verifyGolfoAccessCode } from '../services/golfoClient.ts';
import { getDeviceIdentity } from '../utils/deviceIdentity.ts';
import {
  clearAiTurnstileProof,
  registerFirebaseAuthTokenGetter,
} from '../utils/apiClient.ts';
import {
  verifyOnboardingWithTurnstileOnServer,
  verifyTurnstileTokenOnServer,
} from '../utils/turnstileClient.ts';

interface AuthContextType {
  user: User | null;
  profile: UserProfileData | null;
  loading: boolean;
  needsOnboarding: boolean;
  suspendedInfo: SuspensionInfo | null;
  error: string | null;
  signIn: (turnstileToken?: string) => Promise<void>;
  signOut: () => Promise<void>;
  enforceSuspension: (info: SuspensionInfo) => Promise<void>;
  clearSuspensionState: () => void;
  refreshSuspensionStatus: () => Promise<boolean>;
  unlockSuspendedWithGolfoCode: (code: string) => Promise<{ success: boolean; error?: string }>;
  submitOnboarding: (data: {
    fullName: string;
    age: number;
    nickname: string;
    appGoal: string;
    discoverySource: string;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
    turnstileToken: string;
  }) => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  loading: true,
  needsOnboarding: false,
  suspendedInfo: null,
  error: null,
  signIn: async () => {},
  signOut: async () => {},
  enforceSuspension: async () => {},
  clearSuspensionState: () => {},
  refreshSuspensionStatus: async () => false,
  unlockSuspendedWithGolfoCode: async () => ({ success: false }),
  submitOnboarding: async () => {},
  clearError: () => {},
});

function formatSuspensionHeadline(info: SuspensionInfo): string {
  if (info.scope === 'device') {
    return info.permanent
      ? `Este dispositivo está bloqueado até que o desenvolvedor retire o banimento. Motivo: ${info.reason}`
      : `Este dispositivo está temporariamente bloqueado. Motivo: ${info.reason}`;
  }
  if (info.scope === 'network') {
    return info.permanent
      ? `O ID de rede deste dispositivo está bloqueado até que o desenvolvedor retire o banimento. Motivo: ${info.reason}`
      : `O ID de rede deste dispositivo está temporariamente desativado. Motivo: ${info.reason}`;
  }
  if (info.permanent) {
    return `Sua conta está desativada até liberação do desenvolvedor. Motivo: ${info.reason}`;
  }
  return `Sua conta está desativada por uma hora. Motivo: ${info.reason}`;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileData | null>(null);
  const [profileChecked, setProfileChecked] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [suspendedInfo, setSuspendedInfo] = useState<SuspensionInfo | null>(() =>
    readLocalSuspensionCache({}),
  );
  const [error, setError] = useState<string | null>(null);
  const suspendedInfoRef = useRef<SuspensionInfo | null>(suspendedInfo);
  suspendedInfoRef.current = suspendedInfo;

  const enforceSuspension = useCallback(async (info: SuspensionInfo) => {
    saveLocalSuspensionCache(info);
    setSuspendedInfo(info);
    setError(formatSuspensionHeadline(info));
    setProfile(null);
    setProfileChecked(false);
    setUser(null);
    try {
      await logoutUser();
    } catch {
      // ignore logout error during forced kick
    }
  }, []);

  const clearSuspensionState = useCallback(() => {
    const current = suspendedInfoRef.current;
    clearLocalSuspensionCache({
      uid: current?.uid,
      email: current?.email,
      includeDevice: true,
    });
    setSuspendedInfo(null);
    setError(null);
  }, []);

  const refreshSuspensionStatus = useCallback(async (): Promise<boolean> => {
    const identity = await getDeviceIdentity().catch(() => null);
    const cached = suspendedInfoRef.current || readLocalSuspensionCache({});
    const currentAuthUser = auth.currentUser;

    const serverSusp = await checkServerSuspension({
      uid: currentAuthUser?.uid || cached?.uid,
      email: currentAuthUser?.email || cached?.email,
      deviceId: identity?.deviceId,
      deviceFingerprint: identity?.deviceFingerprint,
    });

    if (serverSusp.suspended) {
      const info: SuspensionInfo = {
        untilMs: serverSusp.permanent ? null : (serverSusp.suspendedUntilMs ?? Date.now() + 60 * 60 * 1000),
        permanent: Boolean(serverSusp.permanent),
        scope: serverSusp.scope || 'account',
        reason:
          serverSusp.reason ||
          'Acesso bloqueado por medida de segurança na Área Golfo.',
        uid: serverSusp.uid || currentAuthUser?.uid || cached?.uid,
        email: serverSusp.email || currentAuthUser?.email || cached?.email,
        networkLabel: serverSusp.networkLabel,
        deviceLabel: serverSusp.deviceLabel || identity?.deviceLabel,
      };
      saveLocalSuspensionCache(info);
      setSuspendedInfo(info);
      setError(formatSuspensionHeadline(info));
      return true;
    }

    if (currentAuthUser) {
      const firestoreBan = await checkFirestoreAccessBansForContext({
        uid: currentAuthUser.uid,
        email: currentAuthUser.email,
        deviceId: identity?.deviceId,
        deviceFingerprint: identity?.deviceFingerprint,
        networkId: serverSusp.networkId,
      });
      if (firestoreBan) {
        await enforceSuspension(firestoreBan);
        return true;
      }
    }

    if (serverSusp.serverReachable) {
      clearLocalSuspensionCache({
        uid: cached?.uid,
        email: cached?.email,
        includeDevice: true,
      });
      setSuspendedInfo(null);
      setError(null);
      return false;
    }

    return Boolean(cached);
  }, [enforceSuspension]);

  const unlockSuspendedWithGolfoCode = useCallback(
    async (code: string): Promise<{ success: boolean; error?: string }> => {
      const identity = await getDeviceIdentity().catch(() => null);
      const result = await verifyGolfoAccessCode({
        code,
        uid: suspendedInfo?.uid,
        email: suspendedInfo?.email,
        deviceId: identity?.deviceId,
        deviceFingerprint: identity?.deviceFingerprint,
      });
      if (!result.authorized) {
        return { success: false, error: result.error };
      }
      setPendingDeveloperUnlockToken(result.token);
      clearLocalSuspensionCache({
        uid: suspendedInfo?.uid,
        email: suspendedInfo?.email,
        includeDevice: true,
      });
      setSuspendedInfo(null);
      setError(null);
      return { success: true };
    },
    [suspendedInfo?.email, suspendedInfo?.uid],
  );

  // Verificação inicial do dispositivo/rede ao carregar (mesmo deslogado, para resistir a VPN/troca de conta e detectar liberação remota)
  useEffect(() => {
    void refreshSuspensionStatus();
  }, [refreshSuspensionStatus]);

  // Auto-expira estado visual apenas quando NÃO for bloqueio permanente
  useEffect(() => {
    if (!suspendedInfo) return;
    if (suspendedInfo.permanent || typeof suspendedInfo.untilMs !== 'number') {
      return;
    }
    const remainingMs = suspendedInfo.untilMs - Date.now();
    if (remainingMs <= 0) {
      clearLocalSuspensionCache({
        uid: suspendedInfo.uid,
        email: suspendedInfo.email,
        includeDevice: suspendedInfo.scope === 'device' || suspendedInfo.scope === 'network',
      });
      setSuspendedInfo(null);
      setError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      clearLocalSuspensionCache({
        uid: suspendedInfo.uid,
        email: suspendedInfo.email,
        includeDevice: suspendedInfo.scope === 'device' || suspendedInfo.scope === 'network',
      });
      setSuspendedInfo(null);
      setError(null);
    }, Math.min(remainingMs + 500, 2_147_483_000));
    return () => window.clearTimeout(timer);
  }, [suspendedInfo]);

  useEffect(() => {
    return registerFirebaseAuthTokenGetter(async () =>
      auth.currentUser ? auth.currentUser.getIdToken() : null,
    );
  }, []);

  useEffect(() => {
    let active = true;
    let profileUnsubscribe: (() => void) | undefined;
    let contextBansUnsubscribe: (() => void) | undefined;
    let periodicBanTimer: number | undefined;
    let visibilityListener: (() => void) | undefined;

    const cleanupUserWatchers = () => {
      if (profileUnsubscribe) {
        profileUnsubscribe();
        profileUnsubscribe = undefined;
      }
      if (contextBansUnsubscribe) {
        contextBansUnsubscribe();
        contextBansUnsubscribe = undefined;
      }
      if (periodicBanTimer !== undefined) {
        window.clearInterval(periodicBanTimer);
        periodicBanTimer = undefined;
      }
      if (visibilityListener && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', visibilityListener);
        visibilityListener = undefined;
      }
    };

    const bootFailsafeTimer = window.setTimeout(() => {
      if (active) {
        setLoading(false);
      }
    }, 6000);

    const authUnsubscribe = onAuthStateChanged(
      auth,
      async (currentUser) => {
        if (!active) return;
        window.clearTimeout(bootFailsafeTimer);
        cleanupUserWatchers();

        if (currentUser) {
          setLoading(true);
          setProfileChecked(false);

          const identity = await getDeviceIdentity().catch(() => null);
          const serverSusp = await checkServerSuspension({
            uid: currentUser.uid,
            email: currentUser.email,
            deviceId: identity?.deviceId,
            deviceFingerprint: identity?.deviceFingerprint,
          });
          if (!active) return;
          if (serverSusp.suspended) {
            await enforceSuspension({
              untilMs: serverSusp.permanent
                ? null
                : (serverSusp.suspendedUntilMs ?? Date.now() + 60 * 60 * 1000),
              permanent: Boolean(serverSusp.permanent),
              scope: serverSusp.scope || 'account',
              reason:
                serverSusp.reason ||
                'Acesso bloqueado por medida de segurança na Área Golfo.',
              uid: serverSusp.uid || currentUser.uid,
              email: serverSusp.email || currentUser.email || undefined,
              networkLabel: serverSusp.networkLabel,
              deviceLabel: serverSusp.deviceLabel || identity?.deviceLabel,
            });
            if (active) setLoading(false);
            return;
          }

          setUser(currentUser);
          void testConnection();
          let syncedSuccessfully = false;
          try {
            const synced = await Promise.race<UserProfileData | null>([
              syncUserProfile(currentUser),
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 5000)),
            ]);
            if (!active) return;
            if (synced) {
              syncedSuccessfully = true;
              const profileSusp = checkSuspensionInProfile(synced);
              if (profileSusp) {
                await enforceSuspension(profileSusp);
                if (active) setLoading(false);
                return;
              }
              clearLocalSuspensionCache({
                uid: currentUser.uid,
                email: currentUser.email,
                includeDevice: true,
              });
              setSuspendedInfo(null);
              if (synced.onboardingCompleted) {
                try {
                  window.localStorage.setItem(`mods_golfo_onboarding_${currentUser.uid}`, 'true');
                } catch {
                  // ignore
                }
              }
              setProfile(synced);
              setProfileChecked(true);
            }
          } catch (err) {
            if (!active) return;
            if (err instanceof AccountSuspendedError) {
              await enforceSuspension(err.suspensionInfo);
              if (active) setLoading(false);
              return;
            }
            console.warn(
              '[Mods Golfo Auth] Sincronização inicial de perfil adiada:',
              err instanceof Error ? err.message : String(err),
            );
          }

          // Fallback para cache local apenas se o servidor/Firestore não respondeu a tempo
          if (!syncedSuccessfully) {
            const localSusp = readLocalSuspensionCache({
              uid: currentUser.uid,
              email: currentUser.email,
            });
            if (localSusp) {
              await enforceSuspension(localSusp);
              if (active) setLoading(false);
              return;
            }
          }

          if (!active) return;
          const userDocRef = doc(db, 'users', currentUser.uid);
          profileUnsubscribe = onSnapshot(
            userDocRef,
            async (snap) => {
              if (!active) return;
              const nextProfile = snap.exists() ? (snap.data() as UserProfileData) : null;
              const snapSusp = checkSuspensionInProfile(nextProfile);
              if (snapSusp) {
                await enforceSuspension(snapSusp);
                return;
              }
              if (nextProfile?.onboardingCompleted) {
                try {
                  window.localStorage.setItem(`mods_golfo_onboarding_${currentUser.uid}`, 'true');
                } catch {
                  // ignore
                }
              }
              setProfile(nextProfile);
              setProfileChecked(true);
            },
            (snapErr) => {
              if (!active) return;
              console.warn(
                '[Mods Golfo Auth] Falha no listener de perfil:',
                snapErr?.message || String(snapErr),
              );
            },
          );

          contextBansUnsubscribe = subscribeToContextAccessBans(
            {
              uid: currentUser.uid,
              email: currentUser.email,
              deviceId: identity?.deviceId,
              deviceFingerprint: identity?.deviceFingerprint,
              networkId: serverSusp.networkId,
            },
            (banInfo) => {
              if (!active) return;
              void enforceSuspension(banInfo);
            },
          );

          const runSuspensionCheckNow = async () => {
            if (!active) return;
            const latest = await checkServerSuspension({
              uid: currentUser.uid,
              email: currentUser.email,
              deviceId: identity?.deviceId,
              deviceFingerprint: identity?.deviceFingerprint,
            });
            if (!active) return;
            if (latest.suspended) {
              await enforceSuspension({
                untilMs: latest.permanent
                  ? null
                  : (latest.suspendedUntilMs ?? Date.now() + 60 * 60 * 1000),
                permanent: Boolean(latest.permanent),
                scope: latest.scope || 'account',
                reason:
                  latest.reason ||
                  'Acesso bloqueado pelo desenvolvedor na Área Golfo.',
                uid: latest.uid || currentUser.uid,
                email: latest.email || currentUser.email || undefined,
                networkLabel: latest.networkLabel,
                deviceLabel: latest.deviceLabel || identity?.deviceLabel,
              });
            }
          };

          periodicBanTimer = window.setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            void runSuspensionCheckNow();
          }, 15000);

          if (typeof document !== 'undefined') {
            visibilityListener = () => {
              if (!document.hidden && active) {
                void runSuspensionCheckNow();
              }
            };
            document.addEventListener('visibilitychange', visibilityListener);
          }

          if (active) setLoading(false);
        } else {
          setUser(null);
          setProfile(null);
          setProfileChecked(false);
          setLoading(false);
        }
      },
      (authError) => {
        if (!active) return;
        window.clearTimeout(bootFailsafeTimer);
        console.warn('[Mods Golfo Auth] Observador de sessão:', authError?.message || String(authError));
        setError(formatFriendlyFirebaseError(authError, 'Erro ao sincronizar sessão.'));
        setLoading(false);
      },
    );

    return () => {
      active = false;
      window.clearTimeout(bootFailsafeTimer);
      authUnsubscribe();
      cleanupUserWatchers();
    };
  }, [enforceSuspension]);

  const signIn = async (turnstileToken?: string) => {
    setError(null);
    const identity = await getDeviceIdentity().catch(() => null);
    try {
      // Verifica bloqueio de dispositivo ou rede ANTES de abrir o login Google
      const preCheck = await checkServerSuspension({
        deviceId: identity?.deviceId,
        deviceFingerprint: identity?.deviceFingerprint,
      });
      if (preCheck.suspended && (preCheck.scope === 'device' || preCheck.scope === 'network')) {
        const preInfo: SuspensionInfo = {
          untilMs: preCheck.permanent
            ? null
            : (preCheck.suspendedUntilMs ?? Date.now() + 60 * 60 * 1000),
          permanent: Boolean(preCheck.permanent),
          scope: preCheck.scope,
          reason:
            preCheck.reason ||
            'Acesso bloqueado pelo desenvolvedor na Área Golfo.',
          networkLabel: preCheck.networkLabel,
          deviceLabel: preCheck.deviceLabel || identity?.deviceLabel,
        };
        await enforceSuspension(preInfo);
        throw new AccountSuspendedError(preInfo);
      }

      // Valida obrigatoriamente o desafio Cloudflare Turnstile no backend antes do Firebase Auth
      await verifyTurnstileTokenOnServer(turnstileToken || '', 'login');

      const signedInUser = await loginWithGoogle();
      const serverSusp = await checkServerSuspension({
        uid: signedInUser.uid,
        email: signedInUser.email,
        deviceId: identity?.deviceId,
        deviceFingerprint: identity?.deviceFingerprint,
      });
      if (serverSusp.suspended) {
        const info: SuspensionInfo = {
          untilMs: serverSusp.permanent
            ? null
            : (serverSusp.suspendedUntilMs ?? Date.now() + 60 * 60 * 1000),
          permanent: Boolean(serverSusp.permanent),
          scope: serverSusp.scope || 'account',
          reason:
            serverSusp.reason ||
            'Tentativa não autorizada com código incorreto na Área Golfo.',
          uid: serverSusp.uid || signedInUser.uid,
          email: serverSusp.email || signedInUser.email || undefined,
          networkLabel: serverSusp.networkLabel,
          deviceLabel: serverSusp.deviceLabel || identity?.deviceLabel,
        };
        await enforceSuspension(info);
        throw new AccountSuspendedError(info);
      }

      const firestoreBan = await checkFirestoreAccessBansForContext({
        uid: signedInUser.uid,
        email: signedInUser.email,
        deviceId: identity?.deviceId,
        deviceFingerprint: identity?.deviceFingerprint,
        networkId: serverSusp.networkId,
      });
      if (firestoreBan) {
        await enforceSuspension(firestoreBan);
        throw new AccountSuspendedError(firestoreBan);
      }

      if (!serverSusp.serverReachable) {
        const localSusp = readLocalSuspensionCache({
          uid: signedInUser.uid,
          email: signedInUser.email,
        });
        if (localSusp) {
          await enforceSuspension(localSusp);
          throw new AccountSuspendedError(localSusp);
        }
      }
    } catch (err: unknown) {
      if (err instanceof AccountSuspendedError) {
        await enforceSuspension(err.suspensionInfo);
        throw err;
      }
      const errObj = err as Error & { code?: string };
      if (errObj?.code === 'auth/popup-closed-by-user' || errObj?.code === 'auth/cancelled-popup-request') {
        return;
      }
      const message = formatFriendlyFirebaseError(err, 'Falha ao autenticar com o Google no Mods Golfo.');
      setError(message);
      throw new Error(message);
    }
  };

  const signOut = async () => {
    setError(null);
    try {
      clearAiTurnstileProof();
      setUser(null);
      setProfile(null);
      setProfileChecked(false);
      try {
        await logoutUser();
      } catch (logoutErr) {
        console.warn('[Mods Golfo Auth] Erro secundário no logout Firebase:', logoutErr);
      }
    } catch (err: unknown) {
      setUser(null);
      setProfile(null);
      setProfileChecked(false);
      const message = formatFriendlyFirebaseError(err, 'Falha ao encerrar sessão no Mods Golfo.');
      setError(message);
    }
  };

  const submitOnboarding = async (data: {
    fullName: string;
    age: number;
    nickname: string;
    appGoal: string;
    discoverySource: string;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
    turnstileToken: string;
  }) => {
    if (!user) throw new Error('Usuário não autenticado.');
    setError(null);
    try {
      // Valida Cloudflare Turnstile e dados do cadastro no backend antes de gravar no Firestore
      await verifyOnboardingWithTurnstileOnServer(data);
      const { turnstileToken: _ignoredToken, ...profilePayload } = data;
      const savedProfile = await completeUserOnboarding(user, profilePayload);
      try {
        window.localStorage.setItem(`mods_golfo_onboarding_${user.uid}`, 'true');
      } catch {
        // ignore
      }
      setProfile(savedProfile);
    } catch (err: unknown) {
      const message = formatFriendlyFirebaseError(err, 'Falha ao salvar dados de cadastro.');
      setError(message);
      throw new Error(message);
    }
  };

  const clearError = () => setError(null);

  const isLocallyOnboarded = (uid: string) => {
    try {
      return window.localStorage.getItem(`mods_golfo_onboarding_${uid}`) === 'true';
    } catch {
      return false;
    }
  };

  const isCompletedLocal = user ? isLocallyOnboarded(user.uid) : false;
  const needsOnboarding = Boolean(
    user &&
      !loading &&
      profileChecked &&
      (!profile || !profile.onboardingCompleted) &&
      !isCompletedLocal,
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        needsOnboarding,
        suspendedInfo,
        error,
        signIn,
        signOut,
        enforceSuspension,
        clearSuspensionState,
        refreshSuspensionStatus,
        unlockSuspendedWithGolfoCode,
        submitOnboarding,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextType {
  return useContext(AuthContext);
}
