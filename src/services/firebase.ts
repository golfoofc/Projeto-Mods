import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  setPersistence,
  browserLocalPersistence,
  type User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  updateDoc,
  deleteDoc,
  onSnapshot,
  orderBy,
  serverTimestamp,
  Timestamp,
  deleteField,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getDeviceIdentity, type ClientDeviceIdentity } from '../utils/deviceIdentity.ts';
import { sha256 } from '../utils/hashUtils.ts';
import {
  checkGolfoSession,
  fetchServerNetworkContext,
  type BanScope,
} from './golfoClient.ts';

// Inicialização segura do Firebase (evita re-inicialização no HMR ou hot-reload)
export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

try {
  initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true,
  }, firebaseConfig.firestoreDatabaseId);
} catch {
  // Já inicializado ou em modo fallback
}

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId); /* CRITICAL: The app will break without this line */
export const auth = getAuth(app);

// Garante sessão fixa local (IndexedDB/localStorage) para que nunca deslogue ao reiniciar ou reabrir o site
setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('[Mods Golfo Auth] Falha ao configurar persistência local:', err);
});

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;
export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.warn('[Mods Golfo Firebase]', errInfo.error);
  throw new Error(JSON.stringify(errInfo));
}

export interface SuspensionInfo {
  untilMs: number | null;
  permanent?: boolean;
  scope?: BanScope;
  reason: string;
  uid?: string;
  email?: string;
  networkLabel?: string;
  deviceLabel?: string;
}

export class AccountSuspendedError extends Error {
  public readonly suspensionInfo: SuspensionInfo;

  constructor(info: SuspensionInfo) {
    const headline =
      info.scope === 'device'
        ? `Este dispositivo foi bloqueado pelo administrador. Motivo: ${info.reason}`
        : info.scope === 'network'
          ? `O ID de rede deste dispositivo foi bloqueado pelo administrador. Motivo: ${info.reason}`
          : info.permanent
            ? `Sua conta está desativada até liberação do desenvolvedor. Motivo: ${info.reason}`
            : `Sua conta está desativada por uma hora. Motivo: ${info.reason}`;
    super(headline);
    this.name = 'AccountSuspendedError';
    this.suspensionInfo = info;
  }
}

export function formatFriendlyFirebaseError(error: unknown, fallbackMessage: string): string {
  if (error instanceof AccountSuspendedError) {
    return error.message;
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let inner = raw;
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) inner = parsed.error;
    } catch {
      // keep raw
    }
  }
  const lower = inner.toLowerCase();
  if (
    lower.includes('sua conta está desativada') ||
    lower.includes('dispositivo foi bloqueado') ||
    lower.includes('id de rede deste dispositivo foi bloqueado')
  ) {
    return inner;
  }
  if (lower.includes('popup-closed-by-user') || lower.includes('cancelled-popup-request')) {
    return 'Login cancelado antes da conclusão.';
  }
  if (lower.includes('popup-blocked')) {
    return 'O navegador bloqueou a janela de login. Permita pop-ups para continuar.';
  }
  if (
    lower.includes('network-request-failed') ||
    lower.includes('client is offline') ||
    lower.includes('could not reach cloud firestore') ||
    lower.includes('code=unavailable')
  ) {
    return 'Sem conexão estável com o Cloud Firestore no momento. O aplicativo continuará funcionando e sincronizará assim que a rede restabelecer.';
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Não foi possível validar seus dados no servidor. Confira os campos preenchidos e tente novamente.';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'Cadastro sincronizando no servidor. Tente confirmar novamente em instantes.';
  }
  if (!inner || inner.trim().startsWith('{')) {
    return fallbackMessage;
  }
  return inner;
}

/**
 * Validação de conectividade na inicialização conforme diretriz do SDK
 */
export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('the client is offline') ||
        (error as { code?: string }).code === 'unavailable')
    ) {
      console.warn('[Mods Golfo] Firestore operando em modo offline ou aguardando conexão estável.');
    }
    return false;
  }
}

export const testFirestoreConnection = testConnection;

export interface UserProfileData {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  fullName?: string;
  age?: number;
  nickname?: string;
  appGoal?: string;
  discoverySource?: string;
  acceptedTerms?: boolean;
  acceptedPrivacy?: boolean;
  termsAcceptedAt?: string;
  readyToUse?: string;
  onboardingCompleted?: boolean;
  createdAt: string;
  lastLoginAt: string;
  lastActivityAt?: unknown;
  currentSection?: string;
  lastDeviceId?: string;
  lastDeviceFingerprint?: string;
  lastDeviceLabel?: string;
  lastNetworkId?: string;
  lastNetworkLabel?: string;
  suspendedUntil?: unknown;
  suspensionReason?: string;
  suspendedAt?: unknown;
  permanentBan?: boolean;
  updatedAt?: unknown;
}

export interface AccessBanDoc {
  id: string;
  scope: BanScope;
  permanent: boolean;
  reason: string;
  expiresAt?: unknown;
  targetUid?: string;
  deviceLabel?: string;
  networkLabel?: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReformaState {
  id: 'reforma';
  active: boolean;
  title: string;
  reason: string;
  plannedChangesSummary: string;
  lastReleasedChangelog: string;
  revisionNumber: number;
  scheduledReformaId?: string;
  activatedByUid?: string;
  activatedByEmail?: string;
  activatedAt?: unknown;
  deactivatedAt?: unknown;
  estimatedEndAt?: string;
  updatedAt?: unknown;
}

export interface ScheduledReforma {
  id: string;
  title: string;
  reason: string;
  plannedChangesSummary?: string;
  scheduledFor: string;
  estimatedDurationMinutes?: number;
  status: 'scheduled' | 'active' | 'completed' | 'cancelled';
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CollaborationInvite {
  id: string;
  fromUid: string;
  fromName: string;
  fromPhotoURL?: string;
  toUid: string;
  toName: string;
  toPhotoURL?: string;
  participantUids: string[];
  mode: 'new' | 'continue';
  projectId: string;
  projectName: string;
  targetVersion?: string;
  message?: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: unknown;
  updatedAt: unknown;
}

export interface CollaborationMessage {
  id: string;
  collabId: string;
  senderUid: string;
  senderName: string;
  senderPhotoURL?: string;
  participantUids: string[];
  text: string;
  createdAt: unknown;
}

const syncInFlightByUid = new Map<string, Promise<UserProfileData>>();
let pendingDeveloperUnlockToken: string | null = null;

export function setPendingDeveloperUnlockToken(token: string | null): void {
  pendingDeveloperUnlockToken = token;
}

function clampString(val: string | null | undefined, maxLen: number, fallback = ''): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeFirestoreId(rawId: string | undefined, fallback = 'default_project'): string {
  const cleaned = (rawId ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || fallback;
}

/**
 * Realiza autenticação via Google Popup compatível com o ambiente com persistência fixa
 */
export async function loginWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    await syncUserProfile(result.user);
    return result.user;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
      console.warn('[Mods Golfo] Falha no login com Google:', err instanceof Error ? err.message : String(err));
    }
    throw err;
  }
}

/**
 * Realiza logout do usuário do Mods Golfo
 */
export async function logoutUser(): Promise<void> {
  try {
    await signOut(auth);
  } catch (err) {
    console.warn('[Mods Golfo] Falha no logout:', err instanceof Error ? err.message : String(err));
    throw err;
  }
}

async function collectRuntimeDeviceAndNetworkContext(): Promise<{
  device: ClientDeviceIdentity | null;
  networkId?: string;
  networkLabel?: string;
}> {
  const [device, network] = await Promise.all([
    getDeviceIdentity().catch(() => null),
    fetchServerNetworkContext().catch(() => null),
  ]);
  return {
    device,
    networkId: network?.networkId,
    networkLabel: network?.networkLabel,
  };
}

/**
 * Sincroniza o perfil do usuário na coleção /users/{uid} do Firestore (com trava contra chamadas simultâneas)
 */
export async function syncUserProfile(user: User): Promise<UserProfileData> {
  const existingPromise = syncInFlightByUid.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async (): Promise<UserProfileData> => {
    const userDocPath = `users/${user.uid}`;
    const userDocRef = doc(db, 'users', user.uid);
    try {
      const [existingSnap, runtimeCtx] = await Promise.all([
        getDoc(userDocRef),
        collectRuntimeDeviceAndNetworkContext(),
      ]);

      const contextBan = await checkFirestoreAccessBansForContext({
        uid: user.uid,
        email: user.email,
        deviceId: runtimeCtx.device?.deviceId,
        deviceFingerprint: runtimeCtx.device?.deviceFingerprint,
        networkId: runtimeCtx.networkId,
      });

      let developerUnlockedInSync = false;
      if (contextBan) {
        if (pendingDeveloperUnlockToken && isDeveloperAdminEmail(user.email)) {
          const check = await checkGolfoSession(pendingDeveloperUnlockToken);
          if (check.valid) {
            await adminLiftAccessBan({
              uid: user.uid,
              email: user.email ?? undefined,
              deviceId: runtimeCtx.device?.deviceId,
              deviceFingerprint: runtimeCtx.device?.deviceFingerprint,
              networkId: runtimeCtx.networkId,
              scope: 'all',
              clearUserDoc: existingSnap.exists(),
            }).catch(() => {});
            pendingDeveloperUnlockToken = null;
            developerUnlockedInSync = true;
          } else {
            pendingDeveloperUnlockToken = null;
            throw new AccountSuspendedError(contextBan);
          }
        } else {
          throw new AccountSuspendedError(contextBan);
        }
      }

      const nowIso = new Date().toISOString();
      const safeDisplayName = clampString(user.displayName, 100, 'Criador Mods Golfo');
      const safeEmail = clampString(user.email, 150, '');
      const safePhotoURL = clampString(user.photoURL, 500, '');
      const deviceTelemetry = {
        ...(runtimeCtx.device?.deviceId
          ? { lastDeviceId: clampString(runtimeCtx.device.deviceId, 128) }
          : {}),
        ...(runtimeCtx.device?.deviceFingerprint
          ? { lastDeviceFingerprint: clampString(runtimeCtx.device.deviceFingerprint, 128) }
          : {}),
        ...(runtimeCtx.device?.deviceLabel
          ? { lastDeviceLabel: clampString(runtimeCtx.device.deviceLabel, 120) }
          : {}),
        ...(runtimeCtx.networkId ? { lastNetworkId: clampString(runtimeCtx.networkId, 128) } : {}),
        ...(runtimeCtx.networkLabel
          ? { lastNetworkLabel: clampString(runtimeCtx.networkLabel, 80) }
          : {}),
      };
      let profileData: UserProfileData;

      if (!existingSnap.exists()) {
        profileData = {
          uid: user.uid,
          displayName: safeDisplayName,
          email: safeEmail,
          photoURL: safePhotoURL,
          onboardingCompleted: false,
          createdAt: nowIso,
          lastLoginAt: nowIso,
          ...deviceTelemetry,
        };
        await setDoc(userDocRef, {
          ...profileData,
          updatedAt: serverTimestamp(),
        });
      } else {
        const data = existingSnap.data() as UserProfileData;
        if (developerUnlockedInSync) {
          delete data.suspendedUntil;
          delete data.suspensionReason;
          delete data.suspendedAt;
          delete data.permanentBan;
        }
        const activeSuspension = checkSuspensionInProfile(data);
        if (activeSuspension) {
          if (pendingDeveloperUnlockToken && isDeveloperAdminEmail(user.email)) {
            const check = await checkGolfoSession(pendingDeveloperUnlockToken);
            if (check.valid) {
              await adminUnsuspendUser(user.uid);
              pendingDeveloperUnlockToken = null;
              delete data.suspendedUntil;
              delete data.suspensionReason;
              delete data.suspendedAt;
              delete data.permanentBan;
            } else {
              pendingDeveloperUnlockToken = null;
              throw new AccountSuspendedError(activeSuspension);
            }
          } else {
            throw new AccountSuspendedError(activeSuspension);
          }
        }
        clearLocalSuspensionCache({ uid: user.uid, email: user.email, includeDevice: true });

        const nextDisplayName = clampString(user.displayName || data.displayName, 100, 'Criador Mods Golfo');
        const nextEmail = clampString(user.email || data.email, 150, '');
        const nextPhotoURL = clampString(user.photoURL || data.photoURL, 500, '');
        profileData = {
          ...data,
          displayName: nextDisplayName,
          email: nextEmail,
          photoURL: nextPhotoURL,
          lastLoginAt: nowIso,
          ...deviceTelemetry,
        };
        const updatePayload: Record<string, unknown> = {
          displayName: nextDisplayName,
          email: nextEmail,
          photoURL: nextPhotoURL,
          lastLoginAt: nowIso,
          ...deviceTelemetry,
          updatedAt: serverTimestamp(),
        };
        if (
          'suspendedUntil' in data ||
          'suspensionReason' in data ||
          'suspendedAt' in data ||
          'permanentBan' in data
        ) {
          updatePayload.suspendedUntil = deleteField();
          updatePayload.suspensionReason = deleteField();
          updatePayload.suspendedAt = deleteField();
          updatePayload.permanentBan = deleteField();
          delete profileData.suspendedUntil;
          delete profileData.suspensionReason;
          delete profileData.suspendedAt;
          delete profileData.permanentBan;
        }
        await updateDoc(userDocRef, updatePayload);
      }

      // Atualiza índices de diretório seguros por hash (sem expor PII em list)
      if (safeEmail) {
        const emailHash = await sha256(safeEmail);
        const label = clampString(safeDisplayName || safeEmail, 100);
        if (label) {
          await setDoc(doc(db, 'directory_lookups', `email_${emailHash}`), {
            uid: user.uid,
            displayLabel: label,
            photoURL: safePhotoURL,
            kind: 'email',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      if (user.displayName && safeDisplayName) {
        const nameHash = await sha256(user.displayName);
        await setDoc(doc(db, 'directory_lookups', `name_${nameHash}`), {
          uid: user.uid,
          displayLabel: safeDisplayName,
          photoURL: safePhotoURL,
          kind: 'name',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      if (profileData.nickname) {
        const safeNick = clampString(profileData.nickname, 100);
        if (safeNick) {
          const nickHash = await sha256(profileData.nickname);
          await setDoc(doc(db, 'directory_lookups', `nick_${nickHash}`), {
            uid: user.uid,
            displayLabel: safeNick,
            photoURL: safePhotoURL,
            kind: 'nick',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      return profileData;
    } catch (error) {
      if (error instanceof AccountSuspendedError) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, userDocPath);
    }
  })();

  syncInFlightByUid.set(user.uid, task);
  try {
    return await task;
  } finally {
    syncInFlightByUid.delete(user.uid);
  }
}

/**
 * Salva as informações de onboarding (termos, nome, idade, apelido, objetivo, descoberta, pronto SIM!!!)
 */
export async function completeUserOnboarding(
  user: User,
  onboarding: {
    fullName: string;
    age: number;
    nickname: string;
    appGoal: string;
    discoverySource: string;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
  },
): Promise<UserProfileData> {
  // Aguarda sincronização em andamento para evitar colisão de create/update
  const pendingSync = syncInFlightByUid.get(user.uid);
  if (pendingSync) {
    await pendingSync.catch(() => {});
  }

  const userDocRef = doc(db, 'users', user.uid);
  const nowIso = new Date().toISOString();
  const safeFullName = clampString(onboarding.fullName, 100);
  const safeNickname = clampString(onboarding.nickname, 60);
  const safeAppGoal = clampString(onboarding.appGoal, 300);
  const safeDiscovery = clampString(onboarding.discoverySource, 100, 'Outro');
  const safeAge = Math.min(120, Math.max(5, Math.trunc(Number(onboarding.age) || 0)));

  const onboardingFields = {
    fullName: safeFullName,
    age: safeAge,
    nickname: safeNickname,
    appGoal: safeAppGoal,
    discoverySource: safeDiscovery,
    acceptedTerms: true,
    acceptedPrivacy: true,
    termsAcceptedAt: nowIso,
    readyToUse: 'SIM!!!',
    onboardingCompleted: true,
  };

  try {
    const existingSnap = await getDoc(userDocRef);
    let savedProfile: UserProfileData;

    if (!existingSnap.exists()) {
      const safeDisplayName = clampString(user.displayName || safeFullName, 100, 'Criador Mods Golfo');
      const safeEmail = clampString(user.email, 150, '');
      const safePhotoURL = clampString(user.photoURL, 500, '');
      savedProfile = {
        uid: user.uid,
        displayName: safeDisplayName,
        email: safeEmail,
        photoURL: safePhotoURL,
        ...onboardingFields,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };
      await setDoc(userDocRef, {
        ...savedProfile,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userDocRef, {
        ...onboardingFields,
        updatedAt: serverTimestamp(),
      });
      const existingData = existingSnap.data() as UserProfileData;
      savedProfile = {
        ...existingData,
        ...onboardingFields,
      };
    }

    // Atualiza diretório com o novo nickname
    if (safeNickname) {
      const nickHash = await sha256(safeNickname);
      await setDoc(doc(db, 'directory_lookups', `nick_${nickHash}`), {
        uid: user.uid,
        displayLabel: clampString(safeNickname, 100),
        photoURL: clampString(user.photoURL, 500, ''),
        kind: 'nick',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    return savedProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
  }
}

/**
 * Busca um usuário no diretório seguro pelo nome, apelido ou e-mail exato
 */
export async function findUserInDirectory(queryText: string): Promise<{ uid: string; displayName: string; photoURL: string } | null> {
  const clean = queryText.trim();
  if (!clean) return null;
  const hash = await sha256(clean);
  // Tenta as 3 chaves possíveis (email, name, nick)
  for (const kind of ['email', 'name', 'nick']) {
    const lookupRef = doc(db, 'directory_lookups', `${kind}_${hash}`);
    try {
      const snap = await getDoc(lookupRef);
      if (snap.exists()) {
        const d = snap.data();
        return {
          uid: d.uid,
          displayName: d.displayLabel,
          photoURL: d.photoURL || '',
        };
      }
    } catch {
      // continua testando
    }
  }
  return null;
}

/**
 * Envia um pedido de colaboração (dupla) para outro usuário
 */
export async function sendCollaborationInvite(params: {
  currentUser: User;
  targetUid: string;
  targetName: string;
  targetPhotoURL?: string;
  mode: 'new' | 'continue';
  projectId: string;
  projectName: string;
  targetVersion?: string;
  message?: string;
}): Promise<string> {
  const { currentUser, targetUid, targetName, targetPhotoURL, mode, projectId, projectName, targetVersion, message } = params;
  if (currentUser.uid === targetUid) {
    throw new Error('Você não pode enviar um convite de colaboração para si mesmo.');
  }

  const collabRef = doc(collection(db, 'collaborations'));
  const collabId = collabRef.id;
  const participantUids = [currentUser.uid, targetUid].sort();

  const inviteData: Omit<CollaborationInvite, 'createdAt' | 'updatedAt'> & { createdAt: unknown; updatedAt: unknown } = {
    id: collabId,
    fromUid: currentUser.uid,
    fromName: clampString(currentUser.displayName, 100, 'Criador Mods Golfo'),
    fromPhotoURL: clampString(currentUser.photoURL, 500, ''),
    toUid: targetUid,
    toName: clampString(targetName, 100, 'Parceiro Mods Golfo'),
    toPhotoURL: clampString(targetPhotoURL, 500, ''),
    participantUids,
    mode,
    projectId: sanitizeFirestoreId(projectId, 'default_project'),
    projectName: clampString(projectName, 120, 'Projeto Mods Golfo'),
    targetVersion: clampString(targetVersion, 24, '1.26.20'),
    message: clampString(message, 300, 'Vamos criar este mod juntos no Mods Golfo!'),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(collabRef, inviteData);
    return collabId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `collaborations/${collabId}`);
  }
}

/**
 * Responde a um convite de colaboração (aceitar ou recusar)
 */
export async function respondCollaborationInvite(collabId: string, accept: boolean): Promise<void> {
  const collabRef = doc(db, 'collaborations', collabId);
  try {
    await updateDoc(collabRef, {
      status: accept ? 'accepted' : 'rejected',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `collaborations/${collabId}`);
  }
}

/**
 * Envia mensagem de chat na colaboração
 */
export async function sendCollaborationMessage(collabId: string, participantUids: string[], text: string, currentUser: User): Promise<void> {
  const cleanText = text.trim().slice(0, 1000);
  if (!cleanText) return;
  const newMsgRef = doc(collection(db, 'collaborations', collabId, 'messages'));
  try {
    await setDoc(newMsgRef, {
      id: newMsgRef.id,
      collabId,
      senderUid: currentUser.uid,
      senderName: clampString(currentUser.displayName, 100, 'Criador Mods Golfo'),
      senderPhotoURL: clampString(currentUser.photoURL, 500, ''),
      participantUids,
      text: cleanText,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `collaborations/${collabId}/messages/${newMsgRef.id}`);
  }
}

// =====================================================================
// Área Golfo: Suspensão de 1 Hora, Monitoramento de Usuários & Reformas
// =====================================================================

const LOCAL_SUSPENSION_STORAGE_KEY = 'mods_golfo_suspension_v1';

export function isDeveloperAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === 'dacielchernhakjesus@gmail.com';
}

export function extractTimestampMillis(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      return obj.toMillis();
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds ?? 0) / 1e6);
    }
  }
  return null;
}

export function checkSuspensionInProfile(
  profile: Partial<UserProfileData> | null | undefined,
  nowMs = Date.now(),
): SuspensionInfo | null {
  if (!profile) return null;
  if (profile.permanentBan === true) {
    return {
      untilMs: null,
      permanent: true,
      scope: 'account',
      reason: clampString(
        profile.suspensionReason,
        300,
        'Sua conta foi desativada pelo administrador na Área Golfo.',
      ),
      uid: profile.uid,
      email: profile.email,
      deviceLabel: profile.lastDeviceLabel,
      networkLabel: profile.lastNetworkLabel,
    };
  }
  const untilMs = extractTimestampMillis(profile.suspendedUntil);
  if (!untilMs || untilMs <= nowMs) return null;
  return {
    untilMs,
    permanent: false,
    scope: 'account',
    reason: clampString(
      profile.suspensionReason,
      300,
      'Tentativa não autorizada com código incorreto na Área Golfo.',
    ),
    uid: profile.uid,
    email: profile.email,
    deviceLabel: profile.lastDeviceLabel,
    networkLabel: profile.lastNetworkLabel,
  };
}

export function saveLocalSuspensionCache(info: SuspensionInfo): void {
  try {
    const raw = window.localStorage.getItem(LOCAL_SUSPENSION_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, SuspensionInfo>) : {};
    if (info.scope === 'device' || info.scope === 'network') {
      map['device:current'] = info;
    }
    if (info.uid) map[`uid:${info.uid}`] = info;
    if (info.email) map[`email:${info.email.trim().toLowerCase()}`] = info;
    window.localStorage.setItem(LOCAL_SUSPENSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function readLocalSuspensionCache(
  params: { uid?: string; email?: string | null },
  nowMs = Date.now(),
): SuspensionInfo | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_SUSPENSION_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, SuspensionInfo>;
    const deviceBan = map['device:current'];
    const byUid = params.uid ? map[`uid:${params.uid}`] : undefined;
    const byEmail = params.email ? map[`email:${params.email.trim().toLowerCase()}`] : undefined;
    const match = deviceBan || byUid || byEmail;
    if (!match) return null;
    if (!match.permanent && typeof match.untilMs === 'number' && match.untilMs <= nowMs) {
      clearLocalSuspensionCache({
        uid: params.uid,
        email: params.email,
        includeDevice: Boolean(deviceBan && deviceBan === match),
      });
      return null;
    }
    return match;
  } catch {
    return null;
  }
}

export function clearLocalSuspensionCache(params: {
  uid?: string;
  email?: string | null;
  includeDevice?: boolean;
}): void {
  try {
    const raw = window.localStorage.getItem(LOCAL_SUSPENSION_STORAGE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, SuspensionInfo>;
    if (params.includeDevice) delete map['device:current'];
    if (params.uid) delete map[`uid:${params.uid}`];
    if (params.email) delete map[`email:${params.email.trim().toLowerCase()}`];
    window.localStorage.setItem(LOCAL_SUSPENSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export async function suspendUserForOneHour(
  user: User,
  reason: string,
  serverNowMs?: number,
): Promise<SuspensionInfo> {
  const baseNow = typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) ? serverNowMs : Date.now();
  const untilMs = baseNow + 60 * 60 * 1000;
  const safeReason = clampString(
    reason,
    300,
    'Tentativa não autorizada com código incorreto na Área Golfo.',
  );
  const info: SuspensionInfo = {
    untilMs,
    permanent: false,
    scope: 'account',
    reason: safeReason,
    uid: user.uid,
    email: user.email ?? undefined,
  };
  saveLocalSuspensionCache(info);

  const userDocRef = doc(db, 'users', user.uid);
  try {
    await updateDoc(userDocRef, {
      suspendedUntil: Timestamp.fromMillis(untilMs),
      suspensionReason: safeReason,
      suspendedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(
      '[Mods Golfo] Falha ao gravar suspensão no Firestore (cache local e servidor ativos):',
      err instanceof Error ? err.message : String(err),
    );
  }
  return info;
}

export async function updateUserActivity(uid: string, section: string): Promise<void> {
  if (!uid) return;
  try {
    const runtimeCtx = await collectRuntimeDeviceAndNetworkContext();
    await updateDoc(doc(db, 'users', uid), {
      lastActivityAt: serverTimestamp(),
      currentSection: clampString(section, 40, 'dashboard'),
      ...(runtimeCtx.device?.deviceId
        ? { lastDeviceId: clampString(runtimeCtx.device.deviceId, 128) }
        : {}),
      ...(runtimeCtx.device?.deviceFingerprint
        ? { lastDeviceFingerprint: clampString(runtimeCtx.device.deviceFingerprint, 128) }
        : {}),
      ...(runtimeCtx.device?.deviceLabel
        ? { lastDeviceLabel: clampString(runtimeCtx.device.deviceLabel, 120) }
        : {}),
      ...(runtimeCtx.networkId ? { lastNetworkId: clampString(runtimeCtx.networkId, 128) } : {}),
      ...(runtimeCtx.networkLabel
        ? { lastNetworkLabel: clampString(runtimeCtx.networkLabel, 80) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // non-critical telemetry
  }
}

export function subscribeToAllUsersForAdmin(
  onData: (users: UserProfileData[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const usersQuery = query(collection(db, 'users'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    usersQuery,
    (snapshot) => {
      const list: UserProfileData[] = [];
      snapshot.forEach((docSnap) => {
        list.push(docSnap.data() as UserProfileData);
      });
      onData(list);
    },
    (error) => {
      const wrapped = error instanceof Error ? error : new Error(String(error));
      console.warn('[Área Golfo] Erro ao listar usuários:', wrapped.message);
      onError?.(wrapped);
    },
  );
}

async function buildBanDocIdMap(params: {
  uid?: string;
  email?: string | null;
  deviceId?: string;
  deviceFingerprint?: string;
  networkId?: string;
}): Promise<Array<{ docId: string; scope: BanScope }>> {
  const keys: Array<{ docId: string; scope: BanScope }> = [];
  if (params.deviceId?.trim()) {
    keys.push({ docId: `dev_${await sha256(params.deviceId.trim())}`, scope: 'device' });
  }
  if (params.deviceFingerprint?.trim()) {
    keys.push({ docId: `fp_${await sha256(params.deviceFingerprint.trim())}`, scope: 'device' });
  }
  if (params.networkId?.trim()) {
    keys.push({ docId: `net_${await sha256(params.networkId.trim())}`, scope: 'network' });
  }
  if (params.uid?.trim()) {
    keys.push({ docId: `acct_${await sha256(params.uid.trim())}`, scope: 'account' });
  }
  if (params.email?.trim()) {
    keys.push({ docId: `email_${await sha256(params.email.trim())}`, scope: 'account' });
  }
  return keys;
}

function accessBanDocToSuspensionInfo(
  data: Partial<AccessBanDoc> | null | undefined,
  context: { uid?: string; email?: string | null },
  nowMs = Date.now(),
): SuspensionInfo | null {
  if (!data || !data.scope) return null;
  const permanent = Boolean(data.permanent);
  const untilMs = permanent ? null : extractTimestampMillis(data.expiresAt);
  if (!permanent && (!untilMs || untilMs <= nowMs)) {
    return null;
  }
  return {
    untilMs,
    permanent,
    scope: data.scope,
    reason: clampString(
      data.reason,
      300,
      'Acesso bloqueado pelo desenvolvedor na Área Golfo.',
    ),
    uid: context.uid || data.targetUid,
    email: context.email ?? undefined,
    deviceLabel: data.deviceLabel,
    networkLabel: data.networkLabel,
  };
}

export async function checkFirestoreAccessBansForContext(params: {
  uid?: string;
  email?: string | null;
  deviceId?: string;
  deviceFingerprint?: string;
  networkId?: string;
}): Promise<SuspensionInfo | null> {
  if (!auth.currentUser) return null;
  const candidateDocs = await buildBanDocIdMap(params);
  const nowMs = Date.now();
  for (const item of candidateDocs) {
    try {
      const snap = await getDoc(doc(db, 'access_bans', item.docId));
      if (!snap.exists()) continue;
      const info = accessBanDocToSuspensionInfo(
        snap.data() as AccessBanDoc,
        { uid: params.uid, email: params.email },
        nowMs,
      );
      if (info) return info;
    } catch {
      // ignora caso ainda não verificado ou sem doc
    }
  }
  return null;
}

export function subscribeToContextAccessBans(
  params: {
    uid?: string;
    email?: string | null;
    deviceId?: string;
    deviceFingerprint?: string;
    networkId?: string;
  },
  onBanned: (info: SuspensionInfo) => void,
): () => void {
  if (!auth.currentUser) return () => {};
  let disposed = false;
  const unsubs: Array<() => void> = [];

  void buildBanDocIdMap(params).then((items) => {
    if (disposed) return;
    for (const item of items) {
      const banRef = doc(db, 'access_bans', item.docId);
      const unsub = onSnapshot(
        banRef,
        (snap) => {
          if (disposed || !snap.exists()) return;
          const info = accessBanDocToSuspensionInfo(
            snap.data() as AccessBanDoc,
            { uid: params.uid, email: params.email },
          );
          if (info) {
            onBanned(info);
          }
        },
        () => {
          // listener silencioso para chaves individuais
        },
      );
      unsubs.push(unsub);
    }
  });

  return () => {
    disposed = true;
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
  };
}

export function subscribeToAllAccessBansForAdmin(
  onData: (bans: AccessBanDoc[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const q = query(collection(db, 'access_bans'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: AccessBanDoc[] = [];
      snapshot.forEach((docSnap) => {
        list.push(docSnap.data() as AccessBanDoc);
      });
      onData(list);
    },
    (error) => {
      const wrapped = error instanceof Error ? error : new Error(String(error));
      console.warn('[Área Golfo] Erro ao listar bloqueios:', wrapped.message);
      onError?.(wrapped);
    },
  );
}

export async function adminApplyAccessBan(
  adminUser: User,
  params: {
    scope: BanScope;
    permanent: boolean;
    durationMs?: number;
    reason: string;
    uid?: string;
    email?: string;
    networkId?: string;
    networkLabel?: string;
    deviceId?: string;
    deviceFingerprint?: string;
    deviceLabel?: string;
  },
): Promise<string[]> {
  const safeUid = params.uid ? sanitizeFirestoreId(params.uid, '') : '';
  const adminUid = sanitizeFirestoreId(adminUser.uid, adminUser.uid);
  const safeReason = clampString(
    params.reason,
    300,
    params.scope === 'device'
      ? 'Este dispositivo foi bloqueado pelo desenvolvedor na Área Golfo.'
      : params.scope === 'network'
        ? 'O ID de rede deste dispositivo foi bloqueado pelo desenvolvedor na Área Golfo.'
        : 'Sua conta foi desativada pelo desenvolvedor na Área Golfo.',
  );
  const durationMs =
    typeof params.durationMs === 'number' && params.durationMs > 0
      ? params.durationMs
      : 60 * 60 * 1000;
  const expiresAtTs = params.permanent ? undefined : Timestamp.fromMillis(Date.now() + durationMs);

  const docTargets: string[] = [];
  if (params.scope === 'account') {
    if (safeUid) docTargets.push(`acct_${await sha256(safeUid)}`);
    if (params.email?.trim()) docTargets.push(`email_${await sha256(params.email.trim())}`);
  } else if (params.scope === 'network') {
    if (params.networkId?.trim()) docTargets.push(`net_${await sha256(params.networkId.trim())}`);
  } else if (params.scope === 'device') {
    if (params.deviceId?.trim()) docTargets.push(`dev_${await sha256(params.deviceId.trim())}`);
    if (params.deviceFingerprint?.trim()) {
      docTargets.push(`fp_${await sha256(params.deviceFingerprint.trim())}`);
    }
  }

  for (const banId of docTargets) {
    const payload: Record<string, unknown> = {
      id: banId,
      scope: params.scope,
      permanent: Boolean(params.permanent),
      reason: safeReason,
      ...(expiresAtTs ? { expiresAt: expiresAtTs } : {}),
      ...(safeUid ? { targetUid: safeUid } : {}),
      ...(params.deviceLabel?.trim()
        ? { deviceLabel: clampString(params.deviceLabel, 120) }
        : {}),
      ...(params.networkLabel?.trim()
        ? { networkLabel: clampString(params.networkLabel, 80) }
        : {}),
      createdByUid: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'access_bans', banId), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `access_bans/${banId}`);
    }
  }

  if (params.scope === 'account' && safeUid) {
    try {
      if (params.permanent) {
        await updateDoc(doc(db, 'users', safeUid), {
          permanentBan: true,
          suspendedUntil: deleteField(),
          suspensionReason: safeReason,
          suspendedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'users', safeUid), {
          permanentBan: false,
          suspendedUntil: expiresAtTs,
          suspensionReason: safeReason,
          suspendedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}`);
    }
  }

  return docTargets;
}

export async function adminLiftAccessBan(params: {
  banDocId?: string;
  scope?: BanScope | 'all';
  uid?: string;
  email?: string | null;
  networkId?: string;
  deviceId?: string;
  deviceFingerprint?: string;
  clearUserDoc?: boolean;
}): Promise<void> {
  const scopeFilter = params.scope && params.scope !== 'all' ? params.scope : null;
  const docIdsToDelete = new Set<string>();
  if (params.banDocId?.trim()) {
    docIdsToDelete.add(params.banDocId.trim());
  }

  if ((!scopeFilter || scopeFilter === 'account') && params.uid?.trim()) {
    docIdsToDelete.add(`acct_${await sha256(params.uid.trim())}`);
  }
  if ((!scopeFilter || scopeFilter === 'account') && params.email?.trim()) {
    docIdsToDelete.add(`email_${await sha256(params.email.trim())}`);
  }
  if ((!scopeFilter || scopeFilter === 'network') && params.networkId?.trim()) {
    docIdsToDelete.add(`net_${await sha256(params.networkId.trim())}`);
  }
  if ((!scopeFilter || scopeFilter === 'device') && params.deviceId?.trim()) {
    docIdsToDelete.add(`dev_${await sha256(params.deviceId.trim())}`);
  }
  if ((!scopeFilter || scopeFilter === 'device') && params.deviceFingerprint?.trim()) {
    docIdsToDelete.add(`fp_${await sha256(params.deviceFingerprint.trim())}`);
  }

  for (const banId of docIdsToDelete) {
    try {
      await deleteDoc(doc(db, 'access_bans', banId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `access_bans/${banId}`);
    }
  }

  const shouldClearUserDoc =
    params.clearUserDoc !== false &&
    Boolean(params.uid?.trim()) &&
    (!scopeFilter || scopeFilter === 'account');

  if (shouldClearUserDoc && params.uid) {
    await adminUnsuspendUser(params.uid);
  }
}

export async function adminSuspendUser(
  uid: string,
  reason: string,
  options?: { permanent?: boolean; adminUser?: User; email?: string },
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, '');
  if (!safeUid) throw new Error('UID inválido.');
  const permanent = Boolean(options?.permanent);
  const untilMs = Date.now() + 60 * 60 * 1000;
  const safeReason = clampString(reason, 300, 'Conta desativada pelo administrador na Área Golfo.');
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      permanentBan: permanent,
      suspendedUntil: permanent ? deleteField() : Timestamp.fromMillis(untilMs),
      suspensionReason: safeReason,
      suspendedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}`);
  }

  if (options?.adminUser) {
    await adminApplyAccessBan(options.adminUser, {
      scope: 'account',
      permanent,
      reason: safeReason,
      uid: safeUid,
      email: options.email,
    });
  }
}

export async function adminUnsuspendUser(uid: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid, '');
  if (!safeUid) throw new Error('UID inválido.');
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      suspendedUntil: deleteField(),
      suspensionReason: deleteField(),
      suspendedAt: deleteField(),
      permanentBan: deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}`);
  }
}

export function subscribeToReformaState(
  onData: (state: ReformaState | null) => void,
  onError?: (err: Error) => void,
): () => void {
  const reformaRef = doc(db, 'system_state', 'reforma');
  return onSnapshot(
    reformaRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as ReformaState);
    },
    (error) => {
      const wrapped = error instanceof Error ? error : new Error(String(error));
      console.warn('[Mods Golfo Reforma] Listener:', wrapped.message);
      onError?.(wrapped);
    },
  );
}

export async function activateFirestoreReforma(
  user: User,
  params: {
    title: string;
    reason: string;
    plannedChangesSummary: string;
    estimatedEndAt?: string;
    scheduledReformaId?: string;
  },
): Promise<void> {
  const reformaRef = doc(db, 'system_state', 'reforma');
  const title = clampString(params.title, 120, 'Reforma da Plataforma');
  const reason = clampString(
    params.reason,
    500,
    'Estamos aplicando melhorias e atualizações importantes no Mods Golfo.',
  );
  const plannedChangesSummary = clampString(params.plannedChangesSummary, 2000, '');
  const estimatedEndAt = clampString(params.estimatedEndAt, 40, '');
  const scheduledReformaId = params.scheduledReformaId
    ? sanitizeFirestoreId(params.scheduledReformaId, '')
    : '';
  const activatedByUid = sanitizeFirestoreId(user.uid, user.uid);
  const activatedByEmail = clampString(user.email, 150, '');

  try {
    const existingSnap = await getDoc(reformaRef);
    if (!existingSnap.exists()) {
      await setDoc(reformaRef, {
        id: 'reforma',
        active: true,
        title,
        reason,
        plannedChangesSummary,
        lastReleasedChangelog: '',
        revisionNumber: 0,
        ...(scheduledReformaId ? { scheduledReformaId } : {}),
        activatedByUid,
        ...(activatedByEmail ? { activatedByEmail } : {}),
        activatedAt: serverTimestamp(),
        ...(estimatedEndAt ? { estimatedEndAt } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = existingSnap.data() as Partial<ReformaState>;
      const patch: Record<string, unknown> = {
        active: true,
        title,
        reason,
        plannedChangesSummary,
        revisionNumber: typeof prev.revisionNumber === 'number' ? prev.revisionNumber : 0,
        activatedByUid,
        activatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (activatedByEmail) patch.activatedByEmail = activatedByEmail;
      if (scheduledReformaId) patch.scheduledReformaId = scheduledReformaId;
      else if ('scheduledReformaId' in prev) patch.scheduledReformaId = deleteField();
      if (estimatedEndAt) patch.estimatedEndAt = estimatedEndAt;
      else if ('estimatedEndAt' in prev) patch.estimatedEndAt = deleteField();
      await updateDoc(reformaRef, patch);
    }

    if (scheduledReformaId) {
      await updateDoc(doc(db, 'scheduled_reformas', scheduledReformaId), {
        status: 'active',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'system_state/reforma');
  }
}

export async function deactivateFirestoreReforma(
  _user: User,
  releasedChangelog: string,
): Promise<number> {
  const reformaRef = doc(db, 'system_state', 'reforma');
  try {
    const existingSnap = await getDoc(reformaRef);
    const prev = existingSnap.exists() ? (existingSnap.data() as Partial<ReformaState>) : {};
    const nextRevision = (typeof prev.revisionNumber === 'number' ? prev.revisionNumber : 0) + 1;
    const safeChangelog = clampString(
      releasedChangelog || prev.plannedChangesSummary,
      2000,
      'Melhorias e correções implementadas durante a reforma.',
    );

    if (!existingSnap.exists()) {
      await setDoc(reformaRef, {
        id: 'reforma',
        active: false,
        title: 'Reforma Concluída',
        reason: '',
        plannedChangesSummary: '',
        lastReleasedChangelog: safeChangelog,
        revisionNumber: nextRevision,
        deactivatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(reformaRef, {
        active: false,
        lastReleasedChangelog: safeChangelog,
        revisionNumber: nextRevision,
        deactivatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (prev.scheduledReformaId) {
        await updateDoc(doc(db, 'scheduled_reformas', prev.scheduledReformaId), {
          status: 'completed',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    return nextRevision;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'system_state/reforma');
  }
}

export function subscribeToScheduledReformas(
  onData: (items: ScheduledReforma[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const q = query(collection(db, 'scheduled_reformas'), orderBy('scheduledFor', 'asc'));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: ScheduledReforma[] = [];
      snapshot.forEach((docSnap) => {
        list.push(docSnap.data() as ScheduledReforma);
      });
      onData(list);
    },
    (error) => {
      const wrapped = error instanceof Error ? error : new Error(String(error));
      console.warn('[Área Golfo] Erro ao carregar reformas programadas:', wrapped.message);
      onError?.(wrapped);
    },
  );
}

export async function createScheduledReforma(
  user: User,
  input: {
    title: string;
    reason: string;
    plannedChangesSummary: string;
    scheduledFor: string;
    estimatedDurationMinutes?: number;
  },
): Promise<string> {
  const newRef = doc(collection(db, 'scheduled_reformas'));
  const durationMin = Math.min(
    10080,
    Math.max(1, Math.trunc(Number(input.estimatedDurationMinutes) || 30)),
  );
  const payload = {
    id: newRef.id,
    title: clampString(input.title, 120, 'Reforma Programada'),
    reason: clampString(input.reason, 500, 'Atualização programada da plataforma.'),
    plannedChangesSummary: clampString(input.plannedChangesSummary, 2000, ''),
    scheduledFor: clampString(input.scheduledFor, 40, new Date().toISOString()),
    estimatedDurationMinutes: durationMin,
    status: 'scheduled' as const,
    createdByUid: sanitizeFirestoreId(user.uid, user.uid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(newRef, payload);
    return newRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `scheduled_reformas/${newRef.id}`);
  }
}

export async function updateScheduledReformaStatus(
  reformaId: string,
  status: 'scheduled' | 'active' | 'completed' | 'cancelled',
): Promise<void> {
  const safeId = sanitizeFirestoreId(reformaId, '');
  if (!safeId) throw new Error('ID de reforma inválido.');
  try {
    await updateDoc(doc(db, 'scheduled_reformas', safeId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `scheduled_reformas/${safeId}`);
  }
}

export async function deleteScheduledReforma(reformaId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(reformaId, '');
  if (!safeId) throw new Error('ID de reforma inválido.');
  try {
    await deleteDoc(doc(db, 'scheduled_reformas', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `scheduled_reformas/${safeId}`);
  }
}
