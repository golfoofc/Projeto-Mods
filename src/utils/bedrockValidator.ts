import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase.ts';
import type {
  AddonProject,
  AutoFixProposal,
  BedrockGeometryModel,
  ProjectFile,
  ValidationIssue,
  ValidationStatus,
} from '../types/addon.ts';
import {
  sanitizeAndPackBedrockGeometry,
  stripResourcePackTextureRef,
} from './bedrockAddonRepair.ts';
import { collectAllUvRects } from './bedrockGeometry.ts';
import { isUnsafePath } from './pathUtils.ts';
import { createProceduralIconPngBase64, isPngHeaderValid, base64ToUint8Array } from './pngHelper.ts';
import { generateDistinctUuids, generateUuid, isValidUuid } from './uuid.ts';

function findLineColFromJsonError(source: string, message: string): { line?: number; column?: number } {
  const posMatch = message.match(/position\s+(\d+)/i);
  if (posMatch) {
    const pos = parseInt(posMatch[1], 10);
    if (!Number.isNaN(pos)) {
      const slice = source.slice(0, pos);
      const lines = slice.split('\n');
      return {
        line: lines.length,
        column: lines[lines.length - 1].length + 1,
      };
    }
  }
  const lineColMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColMatch) {
    return {
      line: parseInt(lineColMatch[1], 10),
      column: parseInt(lineColMatch[2], 10),
    };
  }
  return {};
}

function findKeyLine(source: string, key: string): number | undefined {
  const lines = source.split('\n');
  const idx = lines.findIndex((l) => l.includes(`"${key}"`));
  return idx >= 0 ? idx + 1 : undefined;
}

function stripJsonCommentsAndTrailingCommas(raw: string): string {
  return raw.replace(/,(\s*[}\]])/g, '$1');
}

function parseVersionTuple(versionStr: string): [number, number, number] {
  const parts = versionStr.split('.').map((n) => parseInt(n, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 26;
  const patch = Number.isFinite(parts[2]) ? parts[2] : (minor === 26 ? 20 : 0);
  return [major, minor, patch];
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'await',
  'yield',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'else',
  'do',
  'new',
  'export',
  'default',
]);

function checkJsSyntaxStatically(source: string): { valid: boolean; message?: string; line?: number } {
  // Pure static bracket/quote/brace/regex/template-interpolation check (never uses eval or Function)
  const stack: Array<{ ch: string; line: number; templateResume?: boolean }> = [];
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexCharClass = false;
  let canStartRegex = true;
  let line = 1;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '\n') {
      line++;
      inLineComment = false;
      if (inRegex) {
        return { valid: false, message: 'Expressão regular não fechada no script.', line: line - 1 };
      }
      continue;
    }
    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inRegex) {
      if (ch === '\\') {
        if (next === '\n' || next === undefined) {
          return { valid: false, message: 'Expressão regular não fechada no script.', line };
        }
        i++;
        continue;
      }
      if (ch === '[' && !inRegexCharClass) {
        inRegexCharClass = true;
        continue;
      }
      if (ch === ']' && inRegexCharClass) {
        inRegexCharClass = false;
        continue;
      }
      if (ch === '/' && !inRegexCharClass) {
        inRegex = false;
        canStartRegex = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
        canStartRegex = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') {
        inDouble = false;
        canStartRegex = false;
      }
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '$' && next === '{') {
        inTemplate = false;
        stack.push({ ch: '{', line, templateResume: true });
        canStartRegex = true;
        i++;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        canStartRegex = false;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '/' && canStartRegex) {
      inRegex = true;
      inRegexCharClass = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }

    if (ch === '(' || ch === '{' || ch === '[') {
      stack.push({ ch, line });
      canStartRegex = true;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      const top = stack.pop();
      if (!top) {
        return { valid: false, message: `Delimitador "${ch}" sem abertura correspondente.`, line };
      }
      const match =
        (top.ch === '(' && ch === ')') ||
        (top.ch === '{' && ch === '}') ||
        (top.ch === '[' && ch === ']');
      if (!match) {
        return {
          valid: false,
          message: `Delimitador "${ch}" não corresponde a "${top.ch}" da linha ${top.line}.`,
          line,
        };
      }
      if (top.templateResume) {
        inTemplate = true;
      } else {
        canStartRegex = ch === '}';
      }
      continue;
    }

    if (/\s/.test(ch)) {
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_$]/.test(source[end])) {
        end++;
      }
      const ident = source.slice(i, end);
      canStartRegex = REGEX_PREFIX_KEYWORDS.has(ident);
      i = end - 1;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[0-9A-Za-z_.]/.test(source[end])) {
        end++;
      }
      canStartRegex = false;
      i = end - 1;
      continue;
    }

    if (',;:+-*/%=!&|?~^<>'.includes(ch)) {
      canStartRegex = true;
    } else {
      canStartRegex = false;
    }
  }

  if (inRegex) {
    return { valid: false, message: 'Expressão regular não fechada no script.', line };
  }
  if (inSingle || inDouble || inTemplate) {
    return { valid: false, message: 'String literal não fechada no script.', line };
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return {
      valid: false,
      message: `Bloco "${unclosed.ch}" aberto na linha ${unclosed.line} não foi fechado.`,
      line: unclosed.line,
    };
  }
  return { valid: true };
}

export function validateProject(project: AddonProject): ValidationStatus {
  const issues: ValidationIssue[] = [];
  const files = project.files;
  const filePaths = Object.keys(files);

  const addIssue = (issue: Omit<ValidationIssue, 'id' | 'source'>) => {
    issues.push({
      ...issue,
      id: `val-${issues.length + 1}-${issue.category}`,
      source: 'deterministic',
    });
  };

  // A. Structure checks
  const bpFiles = filePaths.filter((p) => p.startsWith('behavior_pack/'));
  const rpFiles = filePaths.filter((p) => p.startsWith('resource_pack/'));

  if (bpFiles.length === 0 && rpFiles.length === 0) {
    addIssue({
      category: 'structure',
      severity: 'error',
      message: 'O projeto não possui arquivos em behavior_pack/ nem em resource_pack/.',
      filePath: 'project.json',
      suggestedFix: 'Criar behavior_pack/manifest.json ou resource_pack/manifest.json.',
      autoFixId: 'fix-missing-bp-manifest',
    });
  }

  if (bpFiles.length > 0 && !files['behavior_pack/manifest.json']) {
    addIssue({
      category: 'structure',
      severity: 'error',
      message: 'Behavior Pack possui arquivos, mas behavior_pack/manifest.json está ausente.',
      filePath: 'behavior_pack/manifest.json',
      suggestedFix: 'Gerar behavior_pack/manifest.json com format_version 2 e UUIDs únicos.',
      autoFixId: 'fix-missing-bp-manifest',
    });
  }

  if (rpFiles.length > 0 && !files['resource_pack/manifest.json']) {
    addIssue({
      category: 'structure',
      severity: 'error',
      message: 'Resource Pack possui arquivos, mas resource_pack/manifest.json está ausente.',
      filePath: 'resource_pack/manifest.json',
      suggestedFix: 'Gerar resource_pack/manifest.json com format_version 2 e UUIDs únicos.',
      autoFixId: 'fix-missing-rp-manifest',
    });
  }

  for (const path of filePaths) {
    if (isUnsafePath(path)) {
      addIssue({
        category: 'structure',
        severity: 'error',
        message: `Caminho de arquivo inválido ou inseguro: "${path}".`,
        filePath: path,
      });
    }
    if (path.endsWith('.png')) {
      const f = files[path];
      if (!f.binaryBase64) {
        addIssue({
          category: 'resources',
          severity: 'error',
          message: 'Arquivo PNG sem conteúdo binário válido.',
          filePath: path,
          suggestedFix: 'Gerar textura PNG válida.',
          autoFixId: 'fix-create-placeholder-png',
        });
      } else {
        try {
          const bytes = base64ToUint8Array(f.binaryBase64);
          if (!isPngHeaderValid(bytes)) {
            addIssue({
              category: 'resources',
              severity: 'error',
              message: 'Assinatura binária PNG inválida.',
              filePath: path,
            });
          }
        } catch {
          addIssue({
            category: 'resources',
            severity: 'error',
            message: 'Dados base64 corrompidos no arquivo PNG.',
            filePath: path,
          });
        }
      }
    }
  }

  // B & C. JSON parsing, schema checks, and manifest UUID tracking
  const parsedJsonByPath = new Map<string, Record<string, unknown>>();
  const seenUuids = new Map<string, string>(); // uuid -> first location
  const definedGeometries = new Set<string>();
  const definedRenderControllers = new Set<string>();
  const definedAnimations = new Set<string>();

  for (const path of filePaths) {
    const file = files[path];
    if (file.kind !== 'text' || !path.toLowerCase().endsWith('.json')) continue;
    const raw = file.content ?? '';
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedJsonByPath.set(path, parsed as Record<string, unknown>);
      } else if (path === 'resource_pack/texts/languages.json' && Array.isArray(parsed)) {
        // valid array
      } else if (!Array.isArray(parsed)) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'O documento JSON raiz deve ser um objeto válido.',
          filePath: path,
          line: 1,
          column: 1,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro de sintaxe JSON';
      const loc = findLineColFromJsonError(raw, msg);
      const canFixTrailing = raw !== stripJsonCommentsAndTrailingCommas(raw);
      addIssue({
        category: 'json',
        severity: 'error',
        message: `Erro de sintaxe JSON: ${msg}`,
        filePath: path,
        line: loc.line,
        column: loc.column,
        suggestedFix: canFixTrailing ? 'Remover vírgulas sobressalentes no JSON.' : undefined,
        autoFixId: canFixTrailing ? 'fix-json-trailing-comma' : undefined,
      });
    }
  }

  // Collect resource definitions
  const terrainTexObj = parsedJsonByPath.get('resource_pack/textures/terrain_texture.json');
  const terrainTexData =
    terrainTexObj?.texture_data && typeof terrainTexObj.texture_data === 'object'
      ? (terrainTexObj.texture_data as Record<string, unknown>)
      : null;
  const itemTexObj = parsedJsonByPath.get('resource_pack/textures/item_texture.json');
  const itemTexData =
    itemTexObj?.texture_data && typeof itemTexObj.texture_data === 'object'
      ? (itemTexObj.texture_data as Record<string, unknown>)
      : null;
  const definedClientEntities = new Set<string>();

  for (const [path, obj] of parsedJsonByPath.entries()) {
    if (path.startsWith('resource_pack/models/') && Array.isArray(obj['minecraft:geometry'])) {
      for (const geo of obj['minecraft:geometry'] as Array<Record<string, unknown>>) {
        const desc = geo?.description as Record<string, unknown> | undefined;
        if (typeof desc?.identifier === 'string') {
          definedGeometries.add(desc.identifier);
        }
        const texW = Number(desc?.texture_width) || 64;
        const texH = Number(desc?.texture_height) || 64;
        const rawBones = Array.isArray(geo?.bones) ? (geo.bones as Array<Record<string, unknown>>) : [];
        const boneNames = new Set(rawBones.map((b) => String(b?.name || '')));
        for (const b of rawBones) {
          if (typeof b?.parent === 'string' && b.parent && !boneNames.has(b.parent)) {
            addIssue({
              category: 'resources',
              severity: 'warning',
              message: `Osso "${String(b.name)}" referencia parent inexistente "${b.parent}".`,
              filePath: path,
              suggestedFix: 'Corrigir hierarquia de ossos e reempacotar UVs.',
              autoFixId: 'fix-geo-uv-bounds',
            });
            break;
          }
        }
        const rects = collectAllUvRects(rawBones as unknown as Parameters<typeof collectAllUvRects>[0]);
        const hasOutOfBoundsUv = rects.some(
          (r) => r.x < 0 || r.y < 0 || r.x + r.w > texW || r.y + r.h > texH,
        );
        if (hasOutOfBoundsUv) {
          addIssue({
            category: 'resources',
            severity: 'warning',
            message: `Mapeamento UV excede os limites da textura (${texW}x${texH} px).`,
            filePath: path,
            suggestedFix: 'Reempacotar UVs automaticamente dentro da folha da textura.',
            autoFixId: 'fix-geo-uv-bounds',
          });
        }
      }
    }
    if (path.startsWith('resource_pack/entity/')) {
      const ce = obj['minecraft:client_entity'] as Record<string, unknown> | undefined;
      const ceDesc = ce?.description as Record<string, unknown> | undefined;
      if (typeof ceDesc?.identifier === 'string') {
        definedClientEntities.add(ceDesc.identifier);
      }
    }
    if (path.startsWith('resource_pack/render_controllers/') && obj.render_controllers && typeof obj.render_controllers === 'object') {
      for (const key of Object.keys(obj.render_controllers as Record<string, unknown>)) {
        definedRenderControllers.add(key);
      }
    }
    if (path.startsWith('resource_pack/animations/') && obj.animations && typeof obj.animations === 'object') {
      for (const key of Object.keys(obj.animations as Record<string, unknown>)) {
        definedAnimations.add(key);
      }
    }
  }

  // Validate manifests
  let bpHeaderUuid: string | null = null;
  let rpHeaderUuid: string | null = null;
  let bpManifestHasScriptModule = false;
  let bpManifestHasServerScriptDep = false;

  for (const manifestPath of ['behavior_pack/manifest.json', 'resource_pack/manifest.json']) {
    const manifest = parsedJsonByPath.get(manifestPath);
    if (!manifest) continue;
    const raw = files[manifestPath].content ?? '';
    const isBp = manifestPath.startsWith('behavior_pack/');

    if (manifest.format_version !== 2) {
      addIssue({
        category: 'manifest',
        severity: 'error',
        message: `format_version do manifest deve ser 2 (encontrado: ${String(manifest.format_version)}).`,
        filePath: manifestPath,
        line: findKeyLine(raw, 'format_version'),
        suggestedFix: 'Ajustar format_version para 2.',
        autoFixId: 'fix-manifest-format',
      });
    }

    const header = manifest.header as Record<string, unknown> | undefined;
    if (!header || typeof header !== 'object') {
      addIssue({
        category: 'manifest',
        severity: 'error',
        message: 'Manifest sem bloco "header" obrigatório.',
        filePath: manifestPath,
      });
    } else {
      if (!header.name || typeof header.name !== 'string') {
        addIssue({
          category: 'manifest',
          severity: 'error',
          message: 'header.name é obrigatório e deve ser texto.',
          filePath: manifestPath,
          line: findKeyLine(raw, 'header'),
        });
      }
      if (!isValidUuid(header.uuid)) {
        addIssue({
          category: 'manifest',
          severity: 'error',
          message: `header.uuid inválido: "${String(header.uuid ?? '')}".`,
          filePath: manifestPath,
          line: findKeyLine(raw, 'uuid'),
          suggestedFix: 'Gerar um novo UUID v4 exclusivo.',
          autoFixId: 'fix-uuid',
        });
      } else {
        const lower = header.uuid.toLowerCase();
        if (seenUuids.has(lower)) {
          addIssue({
            category: 'manifest',
            severity: 'error',
            message: `UUID duplicado detectado (${header.uuid}). Já usado em ${seenUuids.get(lower)}.`,
            filePath: manifestPath,
            line: findKeyLine(raw, 'uuid'),
            suggestedFix: 'Substituir por um UUID v4 exclusivo.',
            autoFixId: 'fix-uuid',
          });
        } else {
          seenUuids.set(lower, `${manifestPath} (header)`);
        }
        if (isBp) bpHeaderUuid = lower;
        else rpHeaderUuid = lower;
      }

      if (!Array.isArray(header.version) || header.version.length !== 3) {
        addIssue({
          category: 'manifest',
          severity: 'error',
          message: 'header.version deve ser um array [major, minor, patch].',
          filePath: manifestPath,
          line: findKeyLine(raw, 'version'),
        });
      }
      const targetTuple = parseVersionTuple(
        project.targetMinecraftVersion || BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion,
      );
      if (!Array.isArray(header.min_engine_version) || header.min_engine_version.length !== 3) {
        addIssue({
          category: 'manifest',
          severity: 'warning',
          message: `min_engine_version ausente ou inválido; recomendado [${targetTuple.join(', ')}].`,
          filePath: manifestPath,
          line: findKeyLine(raw, 'min_engine_version'),
          suggestedFix: `Definir min_engine_version como [${targetTuple.join(', ')}].`,
          autoFixId: 'fix-manifest-format',
        });
      }
    }

    const modules = manifest.modules;
    if (!Array.isArray(modules) || modules.length === 0) {
      addIssue({
        category: 'manifest',
        severity: 'error',
        message: 'Manifest precisa declarar ao menos um módulo em "modules".',
        filePath: manifestPath,
      });
    } else {
      const expectedType = isBp ? 'data' : 'resources';
      modules.forEach((mod, idx) => {
        if (!mod || typeof mod !== 'object') return;
        const m = mod as Record<string, unknown>;
        const allowed = isBp ? ['data', 'script'] : ['resources'];
        if (!allowed.includes(String(m.type))) {
          addIssue({
            category: 'manifest',
            severity: 'error',
            message: `Tipo de módulo inválido "${String(m.type)}" em ${manifestPath} (esperado: ${expectedType}).`,
            filePath: manifestPath,
            line: findKeyLine(raw, 'modules'),
          });
        }
        if (!isValidUuid(m.uuid)) {
          addIssue({
            category: 'manifest',
            severity: 'error',
            message: `UUID inválido no módulo #${idx + 1}.`,
            filePath: manifestPath,
            line: findKeyLine(raw, 'modules'),
            suggestedFix: 'Gerar UUID v4 exclusivo para o módulo.',
            autoFixId: 'fix-uuid',
          });
        } else {
          const lower = m.uuid.toLowerCase();
          if (seenUuids.has(lower)) {
            addIssue({
              category: 'manifest',
              severity: 'error',
              message: `UUID de módulo duplicado (${m.uuid}), já utilizado em ${seenUuids.get(lower)}.`,
              filePath: manifestPath,
              line: findKeyLine(raw, 'modules'),
              suggestedFix: 'Gerar UUID v4 exclusivo para o módulo.',
              autoFixId: 'fix-uuid',
            });
          } else {
            seenUuids.set(lower, `${manifestPath} (module ${idx + 1})`);
          }
        }
        if (m.type === 'script') {
          bpManifestHasScriptModule = true;
          if (typeof m.entry !== 'string' || !m.entry.trim()) {
            addIssue({
              category: 'manifest',
              severity: 'error',
              message: 'Módulo de script sem propriedade "entry" (ex: "scripts/main.js").',
              filePath: manifestPath,
            });
          } else {
            const entryPath = `behavior_pack/${m.entry.replace(/^\/+/, '')}`;
            if (!files[entryPath]) {
              addIssue({
                category: 'scripts',
                severity: 'error',
                message: `Arquivo de entrada do módulo script não encontrado: ${entryPath}.`,
                filePath: manifestPath,
              });
            }
          }
        }
      });
    }

    const deps = manifest.dependencies;
    if (Array.isArray(deps)) {
      deps.forEach((dep) => {
        if (!dep || typeof dep !== 'object') return;
        const d = dep as Record<string, unknown>;
        if (d.module_name === '@minecraft/server') {
          bpManifestHasServerScriptDep = true;
        } else if (d.uuid !== undefined && !isValidUuid(d.uuid)) {
          addIssue({
            category: 'manifest',
            severity: 'error',
            message: `UUID de dependência inválido: "${String(d.uuid)}".`,
            filePath: manifestPath,
            suggestedFix: 'Corrigir UUID da dependência para corresponder ao pacote vinculado.',
            autoFixId: 'fix-uuid',
          });
        }
      });
    }
  }

  // Check cross-pack dependency consistency
  const bpManifest = parsedJsonByPath.get('behavior_pack/manifest.json');
  if (bpManifest && rpHeaderUuid && Array.isArray(bpManifest.dependencies)) {
    for (const dep of bpManifest.dependencies as Array<Record<string, unknown>>) {
      if (typeof dep.uuid === 'string' && isValidUuid(dep.uuid)) {
        if (dep.uuid.toLowerCase() !== rpHeaderUuid) {
          addIssue({
            category: 'manifest',
            severity: 'warning',
            message: `behavior_pack/manifest.json referencia dependência UUID ${dep.uuid}, mas resource_pack/manifest.json possui header.uuid ${rpHeaderUuid}.`,
            filePath: 'behavior_pack/manifest.json',
            suggestedFix: 'Sincronizar UUID de dependência com o header.uuid do Resource Pack.',
            autoFixId: 'fix-sync-pack-deps',
          });
        }
      }
    }
  }
  const rpManifest = parsedJsonByPath.get('resource_pack/manifest.json');
  if (rpManifest && bpHeaderUuid && Array.isArray(rpManifest.dependencies)) {
    for (const dep of rpManifest.dependencies as Array<Record<string, unknown>>) {
      if (typeof dep.uuid === 'string' && isValidUuid(dep.uuid)) {
        if (dep.uuid.toLowerCase() !== bpHeaderUuid) {
          addIssue({
            category: 'manifest',
            severity: 'warning',
            message: `resource_pack/manifest.json referencia dependência UUID ${dep.uuid}, mas behavior_pack/manifest.json possui header.uuid ${bpHeaderUuid}.`,
            filePath: 'resource_pack/manifest.json',
            suggestedFix: 'Sincronizar UUID de dependência com o header.uuid do Behavior Pack.',
            autoFixId: 'fix-sync-pack-deps',
          });
        }
      }
    }
  }

  // B & F. Schema & Compatibility validation for JSON content files
  for (const [path, obj] of parsedJsonByPath.entries()) {
    if (path === 'project.json' || path.endsWith('manifest.json') || path.endsWith('languages.json')) {
      continue;
    }
    const raw = files[path].content ?? '';

    if (path.startsWith('behavior_pack/entities/')) {
      if (!obj.format_version) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Entidade BP sem "format_version".',
          filePath: path,
        });
      }
      const ent = obj['minecraft:entity'] as Record<string, unknown> | undefined;
      const entDesc = ent?.description as Record<string, unknown> | undefined;
      if (!ent || !entDesc || !entDesc.identifier) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Entidade BP deve conter "minecraft:entity.description.identifier".',
          filePath: path,
        });
      } else {
        const entId = String(entDesc.identifier);
        if (!entId.includes(':')) {
          addIssue({
            category: 'compatibility',
            severity: 'warning',
            message: `Identificador de entidade "${entId}" deve usar o formato "namespace:nome".`,
            filePath: path,
          });
        }
        if (rpFiles.length > 0 && entDesc.is_spawnable !== false && !definedClientEntities.has(entId)) {
          addIssue({
            category: 'resources',
            severity: 'warning',
            message: `Entidade "${entId}" não possui client_entity correspondente em resource_pack/entity/ e ficará invisível no jogo.`,
            filePath: path,
          });
        }
        if (ent.components && typeof ent.components === 'object') {
          const entComps = ent.components as Record<string, unknown>;
          if ('minecraft:behavior.follow_target_captain' in entComps) {
            addIssue({
              category: 'compatibility',
              severity: 'warning',
              message: 'IA descontinuada "behavior.follow_target_captain". No formato 1.26.20+, use "behavior.follow_target_leader".',
              filePath: path,
              line: findKeyLine(raw, 'follow_target_captain'),
              suggestedFix: 'Migrar para minecraft:behavior.follow_target_leader.',
              autoFixId: 'fix-deprecated-follow-captain',
            });
          }
          if (!('minecraft:collision_box' in entComps)) {
            addIssue({
              category: 'compatibility',
              severity: 'warning',
              message: 'Entidade BP sem "minecraft:collision_box": o mob não terá caixa de colisão nem hitbox no jogo.',
              filePath: path,
              suggestedFix: 'Adicionar minecraft:collision_box padrão à entidade.',
              autoFixId: 'fix-entity-collision-box',
            });
          }
        }
      }
    }

    if (path.startsWith('behavior_pack/blocks/')) {
      const blk = obj['minecraft:block'] as Record<string, unknown> | undefined;
      if (!blk || !blk.description || !(blk.description as Record<string, unknown>).identifier) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Bloco personalizado deve conter "minecraft:block.description.identifier".',
          filePath: path,
        });
      } else {
        const comps = (blk.components ?? {}) as Record<string, unknown>;
        if ('minecraft:destroy_time' in comps || 'minecraft:explosion_resistance' in comps) {
          addIssue({
            category: 'compatibility',
            severity: 'warning',
            message: 'Componente de bloco descontinuado (minecraft:destroy_time / explosion_resistance). Use destructible_by_mining / destructible_by_explosion.',
            filePath: path,
            line: findKeyLine(raw, 'destroy_time') || findKeyLine(raw, 'explosion_resistance'),
            suggestedFix: 'Migrar para componentes estáveis 1.21+ / 1.26.20.',
            autoFixId: 'fix-deprecated-block',
          });
        }
        const tagKeys = Object.keys(comps).filter((k) => k.startsWith('tag:'));
        if (tagKeys.length > 0) {
          addIssue({
            category: 'compatibility',
            severity: 'warning',
            message: `Tags de bloco isoladas (${tagKeys.join(', ')}) descontinuadas. No formato 1.26.20+, declare dentro de "minecraft:tags".`,
            filePath: path,
            line: findKeyLine(raw, tagKeys[0]),
            suggestedFix: 'Consolidar tags no componente oficial minecraft:tags.',
            autoFixId: 'fix-deprecated-block-tags',
          });
        }
        if (rpFiles.length > 0 && comps['minecraft:material_instances'] && typeof comps['minecraft:material_instances'] === 'object') {
          for (const mat of Object.values(comps['minecraft:material_instances'] as Record<string, unknown>)) {
            if (mat && typeof mat === 'object') {
              const texKey = (mat as Record<string, unknown>).texture;
              if (typeof texKey === 'string' && terrainTexData && !(texKey in terrainTexData)) {
                addIssue({
                  category: 'resources',
                  severity: 'warning',
                  message: `Textura de bloco "${texKey}" não está registrada em resource_pack/textures/terrain_texture.json.`,
                  filePath: path,
                  line: findKeyLine(raw, texKey),
                });
              }
            }
          }
        }
      }
    }

    if (path.startsWith('behavior_pack/items/')) {
      const item = obj['minecraft:item'] as Record<string, unknown> | undefined;
      if (!item || !item.description || !(item.description as Record<string, unknown>).identifier) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Item personalizado deve conter "minecraft:item.description.identifier".',
          filePath: path,
        });
      } else if (rpFiles.length > 0 && item.components && typeof item.components === 'object') {
        const iconComp = (item.components as Record<string, unknown>)['minecraft:icon'];
        const iconKey =
          typeof iconComp === 'string'
            ? iconComp
            : iconComp && typeof iconComp === 'object'
              ? ((iconComp as Record<string, unknown>).textures as Record<string, unknown> | undefined)?.default ??
                (iconComp as Record<string, unknown>).texture
              : null;
        if (typeof iconKey === 'string' && itemTexData && !(iconKey in itemTexData)) {
          addIssue({
            category: 'resources',
            severity: 'warning',
            message: `Ícone de item "${iconKey}" não está registrado em resource_pack/textures/item_texture.json.`,
            filePath: path,
            line: findKeyLine(raw, iconKey),
          });
        }
      }
    }

    if (path.startsWith('behavior_pack/biomes/')) {
      addIssue({
        category: 'compatibility',
        severity: 'info',
        message: 'Biomas personalizados podem exigir recursos experimentais habilitados nas configurações do mundo Bedrock.',
        filePath: path,
      });
    }

    if (path.startsWith('behavior_pack/recipes/')) {
      const recipeKeys = [
        'minecraft:recipe_shaped',
        'minecraft:recipe_shapeless',
        'minecraft:recipe_furnace',
        'minecraft:recipe_brewing_mix',
        'minecraft:recipe_brewing_container',
        'minecraft:recipe_smithing_transform',
        'minecraft:recipe_smithing_trim',
      ];
      if (!obj.format_version) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Receita sem "format_version".',
          filePath: path,
        });
      }
      if (!recipeKeys.some((k) => Boolean(obj[k] && typeof obj[k] === 'object'))) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Receita Bedrock deve declarar um tipo oficial (ex: minecraft:recipe_shaped, minecraft:recipe_shapeless ou minecraft:recipe_furnace).',
          filePath: path,
        });
      } else {
        const verStr = String(obj.format_version || '1.20.10');
        const [maj, min, pat] = parseVersionTuple(verStr);
        const needsUnlock = maj > 1 || (maj === 1 && (min > 20 || (min === 20 && pat >= 10)));
        const craftingBody = (obj['minecraft:recipe_shaped'] ?? obj['minecraft:recipe_shapeless']) as
          | Record<string, unknown>
          | undefined;
        if (
          needsUnlock &&
          craftingBody &&
          (!Array.isArray(craftingBody.unlock) || craftingBody.unlock.length === 0)
        ) {
          addIssue({
            category: 'compatibility',
            severity: 'error',
            message: 'Receitas Bedrock 1.20.10+ exigem o array "unlock" para desbloqueio automático no livro de receitas.',
            filePath: path,
            suggestedFix: 'Gerar campo unlock automaticamente a partir dos ingredientes da receita.',
            autoFixId: 'fix-recipe-unlock',
          });
        }
      }
    }

    if (path.startsWith('behavior_pack/loot_tables/')) {
      if (!Array.isArray(obj.pools)) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Loot table deve conter o array "pools".',
          filePath: path,
        });
      }
    }

    if (path.startsWith('behavior_pack/spawn_rules/')) {
      if (!obj.format_version) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Spawn rule sem "format_version".',
          filePath: path,
        });
      }
      const spawnRules = obj['minecraft:spawn_rules'] as Record<string, unknown> | undefined;
      const srDesc = spawnRules?.description as Record<string, unknown> | undefined;
      if (!spawnRules || !srDesc || !srDesc.identifier) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Spawn rule deve conter "minecraft:spawn_rules.description.identifier".',
          filePath: path,
        });
      }
    }

    if (path.startsWith('resource_pack/animations/')) {
      if (!obj.format_version) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Arquivo de animação sem "format_version".',
          filePath: path,
        });
      }
      if (!obj.animations || typeof obj.animations !== 'object' || Array.isArray(obj.animations)) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Arquivo de animação deve conter o objeto "animations".',
          filePath: path,
        });
      }
    }

    if (path.startsWith('resource_pack/animation_controllers/')) {
      if (!obj.format_version) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Controlador de animação sem "format_version".',
          filePath: path,
        });
      }
      if (
        !obj.animation_controllers ||
        typeof obj.animation_controllers !== 'object' ||
        Array.isArray(obj.animation_controllers)
      ) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Controlador de animação deve conter o objeto "animation_controllers".',
          filePath: path,
        });
      }
    }

    // D. Resource references
    if (path === 'resource_pack/textures/terrain_texture.json' || path === 'resource_pack/textures/item_texture.json') {
      const texData = obj.texture_data as Record<string, unknown> | undefined;
      if (texData && typeof texData === 'object') {
        for (const [key, val] of Object.entries(texData)) {
          const entry = val as Record<string, unknown> | string;
          const texPath =
            typeof entry === 'string'
              ? entry
              : typeof (entry as Record<string, unknown>)?.textures === 'string'
                ? String((entry as Record<string, unknown>).textures)
                : null;
          if (texPath) {
            const fullPng = `resource_pack/${texPath}.png`;
            const fullTga = `resource_pack/${texPath}.tga`;
            if (!files[fullPng] && !files[fullTga]) {
              addIssue({
                category: 'resources',
                severity: 'error',
                message: `Textura "${key}" referencia "${fullPng}", mas o arquivo não existe no projeto.`,
                filePath: path,
                line: findKeyLine(raw, key),
                suggestedFix: `Criar textura PNG placeholder em ${fullPng}.`,
                autoFixId: `fix-missing-tex:${fullPng}`,
              });
            }
          }
        }
      }
    }

    if (path.startsWith('resource_pack/entity/')) {
      const clientEnt = obj['minecraft:client_entity'] as Record<string, unknown> | undefined;
      const desc = clientEnt?.description as Record<string, unknown> | undefined;
      if (!desc) {
        addIssue({
          category: 'json',
          severity: 'error',
          message: 'Arquivo client_entity sem "minecraft:client_entity.description".',
          filePath: path,
        });
      } else {
        const textures = desc.textures as Record<string, string> | undefined;
        if (textures) {
          for (const [texKey, texRef] of Object.entries(textures)) {
            if (typeof texRef !== 'string') continue;
            if (texRef.startsWith('resource_pack/') || /\.(png|tga)$/i.test(texRef)) {
              addIssue({
                category: 'resources',
                severity: 'error',
                message: `Caminho de textura "${texRef}" em client_entity não deve incluir "resource_pack/" nem extensão ".png".`,
                filePath: path,
                line: findKeyLine(raw, texKey),
                suggestedFix: 'Normalizar caminho relativo da textura.',
                autoFixId: 'fix-rp-texture-paths',
              });
            }
            const cleanRef = stripResourcePackTextureRef(texRef);
            const fullPng = `resource_pack/${cleanRef}.png`;
            if (!files[fullPng] && !files[`resource_pack/${cleanRef}.tga`]) {
              addIssue({
                category: 'resources',
                severity: 'error',
                message: `Textura "${texKey}" (${fullPng}) referenciada no client_entity não foi encontrada.`,
                filePath: path,
                line: findKeyLine(raw, texKey),
                suggestedFix: `Gerar PNG em ${fullPng}.`,
                autoFixId: `fix-missing-tex:${fullPng}`,
              });
            }
          }
        }
        const geometries = desc.geometry as Record<string, string> | undefined;
        if (geometries) {
          for (const [geoKey, geoId] of Object.entries(geometries)) {
            if (!definedGeometries.has(geoId)) {
              addIssue({
                category: 'resources',
                severity: 'error',
                message: `Geometria "${geoId}" (chave "${geoKey}") não encontrada em resource_pack/models/.`,
                filePath: path,
                line: findKeyLine(raw, geoKey),
              });
            }
          }
        }
        const rcs = desc.render_controllers as string[] | undefined;
        if (Array.isArray(rcs)) {
          for (const rcId of rcs) {
            const cleanRc = rcId.split(':')[0];
            if (!definedRenderControllers.has(cleanRc)) {
              addIssue({
                category: 'resources',
                severity: 'warning',
                message: `Render controller "${cleanRc}" não encontrado em resource_pack/render_controllers/.`,
                filePath: path,
                line: findKeyLine(raw, 'render_controllers'),
              });
            }
          }
        }
        const anims = desc.animations as Record<string, string> | undefined;
        if (anims) {
          for (const [animKey, animId] of Object.entries(anims)) {
            if (animId.startsWith('animation.') && !definedAnimations.has(animId)) {
              addIssue({
                category: 'resources',
                severity: 'warning',
                message: `Animação "${animId}" (${animKey}) não encontrada em resource_pack/animations/.`,
                filePath: path,
                line: findKeyLine(raw, animKey),
              });
            }
          }
        }
      }
    }

    if (path === 'resource_pack/sounds/sound_definitions.json') {
      const defs = (obj.sound_definitions ?? obj) as Record<string, unknown>;
      for (const [soundEvent, def] of Object.entries(defs)) {
        if (soundEvent === 'format_version' || !def || typeof def !== 'object') continue;
        const sounds = (def as Record<string, unknown>).sounds;
        if (Array.isArray(sounds)) {
          for (const s of sounds) {
            const sPath = typeof s === 'string' ? s : (s as Record<string, unknown>)?.name;
            if (typeof sPath === 'string') {
              const hasOgg = Boolean(files[`resource_pack/${sPath}.ogg`]);
              const hasWav = Boolean(files[`resource_pack/${sPath}.wav`]);
              const hasFsb = Boolean(files[`resource_pack/${sPath}.fsb`]);
              if (!hasOgg && !hasWav && !hasFsb) {
                addIssue({
                  category: 'resources',
                  severity: 'warning',
                  message: `Som "${soundEvent}" referencia "resource_pack/${sPath}.ogg/.wav", arquivo de áudio ausente no Resource Pack.`,
                  filePath: path,
                  line: findKeyLine(raw, soundEvent),
                });
              }
            }
          }
        }
      }
    }

    // Check unknown/legacy property patterns from compatibility registry
    for (const dep of BEDROCK_COMPATIBILITY_REGISTRY.deprecatedPatterns) {
      if (raw.includes(dep.pattern)) {
        addIssue({
          category: 'compatibility',
          severity: 'warning',
          message: `Padrão legado "${dep.pattern}" detectado (${dep.area}): ${dep.reason}`,
          filePath: path,
          suggestedFix: `Substituir por ${dep.replacement}.`,
        });
      }
    }
  }

  // Localization languages.json check when .lang files exist
  const hasLangFiles = filePaths.some((p) => /^resource_pack\/texts\/[^/]+\.lang$/i.test(p));
  if (hasLangFiles && !files['resource_pack/texts/languages.json']) {
    addIssue({
      category: 'resources',
      severity: 'warning',
      message: 'Arquivos .lang encontrados em resource_pack/texts/, mas languages.json está ausente.',
      filePath: 'resource_pack/texts/languages.json',
      suggestedFix: 'Criar resource_pack/texts/languages.json com ["pt_BR", "en_US"].',
      autoFixId: 'fix-missing-languages-json',
    });
  }

  // E. Script checks (never executes untrusted scripts)
  const scriptPaths = filePaths.filter(
    (p) => p.startsWith('behavior_pack/scripts/') && (p.endsWith('.js') || p.endsWith('.mjs')),
  );
  for (const sp of scriptPaths) {
    const code = files[sp].content ?? '';
    const syntax = checkJsSyntaxStatically(code);
    if (!syntax.valid) {
      addIssue({
        category: 'scripts',
        severity: 'error',
        message: `Erro de sintaxe JS: ${syntax.message}`,
        filePath: sp,
        line: syntax.line,
      });
    }
    if (code.includes('mojang-minecraft')) {
      addIssue({
        category: 'scripts',
        severity: 'error',
        message: 'Importação obsoleta "mojang-minecraft". Utilize "@minecraft/server".',
        filePath: sp,
      });
    }
    if (code.includes('@minecraft/server') && (!bpManifestHasScriptModule || !bpManifestHasServerScriptDep)) {
      addIssue({
        category: 'scripts',
        severity: 'error',
        message: `O script ${sp} importa "@minecraft/server", mas o behavior_pack/manifest.json não declara o módulo script ou a dependência "@minecraft/server".`,
        filePath: 'behavior_pack/manifest.json',
        suggestedFix: 'Adicionar módulo script e dependência @minecraft/server ao manifest.json.',
        autoFixId: 'fix-missing-script-dep',
      });
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const jsonOrSchemaErrors = issues.filter(
    (i) => (i.category === 'json' || i.category === 'manifest') && i.severity === 'error',
  ).length;

  return {
    structurallyValid: errorCount === 0,
    schemaValidated: jsonOrSchemaErrors === 0,
    aiAnalyzed: project.validation?.aiAnalyzed ?? false,
    testedInMinecraft: false,
    lastRunAt: Date.now(),
    issues,
  };
}

export function generateAutoFixForIssue(
  project: AddonProject,
  issue: ValidationIssue,
): AutoFixProposal | null {
  const fixId = issue.autoFixId;
  if (!fixId) return null;

  if (fixId === 'fix-missing-bp-manifest' || fixId === 'fix-missing-rp-manifest') {
    const isBp = fixId === 'fix-missing-bp-manifest';
    const targetPath = isBp ? 'behavior_pack/manifest.json' : 'resource_pack/manifest.json';
    const [hUuid, mUuid] = generateDistinctUuids(2);
    const targetTuple = parseVersionTuple(
      project.targetMinecraftVersion || BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion,
    );
    const nextContent = JSON.stringify(
      {
        format_version: 2,
        header: {
          name: `${project.name} ${isBp ? 'BP' : 'RP'}`,
          description: project.description,
          uuid: hUuid,
          version: [1, 0, 0],
          min_engine_version: targetTuple,
        },
        modules: [
          {
            type: isBp ? 'data' : 'resources',
            uuid: mUuid,
            version: [1, 0, 0],
          },
        ],
      },
      null,
      2,
    );
    return {
      issueId: issue.id,
      filePath: targetPath,
      description: `Criar ${targetPath} válido com format_version 2 e UUIDs exclusivos.`,
      beforeContent: project.files[targetPath]?.content ?? '(arquivo inexistente)',
      afterContent: nextContent,
    };
  }

  if (fixId === 'fix-missing-languages-json') {
    const langs = Array.from(
      new Set(
        Object.keys(project.files)
          .map((p) => p.match(/^resource_pack\/texts\/([^/]+)\.lang$/i)?.[1])
          .filter((x): x is string => Boolean(x)),
      ),
    );
    if (langs.length === 0) {
      langs.push('pt_BR', 'en_US');
    }
    return {
      issueId: issue.id,
      filePath: 'resource_pack/texts/languages.json',
      description: 'Criar resource_pack/texts/languages.json com os idiomas declarados no pacote.',
      beforeContent: project.files['resource_pack/texts/languages.json']?.content ?? '(arquivo inexistente)',
      afterContent: JSON.stringify(langs, null, 2),
    };
  }

  const file = project.files[issue.filePath];
  if (fixId.startsWith('fix-missing-tex:') || fixId === 'fix-create-placeholder-png') {
    const targetPath = fixId.startsWith('fix-missing-tex:')
      ? fixId.slice('fix-missing-tex:'.length)
      : issue.filePath;
    return {
      issueId: issue.id,
      filePath: targetPath,
      description: `Gerar imagem PNG 16x16 válida em ${targetPath}.`,
      beforeContent: '(arquivo PNG ausente ou corrompido)',
      afterContent: `[PNG_BASE64:${createProceduralIconPngBase64('#10B981', '#1E293B', 16)}]`,
    };
  }

  if (!file || file.kind !== 'text') return null;
  const raw = file.content ?? '';

  if (fixId === 'fix-json-trailing-comma') {
    const cleaned = stripJsonCommentsAndTrailingCommas(raw);
    try {
      const formatted = JSON.stringify(JSON.parse(cleaned), null, 2);
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Remover vírgulas sobressalentes e formatar JSON.',
        beforeContent: raw,
        afterContent: formatted,
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-uuid' || fixId === 'fix-manifest-format' || fixId === 'fix-missing-script-dep' || fixId === 'fix-sync-pack-deps') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const usedUuids = new Set<string>();
      for (const mp of ['behavior_pack/manifest.json', 'resource_pack/manifest.json']) {
        if (mp === issue.filePath) continue;
        const other = project.files[mp]?.content;
        if (!other) continue;
        try {
          const o = JSON.parse(other) as Record<string, unknown>;
          const h = o.header as Record<string, unknown> | undefined;
          if (typeof h?.uuid === 'string') usedUuids.add(h.uuid.toLowerCase());
          if (Array.isArray(o.modules)) {
            for (const m of o.modules as Array<Record<string, unknown>>) {
              if (typeof m.uuid === 'string') usedUuids.add(m.uuid.toLowerCase());
            }
          }
        } catch {
          // ignore
        }
      }

      if (fixId === 'fix-manifest-format') {
        parsed.format_version = 2;
        if (parsed.header && typeof parsed.header === 'object') {
          const h = parsed.header as Record<string, unknown>;
          if (!Array.isArray(h.min_engine_version) || h.min_engine_version.length !== 3) {
            h.min_engine_version = parseVersionTuple(
              project.targetMinecraftVersion || BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion,
            );
          }
        }
      }

      if (fixId === 'fix-uuid') {
        const header = (parsed.header ?? {}) as Record<string, unknown>;
        if (!isValidUuid(header.uuid) || usedUuids.has(String(header.uuid).toLowerCase())) {
          const newId = generateUuid();
          header.uuid = newId;
          usedUuids.add(newId.toLowerCase());
        } else {
          usedUuids.add(String(header.uuid).toLowerCase());
        }
        parsed.header = header;

        if (Array.isArray(parsed.modules)) {
          parsed.modules = (parsed.modules as Array<Record<string, unknown>>).map((m) => {
            if (!isValidUuid(m.uuid) || usedUuids.has(String(m.uuid).toLowerCase())) {
              const newId = generateUuid();
              usedUuids.add(newId.toLowerCase());
              return { ...m, uuid: newId };
            }
            usedUuids.add(String(m.uuid).toLowerCase());
            return m;
          });
        }
      }

      if (fixId === 'fix-sync-pack-deps') {
        const isBp = issue.filePath.startsWith('behavior_pack/');
        const otherPath = isBp ? 'resource_pack/manifest.json' : 'behavior_pack/manifest.json';
        const otherContent = project.files[otherPath]?.content;
        if (otherContent) {
          const otherObj = JSON.parse(otherContent) as Record<string, unknown>;
          const targetUuid = (otherObj.header as Record<string, unknown>)?.uuid;
          if (typeof targetUuid === 'string' && Array.isArray(parsed.dependencies)) {
            parsed.dependencies = (parsed.dependencies as Array<Record<string, unknown>>).map((d) =>
              typeof d.uuid === 'string' ? { ...d, uuid: targetUuid } : d,
            );
          }
        }
      }

      if (fixId === 'fix-missing-script-dep') {
        const modules = Array.isArray(parsed.modules) ? [...(parsed.modules as Array<Record<string, unknown>>)] : [];
        if (!modules.some((m) => m.type === 'script')) {
          modules.push({
            type: 'script',
            language: 'javascript',
            uuid: generateUuid(),
            version: [1, 0, 0],
            entry: 'scripts/main.js',
          });
        }
        parsed.modules = modules;
        const deps = Array.isArray(parsed.dependencies) ? [...(parsed.dependencies as Array<Record<string, unknown>>)] : [];
        if (!deps.some((d) => d.module_name === '@minecraft/server')) {
          deps.push({
            module_name: '@minecraft/server',
            version: BEDROCK_COMPATIBILITY_REGISTRY.scriptModules[0].stableVersion,
          });
        }
        parsed.dependencies = deps;
      }

      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: issue.suggestedFix || 'Corrigir manifesto automaticamente.',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-deprecated-block') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const blk = parsed['minecraft:block'] as Record<string, unknown> | undefined;
      const comps = (blk?.components ?? {}) as Record<string, unknown>;
      if ('minecraft:destroy_time' in comps) {
        const val = Number(comps['minecraft:destroy_time']) || 1.5;
        delete comps['minecraft:destroy_time'];
        comps['minecraft:destructible_by_mining'] = { seconds_to_destroy: val };
      }
      if ('minecraft:explosion_resistance' in comps) {
        const val = Number(comps['minecraft:explosion_resistance']) || 6.0;
        delete comps['minecraft:explosion_resistance'];
        comps['minecraft:destructible_by_explosion'] = { explosion_resistance: val };
      }
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Substituir componentes descontinuados de bloco por formato estável 1.21+ / 1.26.20.',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-deprecated-follow-captain') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const ent = parsed['minecraft:entity'] as Record<string, unknown> | undefined;
      const comps = (ent?.components ?? {}) as Record<string, unknown>;
      if ('minecraft:behavior.follow_target_captain' in comps) {
        comps['minecraft:behavior.follow_target_leader'] = comps['minecraft:behavior.follow_target_captain'];
        delete comps['minecraft:behavior.follow_target_captain'];
      }
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Migrar behavior.follow_target_captain para behavior.follow_target_leader (formato 1.26.20+).',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-deprecated-block-tags') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const blk = parsed['minecraft:block'] as Record<string, unknown> | undefined;
      const comps = (blk?.components ?? {}) as Record<string, unknown>;
      const currentTags = Array.isArray(comps['minecraft:tags']) ? (comps['minecraft:tags'] as string[]) : [];
      const newTags = [...currentTags];
      for (const k of Object.keys(comps)) {
        if (k.startsWith('tag:')) {
          const tagName = k.slice('tag:'.length);
          const formatted = tagName.includes(':') ? tagName : `custom:${tagName}`;
          if (!newTags.includes(formatted)) newTags.push(formatted);
          delete comps[k];
        }
      }
      comps['minecraft:tags'] = newTags;
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Consolidar tags de bloco no componente oficial minecraft:tags (1.26.20+).',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-entity-collision-box') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const ent = (parsed['minecraft:entity'] ?? {}) as Record<string, unknown>;
      const comps = (ent.components ?? {}) as Record<string, unknown>;
      comps['minecraft:collision_box'] = { width: 0.9, height: 1.4 };
      ent.components = comps;
      parsed['minecraft:entity'] = ent;
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Adicionar minecraft:collision_box padrão à entidade.',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-recipe-unlock') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const rKey of ['minecraft:recipe_shaped', 'minecraft:recipe_shapeless']) {
        const body = parsed[rKey] as Record<string, unknown> | undefined;
        if (!body) continue;
        const unlocks: Array<{ item: string }> = [];
        const seen = new Set<string>();
        const pushItem = (val: unknown) => {
          if (typeof val === 'string' && val.trim() && !seen.has(val.trim())) {
            seen.add(val.trim());
            unlocks.push({ item: val.trim() });
          }
        };
        if (body.key && typeof body.key === 'object') {
          for (const kVal of Object.values(body.key as Record<string, unknown>)) {
            if (kVal && typeof kVal === 'object') pushItem((kVal as Record<string, unknown>).item);
          }
        }
        if (Array.isArray(body.ingredients)) {
          for (const ing of body.ingredients as Array<unknown>) {
            if (ing && typeof ing === 'object') pushItem((ing as Record<string, unknown>).item);
          }
        }
        body.unlock = unlocks.length > 0 ? unlocks.slice(0, 3) : [{ item: 'minecraft:crafting_table' }];
      }
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Adicionar campo unlock obrigatório para Bedrock 1.20.10+.',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-geo-uv-bounds') {
    try {
      const parsed = JSON.parse(raw) as BedrockGeometryModel;
      const fixed = sanitizeAndPackBedrockGeometry(parsed);
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Reempacotar UVs e limpar hierarquia de ossos na geometria 3D.',
        beforeContent: raw,
        afterContent: JSON.stringify(fixed, null, 2),
      };
    } catch {
      return null;
    }
  }

  if (fixId === 'fix-rp-texture-paths') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const ce = parsed['minecraft:client_entity'] as Record<string, unknown> | undefined;
      const desc = ce?.description as Record<string, unknown> | undefined;
      const texs = desc?.textures as Record<string, unknown> | undefined;
      if (texs) {
        for (const [k, v] of Object.entries(texs)) {
          if (typeof v === 'string') {
            texs[k] = stripResourcePackTextureRef(v);
          }
        }
      }
      return {
        issueId: issue.id,
        filePath: issue.filePath,
        description: 'Remover prefixo resource_pack/ e extensão .png das referências de textura.',
        beforeContent: raw,
        afterContent: JSON.stringify(parsed, null, 2),
      };
    } catch {
      return null;
    }
  }

  return null;
}

export function applyAutoFixToFiles(
  files: Record<string, ProjectFile>,
  proposal: AutoFixProposal,
): Record<string, ProjectFile> {
  const next = { ...files };
  if (proposal.afterContent.startsWith('[PNG_BASE64:') && proposal.afterContent.endsWith(']')) {
    const base64 = proposal.afterContent.slice('[PNG_BASE64:'.length, -1);
    next[proposal.filePath] = {
      path: proposal.filePath,
      kind: 'binary',
      binaryBase64: base64,
      mimeType: 'image/png',
      updatedAt: Date.now(),
      userModified: false,
    };
  } else {
    next[proposal.filePath] = {
      path: proposal.filePath,
      kind: 'text',
      content: proposal.afterContent,
      mimeType: proposal.filePath.endsWith('.json') ? 'application/json' : 'text/plain',
      updatedAt: Date.now(),
      userModified: true,
    };
  }
  return next;
}
