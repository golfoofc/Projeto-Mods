import type { AttachedFile, ProjectFile } from '../types/addon.ts';
import { inferMimeType, normalizeProjectPath } from './pathUtils.ts';
import { generateUuid } from './uuid.ts';

/**
 * Lê um objeto File do navegador e converte em AttachedFile,
 * detectando automaticamente se o arquivo é texto legível (JSON, JS, TXT, LANG, etc.)
 * ou binário (PNG, MCPACK, MCADDON, ZIP).
 */
export async function readFileAsAttachment(file: File): Promise<AttachedFile> {
  const name = file.name.trim();
  const lowerName = name.toLowerCase();

  const isTextExtension =
    lowerName.endsWith('.json') ||
    lowerName.endsWith('.geo.json') ||
    lowerName.endsWith('.js') ||
    lowerName.endsWith('.ts') ||
    lowerName.endsWith('.lang') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.mcfunction') ||
    lowerName.endsWith('.properties') ||
    lowerName.endsWith('.xml') ||
    lowerName.endsWith('.yaml') ||
    lowerName.endsWith('.yml');

  const isTextMime =
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    file.type === 'application/javascript';

  const isText = isTextExtension || isTextMime;

  if (isText) {
    try {
      const content = await file.text();
      return {
        id: generateUuid(),
        name,
        size: file.size,
        type: file.type || 'text/plain',
        lastModified: file.lastModified || Date.now(),
        content,
        isBinary: false,
      };
    } catch {
      // Se falhar a leitura como texto, faz fallback para binário
    }
  }

  // Leitura como binário (Base64)
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const binaryBase64 = btoa(binary);

  return {
    id: generateUuid(),
    name,
    size: file.size,
    type: file.type || 'application/octet-stream',
    lastModified: file.lastModified || Date.now(),
    binaryBase64,
    isBinary: true,
  };
}

/**
 * Formata o tamanho do anexo de bytes para texto legível (B, KB, MB).
 */
export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type AttachmentCategory =
  | 'geo'
  | 'texture'
  | 'entity_json'
  | 'block_json'
  | 'item_json'
  | 'json'
  | 'script'
  | 'pack'
  | 'text'
  | 'file';

export interface AttachmentBadgeInfo {
  category: AttachmentCategory;
  label: string;
  badgeClass: string;
}

/**
 * Identifica o tipo semântico de um anexo de Add-on do Bedrock para exibição em badges visuais.
 */
export function getAttachmentBadgeInfo(fileName: string): AttachmentBadgeInfo {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.geo.json') || (lower.includes('model') && lower.endsWith('.json'))) {
    return {
      category: 'geo',
      label: 'Geometria 3D',
      badgeClass: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
    };
  }
  if (lower.endsWith('.png')) {
    return {
      category: 'texture',
      label: 'Textura PNG',
      badgeClass: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
    };
  }
  if (lower.endsWith('.mcpack') || lower.endsWith('.mcaddon') || lower.endsWith('.zip')) {
    return {
      category: 'pack',
      label: 'Pacote Bedrock',
      badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    };
  }
  if (lower.endsWith('.js') || lower.endsWith('.ts')) {
    return {
      category: 'script',
      label: 'Script API',
      badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    };
  }
  if (lower.includes('entity') && lower.endsWith('.json')) {
    return {
      category: 'entity_json',
      label: 'Entidade JSON',
      badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    };
  }
  if (lower.includes('block') && lower.endsWith('.json')) {
    return {
      category: 'block_json',
      label: 'Bloco JSON',
      badgeClass: 'border-orange-500/30 bg-orange-500/10 text-orange-300',
    };
  }
  if (lower.includes('item') && lower.endsWith('.json')) {
    return {
      category: 'item_json',
      label: 'Item JSON',
      badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    };
  }
  if (lower.endsWith('.json')) {
    return {
      category: 'json',
      label: 'JSON',
      badgeClass: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
    };
  }
  if (lower.endsWith('.lang')) {
    return {
      category: 'text',
      label: 'Idioma .lang',
      badgeClass: 'border-teal-500/30 bg-teal-500/10 text-teal-300',
    };
  }
  return {
    category: 'file',
    label: 'Documento',
    badgeClass: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
  };
}

/**
 * Converte um arquivo anexado para a estrutura de ProjectFile do Bedrock Add-on Studio.
 */
export function convertAttachmentToProjectFile(
  attachment: AttachedFile,
  suggestedDestPath?: string,
): ProjectFile {
  const normPath = normalizeProjectPath(suggestedDestPath || deduceDestinationPath(attachment.name));
  return {
    path: normPath,
    kind: attachment.isBinary ? 'binary' : 'text',
    content: attachment.content,
    binaryBase64: attachment.binaryBase64,
    mimeType: inferMimeType(normPath),
    updatedAt: Date.now(),
    userModified: true,
  };
}

/**
 * Deduz o caminho de destino no pacote Bedrock com base no nome do arquivo.
 */
export function deduceDestinationPath(fileName: string): string {
  const trimmed = fileName.trim();
  const lower = trimmed.toLowerCase();

  if (lower.endsWith('.lang')) {
    if (lower === 'pt_br.lang') return 'resource_pack/texts/pt_BR.lang';
    if (lower === 'en_us.lang') return 'resource_pack/texts/en_US.lang';
    return `resource_pack/texts/${trimmed}`;
  }

  const clean = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_');
  const cleanLower = clean.toLowerCase();

  if (cleanLower.endsWith('.geo.json')) {
    return `resource_pack/models/entity/${clean}`;
  }
  if (cleanLower.endsWith('.png')) {
    if (cleanLower.includes('icon')) return 'resource_pack/pack_icon.png';
    if (cleanLower.includes('block') || cleanLower.includes('terrain')) return `resource_pack/textures/blocks/${clean}`;
    if (cleanLower.includes('item')) return `resource_pack/textures/items/${clean}`;
    return `resource_pack/textures/entity/${clean}`;
  }
  if (cleanLower.endsWith('.js') || cleanLower.endsWith('.ts')) {
    return `behavior_pack/scripts/${clean}`;
  }
  if (cleanLower.endsWith('.entity.json')) {
    return `resource_pack/entity/${clean}`;
  }
  if (cleanLower.includes('block') && cleanLower.endsWith('.json')) {
    return `behavior_pack/blocks/${clean}`;
  }
  if (cleanLower.includes('item') && cleanLower.endsWith('.json')) {
    return `behavior_pack/items/${clean}`;
  }
  if (cleanLower.includes('recipe') && cleanLower.endsWith('.json')) {
    return `behavior_pack/recipes/${clean}`;
  }
  if (cleanLower.includes('spawn') && cleanLower.endsWith('.json')) {
    return `behavior_pack/spawn_rules/${clean}`;
  }
  if (cleanLower.endsWith('.json')) {
    return `behavior_pack/entities/${clean}`;
  }
  return `behavior_pack/${clean}`;
}

/**
 * Constrói a seção de contexto dos arquivos anexados para incorporar
 * diretamente nas instruções enviadas aos modelos de IA.
 */
export function buildAttachmentsContextPrompt(attachments: AttachedFile[]): string {
  if (!attachments || attachments.length === 0) return '';

  const header = `\n\n[ARQUIVOS ANEXADOS PELO USUÁRIO NO GERENCIADOR]:\nTotal de anexos: ${attachments.length}\n`;

  const items = attachments.map((att, idx) => {
    const badge = getAttachmentBadgeInfo(att.name);
    let details = `--- Anexo #${idx + 1}: ${att.name} (${badge.label}, ${formatAttachmentSize(att.size)}) ---`;

    if (!att.isBinary && att.content) {
      // Limitar cada anexo a no máximo 6000 caracteres para evitar estourar tokens
      const snippet = att.content.length > 6000
        ? `${att.content.slice(0, 6000)}\n... [conteúdo truncado após 6000 caracteres]`
        : att.content;
      details += `\nConteúdo do arquivo:\n${snippet}`;
    } else if (att.isBinary && att.binaryBase64) {
      details += `\nArquivo binário (${badge.label}, ${att.size} bytes). Use como referência para textura, geometria ou asset do add-on.`;
    }
    return details;
  });

  return `${header}${items.join('\n\n')}\nInstrução adicional: Incorpore, integre ou adapte os arquivos anexados acima conforme o pedido do usuário.\n`;
}
