import React, { useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  updateDoc,
  query,
  orderBy,
  limit,
  startAfter,
  serverTimestamp,
  increment,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Download,
  Globe,
  Heart,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { db, formatFriendlyFirebaseError } from '../services/firebase';
import { useAuth } from '../contexts/AuthContext';
import { CustomSelect } from './common/CustomSelect';
import type { AddonProject, ProjectFile } from '../types/addon';
import { generateUuid } from '../utils/uuid';

const PAGE_SIZE = 24;
const MAX_SINGLE_BINARY_BASE64_LEN = 250_000;
const MAX_COMMUNITY_DOCUMENT_BYTES = 900_000;

interface CommunityItem {
  id: string;
  title: string;
  description: string;
  category: 'addon' | 'behavior' | 'resource' | 'texture' | 'map';
  authorUid: string;
  authorName: string;
  authorPhotoURL?: string;
  likesCount?: number;
  downloadsCount?: number;
  projectData: AddonProject;
  createdAt: unknown;
  updatedAt: unknown;
}

const CATEGORY_LABELS: Record<string, string> = {
  all: 'Todos',
  addon: 'Add-on Completo',
  behavior: 'Behavior Pack',
  resource: 'Resource Pack',
  texture: 'Texturas',
  map: 'Mapa & Estrutura',
};

function sanitizeProjectForCommunity(
  project: AddonProject,
  title: string,
  description: string,
): { sanitized: AddonProject; skippedLargeFiles: number } {
  const cleanFiles: Record<string, ProjectFile> = {};
  let skippedLargeFiles = 0;

  for (const [path, file] of Object.entries(project.files || {})) {
    if (file.kind === 'binary' && (file.binaryBase64?.length ?? 0) > MAX_SINGLE_BINARY_BASE64_LEN) {
      skippedLargeFiles += 1;
      continue;
    }
    cleanFiles[path] = {
      path: file.path,
      kind: file.kind,
      ...(file.content !== undefined ? { content: file.content } : {}),
      ...(file.binaryBase64 !== undefined ? { binaryBase64: file.binaryBase64 } : {}),
      mimeType: file.mimeType,
      updatedAt: file.updatedAt,
      userModified: Boolean(file.userModified),
    };
  }

  return {
    sanitized: {
      id: project.id,
      name: title,
      namespace: project.namespace,
      description,
      templateId: project.templateId,
      targetMinecraftVersion: project.targetMinecraftVersion,
      createdAt: project.createdAt,
      updatedAt: Date.now(),
      dirty: false,
      files: cleanFiles,
      snapshots: [],
      validation: {
        structurallyValid: project.validation?.structurallyValid ?? false,
        schemaValidated: project.validation?.schemaValidated ?? false,
        aiAnalyzed: false,
        testedInMinecraft: false,
        lastRunAt: null,
        issues: [],
      },
      conversationHistory: [],
    },
    skippedLargeFiles,
  };
}

interface CommunityShowcaseViewProps {
  activeProject: AddonProject | null;
  onImportProject: (project: AddonProject) => void;
  onNavigate: (section: 'code-lab' | 'dashboard' | 'export') => void;
}

export const CommunityShowcaseView: React.FC<CommunityShowcaseViewProps> = ({
  activeProject,
  onImportProject,
  onNavigate,
}) => {
  const { user } = useAuth();
  const [items, setItems] = useState<CommunityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishTitle, setPublishTitle] = useState('');
  const [publishDesc, setPublishDesc] = useState('');
  const [publishCategory, setPublishCategory] = useState<CommunityItem['category']>('addon');
  const [publishing, setPublishing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fetchCommunityItems = async (loadMore = false) => {
    if (loadMore) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }
    setFetchError(null);
    try {
      const q =
        loadMore && lastDoc
          ? query(
              collection(db, 'community_showcase'),
              orderBy('createdAt', 'desc'),
              startAfter(lastDoc),
              limit(PAGE_SIZE),
            )
          : query(collection(db, 'community_showcase'), orderBy('createdAt', 'desc'), limit(PAGE_SIZE));
      const snap = await getDocs(q);
      const list: CommunityItem[] = [];
      snap.forEach((d) => {
        list.push({ id: d.id, ...d.data() } as CommunityItem);
      });
      const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      setLastDoc(nextCursor);
      setHasMore(snap.docs.length === PAGE_SIZE);
      if (loadMore) {
        setItems((prev) => [...prev, ...list.filter((n) => !prev.some((p) => p.id === n.id))]);
      } else {
        setItems(list);
      }
    } catch (err) {
      console.warn('[Mods Golfo Community] Falha ao carregar galeria:', err);
      setFetchError(
        formatFriendlyFirebaseError(err, 'Não foi possível carregar a galeria da comunidade.'),
      );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void fetchCommunityItems(false);
  }, []);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setErrorMsg('Você precisa estar autenticado para publicar na comunidade.');
      return;
    }
    if (!activeProject) {
      setErrorMsg('Nenhum projeto ativo selecionado para publicar.');
      return;
    }

    const cleanTitle = publishTitle.trim();
    if (cleanTitle.length < 2 || cleanTitle.length > 120) {
      setErrorMsg('O título deve ter entre 2 e 120 caracteres.');
      return;
    }

    const cleanDesc = publishDesc.trim();
    if (cleanDesc.length < 2 || cleanDesc.length > 500) {
      setErrorMsg('A descrição deve ter entre 2 e 500 caracteres.');
      return;
    }

    setPublishing(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const itemId = generateUuid();
      const { sanitized, skippedLargeFiles } = sanitizeProjectForCommunity(
        activeProject,
        cleanTitle,
        cleanDesc,
      );
      const cleanAuthorPhoto = user.photoURL?.trim();

      const newItem: Omit<CommunityItem, 'createdAt' | 'updatedAt'> & {
        createdAt: unknown;
        updatedAt: unknown;
      } = {
        id: itemId,
        title: cleanTitle,
        description: cleanDesc,
        category: publishCategory,
        authorUid: user.uid,
        authorName: user.displayName || 'Criador Mods Golfo',
        ...(cleanAuthorPhoto ? { authorPhotoURL: cleanAuthorPhoto.slice(0, 500) } : {}),
        likesCount: 0,
        downloadsCount: 0,
        projectData: sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const estimatedBytes = new TextEncoder().encode(JSON.stringify(newItem)).length;
      if (estimatedBytes > MAX_COMMUNITY_DOCUMENT_BYTES) {
        setErrorMsg(
          'O projeto excede o limite de tamanho para publicação pública (~900 KB). Reduza texturas grandes ou arquivos duplicados antes de publicar.',
        );
        return;
      }

      await setDoc(doc(db, 'community_showcase', itemId), newItem);
      setSuccessMsg(
        skippedLargeFiles > 0
          ? `Add-on publicado na Galeria Comunitária! (${skippedLargeFiles} arquivo(s) binário(s) muito grande(s) foram omitidos.)`
          : 'Add-on publicado com sucesso na Galeria Comunitária!',
      );
      setPublishModalOpen(false);
      setPublishTitle('');
      setPublishDesc('');
      await fetchCommunityItems(false);
    } catch (err) {
      setErrorMsg(formatFriendlyFirebaseError(err, 'Falha ao publicar na comunidade.'));
    } finally {
      setPublishing(false);
    }
  };

  const handleLike = async (item: CommunityItem) => {
    try {
      const itemRef = doc(db, 'community_showcase', item.id);
      await updateDoc(itemRef, {
        likesCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, likesCount: (i.likesCount || 0) + 1 } : i)),
      );
    } catch {
      // ignore
    }
  };

  const handleDownloadOrImport = async (item: CommunityItem) => {
    try {
      const itemRef = doc(db, 'community_showcase', item.id);
      await updateDoc(itemRef, {
        downloadsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }

    const cloneProj: AddonProject = {
      ...structuredClone(item.projectData),
      id: generateUuid(),
      name: `${item.title} (Comunidade)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      dirty: false,
    };
    onImportProject(cloneProj);
    onNavigate('code-lab');
  };

  const handleDeleteConfirmed = async (itemId: string) => {
    setDeletingId(itemId);
    setErrorMsg(null);
    try {
      await deleteDoc(doc(db, 'community_showcase', itemId));
      setItems((prev) => prev.filter((i) => i.id !== itemId));
      setConfirmDeleteId(null);
      setSuccessMsg('Item removido da galeria comunitária.');
    } catch (err) {
      setErrorMsg(formatFriendlyFirebaseError(err, 'Falha ao excluir item da galeria.'));
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const filteredItems = items.filter((item) => {
    const matchesCategory = selectedCategory === 'all' || item.category === selectedCategory;
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.authorName.toLowerCase().includes(q);
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-sky-500/30 bg-gradient-to-r from-[#121722] via-[#171D2B] to-[#121722] p-6 shadow-xl">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold text-sky-300">
            <Globe className="h-3.5 w-3.5 animate-spin" style={{ animationDuration: '10s' }} />
            <span>Marketplace Comunitário Mods Golfo</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-100">Galeria da Comunidade</h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Explore, baixe e teste add-ons incríveis criados por outros membros do ecossistema Mods Golfo.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!activeProject) {
              setErrorMsg('Abra ou crie um projeto no estúdio para publicá-lo.');
              return;
            }
            setErrorMsg(null);
            setPublishTitle(activeProject.name);
            setPublishDesc(activeProject.description || '');
            setPublishModalOpen(true);
          }}
          className="btn-interactive inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 px-5 py-3 text-xs font-bold text-white shadow-lg shadow-sky-600/20 hover:from-sky-500 hover:to-emerald-500 transition-all cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Publicar Meu Projeto</span>
        </button>
      </div>

      {successMsg && (
        <div role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs font-medium text-emerald-200 animate-fade-in">
          {successMsg}
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs font-medium text-rose-200 animate-fade-in">
          {errorMsg}
        </div>
      )}

      {/* Filters & Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Categories */}
        <div className="flex flex-wrap items-center gap-1.5">
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSelectedCategory(key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
                selectedCategory === key
                  ? 'border border-sky-500/60 bg-sky-500/20 text-sky-200 shadow-lg shadow-sky-500/10'
                  : 'border border-[#232B3B] bg-[#121722] text-slate-400 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por título ou autor..."
            className="w-full rounded-xl border border-[#232B3B] bg-[#121722] py-2 pl-9 pr-3 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="flex min-h-[300px] items-center justify-center rounded-2xl border border-[#232B3B] bg-[#121722]">
          <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
        </div>
      ) : fetchError ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-rose-500/30 bg-[#121722] py-14 px-4 text-center text-slate-300">
          <AlertTriangle className="h-9 w-9 text-rose-400" />
          <p className="text-xs font-medium text-rose-200">{fetchError}</p>
          <button
            type="button"
            onClick={() => void fetchCommunityItems(false)}
            className="btn-interactive inline-flex items-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/20"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#232B3B] bg-[#121722] py-16 text-center text-slate-400">
          <Globe className="h-10 w-10 text-slate-600" />
          <p className="text-sm font-semibold text-slate-300">Nenhum add-on encontrado na comunidade.</p>
          <p className="text-xs text-slate-500">Seja o primeiro a publicar seu projeto no marketplace!</p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredItems.map((item) => {
              const isOwner = user && user.uid === item.authorUid;
              const fileCount = Object.keys(item.projectData?.files || {}).length;
              const isConfirmingDelete = confirmDeleteId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-[#232B3B] bg-[#121722] p-5 shadow-lg transition-all hover:border-sky-500/40 hover:shadow-sky-500/10 animate-fade-in"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-300 uppercase tracking-wider">
                        {CATEGORY_LABELS[item.category] || item.category}
                      </span>
                      <div className="flex items-center gap-3 text-[11px] text-slate-400">
                        <button
                          type="button"
                          onClick={() => void handleLike(item)}
                          className="flex items-center gap-1 hover:text-rose-400 transition-colors"
                          title="Curtir"
                        >
                          <Heart className="h-3.5 w-3.5 text-rose-500 fill-rose-500/20" />
                          <span>{item.likesCount || 0}</span>
                        </button>
                        <span className="flex items-center gap-1">
                          <Download className="h-3.5 w-3.5 text-sky-400" />
                          <span>{item.downloadsCount || 0}</span>
                        </span>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-slate-100 line-clamp-1">{item.title}</h3>
                      <p className="mt-1 text-xs text-slate-400 line-clamp-2 leading-relaxed">
                        {item.description}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-slate-500">
                      <div className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-600/20 border border-sky-500/40 text-sky-300 font-bold">
                        {item.authorName.charAt(0).toUpperCase()}
                      </div>
                      <span className="truncate">{item.authorName}</span>
                      <span className="ml-auto text-[10px] text-slate-600">{fileCount} arquivos</span>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-col gap-2 border-t border-[#232B3B] pt-4">
                    {isConfirmingDelete ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-2 text-[11px]">
                        <span className="text-rose-200 font-medium">Excluir publicação?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => void handleDeleteConfirmed(item.id)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            {deletingId === item.id ? 'Removendo...' : 'Sim'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1 text-slate-300 hover:text-white"
                          >
                            Não
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDownloadOrImport(item)}
                          className="btn-interactive flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-bold text-sky-200 hover:bg-sky-500/20 transition-all cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Baixar no Estúdio</span>
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="btn-interactive inline-flex items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20 transition-all cursor-pointer"
                            title="Excluir meu projeto publicado"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void fetchCommunityItems(true)}
                className="btn-interactive inline-flex items-center gap-2 rounded-xl border border-[#232B3B] bg-[#121722] px-5 py-2.5 text-xs font-semibold text-slate-200 hover:border-sky-500/40 hover:text-white disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />}
                <span>{loadingMore ? 'Carregando...' : 'Carregar mais add-ons'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Publish Modal */}
      {publishModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D14]/90 p-4 backdrop-blur-md animate-fade-in"
        >
          <div className="w-full max-w-lg rounded-2xl border border-sky-500/40 bg-[#121722] p-6 shadow-2xl space-y-4 animate-scale-up">
            <div className="flex items-center justify-between border-b border-[#232B3B] pb-3">
              <h2 className="text-base font-bold text-slate-100">Publicar Projeto na Comunidade</h2>
              <button
                type="button"
                onClick={() => setPublishModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handlePublish} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-200 mb-1">Título do Add-on</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={publishTitle}
                  onChange={(e) => setPublishTitle(e.target.value)}
                  placeholder="Ex: Dragões Elementais Bedrock"
                  className="w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] px-3 py-2.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-200 mb-1">Categoria</label>
                <CustomSelect
                  ariaLabel="Categoria"
                  value={publishCategory}
                  onChange={(val) => setPublishCategory(val as CommunityItem['category'])}
                  options={[
                    { value: 'addon', label: 'Add-on Completo' },
                    { value: 'behavior', label: 'Behavior Pack (Comportamento)' },
                    { value: 'resource', label: 'Resource Pack (Recursos)' },
                    { value: 'texture', label: 'Texturas' },
                    { value: 'map', label: 'Mapa & Estrutura' },
                  ]}
                  className="w-full"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-200 mb-1">Descrição</label>
                <textarea
                  rows={3}
                  required
                  maxLength={500}
                  value={publishDesc}
                  onChange={(e) => setPublishDesc(e.target.value)}
                  placeholder="Descreva o que seu add-on faz, comandos, mobs ou itens inclusos..."
                  className="w-full rounded-xl border border-[#232B3B] bg-[#0B0E14] p-3 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-[11px] text-sky-200">
                Seu projeto atual ({activeProject?.name}, {Object.keys(activeProject?.files || {}).length} arquivos) será incluído para download na galeria pública (histórico de chat e snapshots internos são removidos automaticamente).
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPublishModalOpen(false)}
                  className="rounded-xl border border-[#232B3B] bg-[#171D2B] px-4 py-2.5 font-medium text-slate-300 hover:bg-[#202838]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={publishing}
                  className="btn-interactive inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-emerald-600 px-5 py-2.5 font-bold text-white shadow-lg hover:from-sky-500 hover:to-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  {publishing && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>Publicar Agora</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
