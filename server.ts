import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getModelsStatus,
  getActiveModelOverride,
  getAllowModelFallback,
  getProvidersConnectionSummary,
  isSupportedModelId,
  setActiveModelOverride,
  setAllowModelFallback,
  runConversationProgressionAgent,
  runDeveloperAgent,
  runFileAssistAgent,
  runModelingAgent,
  runPlannerAgent,
  runTextureAgent,
  runValidatorOptimizerAgent,
} from './server/geminiService.ts';
import { redactSecretsFromText } from './server/geminiHelpers.ts';
import {
  extractFirebaseIdTokenFromReq,
  isVerifiedAdminEmail,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './server/firebaseAuthService.ts';
import {
  activateServerReformaState,
  claimInitialGolfoCode,
  clearServerSuspension,
  deactivateServerReformaState,
  extractBearerToken,
  extractNetworkIdentityFromRequest,
  extractTrustedClientIpFromRequest,
  getActiveBanForContext,
  getServerReformaState,
  GOLFO_SESSION_TTL_MS,
  GOLFO_SUSPENSION_DURATION_MS,
  isGolfoCodeConfigured,
  issueGolfoSessionToken,
  listActiveAccessBans,
  recordAccessBan,
  recordServerSuspension,
  removeAccessBan,
  verifyGolfoCode,
  verifyGolfoSessionToken,
  type BanScope,
} from './server/golfoService.ts';
import {
  isTurnstileSecretConfigured,
  issueTurnstileClearance,
  SUPPORTED_TURNSTILE_ACTIONS,
  verifyAndConsumeTurnstileClearance,
  verifyTurnstileTokenWithCloudflare,
  type TurnstileProtectedAction,
} from './server/turnstileService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, 'dist');
const DIST_INDEX_PATH = path.join(DIST_DIR, 'index.html');

function resolveServerPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = process.env.PORT?.trim();
  const nginxPort = process.env.NGINX_PORT?.trim();
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT || 3000);
  if (nginxPort && envPort && envPort === nginxPort) {
    return defaultAppPort;
  }
  const parsedEnvPort = Number(envPort || defaultAppPort);
  return Number.isFinite(parsedEnvPort) && parsedEnvPort > 0 ? parsedEnvPort : 3000;
}

const PORT = resolveServerPort();
const isDevRunner =
  process.env.npm_lifecycle_event === 'dev' ||
  process.execArgv.some((arg) => arg.includes('tsx')) ||
  process.argv.some((arg) => arg.includes('tsx'));
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (!isDevRunner && fs.existsSync(DIST_INDEX_PATH));

function handleAiError(res: express.Response, err: unknown) {
  const errorObj = err as Error & { statusCode?: number; status?: number };
  const message = redactSecretsFromText(
    errorObj?.message || 'Erro interno ao processar requisição de IA.',
  );
  const status = errorObj?.statusCode || errorObj?.status || 500;
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: message,
  });
}

async function startServer() {
  const app = express();

  const verifiedFirebaseUsers = new WeakMap<express.Request, VerifiedFirebaseUser>();

  function getVerifiedUser(req: express.Request): VerifiedFirebaseUser | undefined {
    return verifiedFirebaseUsers.get(req);
  }

  function createRateLimiter(options: { windowMs: number; maxAttempts: number; maxEntries?: number }) {
    const entries = new Map<string, { count: number; resetAt: number }>();
    const maxEntries = options.maxEntries ?? 5000;

    const prune = (now: number) => {
      for (const [k, v] of entries.entries()) {
        if (v.resetAt <= now) entries.delete(k);
      }
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    };

    return {
      isLimited(key: string, now = Date.now()): { limited: boolean; retryAfterSec: number } {
        prune(now);
        const existing = entries.get(key);
        if (!existing || existing.resetAt <= now) {
          return { limited: false, retryAfterSec: 0 };
        }
        if (existing.count >= options.maxAttempts) {
          return {
            limited: true,
            retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
          };
        }
        return { limited: false, retryAfterSec: 0 };
      },
      record(key: string, now = Date.now()): { count: number; limited: boolean; retryAfterSec: number } {
        prune(now);
        const existing = entries.get(key);
        if (!existing || existing.resetAt <= now) {
          entries.set(key, { count: 1, resetAt: now + options.windowMs });
          return { count: 1, limited: false, retryAfterSec: 0 };
        }
        existing.count += 1;
        return {
          count: existing.count,
          limited: existing.count > options.maxAttempts,
          retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
        };
      },
      reset(key: string): void {
        entries.delete(key);
      },
    };
  }

  const turnstileVerifyLimiter = createRateLimiter({ windowMs: 60_000, maxAttempts: 30 });
  const golfoFailedCodeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 5 });
  const golfoSetupLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 10 });

  async function requireVerifiedFirebaseUser(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): Promise<void> {
    const idToken = extractFirebaseIdTokenFromReq(req);
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified.valid) {
      res.status(verified.statusCode).json({
        code: verified.statusCode === 403 ? 'EMAIL_NOT_VERIFIED' : 'AUTH_REQUIRED',
        error: verified.error,
      });
      return;
    }
    verifiedFirebaseUsers.set(req, verified.user);
    next();
  }

  async function requireVerifiedFirebaseAdmin(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): Promise<void> {
    const idToken = extractFirebaseIdTokenFromReq(req);
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified.valid) {
      res.status(verified.statusCode).json({
        code: verified.statusCode === 403 ? 'EMAIL_NOT_VERIFIED' : 'AUTH_REQUIRED',
        error: verified.error,
      });
      return;
    }
    if (!isVerifiedAdminEmail(verified.user.email)) {
      res.status(403).json({
        code: 'ADMIN_REQUIRED',
        error: 'Acesso restrito ao desenvolvedor principal autorizado.',
      });
      return;
    }
    verifiedFirebaseUsers.set(req, verified.user);
    next();
  }

  function extractGolfoSessionTokenFromReq(req: express.Request): string | null {
    const headerToken = req.headers['x-golfo-session'];
    if (typeof headerToken === 'string' && headerToken.trim()) {
      return headerToken.trim();
    }
    const bearer = extractBearerToken(req.headers.authorization);
    // Token Golfo é HMAC de 2 segmentos (payload.sig); tokens Firebase JWT têm 3 segmentos
    if (bearer && bearer.split('.').length === 2) {
      return bearer;
    }
    return null;
  }

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '15mb' }));

  app.use('/api', (req, res, next) => {
    if (
      req.body &&
      typeof req.body === 'object' &&
      !Array.isArray(req.body) &&
      typeof (req.body as { _b64?: unknown })._b64 === 'string' &&
      Object.keys(req.body as Record<string, unknown>).length === 1
    ) {
      const b64 = (req.body as { _b64: string })._b64;
      if (b64.length > 22 * 1024 * 1024) {
        res.status(413).json({ error: 'Payload codificado excede o limite permitido.' });
        return;
      }
      try {
        const decodedBytes = Buffer.byteLength(b64, 'base64');
        if (decodedBytes > 15 * 1024 * 1024) {
          res.status(413).json({ error: 'Payload decodificado excede o limite de 15MB.' });
          return;
        }
        const decodedText = Buffer.from(b64, 'base64').toString('utf8');
        if (Buffer.byteLength(decodedText, 'utf8') > 15 * 1024 * 1024) {
          res.status(413).json({ error: 'Conteúdo JSON decodificado excede o limite de 15MB.' });
          return;
        }
        const decodedJson: unknown = JSON.parse(decodedText);
        if (!decodedJson || typeof decodedJson !== 'object' || Array.isArray(decodedJson)) {
          res.status(400).json({ error: 'Formato de dados da requisição inválido.' });
          return;
        }
        req.body = decodedJson;
      } catch {
        res.status(400).json({ error: 'Payload da requisição malformado.' });
        return;
      }
    }

    res.setTimeout(145000, () => {
      if (!res.headersSent) {
        res.status(504).json({
          error: 'A API demorou muito para responder (timeout de 145s). Tente novamente.',
        });
      }
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    const summary = getProvidersConnectionSummary();
    res.json({
      status: 'ok',
      mode: IS_PROD ? 'production' : 'development',
      turnstileConfigured: isTurnstileSecretConfigured(),
      ...summary,
      timestamp: Date.now(),
    });
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/api/security/turnstile/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      enabled: true,
      configured: isTurnstileSecretConfigured(),
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/security/turnstile/verify', async (req, res) => {
    const clientIp = extractTrustedClientIpFromRequest(req);
    const rateCheck = turnstileVerifyLimiter.record(clientIp);
    if (rateCheck.limited) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        verified: false,
        code: 'RATE_LIMITED',
        error: 'Muitas tentativas de verificação Turnstile. Aguarde alguns segundos.',
      });
      return;
    }

    const body = (req.body ?? {}) as { token?: unknown; action?: unknown };
    const actionRaw = typeof body.action === 'string' ? body.action.trim() : '';
    if (!SUPPORTED_TURNSTILE_ACTIONS.has(actionRaw as TurnstileProtectedAction)) {
      res.status(400).json({
        verified: false,
        code: 'INVALID_ACTION',
        error: 'Ação protegida inválida para verificação Turnstile.',
      });
      return;
    }

    const action = actionRaw as TurnstileProtectedAction;
    let boundUid: string | undefined;
    const maybeIdToken = extractFirebaseIdTokenFromReq(req);
    if (maybeIdToken) {
      const authRes = await verifyFirebaseIdToken(maybeIdToken);
      if (authRes.valid) {
        boundUid = authRes.user.uid;
      }
    }

    const verification = await verifyTurnstileTokenWithCloudflare({
      token: body.token,
      expectedAction: action,
      req,
    });

    if (!verification.success) {
      res.status(verification.statusCode).json({
        verified: false,
        configured: verification.configured,
        code: !verification.configured ? 'TURNSTILE_NOT_CONFIGURED' : 'TURNSTILE_FAILED',
        errorCodes: verification.errorCodes ?? [],
        error: verification.errorMessage || 'Falha na validação Cloudflare Turnstile.',
      });
      return;
    }

    const clearance = issueTurnstileClearance(action, req, boundUid);
    res.json({
      verified: true,
      configured: true,
      action,
      clearanceToken: clearance.clearanceToken,
      expiresAt: clearance.expiresAt,
      hostname: verification.hostname,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/auth/verify-onboarding', requireVerifiedFirebaseUser, async (req, res) => {
    const authUser = getVerifiedUser(req);
    const body = (req.body ?? {}) as {
      turnstileToken?: unknown;
      clearanceToken?: unknown;
      fullName?: unknown;
      age?: unknown;
      nickname?: unknown;
      appGoal?: unknown;
      discoverySource?: unknown;
      acceptedTerms?: unknown;
      acceptedPrivacy?: unknown;
    };

    const rawProof =
      (typeof req.headers['x-turnstile-proof'] === 'string' && req.headers['x-turnstile-proof']) ||
      (typeof body.clearanceToken === 'string' ? body.clearanceToken : '');
    const rawToken =
      (typeof req.headers['x-turnstile-token'] === 'string' && req.headers['x-turnstile-token']) ||
      body.turnstileToken;

    if (rawToken) {
      const check = await verifyTurnstileTokenWithCloudflare({
        token: rawToken,
        expectedAction: 'onboarding',
        req,
      });
      if (!check.success) {
        res.status(check.statusCode).json({
          verified: false,
          code: !check.configured ? 'TURNSTILE_NOT_CONFIGURED' : 'TURNSTILE_FAILED',
          error: check.errorMessage || 'Falha na validação Cloudflare Turnstile do cadastro.',
        });
        return;
      }
    } else if (rawProof) {
      const proofCheck = verifyAndConsumeTurnstileClearance({
        clearanceToken: rawProof,
        expectedScope: 'onboarding',
        req,
        uid: authUser?.uid,
      });
      if (!proofCheck.valid) {
        res.status(proofCheck.statusCode).json({
          verified: false,
          code: !proofCheck.configured ? 'TURNSTILE_NOT_CONFIGURED' : 'TURNSTILE_REQUIRED',
          error: proofCheck.error || 'Verificação Turnstile do cadastro inválida ou expirada.',
        });
        return;
      }
    } else {
      res.status(isTurnstileSecretConfigured() ? 403 : 503).json({
        verified: false,
        code: isTurnstileSecretConfigured() ? 'TURNSTILE_REQUIRED' : 'TURNSTILE_NOT_CONFIGURED',
        error: isTurnstileSecretConfigured()
          ? 'Complete a verificação Cloudflare Turnstile para finalizar o cadastro.'
          : 'Proteção Cloudflare Turnstile ativa, mas TURNSTILE_SECRET_KEY não está configurada no servidor.',
      });
      return;
    }

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const appGoal = typeof body.appGoal === 'string' ? body.appGoal.trim() : '';
    const discoverySource =
      typeof body.discoverySource === 'string' ? body.discoverySource.trim() : '';
    const age = typeof body.age === 'number' ? body.age : Number(body.age);

    if (
      body.acceptedTerms !== true ||
      body.acceptedPrivacy !== true ||
      fullName.length < 2 ||
      fullName.length > 100 ||
      !Number.isInteger(age) ||
      age < 5 ||
      age > 120 ||
      nickname.length < 2 ||
      nickname.length > 60 ||
      appGoal.length < 2 ||
      appGoal.length > 300 ||
      discoverySource.length < 2 ||
      discoverySource.length > 100
    ) {
      res.status(400).json({
        verified: false,
        code: 'INVALID_ONBOARDING_DATA',
        error: 'Dados de cadastro inválidos. Revise os campos obrigatórios.',
      });
      return;
    }

    res.json({
      verified: true,
      serverNowMs: Date.now(),
    });
  });

  app.get('/api/ai/models-status', async (req, res) => {
    try {
      const probe = req.query.probe !== 'false';
      const forceRefresh = req.query.refresh === 'true';
      const { models, effectiveModel, allowFallback } = await getModelsStatus({ probe, forceRefresh });
      res.json({
        models,
        activeOverride: getActiveModelOverride(),
        effectiveModel,
        allowFallback,
      });
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/select-model', requireVerifiedFirebaseUser, (req, res) => {
    const { modelId, allowFallback } = req.body ?? {};
    if (modelId !== undefined && typeof modelId !== 'string') {
      res.status(400).json({ error: 'ID do modelo inválido.' });
      return;
    }

    let selectedModel: string | null = null;
    let rejectedUnsupported = false;
    if (typeof modelId === 'string') {
      const trimmed = modelId.trim();
      if (!trimmed) {
        selectedModel = null;
      } else if (!isSupportedModelId(trimmed)) {
        rejectedUnsupported = true;
        selectedModel = null;
      } else {
        selectedModel = trimmed;
      }
    }

    res.json({
      success: true,
      activeModel: selectedModel ?? getActiveModelOverride(),
      allowFallback: typeof allowFallback === 'boolean' ? allowFallback : getAllowModelFallback(),
      rejectedUnsupported,
    });
  });

function extractClientApiConfig(req: express.Request): {
  customApiKey?: string;
  customProvider?: string;
} {
  const rawKey = req.headers['x-custom-api-key'];
  const rawProvider = req.headers['x-custom-provider'];
  const customApiKey = typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim() : undefined;
  const customProvider =
    typeof rawProvider === 'string' && rawProvider.trim() ? rawProvider.trim() : undefined;
  return { customApiKey, customProvider };
}

  type AiJobAction =
    | 'plan'
    | 'generate-model'
    | 'generate-files'
    | 'generate-texture'
    | 'validate-optimize'
    | 'file-assist'
    | 'progression';

  const SUPPORTED_AI_JOB_ACTIONS = new Set<AiJobAction>([
    'plan',
    'generate-model',
    'generate-files',
    'generate-texture',
    'validate-optimize',
    'file-assist',
    'progression',
  ]);

  function makeHttpError(message: string, statusCode: number): Error & { statusCode: number } {
    const err = new Error(message) as Error & { statusCode: number };
    err.statusCode = statusCode;
    return err;
  }

  async function runAiAction(
    action: AiJobAction,
    body: Record<string, unknown>,
    customConfig: { customApiKey?: string; customProvider?: string },
    signal?: AbortSignal,
  ): Promise<unknown> {
    const { customApiKey, customProvider } = customConfig;

    switch (action) {
      case 'plan': {
        const { prompt, projectName, namespace, targetVersion, mode, existingFiles, modelId, allowFallback } = body;
        if (typeof prompt !== 'string' || prompt.trim().length < 3) {
          throw makeHttpError('Descreva o Add-on desejado com pelo menos 3 caracteres.', 400);
        }
        const plan = await runPlannerAgent({
          prompt: prompt.trim().slice(0, 4000),
          projectName: typeof projectName === 'string' ? projectName : 'Novo Add-on',
          namespace: typeof namespace === 'string' ? namespace : 'studio_addon',
          targetVersion: typeof targetVersion === 'string' ? targetVersion : '1.26.20',
          mode: mode === 'component' ? 'component' : 'complete',
          existingFiles: Array.isArray(existingFiles) ? existingFiles.filter((x): x is string => typeof x === 'string') : [],
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
        return { plan, modelUsed: plan.modelUsed };
      }

      case 'generate-model': {
        const { prompt, identifier, textureWidth, textureHeight, modelId, allowFallback } = body;
        if (typeof prompt !== 'string' || !prompt.trim()) {
          throw makeHttpError('Descrição do modelo 3D é obrigatória.', 400);
        }
        return await runModelingAgent({
          prompt: prompt.trim().slice(0, 3000),
          identifier: typeof identifier === 'string' && identifier.trim() ? identifier.trim() : 'geometry.custom_model',
          textureWidth: Number(textureWidth) || 64,
          textureHeight: Number(textureHeight) || 64,
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
      }

      case 'generate-files': {
        const { prompt, plan, targetFiles, existingFiles, contextFiles, binaryPaths, modelId, allowFallback } = body;
        if (!plan || !Array.isArray(targetFiles) || targetFiles.length === 0) {
          throw makeHttpError('Plano técnico e lista de arquivos alvo são obrigatórios.', 400);
        }
        if (targetFiles.length > 24) {
          throw makeHttpError('Máximo de 24 arquivos por requisição.', 400);
        }
        const sanitizeCtxArray = (arr: unknown, cap: number) =>
          Array.isArray(arr)
            ? arr
                .filter(
                  (f): f is { path: string; content: string } =>
                    Boolean(f) &&
                    typeof f === 'object' &&
                    typeof (f as { path?: unknown }).path === 'string' &&
                    typeof (f as { content?: unknown }).content === 'string',
                )
                .slice(0, cap)
            : undefined;
        return await runDeveloperAgent({
          prompt: typeof prompt === 'string' ? prompt : '',
          plan: plan as Parameters<typeof runDeveloperAgent>[0]['plan'],
          targetFiles: targetFiles as Parameters<typeof runDeveloperAgent>[0]['targetFiles'],
          existingFiles: sanitizeCtxArray(existingFiles, 30),
          contextFiles: sanitizeCtxArray(contextFiles, 30),
          binaryPaths: Array.isArray(binaryPaths)
            ? binaryPaths.filter((p): p is string => typeof p === 'string').slice(0, 60)
            : undefined,
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
      }

      case 'generate-texture': {
        const { prompt, category, size, mode, bones, textureWidth, modelId, allowFallback } = body;
        if (typeof prompt !== 'string' || !prompt.trim()) {
          throw makeHttpError('Descrição da textura é obrigatória.', 400);
        }
        const validSize = size === 64 ? 64 : size === 32 ? 32 : 16;
        const validCat =
          category === 'entity' ||
          category === 'block' ||
          category === 'item' ||
          category === 'particle' ||
          category === 'pack_icon'
            ? category
            : 'item';
        const parsedTexW = Number(textureWidth);
        return await runTextureAgent({
          prompt: prompt.trim().slice(0, 1500),
          category: validCat,
          size: validSize,
          mode: mode === 'hd-image' ? 'hd-image' : 'pixel-art',
          bones: Array.isArray(bones) ? (bones as Parameters<typeof runTextureAgent>[0]['bones']) : undefined,
          textureWidth: Number.isFinite(parsedTexW) && parsedTexW >= 16 ? parsedTexW : undefined,
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
      }

      case 'validate-optimize': {
        const { projectName, targetVersion, filesSummary, deterministicIssues, modelId, allowFallback } = body;
        if (!Array.isArray(filesSummary)) {
          throw makeHttpError('Lista de arquivos do projeto é obrigatória.', 400);
        }
        return await runValidatorOptimizerAgent({
          projectName: typeof projectName === 'string' ? projectName : 'Projeto',
          targetVersion: typeof targetVersion === 'string' ? targetVersion : '1.26.20',
          filesSummary: filesSummary.slice(0, 20) as Parameters<typeof runValidatorOptimizerAgent>[0]['filesSummary'],
          deterministicIssues: Array.isArray(deterministicIssues)
            ? (deterministicIssues as Parameters<typeof runValidatorOptimizerAgent>[0]['deterministicIssues'])
            : [],
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
      }

      case 'file-assist': {
        const {
          action: assistAction,
          filePath,
          currentContent,
          instruction,
          targetVersion,
          projectContextFiles,
          modelId,
          allowFallback,
        } = body;
        if (typeof filePath !== 'string' || !filePath.trim()) {
          throw makeHttpError('Caminho do arquivo é obrigatório.', 400);
        }
        const validAction =
          assistAction === 'explain' ||
          assistAction === 'edit' ||
          assistAction === 'regenerate' ||
          assistAction === 'fix'
            ? assistAction
            : 'explain';
        return await runFileAssistAgent({
          action: validAction,
          filePath,
          currentContent: typeof currentContent === 'string' ? currentContent : '',
          instruction: typeof instruction === 'string' ? instruction : '',
          targetVersion: typeof targetVersion === 'string' ? targetVersion : '1.26.20',
          projectContextFiles: Array.isArray(projectContextFiles)
            ? (projectContextFiles as Parameters<typeof runFileAssistAgent>[0]['projectContextFiles'])
            : [],
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
      }

      case 'progression': {
        const {
          instruction,
          projectName,
          namespace,
          targetVersion,
          history,
          projectFiles,
          textureMode,
          modelId,
          allowFallback,
        } = body;
        if (typeof instruction !== 'string' || instruction.trim().length < 2) {
          throw makeHttpError('Descreva a atualização ou recurso desejado.', 400);
        }
        const safeHistory = Array.isArray(history)
          ? history
              .filter(
                (h): h is { role: 'user' | 'assistant'; content: string } =>
                  Boolean(h) &&
                  typeof h === 'object' &&
                  ((h as { role?: unknown }).role === 'user' || (h as { role?: unknown }).role === 'assistant') &&
                  typeof (h as { content?: unknown }).content === 'string',
              )
              .slice(-10)
          : [];
        const safeFiles = Array.isArray(projectFiles)
          ? projectFiles
              .filter(
                (f): f is { path: string; content: string } =>
                  Boolean(f) &&
                  typeof f === 'object' &&
                  typeof (f as { path?: unknown }).path === 'string' &&
                  typeof (f as { content?: unknown }).content === 'string',
              )
              .slice(0, 40)
          : [];
        return await runConversationProgressionAgent({
          instruction: instruction.trim().slice(0, 4000),
          projectName: typeof projectName === 'string' ? projectName : 'Projeto Bedrock',
          namespace: typeof namespace === 'string' ? namespace : 'studio_addon',
          targetVersion: typeof targetVersion === 'string' ? targetVersion : '1.26.20',
          history: safeHistory,
          projectFiles: safeFiles,
          textureMode: textureMode === 'hd-image' ? 'hd-image' : 'pixel-art',
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
          signal,
        });
      }
    }
  }

  interface AiJobRecord {
    ownerUid: string;
    status: 'running' | 'done' | 'error';
    result?: unknown;
    error?: string;
    statusCode?: number;
    createdAt: number;
    updatedAt: number;
    abortController?: AbortController;
  }

  const aiJobs = new Map<string, AiJobRecord>();
  const AI_JOB_TTL_MS = 15 * 60 * 1000;
  const MAX_AI_JOBS = 500;

  function pruneExpiredAiJobs() {
    const cutoff = Date.now() - AI_JOB_TTL_MS;
    for (const [id, rec] of aiJobs.entries()) {
      if (rec.updatedAt < cutoff) {
        aiJobs.delete(id);
      }
    }
    while (aiJobs.size >= MAX_AI_JOBS) {
      let evictKey: string | null = null;
      for (const [id, rec] of aiJobs.entries()) {
        if (rec.status !== 'running') {
          evictKey = id;
          break;
        }
      }
      if (!evictKey) {
        evictKey = aiJobs.keys().next().value ?? null;
      }
      if (!evictKey) break;
      aiJobs.delete(evictKey);
    }
  }

  async function requireAiTurnstileMiddleware(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): Promise<void> {
    if (!isTurnstileSecretConfigured()) {
      res.status(503).json({
        code: 'TURNSTILE_NOT_CONFIGURED',
        error:
          'Geração de IA bloqueada: configure a variável TURNSTILE_SECRET_KEY nas configurações de Secrets do servidor.',
      });
      return;
    }

    const headerToken = req.headers['x-turnstile-token'];
    const rawToken =
      typeof headerToken === 'string' && headerToken.trim()
        ? headerToken.trim()
        : typeof (req.body as { turnstileToken?: unknown } | undefined)?.turnstileToken === 'string'
          ? ((req.body as { turnstileToken: string }).turnstileToken || '').trim()
          : '';

    if (rawToken) {
      const verified = await verifyTurnstileTokenWithCloudflare({
        token: rawToken,
        expectedAction: 'ai_generation',
        req,
      });
      if (!verified.success) {
        res.status(verified.statusCode).json({
          code: !verified.configured ? 'TURNSTILE_NOT_CONFIGURED' : 'TURNSTILE_FAILED',
          error:
            verified.errorMessage ||
            'Falha na verificação Cloudflare Turnstile para geração de IA.',
        });
        return;
      }
      next();
      return;
    }

    const headerProof = req.headers['x-turnstile-proof'];
    const rawProof = typeof headerProof === 'string' ? headerProof.trim() : '';
    if (!rawProof) {
      res.status(403).json({
        code: 'TURNSTILE_REQUIRED',
        error:
          'Verificação de segurança Cloudflare Turnstile obrigatória para gerar conteúdo por IA.',
      });
      return;
    }

    const proofCheck = verifyAndConsumeTurnstileClearance({
      clearanceToken: rawProof,
      expectedScope: 'ai_generation',
      req,
      uid: getVerifiedUser(req)?.uid,
    });
    if (!proofCheck.valid) {
      res.status(proofCheck.statusCode).json({
        code: !proofCheck.configured ? 'TURNSTILE_NOT_CONFIGURED' : 'TURNSTILE_REQUIRED',
        error:
          proofCheck.error ||
          'Verificação Cloudflare Turnstile expirada ou inválida. Conclua o desafio novamente.',
      });
      return;
    }

    next();
  }

  app.post('/api/ai/jobs/start', requireVerifiedFirebaseUser, (req, res) => {
    const ownerUid = getVerifiedUser(req)!.uid;
    pruneExpiredAiJobs();
    const { action, payload } = (req.body ?? {}) as { action?: unknown; payload?: unknown };
    if (typeof action !== 'string' || !SUPPORTED_AI_JOB_ACTIONS.has(action as AiJobAction)) {
      res.status(400).json({ error: 'Ação de tarefa de IA inválida.' });
      return;
    }
    const bodyObj =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    const jobId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const now = Date.now();
    const abortController = new AbortController();
    aiJobs.set(jobId, {
      ownerUid,
      status: 'running',
      createdAt: now,
      updatedAt: now,
      abortController,
    });

    const customConfig = extractClientApiConfig(req);
    void runAiAction(action as AiJobAction, bodyObj, customConfig, abortController.signal)
      .then((result) => {
        const current = aiJobs.get(jobId);
        if (current && current.status !== 'running') return;
        aiJobs.set(jobId, {
          ownerUid,
          status: 'done',
          result,
          createdAt: now,
          updatedAt: Date.now(),
        });
      })
      .catch((err: unknown) => {
        const current = aiJobs.get(jobId);
        if (current && current.status !== 'running') return;
        const errorObj = err as Error & { statusCode?: number; status?: number };
        aiJobs.set(jobId, {
          ownerUid,
          status: 'error',
          error: redactSecretsFromText(
            errorObj?.message || 'Erro interno ao processar requisição de IA.',
          ),
          statusCode: errorObj?.statusCode || errorObj?.status || 500,
          createdAt: now,
          updatedAt: Date.now(),
        });
      });

    res.status(202).json({ jobId, status: 'running' });
  });

  app.get('/api/ai/jobs/:jobId', requireVerifiedFirebaseUser, (req, res) => {
    const ownerUid = getVerifiedUser(req)!.uid;
    pruneExpiredAiJobs();
    const job = aiJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Tarefa de IA não encontrada ou expirada.' });
      return;
    }
    if (job.ownerUid !== ownerUid) {
      res.status(403).json({ error: 'Você não tem permissão para consultar esta tarefa.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      status: job.status,
      ...(job.status === 'done' ? { result: job.result } : {}),
      ...(job.status === 'error' ? { error: job.error, statusCode: job.statusCode } : {}),
    });
  });

  app.post('/api/ai/jobs/:jobId/cancel', requireVerifiedFirebaseUser, (req, res) => {
    const ownerUid = getVerifiedUser(req)!.uid;
    pruneExpiredAiJobs();
    const job = aiJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Tarefa de IA não encontrada ou expirada.' });
      return;
    }
    if (job.ownerUid !== ownerUid) {
      res.status(403).json({ error: 'Você não tem permissão para cancelar esta tarefa.' });
      return;
    }
    if (job.status === 'running') {
      job.abortController?.abort(new Error('Cancelled by client'));
      aiJobs.set(req.params.jobId, {
        ownerUid,
        status: 'error',
        error: 'Operação cancelada pelo usuário.',
        statusCode: 499,
        createdAt: job.createdAt,
        updatedAt: Date.now(),
      });
    }
    res.json({ cancelled: true });
  });

  async function runDirectAiRoute(
    action: AiJobAction,
    req: express.Request,
    res: express.Response,
  ): Promise<void> {
    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) {
        abortController.abort(new Error('Client connection closed'));
      }
    };
    res.on('close', onResClose);
    try {
      const result = await runAiAction(
        action,
        (req.body ?? {}) as Record<string, unknown>,
        extractClientApiConfig(req),
        abortController.signal,
      );
      if (!res.headersSent) {
        res.json(result);
      }
    } catch (err) {
      if (!res.headersSent) {
        handleAiError(res, err);
      }
    } finally {
      res.off('close', onResClose);
    }
  }

  app.post('/api/ai/plan', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('plan', req, res),
  );

  app.post('/api/ai/generate-model', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('generate-model', req, res),
  );

  app.post('/api/ai/generate-files', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('generate-files', req, res),
  );

  app.post('/api/ai/generate-texture', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('generate-texture', req, res),
  );

  app.post('/api/ai/validate-optimize', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('validate-optimize', req, res),
  );

  app.post('/api/ai/file-assist', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('file-assist', req, res),
  );

  app.post('/api/ai/progression', requireVerifiedFirebaseUser, (req, res) =>
    runDirectAiRoute('progression', req, res),
  );

  // =====================================================================
  // Área Golfo (Desenvolvedor) & Sistema Global de Reformas
  // =====================================================================

  app.get('/api/golfo/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      codeConfigured: isGolfoCodeConfigured(),
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/setup-code', requireVerifiedFirebaseAdmin, (req, res) => {
    const clientIp = extractTrustedClientIpFromRequest(req);
    const limit = golfoSetupLimiter.record(clientIp);
    if (limit.limited) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({ error: 'Muitas tentativas de configuração inicial. Aguarde.' });
      return;
    }

    const body = (req.body ?? {}) as { code?: unknown };
    const rawCode = typeof body.code === 'string' ? body.code.trim() : '';
    const claimed = claimInitialGolfoCode(rawCode);
    if (!claimed.ok) {
      res.status(isGolfoCodeConfigured() ? 409 : 400).json({ error: claimed.error });
      return;
    }

    const authUser = getVerifiedUser(req)!;
    const nowMs = Date.now();
    const session = issueGolfoSessionToken(
      { uid: authUser.uid, email: authUser.email },
      GOLFO_SESSION_TTL_MS,
      nowMs,
    );
    res.json({
      configured: true,
      authorized: true,
      token: session.token,
      expiresAt: session.expiresAt,
      durationMinutes: 30,
      serverNowMs: nowMs,
    });
  });

  app.get('/api/golfo/network-context', (req, res) => {
    const net = extractNetworkIdentityFromRequest(req);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      networkId: net.networkId,
      networkLabel: net.networkLabel,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/verify-code', async (req, res) => {
    if (!isGolfoCodeConfigured()) {
      res.status(503).json({
        authorized: false,
        code: 'GOLFO_CODE_NOT_CONFIGURED',
        error:
          'O código da Área Golfo ainda não foi configurado no servidor. O administrador principal pode defini-lo agora.',
      });
      return;
    }

    const clientIp = extractTrustedClientIpFromRequest(req);
    let uid: string | undefined;
    let email: string | undefined;
    const maybeIdToken = extractFirebaseIdTokenFromReq(req);
    if (maybeIdToken) {
      const authRes = await verifyFirebaseIdToken(maybeIdToken);
      if (authRes.valid) {
        uid = authRes.user.uid;
        email = authRes.user.email;
      }
    }

    const body = (req.body ?? {}) as {
      code?: unknown;
      uid?: unknown;
      email?: unknown;
      deviceId?: unknown;
      deviceFingerprint?: unknown;
    };
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!uid && typeof body.uid === 'string' && body.uid.trim()) uid = body.uid.trim();
    if (!email && typeof body.email === 'string' && body.email.trim()) email = body.email.trim();
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : undefined;
    const deviceFingerprint =
      typeof body.deviceFingerprint === 'string' ? body.deviceFingerprint.trim() : undefined;
    const net = extractNetworkIdentityFromRequest(req);

    const limiterKey = `${clientIp}:${uid || 'anon'}`;
    const limited = golfoFailedCodeLimiter.isLimited(limiterKey);
    if (limited.limited) {
      res.setHeader('Retry-After', String(limited.retryAfterSec));
      res.status(429).json({
        authorized: false,
        code: 'RATE_LIMITED',
        error: 'Muitas tentativas incorretas na Área Golfo. Aguarde alguns minutos antes de tentar novamente.',
      });
      return;
    }

    if (!code) {
      res.status(400).json({ error: 'Digite o código de acesso da Área Golfo.' });
      return;
    }

    const nowMs = Date.now();
    if (!verifyGolfoCode(code)) {
      golfoFailedCodeLimiter.record(limiterKey, nowMs);
      const reason = 'Tentativa não autorizada com código incorreto na Área Golfo.';
      const suspension = recordServerSuspension({ uid, email, reason, nowMs });
      res.status(401).json({
        authorized: false,
        triggerSuspension: true,
        suspensionDurationMs: GOLFO_SUSPENSION_DURATION_MS,
        suspendedUntilMs: suspension.suspendedUntilMs,
        reason,
        serverNowMs: nowMs,
        error: 'Código incorreto. Por medida de segurança, sua conta foi desativada por 1 hora.',
      });
      return;
    }

    golfoFailedCodeLimiter.reset(limiterKey);
    clearServerSuspension({
      uid,
      email,
      networkId: net.networkId,
      deviceId,
      deviceFingerprint,
      includeDeviceAndNetwork: true,
    });
    const session = issueGolfoSessionToken({ uid, email }, GOLFO_SESSION_TTL_MS, nowMs);
    res.json({
      authorized: true,
      token: session.token,
      expiresAt: session.expiresAt,
      durationMinutes: 30,
      serverNowMs: nowMs,
    });
  });

  app.get('/api/golfo/session', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ valid: false, error: 'Sessão da Área Golfo expirada ou inválida.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      valid: true,
      expiresAt: verified.payload.exp,
      remainingMs: verified.remainingMs,
      serverNowMs: Date.now(),
    });
  });

  app.get('/api/golfo/suspension-check', (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid : undefined;
    const email = typeof req.query.email === 'string' ? req.query.email : undefined;
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : undefined;
    const deviceFingerprint =
      typeof req.query.deviceFingerprint === 'string' ? req.query.deviceFingerprint : undefined;
    const net = extractNetworkIdentityFromRequest(req);
    const nowMs = Date.now();
    const active = getActiveBanForContext(
      {
        uid,
        email,
        networkId: net.networkId,
        deviceId,
        deviceFingerprint,
      },
      nowMs,
    );
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (!active) {
      res.json({
        suspended: false,
        banned: false,
        networkId: net.networkId,
        networkLabel: net.networkLabel,
        serverNowMs: nowMs,
      });
      return;
    }
    res.json({
      suspended: true,
      banned: true,
      banId: active.id,
      scope: active.scope,
      permanent: active.permanent,
      suspendedUntilMs: active.expiresAtMs,
      reason: active.reason,
      uid: active.uid,
      email: active.email,
      networkLabel: active.networkLabel || net.networkLabel,
      deviceLabel: active.deviceLabel,
      serverNowMs: nowMs,
    });
  });

  app.get('/api/golfo/bans', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ error: 'Sessão da Área Golfo expirada ou não autorizada.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      bans: listActiveAccessBans(),
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/ban', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ error: 'Sessão da Área Golfo expirada. Digite o código novamente.' });
      return;
    }
    const body = (req.body ?? {}) as {
      scope?: unknown;
      permanent?: unknown;
      durationMs?: unknown;
      reason?: unknown;
      uid?: unknown;
      email?: unknown;
      networkId?: unknown;
      networkLabel?: unknown;
      deviceId?: unknown;
      deviceFingerprint?: unknown;
      deviceLabel?: unknown;
      targetName?: unknown;
    };
    const scope = body.scope;
    if (scope !== 'account' && scope !== 'network' && scope !== 'device') {
      res.status(400).json({ error: 'Escopo de bloqueio inválido (use account, network ou device).' });
      return;
    }
    const targetEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : undefined;
    if (scope === 'account' && targetEmail && isVerifiedAdminEmail(targetEmail)) {
      res.status(400).json({ error: 'Não é permitido bloquear a conta principal do desenvolvedor.' });
      return;
    }

    const permanent = body.permanent === true;
    const durationMs =
      typeof body.durationMs === 'number' && Number.isFinite(body.durationMs) && body.durationMs > 0
        ? body.durationMs
        : GOLFO_SUSPENSION_DURATION_MS;

    const records = recordAccessBan({
      scope: scope as BanScope,
      permanent,
      durationMs,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      uid: typeof body.uid === 'string' ? body.uid : undefined,
      email: targetEmail,
      networkId: typeof body.networkId === 'string' ? body.networkId : undefined,
      networkLabel: typeof body.networkLabel === 'string' ? body.networkLabel : undefined,
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
      deviceFingerprint:
        typeof body.deviceFingerprint === 'string' ? body.deviceFingerprint : undefined,
      deviceLabel: typeof body.deviceLabel === 'string' ? body.deviceLabel : undefined,
      targetName: typeof body.targetName === 'string' ? body.targetName : undefined,
    });

    if (records.length === 0) {
      res.status(400).json({
        error: 'Identificadores insuficientes para aplicar o bloqueio solicitado.',
      });
      return;
    }

    res.json({
      banned: true,
      records,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/unban', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ error: 'Sessão da Área Golfo expirada. Digite o código novamente.' });
      return;
    }
    const body = (req.body ?? {}) as {
      banId?: unknown;
      scope?: unknown;
      uid?: unknown;
      email?: unknown;
      networkId?: unknown;
      deviceId?: unknown;
      deviceFingerprint?: unknown;
    };
    const scopeVal = body.scope;
    const scope =
      scopeVal === 'account' || scopeVal === 'network' || scopeVal === 'device' || scopeVal === 'all'
        ? scopeVal
        : 'all';

    const removedCount = removeAccessBan({
      banId: typeof body.banId === 'string' ? body.banId : undefined,
      scope,
      uid: typeof body.uid === 'string' ? body.uid : undefined,
      email: typeof body.email === 'string' ? body.email : undefined,
      networkId: typeof body.networkId === 'string' ? body.networkId : undefined,
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
      deviceFingerprint:
        typeof body.deviceFingerprint === 'string' ? body.deviceFingerprint : undefined,
    });

    res.json({
      cleared: true,
      removedCount,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/suspension-clear', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ error: 'Sessão da Área Golfo expirada. Digite o código novamente.' });
      return;
    }
    const body = (req.body ?? {}) as {
      uid?: unknown;
      email?: unknown;
      networkId?: unknown;
      deviceId?: unknown;
      deviceFingerprint?: unknown;
      includeDeviceAndNetwork?: unknown;
    };
    clearServerSuspension({
      uid: typeof body.uid === 'string' ? body.uid : undefined,
      email: typeof body.email === 'string' ? body.email : undefined,
      networkId: typeof body.networkId === 'string' ? body.networkId : undefined,
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : undefined,
      deviceFingerprint:
        typeof body.deviceFingerprint === 'string' ? body.deviceFingerprint : undefined,
      includeDeviceAndNetwork: Boolean(body.includeDeviceAndNetwork),
    });
    res.json({ cleared: true });
  });

  app.get('/api/reforma/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      reforma: getServerReformaState(),
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/reforma/activate', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({ error: 'Sessão da Área Golfo expirada ou não autorizada.' });
      return;
    }
    const body = (req.body ?? {}) as {
      title?: unknown;
      reason?: unknown;
      plannedChangesSummary?: unknown;
      estimatedEndAt?: unknown;
    };
    const reforma = activateServerReformaState({
      title: typeof body.title === 'string' ? body.title : undefined,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      plannedChangesSummary:
        typeof body.plannedChangesSummary === 'string' ? body.plannedChangesSummary : undefined,
      estimatedEndAt: typeof body.estimatedEndAt === 'string' ? body.estimatedEndAt : undefined,
    });
    res.json({ success: true, reforma });
  });

  app.post('/api/golfo/reforma/verify-off', requireVerifiedFirebaseAdmin, (req, res) => {
    const token = extractGolfoSessionTokenFromReq(req);
    const verified = verifyGolfoSessionToken(token);
    if (!verified.valid) {
      res.status(401).json({
        allowed: false,
        error: 'Sua sessão de 30 minutos na Área Golfo expirou. Valide o código novamente para gerenciar a reforma.',
      });
      return;
    }
    const body = (req.body ?? {}) as { code?: unknown; releasedChangelog?: unknown };
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code) {
      res.status(400).json({
        allowed: false,
        error: 'Digite o código da Área Golfo novamente para desligar a reforma.',
      });
      return;
    }
    if (!verifyGolfoCode(code)) {
      res.status(401).json({
        allowed: false,
        error: 'Código incorreto. A reforma só pode ser desligada digitando o código correto.',
      });
      return;
    }

    const reforma = deactivateServerReformaState({
      releasedChangelog:
        typeof body.releasedChangelog === 'string' ? body.releasedChangelog : undefined,
    });
    res.json({ allowed: true, reforma });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (req.path.startsWith('/api')) {
        handleAiError(res, err);
        return;
      }
      next(err);
    },
  );

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(DIST_DIR, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          }
        },
      }),
    );

    app.get('*', (req, res) => {
      if (req.path.startsWith('/assets/') && path.extname(req.path)) {
        res.status(404).send('Asset not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(DIST_INDEX_PATH, (err) => {
        if (err && !res.headersSent) {
          res.status(500).send('Não foi possível carregar o aplicativo.');
        }
      });
    });
  }

  const configureHttpTimeouts = (httpServer: ReturnType<typeof app.listen>) => {
    httpServer.keepAliveTimeout = 65000;
    httpServer.headersTimeout = 66000;
    httpServer.requestTimeout = 150000;
  };

  const fallbackPort = Number(process.env.DEFAULT_APP_PORT || 3000);
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Bedrock Add-on Studio server running (${IS_PROD ? 'production' : 'development'}) on http://0.0.0.0:${PORT}`,
    );
  });
  configureHttpTimeouts(server);
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err?.code === 'EADDRINUSE' && PORT !== fallbackPort) {
      const retryServer = app.listen(fallbackPort, '0.0.0.0', () => {
        console.log(
          `Bedrock Add-on Studio server running (${IS_PROD ? 'production' : 'development'}) on http://0.0.0.0:${fallbackPort}`,
        );
      });
      configureHttpTimeouts(retryServer);
      return;
    }
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
