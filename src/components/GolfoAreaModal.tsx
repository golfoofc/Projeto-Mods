import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Hammer,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  Mail,
  Power,
  PowerOff,
  Search,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  activateFirestoreReforma,
  adminApplyAccessBan,
  adminLiftAccessBan,
  adminSuspendUser,
  adminUnsuspendUser,
  checkSuspensionInProfile,
  createScheduledReforma,
  deactivateFirestoreReforma,
  deleteScheduledReforma,
  extractTimestampMillis,
  isDeveloperAdminEmail,
  subscribeToAllAccessBansForAdmin,
  subscribeToAllUsersForAdmin,
  subscribeToScheduledReformas,
  suspendUserForOneHour,
  updateScheduledReformaStatus,
  type AccessBanDoc,
  type ReformaState,
  type ScheduledReforma,
  type SuspensionInfo,
  type UserProfileData,
} from '../services/firebase.ts';
import {
  activateServerReforma,
  applyServerAccessBan,
  clearServerSuspensionRemote,
  fetchGolfoStatus,
  fetchServerAccessBans,
  removeServerAccessBan,
  setupInitialGolfoCode,
  verifyAndDeactivateServerReforma,
  verifyGolfoAccessCode,
  type BanScope,
  type ServerAccessBanRecord,
  type ServerReformaStatus,
} from '../services/golfoClient.ts';
import { getDeviceIdentity } from '../utils/deviceIdentity.ts';
import { sha256 } from '../utils/hashUtils.ts';
import { DolphinIcon } from './DolphinIcon.tsx';

export interface GolfoSession {
  token: string;
  expiresAt: number;
}

interface GolfoAreaModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  golfoSession: GolfoSession | null;
  onAuthenticated: (session: GolfoSession) => void;
  onLockPanel: () => void;
  onAccountSuspended: (info: SuspensionInfo) => Promise<void>;
  reformaState: ReformaState | null;
  serverReformaState: ServerReformaStatus | null;
  onServerReformaUpdated: (next: ServerReformaStatus | null) => void;
}

function formatCountdown(targetMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function formatDateTimePt(val: unknown): string {
  const ms = extractTimestampMillis(val);
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  } catch {
    return '—';
  }
}

export const GolfoAreaModal: React.FC<GolfoAreaModalProps> = ({
  isOpen,
  onClose,
  user,
  golfoSession,
  onAuthenticated,
  onLockPanel,
  onAccountSuspended,
  reformaState,
  serverReformaState,
  onServerReformaUpdated,
}) => {
  // Gate state
  const [accessCode, setAccessCode] = useState('');
  const [showAccessCode, setShowAccessCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);
  const [golfoStatusLoading, setGolfoStatusLoading] = useState(false);
  const [golfoCodeConfigured, setGolfoCodeConfigured] = useState(true);
  const [initialSetupCode, setInitialSetupCode] = useState('');
  const [initialSetupConfirm, setInitialSetupConfirm] = useState('');
  const [settingUpCode, setSettingUpCode] = useState(false);
  const [setupSuccessMsg, setSetupSuccessMsg] = useState<string | null>(null);

  // Panel tabs & countdown
  const [activeTab, setActiveTab] = useState<'reformas' | 'users'>('reformas');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Reforma immediate controls
  const [reformaTitle, setReformaTitle] = useState('Atualização e Melhorias no Estúdio');
  const [reformaReason, setReformaReason] = useState(
    'Estamos aplicando melhorias importantes nos recursos do Mods Golfo. O acesso será liberado assim que finalizarmos.',
  );
  const [plannedChanges, setPlannedChanges] = useState('');
  const [estimatedEndAt, setEstimatedEndAt] = useState('');
  const [reformaBusy, setReformaBusy] = useState(false);
  const [reformaFeedback, setReformaFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Turn off reforma (requires re-entering code!)
  const [turnOffCode, setTurnOffCode] = useState('');
  const [showTurnOffCode, setShowTurnOffCode] = useState(false);
  const [releasedChangelog, setReleasedChangelog] = useState('');

  // Schedule reforma form
  const [schedTitle, setSchedTitle] = useState('');
  const [schedReason, setSchedReason] = useState('');
  const [schedChanges, setSchedChanges] = useState('');
  const [schedDateTime, setSchedDateTime] = useState('');
  const [schedDuration, setSchedDuration] = useState('30');
  const [schedBusy, setSchedBusy] = useState(false);
  const [scheduledReformas, setScheduledReformas] = useState<ScheduledReforma[]>([]);

  // Users & forms monitoring
  const [usersList, setUsersList] = useState<UserProfileData[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [actionBusyUid, setActionBusyUid] = useState<string | null>(null);
  const [manualSuspendReasonByUid, setManualSuspendReasonByUid] = useState<Record<string, string>>(
    {},
  );
  const [banDurationModeByUid, setBanDurationModeByUid] = useState<
    Record<string, '1h' | 'permanent'>
  >({});
  const [serverBans, setServerBans] = useState<ServerAccessBanRecord[]>([]);
  const [firestoreBans, setFirestoreBans] = useState<AccessBanDoc[]>([]);
  const [userActionFeedback, setUserActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const isUnlocked = Boolean(golfoSession && golfoSession.expiresAt > nowMs);
  const isEffectiveReformaActive = Boolean(reformaState?.active || serverReformaState?.active);
  const effectiveActiveTitle = reformaState?.active
    ? reformaState.title
    : serverReformaState?.title || '';
  const effectiveActiveReason = reformaState?.active
    ? reformaState.reason
    : serverReformaState?.reason || '';
  const effectiveActiveChanges = reformaState?.active
    ? reformaState.plannedChangesSummary
    : serverReformaState?.plannedChangesSummary || '';

  const isAdminGoogleEmail = isDeveloperAdminEmail(user.email);

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || isUnlocked) return;
    let active = true;
    setGolfoStatusLoading(true);
    setGateError(null);
    setSetupSuccessMsg(null);
    void fetchGolfoStatus()
      .then((status) => {
        if (!active) return;
        setGolfoCodeConfigured(status.codeConfigured);
      })
      .finally(() => {
        if (active) setGolfoStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, isUnlocked]);

  // Preenche resumo de mudanças ao detectar reforma ativa
  useEffect(() => {
    if (isEffectiveReformaActive && !releasedChangelog.trim() && effectiveActiveChanges.trim()) {
      setReleasedChangelog(effectiveActiveChanges);
    }
  }, [effectiveActiveChanges, isEffectiveReformaActive, releasedChangelog]);

  // Listeners de usuários, bloqueios e reformas programadas somente enquanto o painel estiver desbloqueado
  useEffect(() => {
    if (!isOpen || !isUnlocked || !golfoSession) return;

    let active = true;
    const loadServerBans = async () => {
      const list = await fetchServerAccessBans(golfoSession.token);
      if (active) setServerBans(list);
    };
    void loadServerBans();
    const serverBanTimer = window.setInterval(() => {
      void loadServerBans();
    }, 10000);

    if (!isAdminGoogleEmail) {
      setUsersError(
        `A listagem completa do Firestore requer estar autenticado com a conta Google do desenvolvedor (atualmente conectado como ${user.email || 'conta secundária'}). Controles do servidor permanecem ativos.`,
      );
      setUsersLoading(false);
      return () => {
        active = false;
        window.clearInterval(serverBanTimer);
      };
    }

    setUsersLoading(true);
    setUsersError(null);

    const unsubUsers = subscribeToAllUsersForAdmin(
      (list) => {
        setUsersList(list);
        setUsersLoading(false);
      },
      (err) => {
        setUsersError(`Erro ao carregar usuários: ${err.message}`);
        setUsersLoading(false);
      },
    );

    const unsubBans = subscribeToAllAccessBansForAdmin(
      (list) => {
        setFirestoreBans(list);
      },
      (err) => {
        console.warn('[Área Golfo] Lista access_bans:', err.message);
      },
    );

    const unsubSched = subscribeToScheduledReformas(
      (items) => {
        setScheduledReformas(items);
      },
      (err) => {
        console.warn('[Área Golfo] Agendamentos:', err.message);
      },
    );

    return () => {
      active = false;
      window.clearInterval(serverBanTimer);
      unsubUsers();
      unsubBans();
      unsubSched();
    };
  }, [golfoSession, isAdminGoogleEmail, isOpen, isUnlocked, user.email]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return usersList;
    return usersList.filter((u) => {
      return (
        (u.fullName || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.nickname || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.uid || '').toLowerCase().includes(q) ||
        (u.lastNetworkLabel || '').toLowerCase().includes(q) ||
        (u.lastDeviceLabel || '').toLowerCase().includes(q)
      );
    });
  }, [userSearch, usersList]);

  const activeFirestoreBanIds = useMemo(() => {
    const set = new Set<string>();
    for (const b of firestoreBans) {
      const expMs = extractTimestampMillis(b.expiresAt);
      if (b.permanent || (expMs && expMs > nowMs)) {
        set.add(b.id);
      }
    }
    return set;
  }, [firestoreBans, nowMs]);

  const [userBanHashMatches, setUserBanHashMatches] = useState<
    Record<string, { account: boolean; network: boolean; device: boolean }>
  >({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, { account: boolean; network: boolean; device: boolean }> = {};
      for (const u of usersList) {
        const acctId = u.uid ? `acct_${await sha256(u.uid)}` : '';
        const emailId = u.email ? `email_${await sha256(u.email)}` : '';
        const netId = u.lastNetworkId ? `net_${await sha256(u.lastNetworkId)}` : '';
        const devId = u.lastDeviceId ? `dev_${await sha256(u.lastDeviceId)}` : '';
        const fpId = u.lastDeviceFingerprint ? `fp_${await sha256(u.lastDeviceFingerprint)}` : '';

        const hasServerAcct = serverBans.some(
          (b) =>
            b.scope === 'account' &&
            ((u.uid && b.uid === u.uid) ||
              (u.email && b.email?.toLowerCase() === u.email.toLowerCase())),
        );
        const hasServerNet = Boolean(
          u.lastNetworkId && serverBans.some((b) => b.scope === 'network' && b.networkId === u.lastNetworkId),
        );
        const hasServerDev = serverBans.some(
          (b) =>
            b.scope === 'device' &&
            ((u.lastDeviceId && b.deviceId === u.lastDeviceId) ||
              (u.lastDeviceFingerprint && b.deviceFingerprint === u.lastDeviceFingerprint)),
        );

        next[u.uid] = {
          account:
            Boolean(checkSuspensionInProfile(u, nowMs)) ||
            hasServerAcct ||
            (acctId ? activeFirestoreBanIds.has(acctId) : false) ||
            (emailId ? activeFirestoreBanIds.has(emailId) : false),
          network: hasServerNet || (netId ? activeFirestoreBanIds.has(netId) : false),
          device:
            hasServerDev ||
            (devId ? activeFirestoreBanIds.has(devId) : false) ||
            (fpId ? activeFirestoreBanIds.has(fpId) : false),
        };
      }
      if (!cancelled) {
        setUserBanHashMatches(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFirestoreBanIds, nowMs, serverBans, usersList]);

  const visibleServerBans = useMemo(() => {
    const seen = new Set<string>();
    const result: ServerAccessBanRecord[] = [];
    for (const ban of serverBans) {
      const groupKey =
        ban.scope === 'device'
          ? `device:${ban.deviceId || ban.deviceFingerprint || ban.id}`
          : ban.scope === 'network'
            ? `network:${ban.networkId || ban.id}`
            : `account:${ban.uid || ban.email || ban.id}`;
      if (seen.has(groupKey)) continue;
      seen.add(groupKey);
      result.push(ban);
    }
    return result;
  }, [serverBans]);

  const userStats = useMemo(() => {
    let onlineNow = 0;
    let onboarded = 0;
    let suspended = 0;
    for (const u of usersList) {
      const actMs = extractTimestampMillis(u.lastActivityAt);
      if (actMs && nowMs - actMs <= 2 * 60 * 1000) onlineNow++;
      if (u.onboardingCompleted) onboarded++;
      const status = userBanHashMatches[u.uid];
      if (checkSuspensionInProfile(u, nowMs) || status?.account || status?.network || status?.device) {
        suspended++;
      }
    }
    return {
      total: usersList.length,
      onlineNow,
      onboarded,
      suspended,
    };
  }, [nowMs, userBanHashMatches, usersList]);

  if (!isOpen) return null;

  const handleSetupInitialCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = initialSetupCode.trim();
    if (clean.length < 8) {
      setGateError('O código inicial deve ter pelo menos 8 caracteres.');
      return;
    }
    if (clean !== initialSetupConfirm.trim()) {
      setGateError('Os dois campos do código não coincidem.');
      return;
    }
    setSettingUpCode(true);
    setGateError(null);
    setSetupSuccessMsg(null);
    try {
      const res = await setupInitialGolfoCode(clean);
      if (!res.success) {
        setGateError(res.error || 'Falha ao definir o código inicial da Área Golfo.');
        return;
      }
      setGolfoCodeConfigured(true);
      setInitialSetupCode('');
      setInitialSetupConfirm('');
      setSetupSuccessMsg('Código configurado com segurança! Digite-o abaixo para desbloquear o painel.');
    } catch (err) {
      setGateError(
        err instanceof Error ? err.message : 'Erro ao configurar código com o servidor.',
      );
    } finally {
      setSettingUpCode(false);
    }
  };

  const handleVerifyAccessCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = accessCode.trim();
    if (!clean) {
      setGateError('Digite o código da Área Golfo.');
      return;
    }

    setVerifyingCode(true);
    setGateError(null);
    setSetupSuccessMsg(null);
    try {
      const identity = await getDeviceIdentity().catch(() => null);
      const result = await verifyGolfoAccessCode({
        code: clean,
        uid: user.uid,
        email: user.email,
        deviceId: identity?.deviceId,
        deviceFingerprint: identity?.deviceFingerprint,
      });

      if (!result.authorized) {
        setAccessCode('');
        if (result.code === 'GOLFO_CODE_NOT_CONFIGURED') {
          setGolfoCodeConfigured(false);
          setGateError(result.error);
          return;
        }
        if (!result.triggerSuspension) {
          setGateError(result.error);
          return;
        }
        const suspInfo = await suspendUserForOneHour(
          user,
          result.reason,
          result.serverNowMs,
        );
        onClose();
        await onAccountSuspended(suspInfo);
        return;
      }

      setAccessCode('');
      onAuthenticated({
        token: result.token,
        expiresAt: result.expiresAt,
      });
    } catch (err) {
      setGateError(
        err instanceof Error ? err.message : 'Erro ao validar código com o servidor.',
      );
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleActivateReformaNow = async (override?: {
    title: string;
    reason: string;
    plannedChangesSummary: string;
    estimatedEndAt?: string;
    scheduledReformaId?: string;
  }) => {
    if (!golfoSession) return;
    const payload = override ?? {
      title: reformaTitle.trim() || 'Reforma da Plataforma',
      reason:
        reformaReason.trim() ||
        'A plataforma está passando por manutenção e melhorias programadas.',
      plannedChangesSummary: plannedChanges.trim(),
      estimatedEndAt: estimatedEndAt.trim() || undefined,
    };

    setReformaBusy(true);
    setReformaFeedback(null);
    try {
      const serverRes = await activateServerReforma(golfoSession.token, payload);
      if (!serverRes.success) {
        throw new Error(serverRes.error || 'Sessão expirada.');
      }

      onServerReformaUpdated({
        active: true,
        title: payload.title,
        reason: payload.reason,
        plannedChangesSummary: payload.plannedChangesSummary,
        lastReleasedChangelog: serverReformaState?.lastReleasedChangelog || '',
        revisionNumber: serverReformaState?.revisionNumber ?? 0,
        activatedAtMs: Date.now(),
        deactivatedAtMs: null,
        estimatedEndAt: payload.estimatedEndAt || '',
        updatedAtMs: Date.now(),
      });

      if (isAdminGoogleEmail) {
        await activateFirestoreReforma(user, payload);
      }

      setReleasedChangelog(payload.plannedChangesSummary);
      setReformaFeedback({
        type: 'success',
        message:
          'Reforma acionada! Todos os usuários regulares da plataforma foram bloqueados imediatamente.',
      });
    } catch (err) {
      setReformaFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao acionar reforma.',
      });
    } finally {
      setReformaBusy(false);
    }
  };

  const handleTurnOffReformaWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!golfoSession) return;
    if (!turnOffCode.trim()) {
      setReformaFeedback({
        type: 'error',
        message: 'Digite o código da Área Golfo novamente para desligar a reforma.',
      });
      return;
    }

    setReformaBusy(true);
    setReformaFeedback(null);
    try {
      const changelogText =
        releasedChangelog.trim() ||
        effectiveActiveChanges.trim() ||
        'Melhorias e atualizações implementadas com sucesso.';

      const verifyRes = await verifyAndDeactivateServerReforma(golfoSession.token, {
        code: turnOffCode.trim(),
        releasedChangelog: changelogText,
      });

      if (!verifyRes.allowed) {
        setReformaFeedback({
          type: 'error',
          message:
            verifyRes.error ||
            'Código incorreto. A reforma permanece ativa até que o código correto seja digitado.',
        });
        return;
      }

      if (verifyRes.reforma) {
        onServerReformaUpdated(verifyRes.reforma);
      }

      if (isAdminGoogleEmail) {
        await deactivateFirestoreReforma(user, changelogText);
      }

      setTurnOffCode('');
      setPlannedChanges('');
      setReformaFeedback({
        type: 'success',
        message:
          'Reforma desligada! As mudanças foram publicadas e todos os usuários voltaram a ter acesso.',
      });
    } catch (err) {
      setReformaFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao desligar reforma.',
      });
    } finally {
      setReformaBusy(false);
    }
  };

  const handleScheduleReforma = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedTitle.trim() || !schedReason.trim() || !schedDateTime) {
      setReformaFeedback({
        type: 'error',
        message: 'Preencha título, motivo e data/hora da reforma programada.',
      });
      return;
    }
    if (!isAdminGoogleEmail) {
      setReformaFeedback({
        type: 'error',
        message: 'O agendamento persistente requer autenticação com a conta principal do desenvolvedor.',
      });
      return;
    }
    setSchedBusy(true);
    setReformaFeedback(null);
    try {
      await createScheduledReforma(user, {
        title: schedTitle.trim(),
        reason: schedReason.trim(),
        plannedChangesSummary: schedChanges.trim(),
        scheduledFor: schedDateTime,
        estimatedDurationMinutes: Number(schedDuration) || 30,
      });
      setSchedTitle('');
      setSchedReason('');
      setSchedChanges('');
      setSchedDateTime('');
      setReformaFeedback({
        type: 'success',
        message: 'Reforma programada registrada com sucesso!',
      });
    } catch (err) {
      setReformaFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Falha ao programar reforma.',
      });
    } finally {
      setSchedBusy(false);
    }
  };

  const refreshServerBansList = async () => {
    if (!golfoSession) return;
    const latest = await fetchServerAccessBans(golfoSession.token);
    setServerBans(latest);
  };

  const handleApplyScopedBan = async (target: UserProfileData, scope: BanScope) => {
    if (!golfoSession) return;
    const mode = banDurationModeByUid[target.uid] ?? 'permanent';
    const permanent = mode === 'permanent';
    const defaultReason =
      scope === 'device'
        ? 'Dispositivo bloqueado pelo administrador na Área Golfo.'
        : scope === 'network'
          ? 'ID de rede desativado pelo administrador na Área Golfo.'
          : permanent
            ? 'Conta desativada pelo administrador até liberação manual.'
            : 'Conta temporariamente desativada por 1 hora pelo administrador na Área Golfo.';
    const customReason = manualSuspendReasonByUid[target.uid]?.trim() || defaultReason;

    setActionBusyUid(target.uid);
    setUserActionFeedback(null);
    try {
      const serverRes = await applyServerAccessBan(golfoSession.token, {
        scope,
        permanent,
        reason: customReason,
        uid: target.uid,
        email: target.email,
        networkId: target.lastNetworkId,
        networkLabel: target.lastNetworkLabel,
        deviceId: target.lastDeviceId,
        deviceFingerprint: target.lastDeviceFingerprint,
        deviceLabel: target.lastDeviceLabel,
        targetName: target.fullName || target.displayName || target.nickname,
      });
      if (!serverRes.success) {
        throw new Error(serverRes.error || 'Falha ao aplicar bloqueio no servidor.');
      }

      if (isAdminGoogleEmail) {
        if (scope === 'account') {
          await adminSuspendUser(target.uid, customReason, {
            permanent,
            adminUser: user,
            email: target.email,
          });
        } else {
          await adminApplyAccessBan(user, {
            scope,
            permanent,
            reason: customReason,
            uid: target.uid,
            email: target.email,
            networkId: target.lastNetworkId,
            networkLabel: target.lastNetworkLabel,
            deviceId: target.lastDeviceId,
            deviceFingerprint: target.lastDeviceFingerprint,
            deviceLabel: target.lastDeviceLabel,
          });
        }
      }

      await refreshServerBansList();
      const scopeLabel =
        scope === 'device'
          ? 'Dispositivo bloqueado'
          : scope === 'network'
            ? 'ID de rede bloqueado'
            : 'Conta desativada';
      setUserActionFeedback({
        type: 'success',
        message: `${scopeLabel} (${permanent ? 'até você retirar' : '1 hora'}) para ${target.email || target.displayName}.`,
      });
    } catch (err) {
      setUserActionFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao aplicar bloqueio.',
      });
    } finally {
      setActionBusyUid(null);
    }
  };

  const handleLiftUserBan = async (target: UserProfileData, scope: BanScope | 'all') => {
    if (!golfoSession) return;
    setActionBusyUid(target.uid);
    setUserActionFeedback(null);
    try {
      await removeServerAccessBan(golfoSession.token, {
        scope,
        uid: target.uid,
        email: target.email,
        networkId: target.lastNetworkId,
        deviceId: target.lastDeviceId,
        deviceFingerprint: target.lastDeviceFingerprint,
      });
      if (scope === 'account' || scope === 'all') {
        await clearServerSuspensionRemote(golfoSession.token, {
          uid: target.uid,
          email: target.email,
          networkId: target.lastNetworkId,
          deviceId: target.lastDeviceId,
          deviceFingerprint: target.lastDeviceFingerprint,
          includeDeviceAndNetwork: scope === 'all',
        });
      }
      if (isAdminGoogleEmail) {
        await adminLiftAccessBan({
          scope,
          uid: target.uid,
          email: target.email,
          networkId: target.lastNetworkId,
          deviceId: target.lastDeviceId,
          deviceFingerprint: target.lastDeviceFingerprint,
          clearUserDoc: scope === 'account' || scope === 'all',
        });
        if (scope === 'account' || scope === 'all') {
          await adminUnsuspendUser(target.uid).catch(() => {});
        }
      }
      await refreshServerBansList();
      setUserActionFeedback({
        type: 'success',
        message:
          scope === 'all'
            ? `Todos os bloqueios (conta, rede e dispositivo) de ${target.email || target.displayName} foram retirados!`
            : `Bloqueio de ${scope === 'device' ? 'dispositivo' : scope === 'network' ? 'ID de rede' : 'conta'} liberado com sucesso.`,
      });
    } catch (err) {
      setUserActionFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao retirar bloqueio.',
      });
    } finally {
      setActionBusyUid(null);
    }
  };

  const handleRemoveServerBanEntry = async (ban: ServerAccessBanRecord) => {
    if (!golfoSession) return;
    setActionBusyUid(ban.id);
    setUserActionFeedback(null);
    try {
      await removeServerAccessBan(golfoSession.token, {
        banId: ban.id,
        scope: ban.scope,
        uid: ban.uid,
        email: ban.email,
        networkId: ban.networkId,
        deviceId: ban.deviceId,
        deviceFingerprint: ban.deviceFingerprint,
      });
      if (isAdminGoogleEmail) {
        await adminLiftAccessBan({
          scope: ban.scope,
          uid: ban.uid,
          email: ban.email,
          networkId: ban.networkId,
          deviceId: ban.deviceId,
          deviceFingerprint: ban.deviceFingerprint,
          clearUserDoc: ban.scope === 'account' && Boolean(ban.uid),
        });
      }
      await refreshServerBansList();
      setUserActionFeedback({
        type: 'success',
        message: 'Banimento/castigo retirado e acesso restaurado.',
      });
    } catch (err) {
      setUserActionFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao retirar bloqueio.',
      });
    } finally {
      setActionBusyUid(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Área Golfo - Acesso Restrito do Desenvolvedor"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#090D14]/92 p-3 sm:p-5 backdrop-blur-lg animate-fade-in"
    >
      {!isUnlocked ? (
        /* =================================================================
           TELA 1: GATE DE SEGURANÇA (AVISO DE 1 HORA DE DESATIVAÇÃO)
        ================================================================== */
        <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#121722] p-6 shadow-2xl space-y-5 animate-scale-up">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-400">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-black text-white">Área Golfo</h2>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
                  Acesso Exclusivo do Desenvolvedor
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Área Golfo"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1B2232] hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 space-y-2 text-xs leading-relaxed text-amber-100">
            <div className="flex items-center gap-2 font-bold text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Atenção — Área Apenas para o Desenvolvedor do App</span>
            </div>
            <p className="text-slate-200">
              Esta área é restrita exclusivamente ao desenvolvedor do aplicativo{' '}
              <strong>Mods Golfo</strong>.
            </p>
            <p className="rounded-lg border border-rose-500/40 bg-rose-950/35 p-2.5 font-medium text-rose-200">
              <strong>NÃO tente colocar códigos aleatórios aqui!</strong> Caso digite um código incorreto,{' '}
              <strong>sua conta Google será temporariamente desativada por 1 hora</strong> e o login será bloqueado exibindo o motivo da desativação.
            </p>
          </div>

          {golfoStatusLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              <span>Verificando configuração da Área Golfo...</span>
            </div>
          ) : !golfoCodeConfigured ? (
            isAdminGoogleEmail ? (
              <form onSubmit={handleSetupInitialCode} className="space-y-4">
                <div className="rounded-xl border border-sky-500/40 bg-sky-950/25 p-3.5 text-xs leading-relaxed text-sky-100">
                  <strong className="text-sky-300">Configuração Inicial:</strong> Nenhum código da Área Golfo foi definido ainda neste ambiente. Crie abaixo o código mestre do desenvolvedor (mínimo 8 caracteres).
                </div>

                <div>
                  <label
                    htmlFor="golfo-initial-code"
                    className="block text-xs font-semibold text-slate-200"
                  >
                    Novo Código Mestre da Área Golfo
                  </label>
                  <input
                    id="golfo-initial-code"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    value={initialSetupCode}
                    onChange={(e) => setInitialSetupCode(e.target.value)}
                    placeholder="Mínimo de 8 caracteres..."
                    className="mt-1.5 w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="golfo-initial-code-confirm"
                    className="block text-xs font-semibold text-slate-200"
                  >
                    Confirmar Código Mestre
                  </label>
                  <input
                    id="golfo-initial-code-confirm"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    value={initialSetupConfirm}
                    onChange={(e) => setInitialSetupConfirm(e.target.value)}
                    placeholder="Repita o código..."
                    className="mt-1.5 w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                {gateError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300 animate-fade-in"
                  >
                    {gateError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={settingUpCode}
                    className="btn-interactive rounded-xl border border-[#232B3B] bg-[#0B0E14] px-4 py-2.5 text-xs font-medium text-slate-300 hover:text-white"
                  >
                    Voltar
                  </button>
                  <button
                    type="submit"
                    disabled={settingUpCode || initialSetupCode.trim().length < 8}
                    className="btn-interactive inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {settingUpCode ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <KeyRound className="h-4 w-4" />
                    )}
                    <span>Salvar Código Mestre</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 text-xs leading-relaxed text-amber-200">
                  O código de acesso da Área Golfo ainda não foi configurado pelo administrador do aplicativo.
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-interactive rounded-xl border border-[#232B3B] bg-[#0B0E14] px-4 py-2.5 text-xs font-medium text-slate-300 hover:text-white"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            )
          ) : (
            <form onSubmit={handleVerifyAccessCode} className="space-y-4">
              {setupSuccessMsg && (
                <div
                  role="status"
                  className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-300 animate-fade-in"
                >
                  {setupSuccessMsg}
                </div>
              )}

              <div>
                <label
                  htmlFor="golfo-area-code-input"
                  className="block text-xs font-semibold text-slate-200"
                >
                  Código Criptografado da Área Golfo
                </label>
                <div className="relative mt-1.5 flex items-center">
                  <input
                    id="golfo-area-code-input"
                    type={showAccessCode ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={accessCode}
                    onChange={(e) => setAccessCode(e.target.value)}
                    placeholder="Digite o código de acesso..."
                    className="w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] py-2.5 pl-3.5 pr-10 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAccessCode((prev) => !prev)}
                    aria-label={showAccessCode ? 'Ocultar código' : 'Mostrar código'}
                    className="absolute right-2.5 rounded p-1 text-slate-400 hover:text-slate-200"
                  >
                    {showAccessCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {gateError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300 animate-fade-in"
                >
                  {gateError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={verifyingCode}
                  className="btn-interactive rounded-xl border border-[#232B3B] bg-[#0B0E14] px-4 py-2.5 text-xs font-medium text-slate-300 hover:text-white"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={verifyingCode || !accessCode.trim()}
                  className="btn-interactive inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {verifyingCode ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4" />
                  )}
                  <span>Desbloquear Painel (30 min)</span>
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        /* =================================================================
           TELA 2: PAINEL DO GOLFO (SESSÃO DE 30 MINUTOS)
        ================================================================== */
        <div className="flex h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-sky-500/40 bg-[#121722] shadow-2xl animate-scale-up">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] bg-[#0E131D] px-5 py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/15 text-sky-400">
                <DolphinIcon className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm sm:text-base font-black text-white">Painel do Golfo</h2>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                      isEffectiveReformaActive
                        ? 'border border-amber-500/50 bg-amber-500/15 text-amber-300 animate-pulse'
                        : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    {isEffectiveReformaActive ? 'EM REFORMA (BLOQUEADO)' : 'OPERAÇÃO NORMAL'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Controle de reformas, manutenção programada e inspeção em tempo real dos usuários
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div
                title="Tempo restante da sessão autenticada de 30 minutos"
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 font-mono text-xs font-bold text-sky-300"
              >
                <Clock className="h-3.5 w-3.5" />
                <span>{formatCountdown(golfoSession!.expiresAt, nowMs)}</span>
              </div>
              <button
                type="button"
                onClick={onLockPanel}
                className="btn-interactive inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
              >
                <Lock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Trancar</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Minimizar Painel do Golfo"
                className="rounded-lg border border-[#232B3B] bg-[#161C29] p-1.5 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-2 border-b border-[#232B3B] bg-[#0B0E14] px-5 py-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('reformas')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
                activeTab === 'reformas'
                  ? 'bg-sky-600 text-white shadow-md shadow-sky-600/20'
                  : 'text-slate-400 hover:bg-[#161C29] hover:text-slate-200'
              }`}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span>Reformas & Manutenção</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
                activeTab === 'users'
                  ? 'bg-sky-600 text-white shadow-md shadow-sky-600/20'
                  : 'text-slate-400 hover:bg-[#161C29] hover:text-slate-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Usuários & Formulários ({usersList.length})</span>
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {reformaFeedback && (
              <div
                role="status"
                className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-xs animate-fade-in ${
                  reformaFeedback.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  {reformaFeedback.type === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                  )}
                  <span>{reformaFeedback.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setReformaFeedback(null)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {activeTab === 'reformas' && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 animate-fade-in">
                {/* Bloco Esquerdo: Reforma Imediata / Desligar com Código */}
                <div className="space-y-4 rounded-2xl border border-[#232B3B] bg-[#0B0E14] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isEffectiveReformaActive ? (
                        <Power className="h-5 w-5 text-amber-400" />
                      ) : (
                        <Hammer className="h-5 w-5 text-sky-400" />
                      )}
                      <h3 className="text-sm font-bold text-white">
                        {isEffectiveReformaActive
                          ? 'Reforma Ativa Neste Momento'
                          : 'Acionar Reforma na Hora'}
                      </h3>
                    </div>
                    {typeof reformaState?.revisionNumber === 'number' && (
                      <span className="rounded border border-[#232B3B] bg-[#121722] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                        Rev. #{reformaState.revisionNumber}
                      </span>
                    )}
                  </div>

                  {!isEffectiveReformaActive ? (
                    <div className="space-y-3 text-xs">
                      <p className="text-slate-400 leading-relaxed">
                        Ao clicar em <strong>Acionar Reforma Agora</strong>, todos os usuários ativos na plataforma serão imediatamente bloqueados, independentemente do que estejam fazendo, enquanto você trabalha nas mudanças.
                      </p>

                      <div>
                        <label className="block font-semibold text-slate-200">
                          Título da Reforma
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={reformaTitle}
                          onChange={(e) => setReformaTitle(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-200">
                          Mensagem exibida para os usuários bloqueados
                        </label>
                        <textarea
                          rows={2}
                          maxLength={500}
                          value={reformaReason}
                          onChange={(e) => setReformaReason(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] p-2.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-200">
                          Mudanças / Melhorias sendo preparadas (Changelog)
                        </label>
                        <textarea
                          rows={3}
                          maxLength={2000}
                          value={plannedChanges}
                          onChange={(e) => setPlannedChanges(e.target.value)}
                          placeholder="Ex: Correções no Estúdio 3D, novos templates de comportamento e melhorias na geração de scripts..."
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] p-2.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-200">
                          Previsão opcional (ex: 15 minutos, 18:30)
                        </label>
                        <input
                          type="text"
                          maxLength={40}
                          value={estimatedEndAt}
                          onChange={(e) => setEstimatedEndAt(e.target.value)}
                          placeholder="Opcional"
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={reformaBusy}
                        onClick={() => handleActivateReformaNow()}
                        className="btn-interactive flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-600 to-rose-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-amber-600/20 hover:from-amber-500 hover:to-rose-500 disabled:opacity-50"
                      >
                        {reformaBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Power className="h-4 w-4" />
                        )}
                        <span>Acionar Reforma Agora</span>
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleTurnOffReformaWithCode} className="space-y-3.5 text-xs">
                      <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3.5 space-y-1.5">
                        <div className="font-bold text-amber-300">
                          {effectiveActiveTitle || 'Reforma em Andamento'}
                        </div>
                        <p className="text-slate-300">{effectiveActiveReason}</p>
                        {Boolean(reformaState?.activatedAt) && (
                          <p className="text-[11px] font-mono text-amber-200/80">
                            Acionada em: {formatDateTimePt(reformaState?.activatedAt)}
                          </p>
                        )}
                      </div>

                      <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-[11px] leading-relaxed text-sky-200">
                        Para segurança da plataforma, a reforma <strong>só desliga quando você digitar o código da Área Golfo novamente</strong> abaixo. Ao confirmar, as mudanças descritas serão publicadas para todos os usuários que não têm o código.
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-200">
                          Notas das Mudanças Implementadas (exibido aos usuários após desligar)
                        </label>
                        <textarea
                          rows={3}
                          maxLength={2000}
                          value={releasedChangelog}
                          onChange={(e) => setReleasedChangelog(e.target.value)}
                          placeholder="Descreva o que foi implementado/atualizado nesta reforma..."
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] p-2.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="golfo-turn-off-code"
                          className="block font-semibold text-rose-200"
                        >
                          Digite o código novamente para desligar a reforma
                        </label>
                        <div className="relative mt-1 flex items-center">
                          <input
                            id="golfo-turn-off-code"
                            type={showTurnOffCode ? 'text' : 'password'}
                            autoComplete="off"
                            spellCheck={false}
                            value={turnOffCode}
                            onChange={(e) => setTurnOffCode(e.target.value)}
                            placeholder="Reconfirme o código da Área Golfo..."
                            className="w-full rounded-lg border border-rose-500/40 bg-[#121722] py-2.5 pl-3 pr-10 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowTurnOffCode((prev) => !prev)}
                            className="absolute right-2.5 rounded p-1 text-slate-400 hover:text-slate-200"
                          >
                            {showTurnOffCode ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={reformaBusy || !turnOffCode.trim()}
                        className="btn-interactive flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {reformaBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <PowerOff className="h-4 w-4" />
                        )}
                        <span>Verificar Código, Desligar Reforma e Publicar Mudanças</span>
                      </button>
                    </form>
                  )}
                </div>

                {/* Bloco Direito: Programar Reformas */}
                <div className="space-y-4 rounded-2xl border border-[#232B3B] bg-[#0B0E14] p-5">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-5 w-5 text-sky-400" />
                    <h3 className="text-sm font-bold text-white">Programar Reforma Futura</h3>
                  </div>

                  <form onSubmit={handleScheduleReforma} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-200">
                        Título da Reforma Programada
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={schedTitle}
                        onChange={(e) => setSchedTitle(e.target.value)}
                        placeholder="Ex: Grande Atualização v2.5"
                        className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block font-semibold text-slate-200">
                          Data e Hora Prevista
                        </label>
                        <input
                          type="datetime-local"
                          required
                          value={schedDateTime}
                          onChange={(e) => setSchedDateTime(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-200">
                          Duração Est. (minutos)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10080}
                          value={schedDuration}
                          onChange={(e) => setSchedDuration(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-200">Motivo / Aviso</label>
                      <input
                        type="text"
                        required
                        maxLength={500}
                        value={schedReason}
                        onChange={(e) => setSchedReason(e.target.value)}
                        placeholder="Ex: Migração e novos recursos do estúdio"
                        className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-200">
                        Mudanças Planejadas
                      </label>
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={schedChanges}
                        onChange={(e) => setSchedChanges(e.target.value)}
                        placeholder="Lista do que será alterado durante essa janela..."
                        className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] p-2.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={schedBusy}
                      className="btn-interactive flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                    >
                      {schedBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CalendarClock className="h-4 w-4" />
                      )}
                      <span>Programar Reforma</span>
                    </button>
                  </form>

                  {/* Lista de Reformas Programadas */}
                  <div className="border-t border-[#232B3B] pt-3 space-y-2">
                    <div className="text-xs font-bold text-slate-300">
                      Reformas Agendadas ({scheduledReformas.length})
                    </div>
                    {scheduledReformas.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Nenhuma reforma programada no momento.
                      </p>
                    ) : (
                      <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                        {scheduledReformas.map((item) => {
                          const targetMs = Date.parse(item.scheduledFor);
                          const isDue =
                            item.status === 'scheduled' &&
                            Number.isFinite(targetMs) &&
                            nowMs >= targetMs;
                          return (
                            <div
                              key={item.id}
                              className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                                isDue
                                  ? 'border-amber-500/50 bg-amber-950/20'
                                  : 'border-[#232B3B] bg-[#121722]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-100">{item.title}</span>
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                    item.status === 'active'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : item.status === 'completed'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : item.status === 'cancelled'
                                          ? 'bg-slate-700 text-slate-300'
                                          : isDue
                                            ? 'bg-rose-500/20 text-rose-300'
                                            : 'bg-sky-500/20 text-sky-300'
                                  }`}
                                >
                                  {isDue ? 'Horário Atingido' : item.status}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-400">{item.reason}</p>
                              <div className="font-mono text-[10px] text-slate-500">
                                Agendada: {formatDateTimePt(item.scheduledFor)} • Est.{' '}
                                {item.estimatedDurationMinutes ?? 30} min
                              </div>

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {item.status === 'scheduled' && !isEffectiveReformaActive && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleActivateReformaNow({
                                        title: item.title,
                                        reason: item.reason,
                                        plannedChangesSummary: item.plannedChangesSummary || '',
                                        estimatedEndAt: `${item.estimatedDurationMinutes ?? 30} min`,
                                        scheduledReformaId: item.id,
                                      })
                                    }
                                    className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-500"
                                  >
                                    Acionar Agora
                                  </button>
                                )}
                                {item.status === 'scheduled' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateScheduledReformaStatus(item.id, 'cancelled')
                                    }
                                    className="rounded-md border border-[#232B3B] px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-500/40"
                                  >
                                    Cancelar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => deleteScheduledReforma(item.id)}
                                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/15"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Excluir</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'users' && (
              <div className="space-y-4 animate-fade-in">
                {/* KPI Strip */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-[#232B3B] bg-[#0B0E14] p-3">
                    <div className="text-[11px] text-slate-400">Total Registrado</div>
                    <div className="mt-1 text-lg font-black text-white">{userStats.total}</div>
                  </div>
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                    <div className="text-[11px] text-emerald-300">Ativos Agora (~2 min)</div>
                    <div className="mt-1 text-lg font-black text-emerald-400">
                      {userStats.onlineNow}
                    </div>
                  </div>
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
                    <div className="text-[11px] text-sky-300">Formulário Completo</div>
                    <div className="mt-1 text-lg font-black text-sky-400">
                      {userStats.onboarded}
                    </div>
                  </div>
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3">
                    <div className="text-[11px] text-rose-300">Contas / Redes / Disp. Bloqueados</div>
                    <div className="mt-1 text-lg font-black text-rose-400">
                      {Math.max(userStats.suspended, visibleServerBans.length)}
                    </div>
                  </div>
                </div>

                {userActionFeedback && (
                  <div
                    role="status"
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-xs animate-fade-in ${
                      userActionFeedback.type === 'success'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    <span>{userActionFeedback.message}</span>
                    <button
                      type="button"
                      onClick={() => setUserActionFeedback(null)}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Lista rápida de bloqueios ativos (Rede / Dispositivo / Conta) */}
                {visibleServerBans.length > 0 && (
                  <div className="rounded-2xl border border-rose-500/35 bg-rose-950/15 p-4 space-y-2.5 animate-fade-in">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
                        <ShieldBan className="h-4 w-4 text-rose-400" />
                        <span>Bloqueios Ativos no Servidor ({visibleServerBans.length})</span>
                      </div>
                      <span className="text-[10px] text-rose-300/80">
                        Bloqueios por dispositivo permanecem ativos mesmo com VPN ou troca de conta
                      </span>
                    </div>
                    <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                      {visibleServerBans.map((ban) => (
                        <div
                          key={ban.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-[#0B0E14] px-3 py-2 text-[11px]"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                  ban.scope === 'device'
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : ban.scope === 'network'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-sky-500/20 text-sky-300'
                                }`}
                              >
                                {ban.scope === 'device'
                                  ? 'Dispositivo'
                                  : ban.scope === 'network'
                                    ? 'ID de Rede'
                                    : 'Conta'}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400">
                                {ban.permanent || typeof ban.expiresAtMs !== 'number'
                                  ? 'Até retirar'
                                  : formatCountdown(ban.expiresAtMs, nowMs)}
                              </span>
                              <span className="font-semibold text-slate-200">
                                {ban.email ||
                                  ban.targetName ||
                                  ban.deviceLabel ||
                                  ban.networkLabel ||
                                  ban.uid ||
                                  ban.id}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {ban.reason}
                              {ban.networkLabel ? ` • Rede: ${ban.networkLabel}` : ''}
                              {ban.deviceLabel ? ` • Disp.: ${ban.deviceLabel}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={actionBusyUid === ban.id}
                            onClick={() => handleRemoveServerBanEntry(ban)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            {actionBusyUid === ban.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Unlock className="h-3 w-3" />
                            )}
                            <span>Retirar Banimento</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Search */}
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Buscar usuário por nome, apelido, e-mail, rede, dispositivo ou UID..."
                    className="w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] py-2.5 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                {usersError && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 animate-fade-in">
                    {usersError}
                  </div>
                )}

                {usersLoading ? (
                  <div className="flex items-center justify-center py-10 text-xs text-slate-400 animate-fade-in">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
                    <span>Carregando contas e formulários dos usuários...</span>
                  </div>
                ) : filteredUsers.length === 0 ? (
                  <div className="rounded-xl border border-[#232B3B] bg-[#0B0E14] p-8 text-center text-xs text-slate-500 animate-fade-in">
                    Nenhum usuário encontrado com esse filtro.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredUsers.map((u) => {
                      const actMs = extractTimestampMillis(u.lastActivityAt);
                      const isOnline = Boolean(actMs && nowMs - actMs <= 2 * 60 * 1000);
                      const susp = checkSuspensionInProfile(u, nowMs);
                      const statusFlags = userBanHashMatches[u.uid] || {
                        account: Boolean(susp),
                        network: false,
                        device: false,
                      };
                      const anyBanActive =
                        statusFlags.account || statusFlags.network || statusFlags.device;
                      const isBusy = actionBusyUid === u.uid;
                      const durationMode = banDurationModeByUid[u.uid] ?? 'permanent';

                      return (
                        <div
                          key={u.uid}
                          className={`rounded-2xl border p-4 text-xs space-y-3 ${
                            anyBanActive
                              ? 'border-rose-500/45 bg-rose-950/15'
                              : 'border-[#232B3B] bg-[#0B0E14]'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-center gap-3">
                              {u.photoURL ? (
                                <img
                                  src={u.photoURL}
                                  alt={u.displayName || 'Usuário'}
                                  className="h-10 w-10 rounded-full border border-[#232B3B] object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#232B3B] bg-[#121722] text-slate-400">
                                  <UserCheck className="h-5 w-5" />
                                </div>
                              )}
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-slate-100">
                                    {u.fullName || u.displayName || 'Sem Nome'}
                                  </span>
                                  {u.nickname && (
                                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                                      @{u.nickname}
                                    </span>
                                  )}
                                  {isOnline && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                      <Activity className="h-3 w-3 animate-pulse" />
                                      Online{u.currentSection ? ` • ${u.currentSection}` : ''}
                                    </span>
                                  )}
                                  {statusFlags.account && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-300">
                                      Conta Bloqueada
                                      {susp && typeof susp.untilMs === 'number'
                                        ? ` (${formatCountdown(susp.untilMs, nowMs)})`
                                        : ' (Até retirar)'}
                                    </span>
                                  )}
                                  {statusFlags.network && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                                      Rede Bloqueada
                                    </span>
                                  )}
                                  {statusFlags.device && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/60 bg-rose-600/25 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-200">
                                      Dispositivo Bloqueado (Anti-VPN)
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                                  <span className="inline-flex items-center gap-1 text-sky-200">
                                    <Mail className="h-3 w-3 text-sky-400" />
                                    {u.email || 'E-mail não informado'}
                                  </span>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    UID: {u.uid}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="text-right font-mono text-[10px] text-slate-400 space-y-0.5">
                              <div>Criado: {formatDateTimePt(u.createdAt)}</div>
                              <div>Último Login: {formatDateTimePt(u.lastLoginAt)}</div>
                              {actMs && <div>Última Atividade: {formatDateTimePt(actMs)}</div>}
                            </div>
                          </div>

                          {/* Informações completas do Formulário de Cadastro + Rede/Dispositivo */}
                          <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#232B3B] bg-[#121722] p-3 sm:grid-cols-2 lg:grid-cols-3 text-[11px]">
                            <div>
                              <span className="text-slate-500">Nome Google: </span>
                              <span className="text-slate-200">{u.displayName || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-500">Nome Formulário: </span>
                              <span className="text-slate-200">{u.fullName || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-500">Idade: </span>
                              <span className="text-slate-200">
                                {typeof u.age === 'number' ? `${u.age} anos` : '—'}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">Apelido: </span>
                              <span className="text-slate-200">{u.nickname || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-500">Como descobriu: </span>
                              <span className="text-slate-200">{u.discoverySource || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-500">Cadastro & Termos: </span>
                              <span
                                className={
                                  u.onboardingCompleted ? 'text-emerald-300 font-semibold' : 'text-amber-300'
                                }
                              >
                                {u.onboardingCompleted
                                  ? `Concluído (${u.readyToUse || 'SIM!!!'})`
                                  : 'Pendente'}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">Dispositivo: </span>
                              <span className="font-mono text-slate-200">
                                {u.lastDeviceLabel || 'Aguardando acesso'}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">ID de Rede: </span>
                              <span className="font-mono text-slate-200">
                                {u.lastNetworkLabel || 'Aguardando acesso'}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500">ID Dispositivo: </span>
                              <span className="font-mono text-slate-400">
                                {u.lastDeviceId ? `${u.lastDeviceId.slice(0, 14)}…` : '—'}
                              </span>
                            </div>
                            <div className="sm:col-span-2 lg:col-span-3">
                              <span className="text-slate-500">Objetivo com o app: </span>
                              <span className="text-slate-200">{u.appGoal || '—'}</span>
                            </div>
                          </div>

                          {/* Controles Simples de Desativação / Rede / Dispositivo */}
                          {!isDeveloperAdminEmail(u.email) && (
                            <div className="space-y-2.5 rounded-xl border border-[#232B3B]/80 bg-[#0E131D] p-3">
                              {susp && (
                                <div className="text-[11px] text-rose-300">
                                  <strong>Motivo atual:</strong> {susp.reason}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  maxLength={200}
                                  value={manualSuspendReasonByUid[u.uid] || ''}
                                  onChange={(e) =>
                                    setManualSuspendReasonByUid((prev) => ({
                                      ...prev,
                                      [u.uid]: e.target.value,
                                    }))
                                  }
                                  placeholder="Motivo do bloqueio/castigo (opcional)..."
                                  className="min-w-[180px] flex-1 rounded-lg border border-[#232B3B] bg-[#121722] px-2.5 py-1.5 text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-rose-500 focus:outline-none"
                                />

                                <div className="inline-flex rounded-lg border border-[#232B3B] bg-[#121722] p-0.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBanDurationModeByUid((prev) => ({ ...prev, [u.uid]: '1h' }))
                                    }
                                    className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                                      durationMode === '1h'
                                        ? 'bg-sky-600 text-white'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    1 hora
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBanDurationModeByUid((prev) => ({
                                        ...prev,
                                        [u.uid]: 'permanent',
                                      }))
                                    }
                                    className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                                      durationMode === 'permanent'
                                        ? 'bg-rose-600 text-white'
                                        : 'text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    Até eu retirar
                                  </button>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  {/* Botão 1: Conta */}
                                  {statusFlags.account ? (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleLiftUserBan(u, 'account')}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Unlock className="h-3.5 w-3.5" />
                                      )}
                                      <span>Liberar Conta</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleApplyScopedBan(u, 'account')}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <ShieldCheck className="h-3.5 w-3.5" />
                                      )}
                                      <span>
                                        {durationMode === '1h'
                                          ? 'Desativar Conta (1h)'
                                          : 'Desativar Conta (Permanente)'}
                                      </span>
                                    </button>
                                  )}

                                  {/* Botão 2: ID de Rede */}
                                  {statusFlags.network ? (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleLiftUserBan(u, 'network')}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                                    >
                                      <Unlock className="h-3.5 w-3.5" />
                                      <span>Liberar ID de Rede</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy || !u.lastNetworkId}
                                      title={
                                        u.lastNetworkId
                                          ? `Bloquear o ID de rede (${u.lastNetworkLabel || u.lastNetworkId})`
                                          : 'Aguardando próximo acesso do usuário para capturar ID de rede'
                                      }
                                      onClick={() => handleApplyScopedBan(u, 'network')}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-45"
                                    >
                                      <WifiOff className="h-3.5 w-3.5" />
                                      <span>Desativar ID de Rede</span>
                                    </button>
                                  )}

                                  {/* Botão 3: Dispositivo (Anti-VPN e Multi-conta) */}
                                  {statusFlags.device ? (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleLiftUserBan(u, 'device')}
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                                    >
                                      <Unlock className="h-3.5 w-3.5" />
                                      <span>Liberar Dispositivo</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy || (!u.lastDeviceId && !u.lastDeviceFingerprint)}
                                      title={
                                        u.lastDeviceId || u.lastDeviceFingerprint
                                          ? 'Bloquear dispositivo (resiste a VPN e troca de conta Google)'
                                          : 'Aguardando próximo acesso do usuário para capturar assinatura do dispositivo'
                                      }
                                      onClick={() => handleApplyScopedBan(u, 'device')}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/60 bg-rose-600/20 px-3 py-1.5 text-[11px] font-bold text-rose-200 hover:bg-rose-600/35 disabled:opacity-45"
                                    >
                                      <Laptop className="h-3.5 w-3.5" />
                                      <span>Bloquear Dispositivo</span>
                                    </button>
                                  )}
                                </div>

                                {anyBanActive && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleLiftUserBan(u, 'all')}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
                                  >
                                    <Unlock className="h-3.5 w-3.5" />
                                    <span>Retirar Todo Banimento</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
