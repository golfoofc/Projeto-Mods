export type StudioSection =
  | 'dashboard'
  | 'ai-creator'
  | 'model-studio'
  | 'texture-lab'
  | 'code-lab'
  | 'validator'
  | 'projects'
  | 'export'
  | 'docs'
  | 'settings'
  | 'profile-duo'
  | 'community';

export type ProjectTemplateId = string;

export interface ProjectFile {
  path: string;
  kind: 'text' | 'binary';
  content?: string;
  binaryBase64?: string;
  mimeType: string;
  updatedAt: number;
  userModified?: boolean;
}

export interface VersionSnapshot {
  id: string;
  label: string;
  reason: 'manual' | 'autosave' | 'pre-ai' | 'pre-autofix' | 'import';
  createdAt: number;
  files: Record<string, ProjectFile>;
}

export interface ExportRecord {
  id: string;
  projectId: string;
  projectName: string;
  format: 'mcpack-bp' | 'mcpack-rp' | 'mcaddon' | 'zip';
  filename: string;
  fileCount: number;
  byteSize: number;
  createdAt: number;
  verified: boolean;
}

export type ValidationCategory =
  | 'structure'
  | 'json'
  | 'manifest'
  | 'resources'
  | 'scripts'
  | 'compatibility';

export type ValidationSeverity = 'error' | 'warning' | 'info';

export interface ValidationIssue {
  id: string;
  category: ValidationCategory;
  severity: ValidationSeverity;
  message: string;
  filePath: string;
  line?: number;
  column?: number;
  suggestedFix?: string;
  autoFixId?: string;
  source: 'deterministic' | 'ai';
}

export interface ValidationStatus {
  structurallyValid: boolean;
  schemaValidated: boolean;
  aiAnalyzed: boolean;
  testedInMinecraft: false;
  lastRunAt: number | null;
  issues: ValidationIssue[];
}

export interface ConversationFileDelta {
  path: string;
  action: 'create' | 'update' | 'delete';
  kind: 'text' | 'binary';
  content?: string;
  previousContent?: string;
  binaryBase64?: string;
  explanation: string;
}

export interface AttachedFile {
  id: string;
  name: string;
  size: number;
  type: string;
  lastModified: number;
  content?: string;
  binaryBase64?: string;
  isBinary: boolean;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  modelUsed?: string;
  createdAt: number;
  changes?: ConversationFileDelta[];
  suggestedNextPrompts?: string[];
  applied?: boolean;
  attachments?: AttachedFile[];
}

export interface AddonProject {
  id: string;
  name: string;
  namespace: string;
  description: string;
  templateId: ProjectTemplateId;
  targetMinecraftVersion: string;
  createdAt: number;
  updatedAt: number;
  dirty: boolean;
  files: Record<string, ProjectFile>;
  snapshots: VersionSnapshot[];
  validation: ValidationStatus;
  conversationHistory?: ConversationMessage[];
}

export interface AppSettings {
  targetMinecraftVersion: string;
  autosaveEnabled: boolean;
  autosaveIntervalMs: number;
  lowPerformanceMode: boolean;
  editorFontSize: number;
  autoValidateOnSave: boolean;
  apiMode?: 'mods_golfo' | 'custom_openrouter' | 'custom_nvidia';
  customApiKey?: string;
  customOpenRouterModel?: string;
  modsGolfoLossAcknowledged?: boolean;
  developerModeEnabled?: boolean;
}

export interface BedrockCube {
  origin: [number, number, number];
  size: [number, number, number];
  uv: [number, number] | Record<string, unknown>;
  inflate?: number;
  pivot?: [number, number, number];
  rotation?: [number, number, number];
  mirror?: boolean;
}

export interface BedrockBone {
  name: string;
  parent?: string;
  pivot: [number, number, number];
  rotation?: [number, number, number];
  cubes?: BedrockCube[];
}

export interface BedrockGeometryModel {
  format_version: string;
  'minecraft:geometry': Array<{
    description: {
      identifier: string;
      texture_width: number;
      texture_height: number;
      visible_bounds_width?: number;
      visible_bounds_height?: number;
      visible_bounds_offset?: [number, number, number];
    };
    bones: BedrockBone[];
  }>;
}

export interface AIPlannedFileSpec {
  path: string;
  pack: 'behavior_pack' | 'resource_pack' | 'root';
  role: string;
  description: string;
}

export interface AIProjectPlan {
  addonName: string;
  namespace: string;
  summary: string;
  minecraftVersion: string;
  features: string[];
  identifiers: {
    entity?: string;
    block?: string;
    item?: string;
    geometry?: string;
    renderController?: string;
    animation?: string;
  };
  behaviorPackFiles: AIPlannedFileSpec[];
  resourcePackFiles: AIPlannedFileSpec[];
  texturesToGenerate: Array<{
    path: string;
    category: 'entity' | 'block' | 'item' | 'particle' | 'pack_icon';
    prompt: string;
    size: 16 | 32 | 64;
  }>;
  modelToGenerate?: {
    path: string;
    identifier: string;
    description: string;
  };
  showcase?: {
    subjectPath?: string;
    subjectType?: 'entity' | 'block' | 'item';
    scenery?: 'ocean' | 'nether_fire' | 'forest_meadow' | 'cave_crystal' | 'end_void' | 'snow_ice' | 'sky_sunset';
    reason?: string;
  };
  modelUsed?: string;
}

export interface AutoFixProposal {
  issueId: string;
  filePath: string;
  description: string;
  beforeContent: string;
  afterContent: string;
}

export interface PipelineStep {
  id: string;
  agent: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
  detail?: string;
}

export interface GeneratedCandidate {
  path: string;
  kind: 'text' | 'binary';
  content?: string;
  binaryBase64?: string;
  explanation: string;
  conflictWithUserEdit: boolean;
  selected: boolean;
}

export interface AIValidationReport {
  summary: string;
  optimizations: Array<{ title: string; impact: string; description: string }>;
}

export interface BackgroundOrchestrationState {
  jobId: string | null;
  projectId: string | null;
  projectName: string;
  prompt: string;
  mode: 'complete' | 'component';
  textureMode: 'pixel-art' | 'hd-image';
  autoApplyOnFinish: boolean;
  running: boolean;
  finishedStatus: 'idle' | 'completed' | 'error' | 'cancelled';
  errorMsg: string | null;
  appliedSuccess: string | null;
  plan: AIProjectPlan | null;
  steps: PipelineStep[];
  candidates: GeneratedCandidate[];
  aiReport: AIValidationReport | null;
  modelUsed: string;
  startedAt: number | null;
  completedAt: number | null;
  attachments?: AttachedFile[];
}

export interface BrowserCreationHistoryEntry {
  id: string;
  projectId: string;
  projectName: string;
  namespace: string;
  targetVersion: string;
  prompt: string;
  mode: 'complete' | 'component' | 'progression';
  modelUsed: string;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  createdAt: number;
  completedAt?: number;
  summary: string;
  features: string[];
  files: Record<string, ProjectFile>;
  fileCount: number;
  appliedToProject: boolean;
  errorMessage?: string;
  attachments?: AttachedFile[];
}

