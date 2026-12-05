import React, { useEffect, useRef, useState } from 'react';
import { Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { formatFriendlyFirebaseError } from '../services/firebase.ts';
import { LegalTermsModal } from './LegalTermsModal.tsx';
import { DolphinIcon } from './DolphinIcon.tsx';
import { TurnstileWidget } from './TurnstileWidget.tsx';
import { CustomSelect } from './common/CustomSelect';

const DISCOVERY_OPTIONS = [
  'Vídeos no YouTube / Tutoriais',
  'Indicação de Amigo ou Comunidade',
  'Pesquisa no Google / Web',
  'Redes Sociais (TikTok, Instagram, X)',
  'Outro',
];

const DRAFT_KEY = 'mods_golfo_onboarding_draft';

interface OnboardingDraft {
  fullName?: string;
  age?: string;
  nickname?: string;
  appGoal?: string;
  discoverySource?: string;
  agreed?: boolean;
}

function loadOnboardingDraft(): OnboardingDraft {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) return JSON.parse(raw) as OnboardingDraft;
  } catch {
    // ignore
  }
  return {};
}

function saveOnboardingDraft(partial: OnboardingDraft) {
  try {
    const current = loadOnboardingDraft();
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...current, ...partial }));
  } catch {
    // ignore
  }
}

function clearOnboardingDraft() {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // ignore
  }
}

export const OnboardingModal: React.FC = () => {
  const { user, needsOnboarding, submitOnboarding, signOut } = useAuth();
  const initialDraft = useRef(loadOnboardingDraft()).current;

  const [fullName, setFullName] = useState<string>(
    () => initialDraft.fullName ?? user?.displayName ?? '',
  );
  const [age, setAge] = useState<string>(() => initialDraft.age ?? '');
  const [nickname, setNickname] = useState<string>(
    () => initialDraft.nickname ?? user?.displayName?.split(' ')[0] ?? '',
  );
  const [appGoal, setAppGoal] = useState<string>(() => initialDraft.appGoal ?? '');
  const [discoverySource, setDiscoverySource] = useState<string>(
    () => initialDraft.discoverySource ?? DISCOVERY_OPTIONS[0],
  );
  const [agreed, setAgreed] = useState<boolean>(() => initialDraft.agreed ?? false);
  const [readyOption, setReadyOption] = useState('SIM!!!');

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [legalModalTab, setLegalModalTab] = useState<'terms' | 'privacy' | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  useEffect(() => {
    if (user?.displayName && !fullName) {
      setFullName(user.displayName);
      saveOnboardingDraft({ fullName: user.displayName });
    }
    if (user?.displayName && !nickname) {
      const defaultNick = user.displayName.split(' ')[0] || '';
      setNickname(defaultNick);
      saveOnboardingDraft({ nickname: defaultNick });
    }
  }, [user?.displayName, fullName, nickname]);

  if (!needsOnboarding) return null;

  const handleSubmit = async () => {
    if (submittingRef.current) return;

    if (!agreed) {
      setErrorMsg('Você precisa concordar com os Termos e Condições e a Política de Privacidade para continuar.');
      return;
    }

    const cleanFullName = fullName.trim();
    if (cleanFullName.length < 2 || cleanFullName.length > 100) {
      setErrorMsg('Por favor, informe seu nome completo (entre 2 e 100 caracteres).');
      return;
    }

    const parsedAge = Number(age);
    if (!Number.isInteger(parsedAge) || parsedAge < 5 || parsedAge > 120) {
      setErrorMsg('Por favor, informe uma idade inteira válida entre 5 e 120 anos.');
      return;
    }

    const cleanNickname = nickname.trim();
    if (cleanNickname.length < 2 || cleanNickname.length > 60) {
      setErrorMsg('Por favor, informe como você quer ser chamado (entre 2 e 60 caracteres).');
      return;
    }

    const cleanGoal = appGoal.trim();
    if (cleanGoal.length < 2 || cleanGoal.length > 300) {
      setErrorMsg('Por favor, descreva seu objetivo com pelo menos 2 caracteres (máx. 300).');
      return;
    }

    if (!turnstileToken) {
      setErrorMsg('Complete a verificação Cloudflare Turnstile antes de concluir o cadastro.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      await submitOnboarding({
        fullName: cleanFullName,
        age: parsedAge,
        nickname: cleanNickname,
        appGoal: cleanGoal,
        discoverySource,
        acceptedTerms: true,
        acceptedPrivacy: true,
        turnstileToken,
      });
      clearOnboardingDraft();
      if (user?.uid) {
        try {
          window.localStorage.setItem(`mods_golfo_onboarding_${user.uid}`, 'true');
        } catch {
          // ignore storage error
        }
      }
    } catch (err) {
      setErrorMsg(
        formatFriendlyFirebaseError(err, 'Falha ao salvar dados de cadastro. Tente novamente.'),
      );
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSwitchAccount = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      // Erro já tratado no AuthContext
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bem-vindo ao Mods Golfo - Cadastro Inicial"
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D14]/95 p-4 backdrop-blur-lg animate-fade-in"
      >
        <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-sky-500/40 bg-[#121722] p-4 sm:p-6 shadow-2xl animate-scale-up">
          <div className="flex items-center justify-between gap-3 border-b border-[#232B3B] pb-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500/30 to-blue-600/30 border border-sky-500/50 text-sky-400">
                <DolphinIcon className="h-5 w-5 text-sky-400" />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-slate-100">Bem-vindo ao Mods Golfo!</h2>
                <p className="truncate text-xs text-slate-400">Complete seu cadastro para começar a criar e colaborar.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={signingOut || submitting}
              title="Trocar conta Google"
              className="btn-interactive inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#232B3B] bg-[#171D2B] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-200 disabled:opacity-50"
            >
              {signingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Trocar conta</span>
            </button>
          </div>

          <div
            className="my-3 flex-1 overflow-y-auto pr-2 space-y-4 text-xs"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'TEXTAREA') {
                e.preventDefault();
                void handleSubmit();
              }
            }}
          >
            {/* Termos e Condições */}
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-2">
              <div className="font-semibold text-sky-200">Termos e Condições & Privacidade</div>
              <p className="text-slate-300 leading-relaxed text-[11px]">
                Antes de utilizar o ecossistema Mods Golfo, por favor leia nossos{' '}
                <button
                  type="button"
                  onClick={() => setLegalModalTab('terms')}
                  className="text-sky-400 underline hover:text-sky-300 font-medium"
                >
                  Termos e Condições
                </button>{' '}
                e nossa{' '}
                <button
                  type="button"
                  onClick={() => setLegalModalTab('privacy')}
                  className="text-sky-400 underline hover:text-sky-300 font-medium"
                >
                  Política de Privacidade
                </button>
                .
              </p>
              <label className="flex items-start gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setAgreed(checked);
                    saveOnboardingDraft({ agreed: checked });
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-[#232B3B] bg-[#0B0E14] accent-sky-500 shrink-0"
                />
                <span className="text-slate-200 font-medium leading-tight">
                  Eu concordo com os termos e condições e a política de privacidade do Mods Golfo.
                </span>
              </label>
            </div>

            {/* Nome */}
            <div>
              <label htmlFor="onb-fullname" className="block font-medium text-slate-200">
                Qual é o seu nome completo?
              </label>
              <input
                id="onb-fullname"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={fullName}
                onChange={(e) => {
                  const val = e.target.value;
                  setFullName(val);
                  saveOnboardingDraft({ fullName: val });
                }}
                placeholder="Ex: Carlos Eduardo Silva"
                className="mt-1.5 w-full rounded-lg border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {/* Idade */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="onb-age" className="block font-medium text-slate-200">
                  Quantos anos você tem?
                </label>
                <input
                  id="onb-age"
                  type="number"
                  min={5}
                  max={120}
                  step={1}
                  required
                  value={age}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAge(val);
                    saveOnboardingDraft({ age: val });
                  }}
                  placeholder="Ex: 18"
                  className="mt-1.5 w-full rounded-lg border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              {/* Como quer ser chamado */}
              <div>
                <label htmlFor="onb-nickname" className="block font-medium text-slate-200">
                  Como você quer ser chamado (Apelido)?
                </label>
                <input
                  id="onb-nickname"
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={nickname}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNickname(val);
                    saveOnboardingDraft({ nickname: val });
                  }}
                  placeholder="Ex: DuduMods"
                  className="mt-1.5 w-full rounded-lg border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Objetivo com o aplicativo */}
            <div>
              <label htmlFor="onb-goal" className="block font-medium text-slate-200">
                Qual é o seu objetivo com o aplicativo Mods Golfo?
              </label>
              <textarea
                id="onb-goal"
                rows={2}
                required
                minLength={2}
                maxLength={300}
                value={appGoal}
                onChange={(e) => {
                  const val = e.target.value;
                  setAppGoal(val);
                  saveOnboardingDraft({ appGoal: val });
                }}
                placeholder="Ex: Quero criar meus próprios add-ons de dragões e monstros para jogar com meus amigos no Minecraft Bedrock."
                className="mt-1.5 w-full rounded-lg border border-[#232B3B] bg-[#0B0E14] p-3 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {/* Como descobriu */}
            <div>
              <label className="block font-medium text-slate-200 mb-1">
                Como você descobriu o nosso aplicativo?
              </label>
              <CustomSelect
                ariaLabel="Como você descobriu o nosso aplicativo?"
                value={discoverySource}
                onChange={(val) => {
                  setDiscoverySource(val);
                  saveOnboardingDraft({ discoverySource: val });
                }}
                options={DISCOVERY_OPTIONS.map((opt) => ({
                  value: opt,
                  label: opt,
                }))}
                className="w-full"
              />
            </div>

            {/* Pronto para usar */}
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2">
              <label className="block font-semibold text-emerald-300 mb-1">
                Pronto para usar o aplicativo?
              </label>
              <CustomSelect
                ariaLabel="Pronto para usar o aplicativo?"
                value={readyOption}
                onChange={(val) => setReadyOption(val)}
                options={[
                  { value: 'SIM!!!', label: 'SIM!!! (Verificado e de acordo com os termos)' },
                ]}
                className="w-full"
              />
            </div>

            <TurnstileWidget
              action="onboarding"
              resetKey={turnstileResetKey}
              label="Verificação Cloudflare Turnstile (Cadastro)"
              onToken={setTurnstileToken}
              onError={(msg) => setErrorMsg(msg)}
            />

            {errorMsg && (
              <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-rose-300 animate-fade-in">
                {errorMsg}
              </div>
            )}

            <div className="pt-2">
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={submitting || !agreed || !turnstileToken}
                className="btn-interactive flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 px-5 py-3 text-xs font-bold text-white transition-all hover:from-sky-500 hover:to-emerald-500 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                <span>Acessar o Mods Golfo</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <LegalTermsModal
        isOpen={Boolean(legalModalTab)}
        onClose={() => setLegalModalTab(null)}
        initialTab={legalModalTab || 'terms'}
      />
    </>
  );
};
