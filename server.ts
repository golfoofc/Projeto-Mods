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
  activateServerReformaState,
  clearServerSuspension,
  deactivateServerReformaState,
  extractBearerToken,
  extractNetworkIdentityFromRequest,
  getActiveBanForContext,
  getServerReformaState,
  GOLFO_SESSION_TTL_MS,
  GOLFO_SUSPENSION_DURATION_MS,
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

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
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
        const decodedText = Buffer.from(b64, 'base64').toString('utf8');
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

  app.get('/api/security/turnstile/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      enabled: true,
      configured: isTurnstileSecretConfigured(),
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/security/turnstile/verify', async (req, res) => {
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

    const clearance = issueTurnstileClearance(action, req);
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

  app.post('/api/auth/verify-onboarding', async (req, res) => {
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

  app.post('/api/ai/select-model', (req, res) => {
    const { modelId, allowFallback } = req.body ?? {};
    if (modelId !== undefined && typeof modelId !== 'string') {
      res.status(400).json({ error: 'ID do modelo inválido.' });
      return;
    }

    if (typeof allowFallback === 'boolean') {
      setAllowModelFallback(allowFallback);
    }

    let rejectedUnsupported = false;
    if (typeof modelId === 'string') {
      const trimmed = modelId.trim();
      if (!trimmed) {
        setActiveModelOverride(null);
      } else if (!isSupportedModelId(trimmed)) {
        rejectedUnsupported = true;
        setActiveModelOverride(null);
      } else {
        setActiveModelOverride(trimmed);
      }
    }

    res.json({
      success: true,
      activeModel: getActiveModelOverride(),
      allowFallback: getAllowModelFallback(),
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
        });
      }

      case 'generate-files': {
        const { prompt, plan, targetFiles, modelId, allowFallback } = body;
        if (!plan || !Array.isArray(targetFiles) || targetFiles.length === 0) {
          throw makeHttpError('Plano técnico e lista de arquivos alvo são obrigatórios.', 400);
        }
        return await runDeveloperAgent({
          prompt: typeof prompt === 'string' ? prompt : '',
          plan: plan as Parameters<typeof runDeveloperAgent>[0]['plan'],
          targetFiles: targetFiles.slice(0, 12) as Parameters<typeof runDeveloperAgent>[0]['targetFiles'],
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
        });
      }

      case 'generate-texture': {
        const { prompt, category, size, mode, bones, modelId, allowFallback } = body;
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
        return await runTextureAgent({
          prompt: prompt.trim().slice(0, 1500),
          category: validCat,
          size: validSize,
          mode: mode === 'hd-image' ? 'hd-image' : 'pixel-art',
          bones: Array.isArray(bones) ? (bones as Parameters<typeof runTextureAgent>[0]['bones']) : undefined,
          preferredModel: typeof modelId === 'string' ? modelId : undefined,
          allowFallback: typeof allowFallback === 'boolean' ? allowFallback : undefined,
          customApiKey,
          customProvider,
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
        });
      }
    }
  }

  interface AiJobRecord {
    status: 'running' | 'done' | 'error';
    result?: unknown;
    error?: string;
    statusCode?: number;
    createdAt: number;
    updatedAt: number;
  }

  const aiJobs = new Map<string, AiJobRecord>();
  const AI_JOB_TTL_MS = 15 * 60 * 1000;

  function pruneExpiredAiJobs() {
    const cutoff = Date.now() - AI_JOB_TTL_MS;
    for (const [id, rec] of aiJobs.entries()) {
      if (rec.updatedAt < cutoff) {
        aiJobs.delete(id);
      }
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

  app.post('/api/ai/jobs/start', requireAiTurnstileMiddleware, (req, res) => {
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
    aiJobs.set(jobId, {
      status: 'running',
      createdAt: now,
      updatedAt: now,
    });

    const customConfig = extractClientApiConfig(req);
    void runAiAction(action as AiJobAction, bodyObj, customConfig)
      .then((result) => {
        aiJobs.set(jobId, {
          status: 'done',
          result,
          createdAt: now,
          updatedAt: Date.now(),
        });
      })
      .catch((err: unknown) => {
        const errorObj = err as Error & { statusCode?: number; status?: number };
        aiJobs.set(jobId, {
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

  app.get('/api/ai/jobs/:jobId', (req, res) => {
    pruneExpiredAiJobs();
    const job = aiJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Tarefa de IA não encontrada ou expirada.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      status: job.status,
      ...(job.status === 'done' ? { result: job.result } : {}),
      ...(job.status === 'error' ? { error: job.error, statusCode: job.statusCode } : {}),
    });
  });

  app.post('/api/ai/plan', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('plan', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/generate-model', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('generate-model', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/generate-files', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('generate-files', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/generate-texture', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('generate-texture', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/validate-optimize', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('validate-optimize', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/file-assist', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('file-assist', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/progression', requireAiTurnstileMiddleware, async (req, res) => {
    try {
      const result = await runAiAction('progression', (req.body ?? {}) as Record<string, unknown>, extractClientApiConfig(req));
      res.json(result);
    } catch (err) {
      handleAiError(res, err);
    }
  });

  // =====================================================================
  // Área Golfo (Desenvolvedor) & Sistema Global de Reformas
  // =====================================================================

  app.get('/api/golfo/network-context', (req, res) => {
    const net = extractNetworkIdentityFromRequest(req);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      networkId: net.networkId,
      networkLabel: net.networkLabel,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/golfo/verify-code', (req, res) => {
    const body = (req.body ?? {}) as {
      code?: unknown;
      uid?: unknown;
      email?: unknown;
      deviceId?: unknown;
      deviceFingerprint?: unknown;
    };
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const uid = typeof body.uid === 'string' ? body.uid.trim() : undefined;
    const email = typeof body.email === 'string' ? body.email.trim() : undefined;
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : undefined;
    const deviceFingerprint =
      typeof body.deviceFingerprint === 'string' ? body.deviceFingerprint.trim() : undefined;
    const net = extractNetworkIdentityFromRequest(req);

    if (!code) {
      res.status(400).json({ error: 'Digite o código de acesso da Área Golfo.' });
      return;
    }

    const nowMs = Date.now();
    if (!verifyGolfoCode(code)) {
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

  app.get('/api/golfo/session', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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

  app.get('/api/golfo/bans', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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

  app.post('/api/golfo/ban', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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
    if (scope === 'account' && targetEmail === 'dacielchernhakjesus@gmail.com') {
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

  app.post('/api/golfo/unban', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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

  app.post('/api/golfo/suspension-clear', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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

  app.post('/api/golfo/reforma/activate', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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

  app.post('/api/golfo/reforma/verify-off', (req, res) => {
    const token = extractBearerToken(req.headers.authorization);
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
