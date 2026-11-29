import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Code2,
  FolderOpen,
  History,
  MessageSquarePlus,
  PackageCheck,
  Palette,
  Paperclip,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Wand2,
} from 'lucide-react';
import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase';
import type {
  AddonProject,
  ExportRecord,
  ProjectFile,
  ProjectTemplateId,
  StudioSection,
} from '../types/addon';
import { PROJECT_TEMPLATES } from '../utils/projectTemplates';
import { slugifyIdentifier } from '../utils/pathUtils';
import {
  convertAttachmentToProjectFile,
  readFileAsAttachment,
} from '../utils/fileAttachment';

interface DashboardViewProps {
  projects: AddonProject[];
  activeProject: AddonProject | null;
  exportHistory: ExportRecord[];
  memoryHistoryCount?: number;
  defaultMinecraftVersion: string;
  onCreateProject: (params: {
    name: string;
    description: string;
    namespace: string;
    templateId: ProjectTemplateId;
    targetMinecraftVersion: string;
  }) => void;
  onOpenProject: (projectId: string) => void;
  onNavigate: (section: StudioSection, filePath?: string) => void;
  onOpenProgressionMode?: () => void;
  onOpenMemoryHistory?: () => void;
  onRunValidation: () => void;
  onAttachFilesToProject?: (files: Record<string, ProjectFile>, label: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  projects,
  activeProject,
  exportHistory,
  memoryHistoryCount = 0,
  defaultMinecraftVersion,
  onCreateProject,
  onOpenProject,
  onNavigate,
  onOpenProgressionMode,
  onOpenMemoryHistory,
  onRunValidation,
  onAttachFilesToProject,
}) => {
  const [name, setName] = useState('');
  const [namespace, setNamespace] = useState('');
  const [description, setDescription] = useState('');
  const [templateId, setTemplateId] = useState<ProjectTemplateId>('empty');
  const [targetVersion, setTargetVersion] = useState(defaultMinecraftVersion);
  const [isCustomVersion, setIsCustomVersion] = useState(
    !BEDROCK_COMPATIBILITY_REGISTRY.availableMinecraftTargets.includes(defaultMinecraftVersion),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !onAttachFilesToProject) return;

    const filesRecord: Record<string, ProjectFile> = {};
    const names: string[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const rawFile = fileList[i];
      try {
        const att = await readFileAsAttachment(rawFile);
        const pf = convertAttachmentToProjectFile(att);
        filesRecord[pf.path] = pf;
        names.push(att.name);
      } catch (err) {
        console.warn('Falha ao processar arquivo anexado:', err instanceof Error ? err.message : String(err));
        setFormError('Alguns arquivos não puderam ser lidos. Verifique o formato e tente novamente.');
      }
    }

    if (Object.keys(filesRecord).length > 0) {
      onAttachFilesToProject(
        filesRecord,
        `Anexar ${names.length} arquivo(s): ${names.slice(0, 3).join(', ')}${names.length > 3 ? '...' : ''}`,
      );
      setAttachmentNotice(
        `${names.length} arquivo(s) anexado(s) e adicionado(s) ao projeto com sucesso via Gerenciador!`,
      );
      setTimeout(() => setAttachmentNotice(null), 5000);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError('Informe um nome para o novo projeto.');
      return;
    }
    const finalVersion = targetVersion.trim() || BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion;
    setFormError(null);
    onCreateProject({
      name: trimmed,
      description: description.trim(),
      namespace: slugifyIdentifier(namespace.trim() || trimmed, 'studio_addon'),
      templateId,
      targetMinecraftVersion: finalVersion,
    });
    setName('');
    setNamespace('');
    setDescription('');
  };

  const recentFiles = activeProject
    ? Object.values(activeProject.files)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 6)
    : [];

  const totalFiles = activeProject ? Object.keys(activeProject.files).length : 0;
  const textureCount = activeProject
    ? Object.keys(activeProject.files).filter((p) => p.endsWith('.png')).length
    : 0;
  const errorCount = activeProject
    ? activeProject.validation.issues.filter((i) => i.severity === 'error').length
    : 0;
  const warningCount = activeProject
    ? activeProject.validation.issues.filter((i) => i.severity === 'warning').length
    : 0;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header & Quick Actions */}
      <section className="flex flex-col justify-between gap-4 border-b border-[#232B3B] pb-5 lg:flex-row lg:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">
            Painel de Desenvolvimento Bedrock
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Crie, edite, valide e empacote Add-ons compatíveis com Minecraft Bedrock Edition{' '}
            <span className="font-mono text-slate-300">{defaultMinecraftVersion}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('ai-creator')}
            className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Wand2 className="h-4 w-4" />
            <span>Criar com IA</span>
          </button>
          {activeProject && totalFiles > 0 && onOpenProgressionMode && (
            <button
              type="button"
              onClick={onOpenProgressionMode}
              className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
            >
              <MessageSquarePlus className="h-4 w-4" />
              <span>Progressão de Conversa</span>
            </button>
          )}
          {onOpenMemoryHistory && (
            <button
              type="button"
              onClick={onOpenMemoryHistory}
              className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#171D2B]"
            >
              <History className="h-4 w-4 text-sky-400" />
              <span className="tabular-nums">Memória ({memoryHistoryCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('code-lab')}
            className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#171D2B]"
          >
            <Code2 className="h-4 w-4 text-sky-400" />
            <span>Editor de Código</span>
          </button>
          <button
            type="button"
            onClick={onRunValidation}
            disabled={!activeProject}
            className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#171D2B] disabled:opacity-40"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>Validar Agora</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#171D2B]"
          >
            <FolderOpen className="h-4 w-4 text-slate-300" />
            <span>Importar Pacote</span>
          </button>
          {activeProject && onAttachFilesToProject && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              title="Abre o gerenciador nativo de arquivos para anexar itens ao projeto ativo"
            >
              <Paperclip className="h-4 w-4 text-emerald-400" />
              <span>Anexar Arquivos</span>
            </button>
          )}
        </div>
      </section>

      {attachmentNotice && (
        <div className="animate-slide-up flex items-center justify-between rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          <span>{attachmentNotice}</span>
          <button
            type="button"
            onClick={() => setAttachmentNotice(null)}
            className="ml-2 font-semibold text-emerald-400 hover:text-emerald-200"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Stats Strip (tabular numerals, clean hairline border) */}
      <section className="stagger-children grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs font-medium text-slate-400">Projetos locais</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100 tabular-nums">
            {projects.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Armazenados em IndexedDB</div>
        </div>

        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs font-medium text-slate-400">Arquivos do projeto ativo</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100 tabular-nums">
            {totalFiles}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {textureCount} texturas PNG incluídas
          </div>
        </div>

        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs font-medium text-slate-400">Estado da validação</div>
          <div className="mt-1.5 flex items-center gap-2 text-base font-semibold">
            {!activeProject ? (
              <span className="text-slate-400">Sem projeto</span>
            ) : errorCount > 0 ? (
              <>
                <ShieldAlert className="h-5 w-5 text-rose-400" />
                <span className="font-mono text-rose-400 tabular-nums">{errorCount} erros</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-5 w-5 text-emerald-400" />
                <span className="text-emerald-400">Estrutura válida</span>
              </>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {activeProject ? `${warningCount} avisos · Não testado no jogo` : 'Selecione um projeto'}
          </div>
        </div>

        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs font-medium text-slate-400">Exportações geradas</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100 tabular-nums">
            {exportHistory.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">MCPACK / MCADDON / ZIP</div>
        </div>
      </section>

      {/* Main Split: Create Project from Templates + Active & Recent Projects */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Create New Project + 10 Templates */}
        <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5 xl:col-span-7">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-100">Criar Novo Projeto</h2>
              <p className="text-xs text-slate-400">
                Escolha um modelo estruturado com manifests e UUIDs exclusivos.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="dash-proj-name" className="block text-xs font-medium text-slate-300">
                  Nome do Add-on
                </label>
                <input
                  id="dash-proj-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Golfinho Oceânico"
                  className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="dash-proj-ns" className="block text-xs font-medium text-slate-300">
                  Namespace (opcional)
                </label>
                <input
                  id="dash-proj-ns"
                  type="text"
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  placeholder="Ex: oceano_pack"
                  className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="dash-proj-ver" className="block text-xs font-medium text-slate-300">
                  Minecraft Bedrock alvo
                </label>
                <select
                  id="dash-proj-ver"
                  value={isCustomVersion ? '__custom__' : targetVersion}
                  onChange={(e) => {
                    if (e.target.value === '__custom__') {
                      setIsCustomVersion(true);
                      if (!targetVersion.startsWith('1.26')) {
                        setTargetVersion('1.26.0');
                      }
                    } else {
                      setIsCustomVersion(false);
                      setTargetVersion(e.target.value);
                    }
                  }}
                  className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 font-mono text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  {BEDROCK_COMPATIBILITY_REGISTRY.availableMinecraftTargets.map((v) => {
                    let label = v;
                    if (v === '1.26.20') label = `${v} (Confirmada Oficial - Microsoft Creator 2026)`;
                    else if (v === '1.21.130') label = `${v} (Confirmada - Mounts of Mayhem)`;
                    else if (v === '1.21.120') label = `${v} (Confirmada Estável)`;
                    else if (v === '1.21.100') label = `${v} (Confirmada - Game Drop)`;
                    else if (v === '1.21.60') label = `${v} (Confirmada - Spring to Life)`;
                    else if (v === '1.21.0') label = `${v} (Confirmada - Tricky Trials)`;
                    else if (v === '1.20.80') label = `${v} (Confirmada - Armored Paws)`;
                    else label = `${v} (Confirmada Estável)`;

                    return (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    );
                  })}
                  <option value="__custom__">Outra versão confirmada / personalizada...</option>
                </select>
                {isCustomVersion && (
                  <div className="mt-2 animate-fade-in">
                    <input
                      type="text"
                      value={targetVersion}
                      onChange={(e) => setTargetVersion(e.target.value.trim())}
                      placeholder="Ex: 1.21.132, 1.26.25..."
                      className="w-full rounded-md border border-emerald-500/50 bg-[#0E131C] px-3 py-1.5 font-mono text-xs text-emerald-300 placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none"
                      aria-label="Versão personalizada do Minecraft Bedrock"
                    />
                    <span className="mt-1 block text-[11px] text-slate-500">
                      O Studio gera min_engine_version e validações de acordo com a versão informada.
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="dash-proj-desc" className="block text-xs font-medium text-slate-300">
                Descrição
              </label>
              <input
                id="dash-proj-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Breve descrição exibida no manifest.json dentro do Minecraft"
                className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-300">Modelo do projeto</span>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {PROJECT_TEMPLATES.map((tpl) => {
                  const selected = templateId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setTemplateId(tpl.id)}
                      className={`card-interactive flex flex-col rounded-md border p-3 text-left ${
                        selected
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : 'border-[#232B3B] bg-[#0E131C] hover:border-[#334057]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100">{tpl.title}</span>
                        <span className="font-mono text-[11px] text-slate-400">{tpl.packs}</span>
                      </div>
                      <span className="mt-1 text-xs leading-snug text-slate-400">
                        {tpl.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {formError && (
              <p role="alert" className="animate-slide-up text-xs font-medium text-rose-400">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-end">
              <button
                type="submit"
                className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Plus className="h-4 w-4" />
                <span>Criar e Abrir Projeto</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right Column: Recent Projects, Modified Files & Export History */}
        <div className="space-y-6 xl:col-span-5">
          {/* Recent Projects */}
          <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-100">Projetos Recentes</h2>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
              >
                Ver todos
              </button>
            </div>

            {projects.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhum projeto salvo ainda. Crie um projeto ao lado ou importe um .mcaddon/.zip.
              </p>
            ) : (
              <div className="divide-y divide-[#232B3B]">
                {projects.slice(0, 5).map((proj) => {
                  const isCurrent = activeProject?.id === proj.id;
                  return (
                    <div
                      key={proj.id}
                      className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-slate-100">
                            {proj.name}
                          </span>
                          {isCurrent && (
                            <span className="text-[11px] font-medium text-emerald-400">Ativo</span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                          <span>{proj.targetMinecraftVersion}</span>
                          <span aria-hidden="true">·</span>
                          <span>{Object.keys(proj.files).length} arquivos</span>
                          <span aria-hidden="true">·</span>
                          <span>{new Date(proj.updatedAt).toLocaleDateString('pt-BR')}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id)}
                        aria-label={`Abrir projeto ${proj.name}`}
                        className="flex min-h-[38px] items-center gap-1 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]"
                      >
                        <span>Abrir</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recently Modified Files */}
          <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-100">
                Arquivos Modificados Recentemente
              </h2>
              {activeProject && onAttachFilesToProject && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>Anexar Arquivos</span>
                </button>
              )}
            </div>
            {recentFiles.length === 0 ? (
              <p className="text-xs text-slate-400">Nenhum arquivo no projeto ativo.</p>
            ) : (
              <div className="divide-y divide-[#232B3B]">
                {recentFiles.map((file) => {
                  const targetSection: StudioSection = file.path.endsWith('.png')
                    ? 'texture-lab'
                    : file.path.endsWith('.geo.json')
                      ? 'model-studio'
                      : 'code-lab';
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => onNavigate(targetSection, file.path)}
                      className="flex w-full items-center justify-between gap-3 py-2 text-left transition-colors hover:text-emerald-300"
                    >
                      <span className="truncate font-mono text-xs text-slate-200">{file.path}</span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                        {new Date(file.updatedAt).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Export History */}
          <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-100">Histórico de Exportações</h2>
              <button
                type="button"
                onClick={() => onNavigate('export')}
                className="flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                <span>Central</span>
              </button>
            </div>
            {exportHistory.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhuma exportação realizada ainda. Exporte em .mcpack, .mcaddon ou .zip pela Central de Exportação.
              </p>
            ) : (
              <div className="divide-y divide-[#232B3B]">
                {exportHistory.slice(0, 4).map((rec) => (
                  <div key={rec.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-slate-200">{rec.filename}</div>
                      <div className="text-slate-500 tabular-nums">
                        {rec.projectName} · {rec.fileCount} arq · {(rec.byteSize / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-emerald-400">
                      {rec.verified ? 'Verificado' : 'Gerado'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Studio Modules Strip */}
      <section className="stagger-children grid grid-cols-1 gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => onNavigate('model-studio')}
          className="card-interactive flex items-center justify-between rounded-lg border border-[#232B3B] bg-[#121722] p-4 text-left hover:border-[#334057]"
        >
          <div>
            <div className="text-sm font-semibold text-slate-100">Estúdio de Modelos 3D</div>
            <div className="mt-1 text-xs text-slate-400">
              Visualização Three.js, ossos, cubos e mapeamento UV.
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('texture-lab')}
          className="card-interactive flex items-center justify-between rounded-lg border border-[#232B3B] bg-[#121722] p-4 text-left hover:border-[#334057]"
        >
          <div>
            <div className="text-sm font-semibold text-slate-100">Laboratório de Texturas</div>
            <div className="mt-1 text-xs text-slate-400">
              Editor pixel a pixel em camadas e geração real de PNG.
            </div>
          </div>
          <Palette className="h-4 w-4 shrink-0 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('docs')}
          className="card-interactive flex items-center justify-between rounded-lg border border-[#232B3B] bg-[#121722] p-4 text-left hover:border-[#334057]"
        >
          <div>
            <div className="text-sm font-semibold text-slate-100">Base de Compatibilidade</div>
            <div className="mt-1 text-xs text-slate-400">
              Versões oficiais de manifests, JSONs e Script API.
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
        </button>
      </section>

      {/* Hidden file input for native file manager document picker (no camera/gallery) */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".json,.geo.json,.png,.js,.ts,.lang,.txt,.mcpack,.mcaddon,.zip,*/*"
        onChange={handleFilesSelected}
        className="hidden"
      />
    </div>
  );
};
