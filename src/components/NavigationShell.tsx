import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Box,
  Code2,
  Cpu,
  FolderKanban,
  Globe,
  Home,
  Menu,
  PackageCheck,
  Palette,
  Save,
  Settings,
  ShieldCheck,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type { AddonProject, AppSettings, StudioSection } from '../types/addon';
import { ModelSelectorModal } from './ModelSelectorModal';
import { UserAuthMenu } from './UserAuthMenu';
import { DolphinIcon } from './DolphinIcon';
import { getJson, postJson } from '../utils/apiClient';

export interface NavItem {
  id: StudioSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Painel Inicial', shortLabel: 'Início', icon: Home },
  { id: 'ai-creator', label: 'Criador com IA', shortLabel: 'IA', icon: Wand2 },
  { id: 'community', label: 'Galeria Comunitária', shortLabel: 'Galeria', icon: Globe },
  { id: 'model-studio', label: 'Estúdio 3D', shortLabel: '3D', icon: Box },
  { id: 'texture-lab', label: 'Laboratório de Texturas', shortLabel: 'Texturas', icon: Palette },
  { id: 'code-lab', label: 'Laboratório de Código', shortLabel: 'Código', icon: Code2 },
  { id: 'validator', label: 'Validador', shortLabel: 'Validar', icon: ShieldCheck },
  { id: 'profile-duo', label: 'Perfil & Dupla', shortLabel: 'Dupla', icon: Users },
  { id: 'projects', label: 'Gerenciador de Projetos', shortLabel: 'Projetos', icon: FolderKanban },
  { id: 'export', label: 'Central de Exportação', shortLabel: 'Exportar', icon: PackageCheck },
  { id: 'docs', label: 'Documentação', shortLabel: 'Docs', icon: BookOpen },
  { id: 'settings', label: 'Configurações', shortLabel: 'Config', icon: Settings },
];

export interface BackgroundJobBannerInfo {
  running: boolean;
  finishedStatus: 'idle' | 'completed' | 'error' | 'cancelled';
  projectName: string;
  activeStepLabel: string;
  completedSteps: number;
  totalSteps: number;
  candidateCount: number;
  errorMsg?: string | null;
}

interface NavigationShellProps {
  activeSection: StudioSection;
  onSelectSection: (section: StudioSection) => void;
  activeProject: AddonProject | null;
  onSaveProject: () => void;
  saving: boolean;
  currentModel?: string;
  allowFallback?: boolean;
  modelModalOpen?: boolean;
  onOpenModelModal?: () => void;
  onCloseModelModal?: () => void;
  onModelChange?: (modelId: string) => void;
  onAllowFallbackChange?: (allow: boolean) => void;
  backgroundJob?: BackgroundJobBannerInfo | null;
  onCancelBackgroundJob?: () => void;
  onDismissBackgroundBanner?: () => void;
  onOpenBackgroundJob?: () => void;
  settings?: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  children: React.ReactNode;
}

export const NavigationShell: React.FC<NavigationShellProps> = ({
  activeSection,
  onSelectSection,
  activeProject,
  onSaveProject,
  saving,
  currentModel: controlledModel,
  allowFallback: controlledAllowFallback,
  modelModalOpen: controlledModalOpen,
  onOpenModelModal,
  onCloseModelModal,
  onModelChange,
  onAllowFallbackChange,
  backgroundJob,
  onCancelBackgroundJob,
  onDismissBackgroundBanner,
  onOpenBackgroundJob,
  settings,
  onUpdateSettings,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [internalModalOpen, setInternalModalOpen] = useState(false);
  const [internalModel, setInternalModel] = useState<string>('nvidia/nemotron-3.5-lightning-30b-a3b');
  const [internalAllowFallback, setInternalAllowFallback] = useState<boolean>(false);

  const currentModel = controlledModel ?? internalModel;
  const allowFallback = controlledAllowFallback ?? internalAllowFallback;
  const modelModalOpen = controlledModalOpen ?? internalModalOpen;

  useEffect(() => {
    if (controlledModel !== undefined) return;
    getJson<{ activeOverride?: string | null; effectiveModel?: string; allowFallback?: boolean }>(
      '/api/ai/models-status?probe=false',
    )
      .then((data) => {
        if (data?.activeOverride) {
          setInternalModel(data.activeOverride);
        } else if (data?.effectiveModel) {
          setInternalModel(data.effectiveModel);
        }
        if (typeof data?.allowFallback === 'boolean') {
          setInternalAllowFallback(data.allowFallback);
        }
      })
      .catch(() => {});
  }, [controlledModel]);

  const handleSelectModel = async (modelId: string) => {
    setInternalModel(modelId);
    onModelChange?.(modelId);
    try {
      const data = await postJson<{ activeModel?: string | null }>('/api/ai/select-model', {
        modelId,
        allowFallback,
      });
      if (data.activeModel) {
        setInternalModel(data.activeModel);
        onModelChange?.(data.activeModel);
      }
    } catch {
      // keep client choice locally even if network flickers
    }
  };

  const handleToggleAllowFallback = async (nextAllow: boolean) => {
    setInternalAllowFallback(nextAllow);
    onAllowFallbackChange?.(nextAllow);
    try {
      await postJson('/api/ai/select-model', {
        modelId: currentModel,
        allowFallback: nextAllow,
      });
    } catch {
      // ignore
    }
  };

  const activeNav = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];
  const errorCount = activeProject?.validation.issues.filter((i) => i.severity === 'error').length ?? 0;

  const handleMobileNav = (section: StudioSection) => {
    onSelectSection(section);
    setMobileMenuOpen(false);
  };

  return (
    <div className="flex min-h-screen w-full bg-[#0B0E14] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#232B3B] bg-[#0E131C] md:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-[#232B3B] px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <DolphinIcon className="h-4 w-4 text-sky-400" />
          </div>
          <button
            type="button"
            onClick={() => onSelectSection('dashboard')}
            className="text-left text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap"
          >
            Bedrock Add-on Studio
          </button>
        </div>

        <nav aria-label="Navegação principal" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex min-h-[40px] w-full items-center gap-3 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#171F2E] text-emerald-400 border border-[#2A3549]'
                    : 'text-slate-400 hover:bg-[#141A26] hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.id === 'validator' && errorCount > 0 && (
                  <span className="ml-auto font-mono text-[11px] font-semibold text-rose-400 tabular-nums">
                    {errorCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {activeProject && (
          <div className="border-t border-[#232B3B] p-4 text-xs text-slate-400">
            <div className="truncate font-medium text-slate-200">{activeProject.name}</div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
              <span>{activeProject.targetMinecraftVersion}</span>
              <span aria-hidden="true">·</span>
              <span>{Object.keys(activeProject.files).length} arq</span>
            </div>
          </div>
        )}

        {/* Perfil e autenticação Mods Golfo Firebase */}
        <UserAuthMenu variant="sidebar" />
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-12 md:h-14 items-center justify-between gap-4 border-b border-[#232B3B] bg-[#0E131C] px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu de ferramentas"
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md border border-[#232B3B] text-slate-300 md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="truncate text-sm font-semibold text-slate-100">
              {activeNav.label}
            </span>
            {activeProject && (
              <span className="hidden truncate text-xs text-slate-400 sm:inline">
                / {activeProject.name}
                {activeProject.dirty ? ' (não salvo)' : ''}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Model Selector Button */}
            <button
              type="button"
              onClick={() => (onOpenModelModal ? onOpenModelModal() : setInternalModalOpen(true))}
              aria-label="Selecionar modelo de IA"
              className="flex min-h-[40px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1E2638] whitespace-nowrap"
            >
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden md:inline font-mono">{currentModel}</span>
              <span className="md:hidden font-mono">IA</span>
            </button>

            {activeProject && (
              <button
                type="button"
                onClick={onSaveProject}
                disabled={saving}
                aria-label="Salvar projeto atual"
                className="flex min-h-[40px] items-center gap-2 rounded-md border border-[#2A3549] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1E2638] whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5 text-emerald-400" />
                <span>{saving ? 'Salvando...' : activeProject.dirty ? 'Salvar*' : 'Salvo'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectSection('export')}
              className="flex min-h-[40px] items-center gap-2 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap shrink-0"
            >
              <PackageCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Exportar Add-on</span>
              <span className="sm:hidden">Exportar</span>
            </button>

            {/* Perfil e Logout Mods Golfo Firebase na barra superior */}
            <UserAuthMenu variant="topbar" />
          </div>
        </header>

        {backgroundJob &&
          (backgroundJob.running ||
            (backgroundJob.finishedStatus !== 'idle' && activeSection !== 'ai-creator')) && (
            <div
              role="status"
              aria-live="polite"
              className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs sm:px-6 animate-fade-in ${
                backgroundJob.running
                  ? 'border-[#232B3B] bg-[#121722] text-slate-200'
                  : backgroundJob.finishedStatus === 'completed'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-semibold">
                  {backgroundJob.running
                    ? 'Criando em segundo plano'
                    : backgroundJob.finishedStatus === 'completed'
                      ? 'Criação concluída em segundo plano'
                      : backgroundJob.finishedStatus === 'cancelled'
                        ? 'Criação cancelada'
                        : 'Falha na criação em segundo plano'}
                </span>
                <span aria-hidden="true" className="text-slate-500">
                  ·
                </span>
                <span className="truncate font-mono text-[11px]">
                  {backgroundJob.projectName || 'Add-on'}
                </span>
                {backgroundJob.running && (
                  <>
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>
                    <span className="truncate text-sky-300">{backgroundJob.activeStepLabel}</span>
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">
                      {backgroundJob.completedSteps}/{backgroundJob.totalSteps} etapas ·{' '}
                      {backgroundJob.candidateCount} arq
                    </span>
                  </>
                )}
                {!backgroundJob.running && backgroundJob.finishedStatus === 'completed' && (
                  <>
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>
                    <span className="font-mono text-[11px] tabular-nums">
                      {backgroundJob.candidateCount} arquivo(s) prontos
                    </span>
                  </>
                )}
                {!backgroundJob.running && backgroundJob.errorMsg && (
                  <span className="truncate text-rose-300">· {backgroundJob.errorMsg}</span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {activeSection !== 'ai-creator' && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenBackgroundJob ? onOpenBackgroundJob() : onSelectSection('ai-creator')
                    }
                    className="min-h-[30px] rounded border border-[#2A3549] bg-[#171D2B] px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-[#1E2638] whitespace-nowrap"
                  >
                    Ver Criação
                  </button>
                )}
                {backgroundJob.running && onCancelBackgroundJob && (
                  <button
                    type="button"
                    onClick={onCancelBackgroundJob}
                    className="min-h-[30px] rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 whitespace-nowrap"
                  >
                    Cancelar
                  </button>
                )}
                {!backgroundJob.running && onDismissBackgroundBanner && (
                  <button
                    type="button"
                    onClick={onDismissBackgroundBanner}
                    aria-label="Dispensar aviso de segundo plano"
                    className="min-h-[30px] rounded border border-[#232B3B] bg-[#0E131C] px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 whitespace-nowrap"
                  >
                    Fechar
                  </button>
                )}
              </div>
            </div>
          )}

        {/* Main Viewport */}
        <main className="min-w-0 flex-1 overflow-y-auto p-3 pb-20 sm:p-6 md:pb-6">
          <div key={activeSection} className="animate-view-enter">
            {children}
          </div>
        </main>
      </div>

      {/* Model Selector Dialog Modal */}
      <ModelSelectorModal
        isOpen={modelModalOpen}
        onClose={() => (onCloseModelModal ? onCloseModelModal() : setInternalModalOpen(false))}
        currentModel={currentModel}
        onSelectModel={handleSelectModel}
        allowFallback={allowFallback}
        onToggleAllowFallback={handleToggleAllowFallback}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegação rápida mobile"
        className="fixed bottom-0 left-0 right-0 z-30 grid h-14 grid-cols-4 border-t border-[#232B3B] bg-[#0E131C]/95 backdrop-blur-md md:hidden"
      >
        {(['dashboard', 'ai-creator', 'code-lab'] as StudioSection[]).map((id) => {
          const item = NAV_ITEMS.find((n) => n.id === id)!;
          const Icon = item.icon;
          const active = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleMobileNav(id)}
              className={`btn-interactive flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <Icon className={`h-4 w-4 transition-transform ${active ? 'scale-110' : ''}`} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Mais ferramentas"
          className={`btn-interactive flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            !['dashboard', 'ai-creator', 'code-lab'].includes(activeSection)
              ? 'text-emerald-400'
              : 'text-slate-400'
          }`}
        >
          <Menu className="h-4 w-4" />
          <span>Mais</span>
        </button>
      </nav>

      {/* Mobile Full Tool Drawer */}
      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu de ferramentas do estúdio"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/70 backdrop-blur-xs animate-fade-in md:hidden"
        >
          <div className="flex max-h-[86dvh] flex-col overflow-hidden rounded-t-2xl border-t border-[#232B3B] bg-[#121722] shadow-2xl animate-slide-up">
            <div className="flex shrink-0 items-center justify-between border-b border-[#232B3B] px-4 py-3">
              <span className="text-sm font-semibold text-slate-100">Ferramentas do Estúdio</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="btn-interactive flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md border border-[#232B3B] text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {/* Perfil e Logout Mods Golfo no Drawer Mobile */}
              <UserAuthMenu variant="mobile" className="mb-3.5" />

              <div className="grid grid-cols-1 gap-2 pb-4 sm:grid-cols-2 stagger-children">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = item.id === activeSection;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleMobileNav(item.id)}
                      className={`card-interactive flex min-h-[48px] items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left text-xs font-medium ${
                        active
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-[#232B3B] bg-[#171D2B] text-slate-300'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
