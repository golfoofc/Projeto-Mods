import React, { useEffect, useRef, useState } from 'react';
import { Send, X, Users, MessageSquare } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  db,
  formatFriendlyFirebaseError,
  sendCollaborationMessage,
  type CollaborationInvite,
  type CollaborationMessage,
} from '../services/firebase.ts';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';

interface CollaborationChatModalProps {
  collab: CollaborationInvite;
  isOpen: boolean;
  onClose: () => void;
}

export const CollaborationChatModal: React.FC<CollaborationChatModalProps> = ({
  collab,
  isOpen,
  onClose,
}) => {
  const { user } = useAuth();
  const [messages, setMessages] = useState<CollaborationMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen || !collab.id) return;
    const q = query(
      collection(db, 'collaborations', collab.id, 'messages'),
      orderBy('createdAt', 'asc'),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: CollaborationMessage[] = [];
        snapshot.forEach((docSnap) => {
          items.push({ id: docSnap.id, ...docSnap.data() } as CollaborationMessage);
        });
        setMessages(items);
        setChatError(null);
      },
      (err) => {
        console.warn('[Mods Golfo Chat] Falha no listener de mensagens:', err?.message || String(err));
        setChatError('Não foi possível atualizar as mensagens do chat no momento.');
      },
    );
    return () => unsubscribe();
  }, [isOpen, collab.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!isOpen || !user) return null;

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputText.trim();
    if (!text || sending) return;

    setSending(true);
    setChatError(null);
    setInputText('');
    try {
      await sendCollaborationMessage(collab.id, collab.participantUids, text, user);
    } catch (err) {
      setInputText(text);
      setChatError(formatFriendlyFirebaseError(err, 'Não foi possível enviar a mensagem. Tente novamente.'));
    } finally {
      setSending(false);
    }
  };

  const partnerName = collab.fromUid === user.uid ? collab.toName : collab.fromName;
  const partnerPhoto = collab.fromUid === user.uid ? collab.toPhotoURL : collab.fromPhotoURL;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bate-papo da Dupla Mods Golfo"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md animate-fade-in"
    >
      <div className="flex h-[90dvh] sm:h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-emerald-500/40 bg-[#121722] shadow-2xl animate-scale-up">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#232B3B] px-5 py-4">
          <div className="flex items-center gap-3">
            {partnerPhoto ? (
              <img
                src={partnerPhoto}
                alt={partnerName}
                referrerPolicy="no-referrer"
                className="h-10 w-10 rounded-full border-2 border-emerald-400 object-cover"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-emerald-400 bg-[#1E2638] text-sm font-bold text-emerald-300">
                {partnerName.charAt(0).toUpperCase()}
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                <Users className="h-3.5 w-3.5" />
                <span>Projeto em Dupla · Mods Golfo</span>
              </div>
              <h2 className="text-sm font-bold text-slate-100">{collab.projectName}</h2>
              <div className="text-[11px] text-slate-400">Parceiro(a): <span className="text-slate-200">{partnerName}</span></div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#232B3B] text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Messages Stream */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#0B0E14]">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center py-10 text-slate-500 text-xs animate-fade-in">
              <MessageSquare className="h-8 w-8 text-emerald-500/40 mb-2" />
              <p>Iniciem a conversa! Discutam ideias e evoluam o add-on juntos.</p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = msg.senderUid === user.uid;
              return (
                <div key={msg.id} className={`flex flex-col animate-fade-in ${isMe ? 'items-end' : 'items-start'}`}>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mb-1 px-1">
                    <span className="font-semibold text-slate-300">{msg.senderName}</span>
                  </div>
                  <div
                    className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                      isMe
                        ? 'bg-emerald-600 text-white rounded-br-xs'
                        : 'bg-[#1E2638] text-slate-100 rounded-bl-xs border border-[#232B3B]'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {chatError && (
          <div role="alert" className="border-t border-rose-500/30 bg-rose-500/10 px-4 py-2 text-[11px] text-rose-300 animate-fade-in">
            {chatError}
          </div>
        )}

        {/* Footer Composer */}
        <form onSubmit={handleSendMessage} className="border-t border-[#232B3B] p-3.5 bg-[#121722] flex items-center gap-2">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Digite sua mensagem para a dupla..."
            className="flex-1 rounded-xl border border-[#232B3B] bg-[#0B0E14] px-4 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!inputText.trim() || sending}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span>Enviar</span>
          </button>
        </form>
      </div>
    </div>
  );
};
