import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AddonProject, ProjectTemplateId } from '../types/addon';
import {
  buildAndVerifyExportArchive,
  buildProjectFromImportedArchive,
  inspectAndExtractArchive,
  type InspectedImportArchive,
} from '../utils/packager';
import { PROJECT_TEMPLATES } from '../utils/projectTemplates';

interface ProjectManagerViewProps {
  projects: AddonProject[];
  activeProject: AddonProject | null;
  defaultMinecraftVersion: string;
  onCreateProject: (params: {
    name: string;
    description: string;
    namespace: string;
    templateId: ProjectTemplateId;
    targetMinecraftVersion: string;
  }) => void;
  onOpenProject: (projectId: string) => void;
  onSaveProject: () => void;
  onDuplicateProject: (projectId: string) => void;
  onRenameProject: (projectId: string, nextName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onImportProject: (project: AddonProject) => void;
  onCreateSnapshot: (label: string) => void;
  onRestoreSnapshot: (snapshotId: string) => void;
}

export const ProjectManagerView: React.FC<ProjectManagerViewProps> = ({
  projects,
  activeProject,
  defaultMinecraftVersion,
  onCreateProject,
  onOpenProject,
  onSaveProject,
  onDuplicateProject,
  onRenameProject,
  onDeleteProject,
  onImportProject,
  onCreateSnapshot,
  onRestoreSnapshot,
}) => {
  const [newName, setNewName] = useState('');
  const [newTemplate, setNewTemplate] = useState<ProjectTemplateId>('empty');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [importPreview, setImportPreview] = useState<InspectedImportArchive | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleQuickCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreateProject({
      name: newName.trim(),
      description: '',
      namespace: newName.trim(),
      templateId: newTemplate,
      targetMinecraftVersion: defaultMinecraftVersion,
    });
    setNewName('');
    setStatusMsg('Novo projeto criado e salvo localmente.');
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportPreview(null);
    try {
      const buffer = await file.arrayBuffer();
      const inspected = await inspectAndExtractArchive(buffer, file.name);
      setImportPreview(inspected);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erro ao inspecionar arquivo compactado.');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = () => {
    if (!importPreview) return;
    const restored = buildProjectFromImportedArchive(importPreview);
    onImportProject(restored);
    setStatusMsg(`Projeto "${restored.name}" importado com ${importPreview.validPaths.length} arquivo(s).`);
    setImportPreview(null);
  };

  const handleExportSourceZip = async (proj: AddonProject) => {
    const res = await buildAndVerifyExportArchive(proj, 'zip');
    const blob = new Blob([new Uint8Array(res.bytes)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100">
            Gerenciador de Projetos e Versões
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Gerencie projetos locais em IndexedDB, importe pacotes .zip/.mcaddon/.mcpack com verificação de caminhos e restaure snapshots.
          </p>
        </div>

        <label className="btn-interactive flex min-h-[42px] cursor-pointer items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500">
          <Upload className="h-4 w-4" />
          <span>Importar .ZIP / .MCADDON / .MCPACK</span>
          <input
            type="file"
            accept=".zip,.mcaddon,.mcpack"
            onChange={handleFileImport}
            className="hidden"
          />
        </label>
      </div>

      {statusMsg && (
        <div className="animate-slide-up rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}
      {importError && (
        <div role="alert" className="animate-slide-up rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {importError}
        </div>
      )}

      {/* Import Inspection Drawer */}
      {importPreview && (
        <section className="animate-slide-up rounded-lg border border-sky-500/40 bg-[#121722] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Inspeção de Pacote: {importPreview.detectedName}
              </h2>
              <p className="text-xs text-slate-400">
                Tipo detectado: <span className="font-mono">{importPreview.detectedType}</span> ·{' '}
                {importPreview.validPaths.length} arquivos válidos ·{' '}
                {importPreview.rejectedPaths.length} rejeitados ·{' '}
                {importPreview.conflicts.length} conflitos
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="min-h-[38px] rounded border border-[#232B3B] px-3 py-1.5 text-xs text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importPreview.validPaths.length === 0}
                className="flex min-h-[38px] items-center gap-1.5 rounded bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                <Check className="h-4 w-4" />
                <span>Confirmar Importação</span>
              </button>
            </div>
          </div>

          {importPreview.rejectedPaths.length > 0 && (
            <div className="rounded border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 animate-fade-in">
              Caminhos rejeitados por segurança:{' '}
              {importPreview.rejectedPaths.map((r) => `${r.path} (${r.reason})`).join(', ')}
            </div>
          )}

          <div className="max-h-40 overflow-y-auto rounded border border-[#232B3B] bg-[#0B0E14] p-3 font-mono text-[11px] text-slate-300">
            {importPreview.validPaths.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        </section>
      )}

      {/* Quick Create Project */}
      <form
        onSubmit={handleQuickCreate}
        className="flex flex-col gap-3 rounded-lg border border-[#232B3B] bg-[#121722] p-4 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <label htmlFor="pm-new-name" className="block text-xs font-medium text-slate-300">
            Criar novo projeto rapidamente
          </label>
          <input
            id="pm-new-name"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nome do projeto..."
            className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100"
          />
        </div>
        <div className="sm:w-56">
          <label htmlFor="pm-new-tpl" className="block text-xs font-medium text-slate-300">
            Modelo
          </label>
          <select
            id="pm-new-tpl"
            value={newTemplate}
            onChange={(e) => setNewTemplate(e.target.value as ProjectTemplateId)}
            className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100"
          >
            {PROJECT_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="btn-interactive flex min-h-[38px] items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          <Plus className="h-4 w-4" />
          <span>Novo Projeto</span>
        </button>
      </form>

      {/* Projects List */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5 lg:col-span-7">
          <h2 className="mb-3 text-sm font-semibold text-slate-100">
            Projetos Armazenados ({projects.length})
          </h2>

          {projects.length === 0 ? (
            <p className="text-xs text-slate-400">Nenhum projeto cadastrado.</p>
          ) : (
            <div className="divide-y divide-[#232B3B]">
              {projects.map((proj) => {
                const isCurrent = activeProject?.id === proj.id;
                return (
                  <div key={proj.id} className="space-y-2 rounded-md px-2 -mx-2 py-3.5 first:pt-2 last:pb-2 transition-colors hover:bg-[#171D2B]/40">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        {renamingId === proj.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (renameText.trim()) {
                                onRenameProject(proj.id, renameText.trim());
                              }
                              setRenamingId(null);
                            }}
                            className="flex items-center gap-2 animate-fade-in"
                          >
                            <input
                              type="text"
                              value={renameText}
                              onChange={(e) => setRenameText(e.target.value)}
                              className="rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1 text-xs text-slate-100"
                            />
                            <button type="submit" className="btn-interactive rounded bg-emerald-600 px-2 py-1 text-xs text-white">
                              Salvar
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-slate-100">{proj.name}</span>
                            {isCurrent && (
                              <span className="text-[11px] font-semibold text-emerald-400">Ativo</span>
                            )}
                          </div>
                        )}
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          {proj.namespace} · {proj.targetMinecraftVersion} ·{' '}
                          {Object.keys(proj.files).length} arq ·{' '}
                          {new Date(proj.updatedAt).toLocaleString('pt-BR')}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj.id)}
                          className="btn-interactive flex min-h-[34px] items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-slate-200 hover:bg-[#1E2638]"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>Abrir</span>
                        </button>
                        {isCurrent && (
                          <button
                            type="button"
                            onClick={onSaveProject}
                            className="btn-interactive flex min-h-[34px] items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-emerald-300 hover:bg-[#1E2638]"
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>Salvar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Renomear ${proj.name}`}
                          onClick={() => {
                            setRenamingId(proj.id);
                            setRenameText(proj.name);
                          }}
                          className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded border border-[#232B3B] bg-[#171D2B] text-slate-300 hover:bg-[#1E2638]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Duplicar ${proj.name}`}
                          onClick={() => onDuplicateProject(proj.id)}
                          className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded border border-[#232B3B] bg-[#171D2B] text-slate-300 hover:bg-[#1E2638]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Exportar fonte ZIP de ${proj.name}`}
                          onClick={() => handleExportSourceZip(proj)}
                          className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded border border-[#232B3B] bg-[#171D2B] text-sky-300 hover:bg-[#1E2638]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        {deleteConfirmId === proj.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProject(proj.id);
                              setDeleteConfirmId(null);
                            }}
                            className="min-h-[34px] rounded bg-rose-600 px-2.5 text-xs font-semibold text-white animate-scale-up"
                          >
                            Confirmar exclusão
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Excluir ${proj.name}`}
                            onClick={() => setDeleteConfirmId(proj.id)}
                            className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded border border-[#232B3B] bg-[#171D2B] text-rose-400 hover:bg-[#1E2638]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Version History / Snapshots */}
        <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5 lg:col-span-5">
          <div className="mb-3 flex items-center gap-2">
            <History className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-100">Histórico de Versões</h2>
          </div>

          {!activeProject ? (
            <p className="text-xs text-slate-400">Abra um projeto para gerenciar snapshots.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  placeholder="Nome do ponto de restauração..."
                  className="flex-1 rounded border border-[#232B3B] bg-[#0B0E14] px-3 py-1.5 text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    onCreateSnapshot(snapshotLabel.trim() || 'Checkpoint manual');
                    setSnapshotLabel('');
                  }}
                  className="btn-interactive min-h-[36px] rounded bg-[#171D2B] border border-[#232B3B] px-3 text-xs font-medium text-emerald-300 hover:bg-[#1E2638]"
                >
                  Criar Snapshot
                </button>
              </div>

              {activeProject.snapshots.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Snapshots são criados automaticamente antes de gerações da IA, correções automáticas e manualmente acima.
                </p>
              ) : (
                <div className="divide-y divide-[#232B3B] max-h-80 overflow-y-auto">
                  {activeProject.snapshots.map((snap) => (
                    <div key={snap.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-200">{snap.label}</div>
                        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {new Date(snap.createdAt).toLocaleString('pt-BR')} ·{' '}
                          {Object.keys(snap.files).length} arquivos
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreSnapshot(snap.id);
                          setStatusMsg(`Versão "${snap.label}" restaurada.`);
                        }}
                        className="btn-interactive flex min-h-[34px] shrink-0 items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-slate-200 hover:bg-[#1E2638]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restaurar</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
