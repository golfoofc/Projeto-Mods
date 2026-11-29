import React from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { DolphinIcon } from './DolphinIcon';

interface LegalTermsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'terms' | 'privacy';
}

export const LegalTermsModal: React.FC<LegalTermsModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'terms',
}) => {
  const [tab, setTab] = React.useState<'terms' | 'privacy'>(initialTab);

  React.useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Termos e Condições e Política de Privacidade"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md animate-fade-in"
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-sky-500/30 bg-[#121722] p-4 sm:p-6 shadow-2xl animate-scale-up">
        <div className="flex items-center justify-between border-b border-[#232B3B] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 border border-sky-500/40 text-sky-400">
              <DolphinIcon className="h-4 w-4 text-sky-400" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">Documentação Legal — Mods Golfo</h2>
              <p className="text-xs text-slate-400">Termos de Uso e Política de Privacidade da Plataforma</p>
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

        <div className="my-3 flex gap-2 border-b border-[#232B3B] pb-3">
          <button
            type="button"
            onClick={() => setTab('terms')}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              tab === 'terms'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'bg-[#171D2B] text-slate-400 hover:text-slate-200'
            }`}
          >
            Termos e Condições
          </button>
          <button
            type="button"
            onClick={() => setTab('privacy')}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              tab === 'privacy'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'bg-[#171D2B] text-slate-400 hover:text-slate-200'
            }`}
          >
            Política de Privacidade
          </button>
        </div>

        <div key={tab} className="my-2 flex-1 overflow-y-auto pr-2 space-y-4 text-xs leading-relaxed text-slate-300 animate-fade-in">
          {tab === 'terms' ? (
            <>
              <h3 className="text-sm font-bold text-slate-100">1. Termos e Condições de Uso do Mods Golfo</h3>
              <p>
                Bem-vindo ao <strong>Mods Golfo</strong>. Ao acessar ou utilizar nossa plataforma de criação de add-ons para Minecraft Bedrock, você concorda expressamente com estes Termos e Condições.
              </p>
              <h4 className="font-semibold text-slate-200">2. Uso Adequado e Boa Convivência</h4>
              <p>
                O Mods Golfo é uma ferramenta criativa e colaborativa. Os usuários comprometem-se a não utilizar a plataforma para gerar conteúdo malicioso, ofensivo, violando direitos autorais de terceiros ou termos da Mojang Studios / Microsoft Corporation.
              </p>
              <h4 className="font-semibold text-slate-200">3. Propriedade Intelectual dos Add-ons</h4>
              <p>
                Os mods, comportamentos (Behavior Packs), pacotes de recursos (Resource Packs) e modelos 3D criados por você na plataforma pertencem aos respectivos criadores. O Mods Golfo fornece a infraestrutura técnica e de inteligência artificial para o desenvolvimento.
              </p>
              <h4 className="font-semibold text-slate-200">4. Trabalho em Dupla e Compartilhamento</h4>
              <p>
                O modo de colaboração em dupla permite o envio de convites e sincronização de projetos entre usuários cadastrados. Apenas pares convidados e aceitos possuem acesso ao chat interno e arquivos compartilhados.
              </p>
            </>
          ) : (
            <>
              <h3 className="text-sm font-bold text-slate-100">1. Política de Privacidade do Mods Golfo</h3>
              <p>
                Sua privacidade é fundamental para nós. Esta Política de Privacidade descreve como coletamos, usamos e protegemos suas informações quando você utiliza o Mods Golfo com sua conta Google.
              </p>
              <h4 className="font-semibold text-slate-200">2. Dados Coletados</h4>
              <p>
                Durante o login com o Google, coletamos seu <strong>e-mail</strong>, <strong>nome de exibição</strong> e <strong>foto de perfil</strong> para fins de identificação da autoria nos projetos e gerenciamento do perfil e convites em dupla.
              </p>
              <h4 className="font-semibold text-slate-200">3. Armazenamento e Segurança</h4>
              <p>
                Seus dados de perfil e projetos são armazenados de forma segura utilizando Google Firebase e Firestore com regras rigorosas de isolamento por UID (Propriedade e Acesso Restrito).
              </p>
              <h4 className="font-semibold text-slate-200">4. Seus Direitos</h4>
              <p>
                Você pode solicitar a exclusão de seus dados ou encerrar sua sessão a qualquer momento através do menu de perfil da plataforma.
              </p>
            </>
          )}
        </div>

        <div className="border-t border-[#232B3B] pt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-sky-500"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Entendido</span>
          </button>
        </div>
      </div>
    </div>
  );
};
