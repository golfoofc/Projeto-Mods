import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  FileArchive,
  Loader2,
  PackageCheck,
  ShieldAlert,
} from 'lucide-react';
import type { AddonProject, ExportRecord, ProjectFile, ValidationStatus } from '../types/addon';
import {
  buildAndVerifyExportArchive,
  type ExportFormat,
  type VerifiedArchiveResult,
} from '../utils/packager';
import { tryParseJsonObject } from '../utils/bedrockAddonRepair';
import { validateProject } from '../utils/bedrockValidator';
import {
  inferSceneryTheme,
  renderShowcasePackIcon,
  SCENERY_OPTIONS,
  type SceneryTheme,
} from '../utils/packIconRenderer';
import { generateUuid } from '../utils/uuid';
import { CustomSelect } from './common/CustomSelect';

interface ExportCenterViewProps {
  project: AddonProject | null;
  exportHistory: ExportRecord[];
  onRecordExport: (record: ExportRecord) => void;
  onUpdateValidation: (status: ValidationStatus) => void;
  onSaveIconFiles?: (files: Record<string, ProjectFile>, label: string) => void;
  onGoToValidator: () => void;
}

const FORMAT_OPTIONS: Array<{
  id: ExportFormat;
  title: string;
  ext: string;
  desc: string;
}> = [
  {
    id: 'mcaddon',
    title: 'Pacote Combinado (.mcaddon)',
    ext: '.mcaddon',
    desc: 'Empacota Behavior Pack e Resource Pack relacionados com manifests e dependências preservadas para importação direta no Minecraft Bedrock.',
  },
  {
    id: 'mcpack-bp',
    title: 'Behavior Pack (.mcpack)',
    ext: '.mcpack',
    desc: 'Empacota individualmente o Behavior Pack com seu manifest.json na raiz e definições de lógica.',
  },
  {
    id: 'mcpack-rp',
    title: 'Resource Pack (.mcpack)',
    ext: '.mcpack',
    desc: 'Empacota individualmente o Resource Pack com manifest.json, texturas PNG, modelos 3D, sons e idiomas.',
  },
  {
    id: 'zip',
    title: 'Código-Fonte Completo (.zip)',
    ext: '.zip',
    desc: 'Exporta todo o projeto editável incluindo project.json, behavior_pack/ e resource_pack/.',
  },
];

export const ExportCenterView: React.FC<ExportCenterViewProps> = ({
  project,
  exportHistory,
  onRecordExport,
  onUpdateValidation,
  onSaveIconFiles,
  onGoToValidator,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('mcaddon');
  const [validationResult, setValidationResult] = useState<ValidationStatus | null>(null);
  const [warningConfirmPending, setWarningConfirmPending] = useState(false);
  const [archiveResult, setArchiveResult] = useState<VerifiedArchiveResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedScenery, setSelectedScenery] = useState<SceneryTheme>(() =>
    inferSceneryTheme({ addonName: project?.name, prompt: project?.description }),
  );
  const [renderingIcon, setRenderingIcon] = useState(false);
  const [iconStatusMsg, setIconStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setSelectedScenery(inferSceneryTheme({ addonName: project?.name, prompt: project?.description }));
    setIconStatusMsg(null);
  }, [project?.id, project?.name, project?.description]);

  if (!project) {
    return (
      <div className="animate-scale-up mx-auto max-w-4xl rounded-lg border border-[#232B3B] bg-[#121722] p-8 text-center">
        <p className="text-sm text-slate-300">
          Abra ou crie um projeto para gerar pacotes .mcpack, .mcaddon ou .zip.
        </p>
      </div>
    );
  }

  const triggerDownload = (res: VerifiedArchiveResult) => {
    const blob = new Blob([new Uint8Array(res.bytes)], { type: res.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const executePackageBuild = async () => {
    setBusy(true);
    setExportError(null);
    setWarningConfirmPending(false);
    try {
      const result = await buildAndVerifyExportArchive(project, selectedFormat);
      setArchiveResult(result);
      triggerDownload(result);
      onRecordExport({
        id: generateUuid(),
        projectId: project.id,
        projectName: project.name,
        format: selectedFormat,
        filename: result.filename,
        fileCount: result.fileCount,
        byteSize: result.bytes.byteLength,
        createdAt: Date.now(),
        verified: result.verified,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Erro ao gerar arquivo compactado.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartExport = async () => {
    setExportError(null);
    setArchiveResult(null);
    const val = validateProject(project);
    setValidationResult(val);
    onUpdateValidation(val);

    const errors = val.issues.filter((i) => i.severity === 'error');
    const warnings = val.issues.filter((i) => i.severity === 'warning');

    if (errors.length > 0 && selectedFormat !== 'zip') {
      setExportError(
        `Foram encontrados ${errors.length} erro(s) impeditivo(s). Corrija-os no Validador antes de exportar para o Minecraft (ou exporte o código-fonte em .zip).`,
      );
      return;
    }

    if (warnings.length > 0) {
      setWarningConfirmPending(true);
      return;
    }

    await executePackageBuild();
  };

  const errors = validationResult?.issues.filter((i) => i.severity === 'error') ?? [];
  const warnings = validationResult?.issues.filter((i) => i.severity === 'warning') ?? [];

  const iconFile =
    project.files['resource_pack/pack_icon.png'] ?? project.files['behavior_pack/pack_icon.png'];
  const bpManifestObj = tryParseJsonObject(project.files['behavior_pack/manifest.json']?.content);
  const rpManifestObj = tryParseJsonObject(project.files['resource_pack/manifest.json']?.content);
  const bpHeaderName =
    typeof (bpManifestObj?.header as Record<string, unknown> | undefined)?.name === 'string'
      ? ((bpManifestObj?.header as Record<string, unknown>).name as string)
      : null;
  const rpHeaderName =
    typeof (rpManifestObj?.header as Record<string, unknown> | undefined)?.name === 'string'
      ? ((rpManifestObj?.header as Record<string, unknown>).name as string)
      : null;

  const handleRegeneratePackIcon = async () => {
    if (!onSaveIconFiles) return;
    setRenderingIcon(true);
    setIconStatusMsg(null);
    try {
      const base64 = await renderShowcasePackIcon({
        filesMap: project.files,
        preferredScenery: selectedScenery,
        addonName: project.name,
        prompt: project.description,
      });
      if (!base64) {
        setIconStatusMsg(
          'Adicione ao menos uma geometria 3D ou textura ao projeto para renderizar a foto do mod.',
        );
        return;
      }
      const now = Date.now();
      const nextIconFiles: Record<string, ProjectFile> = {};
      const hasBp = Object.keys(project.files).some((p) => p.startsWith('behavior_pack/'));
      const hasRp = Object.keys(project.files).some((p) => p.startsWith('resource_pack/'));
      if (hasRp || !hasBp) {
        nextIconFiles['resource_pack/pack_icon.png'] = {
          path: 'resource_pack/pack_icon.png',
          kind: 'binary',
          binaryBase64: base64,
          mimeType: 'image/png',
          updatedAt: now,
          userModified: true,
        };
      }
      if (hasBp) {
        nextIconFiles['behavior_pack/pack_icon.png'] = {
          path: 'behavior_pack/pack_icon.png',
          kind: 'binary',
          binaryBase64: base64,
          mimeType: 'image/png',
          updatedAt: now,
          userModified: true,
        };
      }
      onSaveIconFiles(nextIconFiles, 'Foto 3D do mod atualizada');
      setIconStatusMsg('Foto do mod (pack_icon.png) renderizada em 3D com sucesso.');
    } catch (err) {
      setIconStatusMsg(
        err instanceof Error ? err.message : 'Erro ao renderizar foto 3D do projeto.',
      );
    } finally {
      setRenderingIcon(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="border-b border-[#232B3B] pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-100">Central de Exportação</h1>
        <p className="mt-1 text-xs text-slate-400">
          Validação pré-empacotamento, geração binária real com verificação interna de conteúdo e download em .mcpack, .mcaddon e .zip.
        </p>
      </div>

      {/* Identity & 3D Showcase Pack Icon Card */}
      <section className="flex flex-col gap-4 rounded-lg border border-[#232B3B] bg-[#121722] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#2D384D] bg-[#0B0E14]">
            {iconFile?.binaryBase64 ? (
              <img
                src={`data:image/png;base64,${iconFile.binaryBase64}`}
                alt={`Foto do mod ${project.name}`}
                className="h-full w-full object-cover"
              />
            ) : (
              <FileArchive className="h-6 w-6 text-slate-500" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-slate-100">{project.name}</h2>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
              namespace: {project.namespace} · Minecraft {project.targetMinecraftVersion}
            </p>
            <p className="mt-1 truncate text-[11px] text-slate-500">
              {bpHeaderName || rpHeaderName
                ? `Manifestos: ${[bpHeaderName, rpHeaderName].filter(Boolean).join(' / ')}`
                : 'Pronto para empacotamento'}
            </p>
          </div>
        </div>

        {onSaveIconFiles && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-[195px]">
              <CustomSelect
                ariaLabel="Cenário da foto 3D do mod"
                value={selectedScenery}
                onChange={(val) => setSelectedScenery(val as SceneryTheme)}
                options={SCENERY_OPTIONS.map((opt) => ({
                  value: opt.id,
                  label: opt.label,
                  subtitle: opt.description,
                }))}
              />
            </div>
            <button
              type="button"
              onClick={handleRegeneratePackIcon}
              disabled={renderingIcon}
              className="btn-interactive flex min-h-[38px] items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {renderingIcon ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Camera className="h-3.5 w-3.5" />
              )}
              <span>{renderingIcon ? 'Renderizando...' : 'Atualizar Foto 3D'}</span>
            </button>
          </div>
        )}
      </section>

      {iconStatusMsg && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {iconStatusMsg}
        </div>
      )}

      {/* Format Selection */}
      <section className="stagger-children grid grid-cols-1 gap-3 md:grid-cols-2">
        {FORMAT_OPTIONS.map((opt) => {
          const active = selectedFormat === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setSelectedFormat(opt.id);
                setWarningConfirmPending(false);
                setExportError(null);
              }}
              className={`card-interactive flex flex-col rounded-lg border p-4 text-left ${
                active
                  ? 'border-emerald-500 bg-emerald-500/10'
                  : 'border-[#232B3B] bg-[#121722] hover:border-[#334057]'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-sm font-semibold text-slate-100">{opt.title}</span>
                <span className="font-mono text-xs text-emerald-400">{opt.ext}</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{opt.desc}</p>
            </button>
          );
        })}
      </section>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#232B3B] bg-[#121722] p-4">
        <button
          type="button"
          onClick={handleStartExport}
          disabled={busy}
          className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          <PackageCheck className="h-4 w-4" />
          <span>{busy ? 'Gerando e verificando...' : 'Validar e Exportar Pacote'}</span>
        </button>

        <button
          type="button"
          onClick={onGoToValidator}
          className="btn-interactive min-h-[42px] rounded-md border border-[#232B3B] bg-[#171D2B] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638]"
        >
          Abrir Validador Completo
        </button>
      </div>

      {/* Errors / Warning Confirmation */}
      {exportError && (
        <div role="alert" className="animate-slide-up rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
            <ShieldAlert className="h-4 w-4" />
            <span>Exportação bloqueada por erros de validação</span>
          </div>
          <p className="text-xs text-rose-200">{exportError}</p>
          {errors.length > 0 && (
            <ul className="list-disc pl-5 font-mono text-[11px] text-rose-300">
              {errors.slice(0, 6).map((e) => (
                <li key={e.id}>
                  {e.filePath}: {e.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {warningConfirmPending && (
        <div className="animate-slide-up rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <AlertTriangle className="h-4 w-4" />
            <span>Existem {warnings.length} aviso(s) não impeditivo(s)</span>
          </div>
          <ul className="list-disc pl-5 font-mono text-[11px] text-amber-200">
            {warnings.slice(0, 5).map((w) => (
              <li key={w.id}>
                {w.filePath}: {w.message}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={executePackageBuild}
              className="btn-interactive min-h-[38px] rounded-md bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
            >
              Continuar e Exportar Mesmo Assim
            </button>
            <button
              type="button"
              onClick={() => setWarningConfirmPending(false)}
              className="btn-interactive min-h-[38px] rounded-md border border-[#232B3B] bg-[#171D2B] px-4 py-1.5 text-xs text-slate-300"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Verified Archive Inspection */}
      {archiveResult && (
        <section className="animate-scale-up rounded-lg border border-emerald-500/40 bg-[#121722] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              <span>Pacote verificado e baixado: {archiveResult.filename}</span>
            </div>
            <button
              type="button"
              onClick={() => triggerDownload(archiveResult)}
              className="btn-interactive flex min-h-[36px] items-center gap-1.5 rounded border border-[#232B3B] bg-[#171D2B] px-3 text-xs text-slate-200 hover:bg-[#1E2638]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Baixar novamente</span>
            </button>
          </div>
          <p className="font-mono text-xs text-slate-400 tabular-nums">
            {archiveResult.fileCount} arquivo(s) compactado(s) ·{' '}
            {(archiveResult.bytes.byteLength / 1024).toFixed(2)} KB · Integridade ZIP verificada
          </p>
          <div className="max-h-56 overflow-y-auto rounded border border-[#232B3B] bg-[#0B0E14] p-3 font-mono text-[11px] text-slate-300">
            {archiveResult.entries.map((e) => (
              <div key={e.path} className="flex justify-between gap-4 py-0.5">
                <span className="truncate">{e.path}</span>
                <span className="shrink-0 text-slate-500 tabular-nums">{e.size} B</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Export History Table */}
      <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
        <div className="mb-3 flex items-center gap-2">
          <FileArchive className="h-4 w-4 text-slate-300" />
          <h2 className="text-sm font-semibold text-slate-100">Histórico de Exportações</h2>
        </div>
        {exportHistory.length === 0 ? (
          <p className="text-xs text-slate-500">Nenhuma exportação registrada ainda.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#232B3B] text-slate-400">
                <tr>
                  <th className="py-2 pr-4 font-medium">Arquivo</th>
                  <th className="py-2 pr-4 font-medium">Projeto</th>
                  <th className="py-2 pr-4 font-medium">Formato</th>
                  <th className="py-2 pr-4 text-right font-medium">Arquivos</th>
                  <th className="py-2 pr-4 text-right font-medium">Tamanho</th>
                  <th className="py-2 text-right font-medium">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232B3B] font-mono tabular-nums">
                {exportHistory.map((rec) => (
                  <tr key={rec.id} className="text-slate-200">
                    <td className="py-2 pr-4">{rec.filename}</td>
                    <td className="py-2 pr-4 font-sans">{rec.projectName}</td>
                    <td className="py-2 pr-4">{rec.format}</td>
                    <td className="py-2 pr-4 text-right">{rec.fileCount}</td>
                    <td className="py-2 pr-4 text-right">{(rec.byteSize / 1024).toFixed(1)} KB</td>
                    <td className="py-2 text-right text-slate-400">
                      {new Date(rec.createdAt).toLocaleString('pt-BR')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
