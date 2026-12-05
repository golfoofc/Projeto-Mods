import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FileCode2,
  FilePlus,
  FolderTree,
  GitCompare,
  Loader2,
  Pencil,
  Redo2,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { AddonProject, ProjectFile } from '../types/addon';
import { inferMimeType, isBinaryExtension, normalizeProjectPath } from '../utils/pathUtils';
import { postJson } from '../utils/apiClient';
import { DiffPreviewModal } from './DiffPreviewModal';
import { MonacoCodeEditor, type MonacoEditorHandle } from './MonacoCodeEditor';
import { AiFileTipsCard } from './AiFileTipsCard';

interface CodeLabViewProps {
  project: AddonProject | null;
  activeModel?: string;
  allowFallback?: boolean;
  initialFilePath?: string | null;
  initialRevealLine?: number | null;
  fontSize: number;
  developerModeEnabled?: boolean;
  onUpdateFile: (path: string, file: ProjectFile) => void;
  onDeleteFile: (path: string) => void;
  onRenameFile: (oldPath: string, newPath: string) => void;
  onOpenTextureLab: (path: string) => void;
  onOpenModelStudio: (path: string) => void;
}

export const CodeLabView: React.FC<CodeLabViewProps> = ({
  project,
  activeModel,
  allowFallback,
  initialFilePath,
  initialRevealLine,
  fontSize,
  developerModeEnabled = false,
  onUpdateFile,
  onDeleteFile,
  onRenameFile,
  onOpenTextureLab,
  onOpenModelStudio,
}) => {
  const allPaths = useMemo(
    () => (project ? Object.keys(project.files).sort() : []),
    [project],
  );

  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activePath, setActivePath] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showMobileTree, setShowMobileTree] = useState(false);

  // Create / rename file modals inline
  const [newFilePrompt, setNewFilePrompt] = useState(false);
  const [newFilePath, setNewFilePath] = useState('behavior_pack/scripts/custom.js');
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  // AI & Diff
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiInstruction, setAiInstruction] = useState('');
  const [diffModal, setDiffModal] = useState<{
    title: string;
    path: string;
    before: string;
    after: string;
    onConfirm?: () => void;
  } | null>(null);

  const editorHandleRef = useRef<MonacoEditorHandle | null>(null);

  useEffect(() => {
    if (!project) return;
    if (initialFilePath && project.files[initialFilePath]) {
      setActivePath(initialFilePath);
      setOpenTabs((prev) => (prev.includes(initialFilePath) ? prev : [...prev, initialFilePath]));
      if (initialRevealLine) {
        setTimeout(() => editorHandleRef.current?.revealLine(initialRevealLine, 1), 120);
      }
      return;
    }
    if (!activePath || !project.files[activePath]) {
      const first =
        allPaths.find((p) => p === 'behavior_pack/manifest.json') ?? allPaths[0] ?? '';
      if (first) {
        setActivePath(first);
        setOpenTabs((prev) => (prev.includes(first) ? prev : [first]));
      }
    }
  }, [project, initialFilePath, initialRevealLine, allPaths, activePath]);

  const filteredPaths = useMemo(() => {
    if (!project) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allPaths;
    return allPaths.filter((p) => {
      if (p.toLowerCase().includes(q)) return true;
      const f = project.files[p];
      if (f.kind === 'text' && f.content?.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [allPaths, project, searchQuery]);

  if (!project) {
    return (
      <div className="animate-scale-up mx-auto max-w-4xl rounded-lg border border-[#232B3B] bg-[#121722] p-8 text-center">
        <p className="text-sm text-slate-300">
          Nenhum projeto aberto. Crie ou abra um projeto no Painel Inicial para editar arquivos.
        </p>
      </div>
    );
  }

  const activeFile = activePath ? project.files[activePath] : undefined;

  const openFile = (path: string) => {
    setActivePath(path);
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setShowMobileTree(false);
    setAiNote(null);
  };

  const closeTab = (path: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t !== path);
      if (activePath === path) {
        setActivePath(next[next.length - 1] ?? '');
      }
      return next;
    });
  };

  const handleCreateFile = (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      const clean = normalizeProjectPath(newFilePath);
      if (project.files[clean]) {
        setActionError('Já existe um arquivo com este caminho.');
        return;
      }
      const defaultContent = clean.endsWith('.json')
        ? '{\n  \n}\n'
        : clean.endsWith('.js')
          ? `import { world } from '@minecraft/server';\n\n`
          : '';
      onUpdateFile(clean, {
        path: clean,
        kind: 'text',
        content: defaultContent,
        mimeType: inferMimeType(clean),
        updatedAt: Date.now(),
        userModified: true,
      });
      setNewFilePrompt(false);
      openFile(clean);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Caminho inválido.');
    }
  };

  const handleDuplicateFile = (path: string) => {
    const orig = project.files[path];
    if (!orig) return;
    const dotIdx = path.lastIndexOf('.');
    const copyPath =
      dotIdx > 0 ? `${path.slice(0, dotIdx)}_copia${path.slice(dotIdx)}` : `${path}_copia`;
    onUpdateFile(copyPath, {
      ...orig,
      path: copyPath,
      updatedAt: Date.now(),
      userModified: true,
    });
    openFile(copyPath);
  };

  const handleConfirmRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    setActionError(null);
    try {
      const clean = normalizeProjectPath(renameValue);
      if (clean !== renameTarget && project.files[clean]) {
        setActionError('Já existe outro arquivo com este caminho.');
        return;
      }
      onRenameFile(renameTarget, clean);
      setOpenTabs((prev) => prev.map((t) => (t === renameTarget ? clean : t)));
      if (activePath === renameTarget) setActivePath(clean);
      setRenameTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Caminho inválido.');
    }
  };

  const handleDownloadSingleFile = (file: ProjectFile) => {
    let blob: Blob;
    if (file.kind === 'binary' && file.binaryBase64) {
      const bin = atob(file.binaryBase64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blob = new Blob([arr], { type: file.mimeType });
    } else {
      blob = new Blob([file.content ?? ''], { type: file.mimeType });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.path.split('/').pop() || 'arquivo';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSingleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const targetFolder = cleanName.endsWith('.png')
      ? 'resource_pack/textures/items/'
      : cleanName.endsWith('.js')
        ? 'behavior_pack/scripts/'
        : 'behavior_pack/';
    const dest = normalizeProjectPath(`${targetFolder}${cleanName}`);
    if (isBinaryExtension(dest)) {
      const reader = new FileReader();
      reader.onload = () => {
        const b64 = String(reader.result || '').split(',')[1];
        if (b64) {
          onUpdateFile(dest, {
            path: dest,
            kind: 'binary',
            binaryBase64: b64,
            mimeType: inferMimeType(dest),
            updatedAt: Date.now(),
            userModified: true,
          });
          openFile(dest);
        }
      };
      reader.readAsDataURL(file);
    } else {
      const text = await file.text();
      onUpdateFile(dest, {
        path: dest,
        kind: 'text',
        content: text,
        mimeType: inferMimeType(dest),
        updatedAt: Date.now(),
        userModified: true,
      });
      openFile(dest);
    }
  };

  const handleFormatJson = () => {
    if (!activeFile || activeFile.kind !== 'text' || !activeFile.path.endsWith('.json')) return;
    try {
      const formatted = JSON.stringify(JSON.parse(activeFile.content ?? '{}'), null, 2);
      onUpdateFile(activeFile.path, {
        ...activeFile,
        content: formatted,
        updatedAt: Date.now(),
        userModified: true,
      });
      setAiNote('JSON formatado com sucesso.');
    } catch {
      setAiNote('Não foi possível formatar: há um erro de sintaxe JSON neste arquivo.');
    }
  };

  const handleAiFileAction = async (action: 'explain' | 'edit' | 'fix') => {
    if (!activeFile || activeFile.kind !== 'text') return;
    setAiBusy(true);
    setAiNote(null);
    try {
      const data = await postJson<{ explanation: string; updatedContent?: string }>(
        '/api/ai/file-assist',
        {
          action,
          filePath: activeFile.path,
          currentContent: activeFile.content ?? '',
          instruction:
            aiInstruction.trim() ||
            (action === 'explain'
              ? 'Explique a estrutura e o papel deste arquivo no Add-on.'
              : action === 'fix'
                ? 'Corrija erros de sintaxe, propriedades inválidas ou incompatibilidades Bedrock.'
                : 'Melhore este arquivo conforme as melhores práticas Bedrock.'),
          targetVersion: project.targetMinecraftVersion,
          projectContextFiles: allPaths,
          modelId: activeModel,
          allowFallback,
        },
      );
      setAiNote(data.explanation);
      if (data.updatedContent && action !== 'explain') {
        setDiffModal({
          title: action === 'fix' ? 'Correção sugerida pela IA' : 'Edição sugerida pela IA',
          path: activeFile.path,
          before: activeFile.content ?? '',
          after: data.updatedContent,
          onConfirm: () => {
            onUpdateFile(activeFile.path, {
              ...activeFile,
              content: data.updatedContent!,
              updatedAt: Date.now(),
              userModified: true,
            });
            setDiffModal(null);
          },
        });
      }
    } catch (err) {
      setAiNote(err instanceof Error ? err.message : 'Falha na solicitação de IA.');
    } finally {
      setAiBusy(false);
    }
  };

  const fileTreeContent = (
    <div className="flex h-full flex-col">
      <div className="border-b border-[#232B3B] p-3 space-y-2">
        <div className="flex items-center justify-between gap-1">
          <span className="text-xs font-semibold text-slate-200">Arquivos ({allPaths.length})</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Novo arquivo"
              onClick={() => setNewFilePrompt((v) => !v)}
              className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded border border-[#232B3B] bg-[#171D2B] text-emerald-400 hover:bg-[#1E2638]"
            >
              <FilePlus className="h-3.5 w-3.5" />
            </button>
            <label
              title="Importar arquivo individual"
              className="flex min-h-[32px] min-w-[32px] cursor-pointer items-center justify-center rounded border border-[#232B3B] bg-[#171D2B] text-slate-300 hover:bg-[#1E2638]"
            >
              <Upload className="h-3.5 w-3.5" />
              <input
                type="file"
                accept=".json,.geo.json,.png,.js,.ts,.lang,.txt,*/*"
                onChange={handleImportSingleFile}
                className="hidden"
              />
            </label>
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar nome ou conteúdo..."
            className="w-full rounded border border-[#232B3B] bg-[#0B0E14] py-1.5 pl-8 pr-2 text-xs text-slate-100 placeholder:text-slate-600"
          />
        </div>

        {newFilePrompt && (
          <form onSubmit={handleCreateFile} className="space-y-1.5 rounded border border-[#232B3B] bg-[#0B0E14] p-2 animate-fade-in">
            <input
              type="text"
              value={newFilePath}
              onChange={(e) => setNewFilePath(e.target.value)}
              placeholder="behavior_pack/entities/..."
              className="w-full rounded border border-[#232B3B] bg-[#121722] px-2 py-1 font-mono text-[11px] text-slate-100"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setNewFilePrompt(false)}
                className="rounded px-2 py-1 text-[11px] text-slate-400"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
              >
                Criar
              </button>
            </div>
          </form>
        )}

        {actionError && <p className="text-[11px] text-rose-400 animate-fade-in">{actionError}</p>}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filteredPaths.map((p) => {
          const isSelected = p === activePath;
          const fileIssues = project.validation.issues.filter((i) => i.filePath === p && i.severity === 'error');
          return (
            <div
              key={p}
              className={`group flex items-center justify-between gap-1 rounded px-2 py-1.5 text-xs ${
                isSelected ? 'bg-[#171F2E] text-emerald-300' : 'text-slate-300 hover:bg-[#141A26]'
              }`}
            >
              <button
                type="button"
                onClick={() => openFile(p)}
                className="min-w-0 flex-1 text-left font-mono"
                title={p}
              >
                <div className="truncate text-[11px] font-medium">
                  {p.split('/').pop()}
                </div>
                {p.includes('/') && (
                  <div className="truncate text-[10px] text-slate-500">
                    {p.slice(0, p.lastIndexOf('/'))}
                  </div>
                )}
              </button>
              {fileIssues.length > 0 && (
                <span className="shrink-0 font-mono text-[10px] font-bold text-rose-400">
                  {fileIssues.length}
                </span>
              )}
              <div className="flex shrink-0 items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100">
                <button
                  type="button"
                  aria-label={`Renomear ${p}`}
                  onClick={() => {
                    setRenameTarget(p);
                    setRenameValue(p);
                  }}
                  className="p-1 text-slate-400 hover:text-slate-100"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={`Duplicar ${p}`}
                  onClick={() => handleDuplicateFile(p)}
                  className="p-1 text-slate-400 hover:text-slate-100"
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={`Excluir ${p}`}
                  onClick={() => {
                    onDeleteFile(p);
                    closeTab(p);
                  }}
                  className="p-1 text-rose-400 hover:text-rose-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-3">
      {/* Mobile File Tree Toggle */}
      <div className="flex items-center justify-between gap-2 md:hidden">
        <button
          type="button"
          onClick={() => setShowMobileTree((v) => !v)}
          className="flex min-h-[40px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] px-3 py-1.5 text-xs font-medium text-slate-200"
        >
          <FolderTree className="h-4 w-4 text-emerald-400" />
          <span>{showMobileTree ? 'Ocultar Arquivos' : 'Árvore de Arquivos'}</span>
        </button>
        {activeFile && (
          <span className="truncate font-mono text-xs text-slate-400">{activeFile.path}</span>
        )}
      </div>

      {renameTarget && (
        <form
          onSubmit={handleConfirmRename}
          className="flex flex-wrap items-center gap-2 rounded-md border border-[#232B3B] bg-[#121722] p-3 animate-fade-in"
        >
          <span className="text-xs text-slate-300">Mover / Renomear:</span>
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            className="min-w-[220px] flex-1 rounded border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
          <button
            type="submit"
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Confirmar
          </button>
          <button
            type="button"
            onClick={() => setRenameTarget(null)}
            className="rounded border border-[#232B3B] px-3 py-1.5 text-xs text-slate-300"
          >
            Cancelar
          </button>
        </form>
      )}

      {developerModeEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 shadow-md animate-fade-in">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400 animate-pulse" />
            <span className="font-bold">Modo Desenvolvedor Ativo:</span>
            <span className="text-slate-200">Acesso total irrestrito a todos os arquivos e 5 funções de desenvolvedor habilitadas.</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] text-amber-300">
            <span>⚡ Editor Livre</span>
            <span>•</span>
            <span>📁 {allPaths.length} arquivos gerenciados</span>
          </div>
        </div>
      )}

      <div className="grid min-h-[580px] grid-cols-1 overflow-hidden rounded-lg border border-[#232B3B] bg-[#121722] md:grid-cols-12">
        {/* Desktop File Tree + Optional Mobile Drawer */}
        <aside
          className={`${
            showMobileTree ? 'block' : 'hidden'
          } border-b border-[#232B3B] bg-[#0E131C] md:col-span-4 md:block md:border-b-0 md:border-r lg:col-span-3`}
        >
          {fileTreeContent}
        </aside>

        {/* Code Editor Workspace */}
        <section className="flex min-w-0 flex-col md:col-span-8 lg:col-span-9">
          {/* Open Tabs */}
          <div className="flex items-center overflow-x-auto border-b border-[#232B3B] bg-[#0E131C]">
            {openTabs.map((tabPath) => {
              const active = tabPath === activePath;
              const name = tabPath.split('/').pop() || tabPath;
              return (
                <div
                  key={tabPath}
                  className={`flex shrink-0 items-center border-r border-[#232B3B] ${
                    active ? 'bg-[#121722] text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActivePath(tabPath)}
                    className="px-3 py-2 font-mono text-xs whitespace-nowrap"
                  >
                    {name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Fechar aba ${name}`}
                    onClick={() => closeTab(tabPath)}
                    className="pr-2 text-slate-500 hover:text-slate-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {activeFile ? (
            <>
              {/* Contextual AI File Tips */}
              <div className="p-3 pb-0">
                <AiFileTipsCard
                  activePath={activeFile.path}
                  activeFile={activeFile}
                  targetVersion={project.targetMinecraftVersion}
                  onRunAiAction={async (action, customInstruction) => {
                    if (customInstruction) {
                      setAiInstruction(customInstruction);
                    }
                    await handleAiFileAction(action);
                  }}
                  onOpenTextureLab={onOpenTextureLab}
                  onOpenModelStudio={onOpenModelStudio}
                  busy={aiBusy}
                />
              </div>

              {/* Editor Action Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232B3B] bg-[#121722] px-3 py-2">
                <span className="truncate font-mono text-xs text-slate-300">{activeFile.path}</span>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeFile.kind === 'text' && (
                    <>
                      <button
                        type="button"
                        aria-label="Desfazer edição"
                        onClick={() => editorHandleRef.current?.undo()}
                        className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2 text-xs text-slate-300 hover:bg-[#1E2638]"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Refazer edição"
                        onClick={() => editorHandleRef.current?.redo()}
                        className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2 text-xs text-slate-300 hover:bg-[#1E2638]"
                      >
                        <Redo2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => editorHandleRef.current?.openReplace()}
                        className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-slate-300 hover:bg-[#1E2638]"
                      >
                        Buscar/Substituir
                      </button>
                      {activeFile.path.endsWith('.json') && (
                        <button
                          type="button"
                          onClick={handleFormatJson}
                          className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-slate-300 hover:bg-[#1E2638]"
                        >
                          Formatar JSON
                        </button>
                      )}
                      {activeFile.path.endsWith('.geo.json') && (
                        <button
                          type="button"
                          onClick={() => onOpenModelStudio(activeFile.path)}
                          className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-sky-300 hover:bg-[#1E2638]"
                        >
                          Abrir no 3D
                        </button>
                      )}
                      {project.snapshots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const lastSnap = project.snapshots[0];
                            const oldContent = lastSnap.files[activeFile.path]?.content ?? '(não existia)';
                            setDiffModal({
                              title: `Comparação com snapshot: ${lastSnap.label}`,
                              path: activeFile.path,
                              before: oldContent,
                              after: activeFile.content ?? '',
                            });
                          }}
                          className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-slate-300 hover:bg-[#1E2638]"
                        >
                          <GitCompare className="inline h-3.5 w-3.5 mr-1" />
                          Comparar
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDownloadSingleFile(activeFile)}
                    aria-label="Baixar arquivo individual"
                    className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-2.5 text-xs text-slate-300 hover:bg-[#1E2638]"
                  >
                    <Download className="inline h-3.5 w-3.5 mr-1" />
                    Baixar
                  </button>
                </div>
              </div>

              {/* Editor or Binary PNG Inspector */}
              {activeFile.kind === 'binary' && activeFile.binaryBase64 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 animate-fade-in">
                  <img
                    src={`data:${activeFile.mimeType};base64,${activeFile.binaryBase64}`}
                    alt={activeFile.path}
                    className="h-44 w-44 rounded border border-[#232B3B] alpha-checkerboard object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                  {activeFile.path.endsWith('.png') && (
                    <button
                      type="button"
                      onClick={() => onOpenTextureLab(activeFile.path)}
                      className="rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      Editar no Laboratório de Texturas
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-1 flex-col">
                  <div className="min-h-[380px] flex-1">
                    <MonacoCodeEditor
                      ref={editorHandleRef}
                      filePath={activeFile.path}
                      value={activeFile.content ?? ''}
                      fontSize={fontSize}
                      onChange={(nextVal) =>
                        onUpdateFile(activeFile.path, {
                          ...activeFile,
                          content: nextVal,
                          updatedAt: Date.now(),
                          userModified: true,
                        })
                      }
                    />
                  </div>

                  {/* Inline AI Code Actions */}
                  <div className="border-t border-[#232B3B] bg-[#0E131C] p-3 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={aiInstruction}
                        onChange={(e) => setAiInstruction(e.target.value)}
                        placeholder="Instrução para IA neste arquivo (opcional)..."
                        className="flex-1 rounded border border-[#232B3B] bg-[#121722] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={aiBusy}
                          onClick={() => handleAiFileAction('explain')}
                          className="min-h-[36px] rounded border border-[#232B3B] bg-[#171D2B] px-3 text-xs text-slate-200 hover:bg-[#1E2638]"
                        >
                          <Sparkles className="inline h-3.5 w-3.5 mr-1 text-sky-400" />
                          Explicar
                        </button>
                        <button
                          type="button"
                          disabled={aiBusy}
                          onClick={() => handleAiFileAction('edit')}
                          className="min-h-[36px] rounded border border-[#232B3B] bg-[#171D2B] px-3 text-xs text-sky-300 hover:bg-[#1E2638]"
                        >
                          <Wand2 className="inline h-3.5 w-3.5 mr-1" />
                          Editar com IA
                        </button>
                        <button
                          type="button"
                          disabled={aiBusy}
                          onClick={() => handleAiFileAction('fix')}
                          className="min-h-[36px] rounded border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs text-emerald-300 hover:bg-emerald-500/20"
                        >
                          Corrigir com IA
                        </button>
                        {aiBusy && (
                          <span className="inline-flex items-center gap-1.5 self-center text-xs text-emerald-300 animate-fade-in">
                            <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                            <span>Processando...</span>
                          </span>
                        )}
                      </div>
                    </div>
                    {aiNote && (
                      <div className="rounded border border-[#232B3B] bg-[#121722] p-2.5 text-xs whitespace-pre-wrap text-slate-300 animate-fade-in">
                        {aiNote}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-slate-500 animate-fade-in">
              <FileCode2 className="h-8 w-8" />
              <p className="text-xs">Selecione um arquivo na árvore ao lado para editar.</p>
            </div>
          )}
        </section>
      </div>

      {diffModal && (
        <DiffPreviewModal
          title={diffModal.title}
          filePath={diffModal.path}
          beforeContent={diffModal.before}
          afterContent={diffModal.after}
          confirmLabel={diffModal.onConfirm ? 'Aplicar no editor' : 'Fechar'}
          onConfirm={() => {
            if (diffModal.onConfirm) diffModal.onConfirm();
            else setDiffModal(null);
          }}
          onCancel={() => setDiffModal(null)}
        />
      )}
    </div>
  );
};
