import React, { useState } from 'react';
import {
  Check,
  Code2,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase';
import type { AppSettings } from '../types/addon';
import { isByokPersistentEncryptionSupported } from '../utils/storage';
import { DolphinIcon } from './DolphinIcon';
import { CustomSelect } from './common/CustomSelect';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onClearAllStorage: () => Promise<void>;
  onOpenGolfoArea?: () => void;
  golfoSessionActive?: boolean;
}

const OPENROUTER_POPULAR_MODELS = [
  { id: 'openrouter/auto', label: 'OpenRouter Auto (Roteamento Inteligente)' },
  { id: 'google/gemini-2.5-flash', label: 'Google Gemini 2.5 Flash' },
  { id: 'anthropic/claude-sonnet-4', label: 'Anthropic Claude Sonnet 4' },
  { id: 'deepseek/deepseek-chat-v3-0324:free', label: 'DeepSeek V3 (Gratuito OpenRouter)' },
  { id: 'openai/gpt-4o-mini', label: 'OpenAI GPT-4o Mini' },
  { id: 'qwen/qwen-2.5-coder-32b-instruct', label: 'Qwen 2.5 Coder 32B' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearAllStorage,
  onOpenGolfoArea,
  golfoSessionActive = false,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [showKey, setShowKey] = useState(false);

  const isCustomVersion = !BEDROCK_COMPATIBILITY_REGISTRY.availableMinecraftTargets.includes(
    settings.targetMinecraftVersion,
  );
  const [showCustomInput, setShowCustomInput] = useState(isCustomVersion);

  const apiMode = settings.apiMode ?? 'mods_golfo';
  const isCustomKeyMode = apiMode === 'custom_openrouter' || apiMode === 'custom_nvidia';
  const customApiKey = settings.customApiKey ?? '';
  const customOpenRouterModel = settings.customOpenRouterModel ?? 'openrouter/auto';
  const isCustomModelPreset = OPENROUTER_POPULAR_MODELS.some(
    (m) => m.id === customOpenRouterModel,
  );

  const update = (patch: Partial<AppSettings>) => {
    onUpdateSettings({ ...settings, ...patch });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 animate-view-enter">
      <div className="flex items-center justify-between border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100">
            Configurações do Estúdio
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Chave de API própria (OpenRouter), API oficial do Mods Golfo, compatibilidade Bedrock e editor.
          </p>
        </div>
        {savedNotice && (
          <span className="flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-400 animate-pop-in">
            <Check className="h-4 w-4" />
            Salvo
          </span>
        )}
      </div>

      {/* API Provider & BYOK Section */}
      <section className="space-y-4 rounded-xl border border-[#232B3B] bg-[#121722] p-5 shadow-lg animate-slide-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                Provedor de IA & Chave de API do Cliente
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Escolha conectar sua própria chave (OpenRouter é a melhor opção) ou continuar usando os servidores do Mods Golfo.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 stagger-children">
          {/* Opção 1: OpenRouter (Melhor Opção) */}
          <button
            type="button"
            onClick={() =>
              update({
                apiMode: customApiKey.trim().startsWith('nvapi-')
                  ? 'custom_nvidia'
                  : 'custom_openrouter',
              })
            }
            className={`card-interactive relative flex flex-col justify-between rounded-xl border p-4 text-left ${
              isCustomKeyMode
                ? 'border-emerald-500 bg-emerald-500/10 shadow-md shadow-emerald-500/10'
                : 'border-[#232B3B] bg-[#0B0E14] hover:border-emerald-500/50'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Chave Própria OpenRouter
                </span>
                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                  MELHOR OPÇÃO
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Use sua própria chave da OpenRouter para acesso direto a modelos Claude, Gemini, GPT e DeepSeek sem limites compartilhados.
              </p>
            </div>
            <div className="mt-3 flex items-center justify-between text-[11px] font-medium text-emerald-400">
              <span>{isCustomKeyMode ? 'Selecionado' : 'Usar minha chave'}</span>
              {isCustomKeyMode && <Check className="h-4 w-4" />}
            </div>
          </button>

          {/* Opção 2: Continuar com a API do Mods Golfo e dar prejuízos */}
          <button
            type="button"
            onClick={() =>
              update({
                apiMode: 'mods_golfo',
                modsGolfoLossAcknowledged: true,
              })
            }
            className={`card-interactive relative flex flex-col justify-between rounded-xl border p-4 text-left ${
              apiMode === 'mods_golfo'
                ? 'border-sky-500 bg-sky-500/10 shadow-md shadow-sky-500/10'
                : 'border-[#232B3B] bg-[#0B0E14] hover:border-sky-500/50'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300">
                  <DolphinIcon className="h-4 w-4 animate-float" />
                  API Oficial Mods Golfo
                </span>
                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  GRATUITO
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                Continuar com a API do Mods Golfo e dar prejuízos (usa modelos Golfo AI mantidos pelo estúdio).
              </p>
            </div>
            <div className="mt-3 flex items-center justify-between text-[11px] font-medium text-sky-400">
              <span>
                {apiMode === 'mods_golfo'
                  ? 'Dando prejuízos ao Mods Golfo'
                  : 'Continuar com a API do Mods Golfo e dar prejuízos'}
              </span>
              {apiMode === 'mods_golfo' && <Flame className="h-4 w-4 text-amber-400 animate-pulse" />}
            </div>
          </button>
        </div>

        {isCustomKeyMode ? (
          <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-[#0B0E14] p-4 animate-slide-up">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="custom-openrouter-key" className="text-xs font-semibold text-slate-200">
                Sua Chave de API (OpenRouter recomendada ou chave nvapi-)
              </label>
              <a
                href="https://openrouter.ai/keys"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-interactive inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
              >
                <span>Criar chave na OpenRouter</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="relative flex items-center">
              <input
                id="custom-openrouter-key"
                type={showKey ? 'text' : 'password'}
                value={customApiKey}
                onChange={(e) => {
                  const val = e.target.value;
                  const detectedMode = val.trim().startsWith('nvapi-')
                    ? 'custom_nvidia'
                    : 'custom_openrouter';
                  update({
                    customApiKey: val,
                    apiMode: detectedMode,
                  });
                }}
                placeholder="Cole aqui sua chave sk-or-v1-... (ou nvapi-...)"
                className="w-full rounded-lg border border-[#232B3B] bg-[#121722] py-2.5 pl-3 pr-10 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Ocultar chave' : 'Mostrar chave'}
                className="absolute right-2.5 rounded p-1 text-slate-400 hover:text-slate-200"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {apiMode === 'custom_nvidia' && customApiKey.trim() && (
              <p className="text-[11px] font-medium text-lime-300">
                Chave própria nvapi- detectada! As chamadas serão autenticadas diretamente com sua chave.
              </p>
            )}

            {!isByokPersistentEncryptionSupported() && (
              <div
                role="status"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200"
              >
                Criptografia persistente (WebCrypto AES-GCM / IndexedDB) indisponível neste navegador ou contexto. Por segurança, sua chave própria permanece apenas na memória desta aba e precisará ser reinserida se você recarregar a página.
              </div>
            )}

            {!customApiKey.trim() && (
              <p className="text-[11px] text-amber-300">
                Cole sua chave OpenRouter acima para ativá-la imediatamente, ou clique ao lado para continuar com a API do Mods Golfo e dar prejuízos.
              </p>
            )}

            {apiMode === 'custom_openrouter' && (
              <div className="pt-1">
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  Modelo preferido na OpenRouter
                </label>
                <CustomSelect
                  ariaLabel="Modelo preferido na OpenRouter"
                  value={isCustomModelPreset ? customOpenRouterModel : '__custom__'}
                  onChange={(val) => {
                    if (val === '__custom__') {
                      update({ customOpenRouterModel: 'google/gemini-2.5-pro' });
                    } else {
                      update({ customOpenRouterModel: val });
                    }
                  }}
                  options={[
                    ...OPENROUTER_POPULAR_MODELS.map((m) => ({ value: m.id, label: `${m.label} (${m.id})` })),
                    { value: '__custom__', label: 'Digitar outro ID de modelo OpenRouter...' },
                  ]}
                  className="w-full"
                />

                {!isCustomModelPreset && (
                  <input
                    type="text"
                    value={customOpenRouterModel}
                    onChange={(e) => update({ customOpenRouterModel: e.target.value })}
                    placeholder="Ex: anthropic/claude-3.7-sonnet"
                    className="mt-2 w-full rounded-lg border border-emerald-500/40 bg-[#121722] px-3 py-2 font-mono text-xs text-emerald-300 focus:border-emerald-400 focus:outline-none"
                  />
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-start gap-3 rounded-xl border border-sky-500/30 bg-sky-950/20 p-4 animate-slide-up">
            <DolphinIcon className="mt-0.5 h-6 w-6 shrink-0 animate-float" />
            <div className="text-xs leading-relaxed text-sky-100">
              <div className="font-bold text-sky-300">
                Modo &quot;Continuar com a API do Mods Golfo e dar prejuízos&quot; ativado!
              </div>
              <p className="mt-1 text-slate-300">
                Suas gerações estão usando a infraestrutura gratuita mantida pelo Mods Golfo (
                <span className="font-mono text-sky-300">Golfo AI</span>). Se quiser ainda mais modelos e velocidade dedicada, troque para sua chave própria da{' '}
                <a
                  href="https://openrouter.ai/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-emerald-400 underline hover:text-emerald-300"
                >
                  OpenRouter
                </a>
                .
              </p>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-[#232B3B] bg-[#121722] p-5 animate-slide-up">
        <div>
          <label className="block text-xs font-semibold text-slate-200 mb-1">
            Versão alvo padrão do Minecraft Bedrock
          </label>
          <p className="text-xs text-slate-400 mb-2">
            Define o min_engine_version e format_version padrão ao criar novos projetos.
          </p>
          <CustomSelect
            ariaLabel="Versão alvo padrão do Minecraft Bedrock"
            value={showCustomInput ? '__custom__' : settings.targetMinecraftVersion}
            onChange={(val) => {
              if (val === '__custom__') {
                setShowCustomInput(true);
                if (!settings.targetMinecraftVersion.startsWith('1.26')) {
                  update({ targetMinecraftVersion: '1.26.0' });
                }
              } else {
                setShowCustomInput(false);
                update({ targetMinecraftVersion: val });
              }
            }}
            options={[
              ...BEDROCK_COMPATIBILITY_REGISTRY.availableMinecraftTargets.map((v) => {
                let label = v;
                if (v === '1.26.20') label = `${v} (Confirmada Oficial - Microsoft Creator 2026)`;
                else if (v === '1.21.130') label = `${v} (Confirmada - Mounts of Mayhem)`;
                else if (v === '1.21.120') label = `${v} (Confirmada Estável)`;
                else if (v === '1.21.100') label = `${v} (Confirmada - Game Drop)`;
                else if (v === '1.21.60') label = `${v} (Confirmada - Spring to Life)`;
                else if (v === '1.21.0') label = `${v} (Confirmada - Tricky Trials)`;
                else if (v === '1.20.80') label = `${v} (Confirmada - Armored Paws)`;
                else label = `${v} (Confirmada Estável)`;

                return { value: v, label };
              }),
              { value: '__custom__', label: 'Outra versão confirmada / personalizada...' },
            ]}
            className="w-full max-w-xs"
          />

          {showCustomInput && (
            <div className="mt-2 max-w-xs animate-fade-in">
              <input
                type="text"
                value={settings.targetMinecraftVersion}
                onChange={(e) => update({ targetMinecraftVersion: e.target.value.trim() })}
                placeholder="Ex: 1.21.132, 1.26.25..."
                className="w-full rounded-md border border-emerald-500/50 bg-[#0B0E14] px-3 py-1.5 font-mono text-xs text-emerald-300 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none"
                aria-label="Versão personalizada do Minecraft Bedrock"
              />
            </div>
          )}
        </div>

        <div className="border-t border-[#232B3B] pt-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-200">Salvamento automático (IndexedDB)</div>
            <div className="text-xs text-slate-400">
              Persiste alterações locais automaticamente após uma pausa na edição.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Ativar salvamento automático"
            checked={settings.autosaveEnabled}
            onChange={(e) => update({ autosaveEnabled: e.target.checked })}
            className="h-5 w-5 cursor-pointer accent-emerald-500"
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-200">Intervalo de salvamento automático</div>
          </div>
          <div className="w-36">
            <CustomSelect
              ariaLabel="Intervalo de salvamento automático"
              value={settings.autosaveIntervalMs}
              onChange={(val) => update({ autosaveIntervalMs: Number(val) })}
              options={[
                { value: 1500, label: '1.5 s' },
                { value: 2500, label: '2.5 s' },
                { value: 5000, label: '5.0 s' },
              ]}
            />
          </div>
        </div>

        <div className="border-t border-[#232B3B] pt-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              Validação automática ao salvar
            </div>
            <div className="text-xs text-slate-400">
              Atualiza imediatamente o estado estrutural e de esquema quando alterações são salvas.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Ativar validação automática ao salvar"
            checked={settings.autoValidateOnSave}
            onChange={(e) => update({ autoValidateOnSave: e.target.checked })}
            className="h-5 w-5 cursor-pointer accent-emerald-500"
          />
        </div>

        <div className="border-t border-[#232B3B] pt-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              Modo de baixo desempenho (Mobile / Android econômico)
            </div>
            <div className="text-xs text-slate-400">
              Reduz resolução do renderizador WebGL 3D, desativa sombras e pré-visualização contínua de animação para economizar memória e bateria.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Ativar modo de baixo desempenho"
            checked={settings.lowPerformanceMode}
            onChange={(e) => update({ lowPerformanceMode: e.target.checked })}
            className="h-5 w-5 cursor-pointer accent-emerald-500"
          />
        </div>

        <div className="border-t border-[#232B3B] pt-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-200">Tamanho da fonte no Laboratório de Código</div>
          </div>
          <div className="w-32">
            <CustomSelect
              ariaLabel="Tamanho da fonte do editor"
              value={settings.editorFontSize}
              onChange={(val) => update({ editorFontSize: Number(val) })}
              options={[12, 13, 14, 16].map((sz) => ({ value: sz, label: `${sz} px` }))}
            />
          </div>
        </div>
      </section>

      {/* Developer Mode Section */}
      <section className="space-y-4 rounded-xl border border-amber-500/30 bg-[#121722] p-5 shadow-lg animate-slide-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <Code2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                Modo Desenvolvedor (Acesso Total)
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Ative o modo de desenvolvedor para liberar 5 funções avançadas e garantir acesso total irrestrito a todos os arquivos no editor de código.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Ativar modo de desenvolvedor"
            checked={settings.developerModeEnabled ?? false}
            onChange={(e) => update({ developerModeEnabled: e.target.checked })}
            className="h-5 w-5 cursor-pointer accent-amber-500"
          />
        </div>

        {settings.developerModeEnabled && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-2 animate-fade-in">
            <div className="font-bold flex items-center gap-1.5 text-amber-300">
              <Sparkles className="h-4 w-4" />
              <span>5 Funções de Desenvolvedor Desbloqueadas:</span>
            </div>
            <ul className="list-disc list-inside space-y-1 text-slate-200">
              <li>1. Acesso total irrestrito no Editor de Código para qualquer arquivo (.json, .js, .png, .molang, etc.).</li>
              <li>2. Exportação de projeto bruto e pacotes completos instantâneos.</li>
              <li>3. Injetor rápido de Script API (@minecraft/server) para inicialização de mundos e eventos.</li>
              <li>4. Validador avançado de integridade e esquemas Bedrock.</li>
              <li>5. Console de depuração e telemetria (CLI) em tempo real.</li>
            </ul>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-rose-500/30 bg-[#121722] p-5 space-y-3 animate-slide-up">
        <h2 className="text-sm font-semibold text-rose-300">Armazenamento Local (IndexedDB)</h2>
        <p className="text-xs text-slate-400">
          Remove todos os projetos locais e histórico de exportações armazenados neste navegador. Exporte seus projetos antes de continuar.
        </p>
        {confirmReset ? (
          <div className="flex items-center gap-2 animate-fade-in">
            <button
              type="button"
              onClick={async () => {
                await onClearAllStorage();
                setConfirmReset(false);
              }}
              className="btn-interactive min-h-[38px] rounded-md bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white"
            >
              Confirmar limpeza total
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="btn-interactive min-h-[38px] rounded-md border border-[#232B3B] px-4 py-1.5 text-xs text-slate-300"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="btn-interactive flex min-h-[38px] items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Limpar Dados Locais</span>
          </button>
        )}
      </section>

      {onOpenGolfoArea && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sky-500/30 bg-[#121722] p-5 animate-slide-up">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100">Área Golfo</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Área restrita exclusivamente para o desenvolvedor do aplicativo gerenciar reformas e usuários.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenGolfoArea}
            className="btn-interactive inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-sky-500/50 bg-sky-600/20 px-4 py-2 text-xs font-bold text-sky-200 hover:bg-sky-600/30"
          >
            <KeyRound className="h-3.5 w-3.5 text-sky-300" />
            <span>{golfoSessionActive ? 'Área Golfo (Painel Ativo)' : 'Área Golfo'}</span>
          </button>
        </section>
      )}
    </div>
  );
};
