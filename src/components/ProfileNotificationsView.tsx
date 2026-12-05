import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Loader2,
  LogOut,
  MessageSquare,
  Search,
  UserPlus,
  Users,
  XCircle,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { DolphinIcon } from './DolphinIcon.tsx';
import {
  db,
  findUserInDirectory,
  formatFriendlyFirebaseError,
  sendCollaborationInvite,
  respondCollaborationInvite,
  type CollaborationInvite,
} from '../services/firebase.ts';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { CollaborationChatModal } from './CollaborationChatModal.tsx';
import type { AddonProject } from '../types/addon.ts';

interface ProfileNotificationsViewProps {
  activeProject: AddonProject | null;
}

export const ProfileNotificationsView: React.FC<ProfileNotificationsViewProps> = ({ activeProject }) => {
  const { user, profile, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  const [activeTab, setActiveTab] = useState<'profile' | 'duo' | 'notifications'>('duo');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<{ uid: string; displayName: string; photoURL: string } | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [inviteMessage, setInviteMessage] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const [invites, setInvites] = useState<CollaborationInvite[]>([]);
  const [collabError, setCollabError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [activeChatCollab, setActiveChatCollab] = useState<CollaborationInvite | null>(null);

  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'collaborations'),
      where('participantUids', 'array-contains', user.uid),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: CollaborationInvite[] = [];
        snapshot.forEach((docSnap) => {
          items.push({ id: docSnap.id, ...docSnap.data() } as CollaborationInvite);
        });
        items.sort((a, b) => {
          const timeA = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const timeB = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return timeB - timeA;
        });
        setInvites(items);
        setCollabError(null);
      },
      (err) => {
        console.warn('[Mods Golfo Dupla] Falha ao sincronizar convites:', err?.message || String(err));
        setCollabError('Não foi possível sincronizar convites no momento. Verifique sua conexão.');
      },
    );
    return () => unsubscribe();
  }, [user]);

  const handleSearchUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const queryStr = searchQuery.trim();
    if (!queryStr) return;

    setSearching(true);
    setSearchError(null);
    setSearchResult(null);

    try {
      const found = await findUserInDirectory(queryStr);
      if (!found) {
        setSearchError('Nenhum usuário cadastrado foi encontrado com este nome ou e-mail.');
      } else if (found.uid === user?.uid) {
        setSearchError('Você não pode convidar a si mesmo.');
      } else {
        setSearchResult(found);
      }
    } catch (err) {
      setSearchError(formatFriendlyFirebaseError(err, 'Falha na busca.'));
    } finally {
      setSearching(false);
    }
  };

  const handleSendInvite = async () => {
    if (!searchResult || !user) return;
    setSendingInvite(true);
    setSuccessNotice(null);

    try {
      await sendCollaborationInvite({
        currentUser: user,
        targetUid: searchResult.uid,
        targetName: searchResult.displayName,
        targetPhotoURL: searchResult.photoURL,
        mode: activeProject ? 'continue' : 'new',
        projectId: activeProject?.id || 'default_project',
        projectName: activeProject?.name || 'Projeto Mods Golfo',
        targetVersion: activeProject?.targetMinecraftVersion || '1.26.20',
        message: inviteMessage.trim() || undefined,
      });
      setSuccessNotice(`Pedido de dupla enviado com sucesso para ${searchResult.displayName}!`);
      setSearchResult(null);
      setSearchQuery('');
      setInviteMessage('');
      setTimeout(() => setSuccessNotice(null), 4000);
    } catch (err) {
      setSearchError(formatFriendlyFirebaseError(err, 'Falha ao enviar convite.'));
    } finally {
      setSendingInvite(false);
    }
  };

  const handleRespondInvite = async (collabId: string, accept: boolean) => {
    setRespondingId(collabId);
    setCollabError(null);
    try {
      await respondCollaborationInvite(collabId, accept);
      setSuccessNotice(accept ? 'Convite aceito! O bate-papo já está liberado.' : 'Convite recusado.');
      setTimeout(() => setSuccessNotice(null), 3500);
    } catch (err) {
      setCollabError(formatFriendlyFirebaseError(err, 'Não foi possível responder ao convite agora.'));
    } finally {
      setRespondingId(null);
    }
  };

  const pendingIncoming = invites.filter((inv) => inv.toUid === user?.uid && inv.status === 'pending');
  const acceptedCollabs = invites.filter((inv) => inv.status === 'accepted');

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100 flex items-center gap-2">
            <Users className="h-6 w-6 text-sky-400" />
            <span>Perfil & Modo Dupla · Mods Golfo</span>
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Gerencie seu perfil, receba notificações de convites e crie add-ons em dupla com chat integrado.
          </p>
        </div>

        <div className="flex gap-1.5 rounded-xl border border-[#232B3B] bg-[#0E131C] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('duo')}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'duo' ? 'bg-[#171D2B] text-sky-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Trabalhar Juntos
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('notifications')}
            className={`relative rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'notifications' ? 'bg-[#171D2B] text-sky-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <span>Notificações</span>
            {pendingIncoming.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-[9px] font-bold text-white">
                {pendingIncoming.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              activeTab === 'profile' ? 'bg-[#171D2B] text-sky-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Meu Perfil
          </button>
        </div>
      </div>

      {successNotice && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs text-emerald-300 flex items-center gap-2 animate-fade-in">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{successNotice}</span>
        </div>
      )}

      {collabError && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300 animate-fade-in">
          {collabError}
        </div>
      )}

      {activeTab === 'duo' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 animate-fade-in">
          {/* Buscar e Convidar */}
          <section className="rounded-2xl border border-[#232B3B] bg-[#121722] p-5 lg:col-span-6 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-sky-400" />
                <span>Convidar Criador para Trabalhar Junto</span>
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Digite o nome ou e-mail cadastrado de outro usuário para iniciar ou continuar um projeto em dupla.
              </p>
            </div>

            <form onSubmit={handleSearchUser} className="space-y-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Nome exato ou e-mail cadastrado..."
                  className="w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] py-2.5 pl-10 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                <span>Verificar Usuário</span>
              </button>
            </form>

            {searchError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300 animate-fade-in">
                {searchError}
              </div>
            )}

            {searchResult && (
              <div className="rounded-xl border border-emerald-500/40 bg-[#0B0E14] p-4 space-y-3 animate-slide-up">
                <div className="flex items-center gap-3">
                  {searchResult.photoURL ? (
                    <img
                      src={searchResult.photoURL}
                      alt={searchResult.displayName}
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 rounded-full border border-emerald-400 object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-emerald-400 bg-[#1E2638] text-xs font-bold text-emerald-300">
                      {searchResult.displayName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="text-xs font-bold text-slate-100">{searchResult.displayName}</div>
                    <div className="text-[10px] text-emerald-400 font-mono">Usuário encontrado no Mods Golfo</div>
                  </div>
                </div>

                <div>
                  <label htmlFor="inv-msg" className="block text-[11px] font-medium text-slate-300">
                    Mensagem de convite (opcional):
                  </label>
                  <input
                    id="inv-msg"
                    type="text"
                    value={inviteMessage}
                    onChange={(e) => setInviteMessage(e.target.value)}
                    placeholder="Ex: Vamos criar um add-on de dragão épico juntos!"
                    className="mt-1 w-full rounded-lg border border-[#232B3B] bg-[#121722] px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSendInvite}
                  disabled={sendingInvite}
                  className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {sendingInvite ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                  <span>Enviar Convite de Dupla</span>
                </button>
              </div>
            )}
          </section>

          {/* Duplas Ativas */}
          <section className="rounded-2xl border border-[#232B3B] bg-[#121722] p-5 lg:col-span-6 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Users className="h-4 w-4 text-emerald-400" />
                <span>Duplas e Projetos Compartilhados Ativos</span>
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Acesse o bate-papo e colabore diretamente nos add-ons com seus parceiros.
              </p>
            </div>

            {acceptedCollabs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#232B3B] p-8 text-center text-xs text-slate-500 animate-fade-in">
                Você ainda não possui projetos em dupla aceitos. Convide alguém ou aceite um pedido pendente em Notificações.
              </div>
            ) : (
              <div className="space-y-3">
                {acceptedCollabs.map((collab) => {
                  const partnerName = collab.fromUid === user?.uid ? collab.toName : collab.fromName;
                  const partnerPhoto = collab.fromUid === user?.uid ? collab.toPhotoURL : collab.fromPhotoURL;
                  return (
                    <div
                      key={collab.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#232B3B] bg-[#0E131C] p-4"
                    >
                      <div className="flex items-center gap-3">
                        {partnerPhoto ? (
                          <img
                            src={partnerPhoto}
                            alt={partnerName}
                            referrerPolicy="no-referrer"
                            className="h-9 w-9 rounded-full border border-emerald-400 object-cover"
                          />
                        ) : (
                          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-400 bg-[#1E2638] text-xs font-bold text-emerald-300">
                            {partnerName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="text-xs font-bold text-slate-100">{collab.projectName}</div>
                          <div className="text-[11px] text-slate-400">Parceiro(a): <span className="text-emerald-300">{partnerName}</span></div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveChatCollab(collab)}
                        className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                      >
                        <MessageSquare className="h-4 w-4" />
                        <span>Abrir Bate-Papo</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'notifications' && (
        <section className="rounded-2xl border border-[#232B3B] bg-[#121722] p-5 space-y-4 animate-fade-in">
          <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Bell className="h-4 w-4 text-sky-400" />
            <span>Notificações e Pedidos de Dupla Pendentes</span>
          </h2>

          {pendingIncoming.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#232B3B] p-10 text-center text-xs text-slate-500 animate-fade-in">
              Nenhuma notificação ou pedido de dupla pendente no momento.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingIncoming.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sky-500/40 bg-sky-500/5 p-4 animate-slide-up"
                >
                  <div className="flex items-center gap-3">
                    {inv.fromPhotoURL ? (
                      <img
                        src={inv.fromPhotoURL}
                        alt={inv.fromName}
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-full border-2 border-sky-400 object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-sky-400 bg-[#1E2638] text-xs font-bold text-sky-300">
                        {inv.fromName.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <div className="text-xs font-bold text-slate-100">
                        <span className="text-sky-400">{inv.fromName}</span> convidou você para trabalhar em dupla!
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">Projeto: <span className="font-semibold text-white">{inv.projectName}</span></div>
                      {inv.message && <p className="text-[11px] text-slate-400 italic mt-1">"{inv.message}"</p>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={respondingId === inv.id}
                      onClick={() => handleRespondInvite(inv.id, true)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Aceitar</span>
                    </button>
                    <button
                      type="button"
                      disabled={respondingId === inv.id}
                      onClick={() => handleRespondInvite(inv.id, false)}
                      className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" />
                      <span>Recusar</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === 'profile' && (
        <section className="rounded-2xl border border-[#232B3B] bg-[#121722] p-6 space-y-5 animate-fade-in">
          <div className="flex items-center gap-4 border-b border-[#232B3B] pb-5">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Perfil'}
                referrerPolicy="no-referrer"
                className="h-16 w-16 rounded-full border-2 border-sky-400 object-cover shadow-lg"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-sky-400 bg-[#1E2638] text-xl font-bold text-sky-300">
                {(user?.displayName || user?.email || 'MG').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
                <DolphinIcon className="h-4 w-4 text-sky-400" />
                <span>Membro Verificado Mods Golfo</span>
              </div>
              <h2 className="text-lg font-bold text-slate-100 truncate">{user?.displayName || profile?.fullName || 'Criador Mods Golfo'}</h2>
              <div className="text-xs text-slate-400 truncate">{user?.email}</div>
            </div>
            <button
              type="button"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true);
                try {
                  await signOut();
                } finally {
                  setSigningOut(false);
                }
              }}
              className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-gradient-to-r from-rose-500/15 to-rose-600/20 px-4 py-2.5 text-xs font-bold text-rose-200 transition-all hover:border-rose-400 hover:from-rose-500/25 hover:to-rose-600/30 hover:scale-[1.02] active:scale-[0.98] cursor-pointer disabled:opacity-50 shrink-0 shadow-lg shadow-rose-950/30"
            >
              {signingOut ? <Loader2 className="h-4 w-4 animate-spin text-rose-300" /> : <LogOut className="h-4 w-4 text-rose-300" />}
              <span>Sair da Conta</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
            <div className="rounded-xl border border-[#232B3B] bg-[#0E131C] p-4">
              <div className="text-slate-400">Apelido no App:</div>
              <div className="mt-1 font-semibold text-slate-100">{profile?.nickname || 'Não informado'}</div>
            </div>
            <div className="rounded-xl border border-[#232B3B] bg-[#0E131C] p-4">
              <div className="text-slate-400">Idade:</div>
              <div className="mt-1 font-semibold text-slate-100">{profile?.age ? `${profile.age} anos` : 'Não informada'}</div>
            </div>
            <div className="rounded-xl border border-[#232B3B] bg-[#0E131C] p-4 sm:col-span-2">
              <div className="text-slate-400">Objetivo com o Aplicativo:</div>
              <div className="mt-1 font-semibold text-slate-100">{profile?.appGoal || 'Não informado'}</div>
            </div>
            <div className="rounded-xl border border-[#232B3B] bg-[#0E131C] p-4 sm:col-span-2">
              <div className="text-slate-400">UID de Segurança Firebase:</div>
              <div className="mt-1 font-mono text-[11px] text-emerald-400 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>{user?.uid}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {activeChatCollab && (
        <CollaborationChatModal
          collab={activeChatCollab}
          isOpen={Boolean(activeChatCollab)}
          onClose={() => setActiveChatCollab(null)}
        />
      )}
    </div>
  );
};
