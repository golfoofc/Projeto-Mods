import React, { useRef, useState } from 'react';
import {
  Box,
  Code2,
  Download,
  Eye,
  FileText,
  FileUp,
  PackageCheck,
  Palette,
  Paperclip,
  Trash2,
  X,
} from 'lucide-react';
import type { AttachedFile } from '../types/addon';
import {
  formatAttachmentSize,
  getAttachmentBadgeInfo,
  readFileAsAttachment,
} from '../utils/fileAttachment';

interface FileAttachmentManagerProps {
  attachments: AttachedFile[];
  onAddAttachments: (newAttachments: AttachedFile[]) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onClearAllAttachments?: () => void;
  onImportToProject?: (attachment: AttachedFile) => void;
  disabled?: boolean;
  compact?: boolean;
  buttonLabel?: string;
  helperText?: string;
  className?: string;
}

export const FileAttachmentManager: React.FC<FileAttachmentManagerProps> = ({
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  onClearAllAttachments,
  onImportToProject,
  disabled = false,
  compact = false,
  buttonLabel = 'Anexar Arquivo(s)',
  helperText = 'Abre o gerenciador de arquivos do sistema (sem abrir galeria de fotos)',
  className = '',
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [readingFiles, setReadingFiles] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<AttachedFile | null>(null);

  const processFiles = async (fileList: FileList | File[]) => {
    if (!fileList || fileList.length === 0 || disabled) return;
    setReadingFiles(true);
    try {
      const filesArray = Array.from(fileList);
      const parsedList: AttachedFile[] = [];
      for (const file of filesArray) {
        const att = await readFileAsAttachment(file);
        parsedList.push(att);
      }
      onAddAttachments(parsedList);
    } finally {
      setReadingFiles(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      processFiles(e.target.files);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (!disabled && e.dataTransfer.files) {
      processFiles(e.dataTransfer.files);
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'geo':
        return <Box className="h-3.5 w-3.5 text-cyan-400 shrink-0" />;
      case 'texture':
        return <Palette className="h-3.5 w-3.5 text-purple-400 shrink-0" />;
      case 'pack':
        return <PackageCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />;
      case 'script':
      case 'json':
      case 'entity_json':
      case 'block_json':
      case 'item_json':
        return <Code2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
      case 'text':
      default:
        return <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
    }
  };

  return (
    <div className={`space-y-2.5 ${className}`}>
      {/* Hidden input configured specifically to open the OS file manager, NEVER the photo camera/gallery */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        // CRÍTICO: Não usar accept="image/*" e não usar capture!
        // Usar accept com extensões e */* para que dispositivos móveis e desktops abram o gerenciador de arquivos/documentos
        accept=".json,.geo.json,.png,.js,.ts,.lang,.txt,.mcpack,.mcaddon,.zip,*/*"
        onChange={handleInputChange}
        className="hidden"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled || readingFiles}
            onClick={() => fileInputRef.current?.click()}
            title={helperText}
            className={`flex min-h-[38px] items-center gap-2 rounded-md border border-[#2A3549] bg-[#171D2B] px-3.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/50 hover:bg-[#1E2638] hover:text-emerald-300 disabled:opacity-50 whitespace-nowrap ${
              isDragging ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300' : ''
            }`}
          >
            <Paperclip className="h-3.5 w-3.5 text-emerald-400" />
            <span>{readingFiles ? 'Lendo arquivos...' : buttonLabel}</span>
          </button>

          {!compact && (
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              {helperText}
            </span>
          )}
        </div>

        {attachments.length > 0 && onClearAllAttachments && (
          <button
            type="button"
            disabled={disabled}
            onClick={onClearAllAttachments}
            className="text-[11px] text-slate-400 hover:text-rose-400 transition-colors whitespace-nowrap"
          >
            Limpar anexos ({attachments.length})
          </button>
        )}
      </div>

      {/* Drag & drop dropzone hint when dragging */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`transition-all rounded-md ${
          isDragging
            ? 'p-4 border-2 border-dashed border-emerald-500 bg-emerald-500/10 text-center text-xs text-emerald-300'
            : ''
        }`}
      >
        {isDragging && (
          <div className="flex items-center justify-center gap-2 animate-fade-in">
            <FileUp className="h-4 w-4 animate-bounce text-emerald-400" />
            <span>Solte os arquivos aqui para anexar ao Add-on</span>
          </div>
        )}
      </div>

      {/* List of Attached Files */}
      {attachments.length > 0 && (
        <div className="space-y-1.5 animate-fade-in">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Arquivos Anexados ({attachments.length}):</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {attachments.map((att) => {
              const badge = getAttachmentBadgeInfo(att.name);
              return (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[#232B3B] bg-[#0E131C] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {getCategoryIcon(badge.category)}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-200" title={att.name}>
                        {att.name}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono">
                        <span className={`rounded border px-1 py-0.5 text-[9px] ${badge.badgeClass}`}>
                          {badge.label}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatAttachmentSize(att.size)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {!att.isBinary && att.content && (
                      <button
                        type="button"
                        onClick={() => setPreviewAttachment(att)}
                        title="Visualizar conteúdo"
                        aria-label={`Visualizar anexo ${att.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-[#1A2333] hover:text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {onImportToProject && (
                      <button
                        type="button"
                        onClick={() => onImportToProject(att)}
                        title="Importar diretamente para os arquivos do projeto ativo"
                        aria-label={`Importar ${att.name} para o projeto`}
                        className="flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-[#1A2333] hover:text-emerald-300"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onRemoveAttachment(att.id)}
                      title="Remover anexo"
                      aria-label={`Remover anexo ${att.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Attachment Preview Modal */}
      {previewAttachment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Pré-visualização de ${previewAttachment.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs animate-fade-in"
        >
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl border border-[#232B3B] bg-[#121722] shadow-2xl animate-scale-up">
            <div className="flex items-center justify-between border-b border-[#232B3B] px-5 py-3">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-emerald-400" />
                <span className="font-semibold text-sm text-slate-200">{previewAttachment.name}</span>
                <span className="text-xs text-slate-400 font-mono">
                  ({formatAttachmentSize(previewAttachment.size)})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232B3B] text-slate-400 hover:bg-[#1A2333] hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              <pre className="rounded border border-[#232B3B] bg-[#0B0E14] p-3 font-mono text-xs text-slate-200 whitespace-pre-wrap max-h-[60vh] overflow-x-auto">
                {previewAttachment.content || '(Arquivo sem conteúdo de texto legível)'}
              </pre>
            </div>

            <div className="flex items-center justify-between border-t border-[#232B3B] px-5 py-3">
              <span className="text-xs text-slate-400">
                Anexo pronto para envio ou uso na geração com IA.
              </span>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                className="rounded-md border border-[#232B3B] bg-[#171D2B] px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
