import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eraser,
  Eye,
  EyeOff,
  Grid,
  Layers,
  Loader2,
  PaintBucket,
  Pencil,
  Pipette,
  Plus,
  Redo2,
  Save,
  Trash2,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { AddonProject, ProjectFile } from '../types/addon';
import { normalizeProjectPath, slugifyIdentifier } from '../utils/pathUtils';
import { parseHexColor } from '../utils/pngHelper';
import { postJson } from '../utils/apiClient';

interface LayerItem {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  data: Uint8ClampedArray;
}

interface TextureLabViewProps {
  project: AddonProject | null;
  activeModel?: string;
  allowFallback?: boolean;
  initialFilePath?: string | null;
  onSaveTextureToProject: (
    path: string,
    pngBase64: string,
    linkInfo?: { category: 'block' | 'item' | 'entity' | 'particle' | 'pack_icon'; keyName: string },
  ) => void;
}

type DrawTool = 'pencil' | 'eraser' | 'picker' | 'fill';

const PRESET_SWATCHES = [
  '#10B981',
  '#059669',
  '#38BDF8',
  '#0284C7',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#8B5CF6',
  '#FFFFFF',
  '#94A3B8',
  '#334155',
  '#0F172A',
];

export const TextureLabView: React.FC<TextureLabViewProps> = ({
  project,
  activeModel,
  allowFallback,
  initialFilePath,
  onSaveTextureToProject,
}) => {
  const pngPaths = useMemo(
    () => (project ? Object.keys(project.files).filter((p) => p.endsWith('.png')) : []),
    [project],
  );

  const [size, setSize] = useState<number>(16);
  const [layers, setLayers] = useState<LayerItem[]>(() => [
    {
      id: 'layer-1',
      name: 'Camada Base',
      visible: true,
      opacity: 1,
      data: new Uint8ClampedArray(16 * 16 * 4),
    },
  ]);
  const [activeLayerId, setActiveLayerId] = useState('layer-1');
  const [undoStack, setUndoStack] = useState<LayerItem[][]>([]);
  const [redoStack, setRedoStack] = useState<LayerItem[][]>([]);

  const [tool, setTool] = useState<DrawTool>('pencil');
  const [color, setColor] = useState('#10B981');
  const [brushSize, setBrushSize] = useState(1);
  const [zoom, setZoom] = useState(16);
  const [showGrid, setShowGrid] = useState(true);
  const [isDrawing, setIsDrawing] = useState(false);

  const [targetPath, setTargetPath] = useState(
    initialFilePath && initialFilePath.endsWith('.png')
      ? initialFilePath
      : 'resource_pack/textures/items/nova_textura.png',
  );
  const [linkCategory, setLinkCategory] = useState<'none' | 'block' | 'item'>('none');
  const [aiCategory, setAiCategory] = useState<'entity' | 'block' | 'item' | 'particle' | 'pack_icon'>('item');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiMode, setAiMode] = useState<'pixel-art' | 'hd-image'>('pixel-art');
  const [aiLoading, setAiLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const cloneLayers = (list: LayerItem[]): LayerItem[] =>
    list.map((l) => ({ ...l, data: new Uint8ClampedArray(l.data) }));

  const pushUndoSnapshot = useCallback((currentLayers: LayerItem[]) => {
    setUndoStack((prev) => [...prev.slice(-29), cloneLayers(currentLayers)]);
    setRedoStack([]);
  }, []);

  const loadBase64IntoCanvas = useCallback((base64: string, nextPath?: string) => {
    const img = new Image();
    img.onload = () => {
      const w = img.width || 16;
      const h = img.height || 16;
      const dim = Math.min(128, Math.max(16, Math.max(w, h)));
      const off = document.createElement('canvas');
      off.width = dim;
      off.height = dim;
      const octx = off.getContext('2d');
      if (!octx) return;
      octx.imageSmoothingEnabled = false;
      octx.drawImage(img, 0, 0, dim, dim);
      const imgData = octx.getImageData(0, 0, dim, dim);
      setSize(dim);
      setZoom(dim <= 16 ? 18 : dim <= 32 ? 10 : 5);
      const freshLayer: LayerItem = {
        id: `layer-${Date.now()}`,
        name: 'Camada Base',
        visible: true,
        opacity: 1,
        data: new Uint8ClampedArray(imgData.data),
      };
      setLayers([freshLayer]);
      setActiveLayerId(freshLayer.id);
      setUndoStack([]);
      setRedoStack([]);
      if (nextPath) setTargetPath(nextPath);
    };
    img.src = `data:image/png;base64,${base64}`;
  }, []);

  useEffect(() => {
    if (initialFilePath && initialFilePath.endsWith('.png') && project?.files[initialFilePath]?.binaryBase64) {
      loadBase64IntoCanvas(project.files[initialFilePath].binaryBase64!, initialFilePath);
    }
  }, [initialFilePath, project, loadBase64IntoCanvas]);

  // Composite layers onto display canvas
  const compositeData = useMemo(() => {
    const out = new Uint8ClampedArray(size * size * 4);
    for (const layer of layers) {
      if (!layer.visible) continue;
      for (let i = 0; i < out.length; i += 4) {
        const sa = (layer.data[i + 3] / 255) * layer.opacity;
        if (sa <= 0) continue;
        const da = out[i + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA > 0) {
          out[i] = Math.round((layer.data[i] * sa + out[i] * da * (1 - sa)) / outA);
          out[i + 1] = Math.round((layer.data[i + 1] * sa + out[i + 1] * da * (1 - sa)) / outA);
          out[i + 2] = Math.round((layer.data[i + 2] * sa + out[i + 2] * da * (1 - sa)) / outA);
          out[i + 3] = Math.round(outA * 255);
        }
      }
    }
    return out;
  }, [layers, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = size * zoom;
    canvas.height = size * zoom;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (octx) {
      octx.putImageData(new ImageData(compositeData, size, size), 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    }

    if (showGrid && zoom >= 4) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= size; i++) {
        ctx.beginPath();
        ctx.moveTo(i * zoom + 0.5, 0);
        ctx.lineTo(i * zoom + 0.5, canvas.height);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, i * zoom + 0.5);
        ctx.lineTo(canvas.width, i * zoom + 0.5);
        ctx.stroke();
      }
    }
  }, [compositeData, size, zoom, showGrid]);

  const applyPixelAt = (px: number, py: number, commitUndo = false) => {
    if (px < 0 || py < 0 || px >= size || py >= size) return;
    const activeLayer = layers.find((l) => l.id === activeLayerId);
    if (!activeLayer) return;

    if (tool === 'picker') {
      const idx = (py * size + px) * 4;
      const r = compositeData[idx];
      const g = compositeData[idx + 1];
      const b = compositeData[idx + 2];
      const a = compositeData[idx + 3];
      if (a > 0) {
        const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
        setColor(hex);
        setTool('pencil');
      }
      return;
    }

    if (commitUndo) {
      pushUndoSnapshot(layers);
    }

    const [cr, cg, cb, ca] = tool === 'eraser' ? [0, 0, 0, 0] : parseHexColor(color);

    setLayers((prev) =>
      prev.map((layer) => {
        if (layer.id !== activeLayerId) return layer;
        const nextData = new Uint8ClampedArray(layer.data);

        if (tool === 'fill') {
          const startIdx = (py * size + px) * 4;
          const tr = nextData[startIdx];
          const tg = nextData[startIdx + 1];
          const tb = nextData[startIdx + 2];
          const ta = nextData[startIdx + 3];
          if (tr === cr && tg === cg && tb === cb && ta === ca) return layer;

          const queue: Array<[number, number]> = [[px, py]];
          const visited = new Uint8Array(size * size);
          while (queue.length > 0) {
            const [cx, cy] = queue.pop()!;
            if (cx < 0 || cy < 0 || cx >= size || cy >= size) continue;
            const vIdx = cy * size + cx;
            if (visited[vIdx]) continue;
            const pIdx = vIdx * 4;
            if (
              nextData[pIdx] !== tr ||
              nextData[pIdx + 1] !== tg ||
              nextData[pIdx + 2] !== tb ||
              nextData[pIdx + 3] !== ta
            ) {
              continue;
            }
            visited[vIdx] = 1;
            nextData[pIdx] = cr;
            nextData[pIdx + 1] = cg;
            nextData[pIdx + 2] = cb;
            nextData[pIdx + 3] = ca;
            queue.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
          }
          return { ...layer, data: nextData };
        }

        const half = Math.floor((brushSize - 1) / 2);
        for (let dy = -half; dy < brushSize - half; dy++) {
          for (let dx = -half; dx < brushSize - half; dx++) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
            const idx = (ny * size + nx) * 4;
            nextData[idx] = cr;
            nextData[idx + 1] = cg;
            nextData[idx + 2] = cb;
            nextData[idx + 3] = ca;
          }
        }
        return { ...layer, data: nextData };
      }),
    );
  };

  const getPixelCoords = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * size);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * size);
    return [x, y];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDrawing(true);
    const [x, y] = getPixelCoords(e);
    applyPixelAt(x, y, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || tool === 'fill' || tool === 'picker') return;
    const [x, y] = getPixelCoords(e);
    applyPixelAt(x, y, false);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, cloneLayers(layers)]);
    setLayers(prev);
    setUndoStack((u) => u.slice(0, -1));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, cloneLayers(layers)]);
    setLayers(next);
    setRedoStack((r) => r.slice(0, -1));
  };

  const handleResize = (newSize: number) => {
    if (newSize === size || newSize < 8 || newSize > 256) return;
    pushUndoSnapshot(layers);
    const resized = layers.map((layer) => {
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = size;
      srcCanvas.height = size;
      srcCanvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(layer.data), size, size), 0, 0);

      const dstCanvas = document.createElement('canvas');
      dstCanvas.width = newSize;
      dstCanvas.height = newSize;
      const dctx = dstCanvas.getContext('2d');
      if (dctx) {
        dctx.imageSmoothingEnabled = false;
        dctx.drawImage(srcCanvas, 0, 0, newSize, newSize);
        const img = dctx.getImageData(0, 0, newSize, newSize);
        return { ...layer, data: new Uint8ClampedArray(img.data) };
      }
      return layer;
    });
    setSize(newSize);
    setLayers(resized);
    setZoom(newSize <= 16 ? 18 : newSize <= 32 ? 10 : 5);
  };

  const renderPngBase64 = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const off = document.createElement('canvas');
      off.width = size;
      off.height = size;
      const ctx = off.getContext('2d');
      if (!ctx) return reject(new Error('Canvas indisponível'));
      ctx.putImageData(new ImageData(compositeData, size, size), 0, 0);
      const dataUrl = off.toDataURL('image/png');
      resolve(dataUrl.replace(/^data:image\/png;base64,/, ''));
    });

  const handleExportPng = async () => {
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    off.getContext('2d')?.putImageData(new ImageData(compositeData, size, size), 0, 0);
    off.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = targetPath.split('/').pop() || 'texture.png';
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  const handleImportPng = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.split(',')[1];
      if (base64) {
        loadBase64IntoCanvas(base64);
        setStatusMsg(`PNG "${file.name}" importado para edição.`);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveToProject = async () => {
    if (!project) return;
    const base64 = await renderPngBase64();
    const cleanPath = normalizeProjectPath(
      targetPath.endsWith('.png') ? targetPath : `${targetPath}.png`,
    );
    const baseName = slugifyIdentifier(cleanPath.split('/').pop()?.replace(/\.png$/i, '') || 'tex');
    onSaveTextureToProject(
      cleanPath,
      base64,
      linkCategory === 'none'
        ? undefined
        : { category: linkCategory, keyName: `${project.namespace}_${baseName}` },
    );
    setStatusMsg(`Textura PNG salva em ${cleanPath}${linkCategory !== 'none' ? ` e vinculada ao catálogo (${linkCategory})` : ''}.`);
  };

  const handleGenerateAiTexture = async () => {
    if (!aiPrompt.trim()) {
      setStatusMsg('Descreva a textura que deseja gerar com a IA.');
      return;
    }
    setAiLoading(true);
    setStatusMsg(null);
    try {
      const genSize = size === 64 ? 64 : size === 32 ? 32 : 16;
      const data = await postJson<{ base64: string }>('/api/ai/generate-texture', {
        prompt: aiPrompt.trim(),
        category: aiCategory,
        size: genSize,
        mode: aiMode,
        modelId: activeModel,
        allowFallback,
      });
      loadBase64IntoCanvas(data.base64);
      setStatusMsg('Textura PNG gerada pela IA e carregada no editor! Clique em "Salvar no Projeto" para conectá-la.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erro ao gerar textura.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100">Laboratório de Texturas</h1>
          <p className="mt-1 text-xs text-slate-400">
            Editor pixel a pixel com camadas, transparência alpha, geração por IA em PNG real e sincronização com o projeto.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]">
            <Upload className="h-3.5 w-3.5" />
            <span>Importar PNG</span>
            <input
              type="file"
              accept=".png,application/octet-stream,*/*"
              onChange={handleImportPng}
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={handleExportPng}
            className="flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar PNG</span>
          </button>
          {project && (
            <button
              type="button"
              onClick={handleSaveToProject}
              className="flex min-h-[38px] items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Salvar no Projeto</span>
            </button>
          )}
        </div>
      </div>

      {/* AI Texture Generator Bar */}
      <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#232B3B] bg-[#121722] p-3 lg:grid-cols-12">
        <select
          aria-label="Categoria da textura IA"
          value={aiCategory}
          onChange={(e) => setAiCategory(e.target.value as typeof aiCategory)}
          className="rounded-md border border-[#232B3B] bg-[#0B0E14] px-2.5 py-2 text-xs text-slate-200 lg:col-span-2"
        >
          <option value="entity">Entidade</option>
          <option value="block">Bloco</option>
          <option value="item">Item</option>
          <option value="particle">Partícula</option>
          <option value="pack_icon">Ícone do Pacote</option>
        </select>
        <select
          aria-label="Modo de geração IA"
          value={aiMode}
          onChange={(e) => setAiMode(e.target.value as typeof aiMode)}
          className="rounded-md border border-[#232B3B] bg-[#0B0E14] px-2.5 py-2 text-xs text-slate-200 lg:col-span-2"
        >
          <option value="pixel-art">Pixel Art Estruturado</option>
          <option value="hd-image">Imagem Generativa</option>
        </select>
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Descreva a textura (ex: espada de cristal azul brilhante, bloco de musgo oceânico)..."
          className="rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 lg:col-span-5"
        />
        <button
          type="button"
          onClick={handleGenerateAiTexture}
          disabled={aiLoading}
          className="flex min-h-[38px] items-center justify-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 lg:col-span-3"
        >
          {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
          <span>Gerar Textura com IA</span>
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 animate-fade-in">
          {statusMsg}
        </div>
      )}

      {/* Main Editor Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Toolbar + Colors */}
        <aside className="space-y-4 rounded-lg border border-[#232B3B] bg-[#121722] p-4 lg:col-span-3">
          <div>
            <span className="text-xs font-semibold text-slate-200">Ferramentas</span>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'pencil', label: 'Pincel', icon: Pencil },
                  { id: 'eraser', label: 'Borracha', icon: Eraser },
                  { id: 'fill', label: 'Preencher', icon: PaintBucket },
                  { id: 'picker', label: 'Seletor', icon: Pipette },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTool(t.id)}
                    className={`flex min-h-[40px] items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium ${
                      tool === t.id
                        ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                        : 'border-[#232B3B] bg-[#0E131C] text-slate-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded border border-[#232B3B] bg-[#0E131C] text-xs text-slate-300 disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Desfazer
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className="flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded border border-[#232B3B] bg-[#0E131C] text-xs text-slate-300 disabled:opacity-40"
            >
              <Redo2 className="h-3.5 w-3.5" />
              Refazer
            </button>
          </div>

          <div>
            <label htmlFor="tex-color-input" className="block text-xs font-semibold text-slate-200">
              Cor ativa
            </label>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="tex-color-input"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded border border-[#232B3B] bg-transparent"
              />
              <span className="font-mono text-xs text-slate-300">{color.toUpperCase()}</span>
            </div>
            <div className="mt-2 grid grid-cols-6 gap-1.5">
              {PRESET_SWATCHES.map((sw) => (
                <button
                  key={sw}
                  type="button"
                  aria-label={`Selecionar cor ${sw}`}
                  onClick={() => setColor(sw)}
                  style={{ backgroundColor: sw }}
                  className={`h-7 rounded border ${
                    color.toLowerCase() === sw.toLowerCase()
                      ? 'border-white ring-1 ring-emerald-400'
                      : 'border-[#232B3B]'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-400">Tamanho do pincel</label>
              <select
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1.5 font-mono text-xs text-slate-100"
              >
                {[1, 2, 3, 4].map((b) => (
                  <option key={b} value={b}>
                    {b} px
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Dimensão PNG</label>
              <select
                value={size}
                onChange={(e) => handleResize(Number(e.target.value))}
                className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1.5 font-mono text-xs text-slate-100"
              >
                {[16, 32, 64, 128].map((s) => (
                  <option key={s} value={s}>
                    {s}x{s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex-1">
              <label className="block text-[11px] text-slate-400">Zoom ({zoom}x)</label>
              <input
                type="range"
                min={3}
                max={24}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="mt-1 w-full accent-emerald-500"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowGrid((g) => !g)}
              className={`mt-4 min-h-[36px] rounded border px-2.5 text-xs ${
                showGrid
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-[#232B3B] bg-[#0E131C] text-slate-400'
              }`}
            >
              <Grid className="inline h-3.5 w-3.5 mr-1" />
              Grade
            </button>
          </div>
        </aside>

        {/* Center Canvas */}
        <section className="flex flex-col items-center justify-center rounded-lg border border-[#232B3B] bg-[#0E131C] p-4 lg:col-span-6">
          <div className="mb-3 flex w-full flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {size}x{size} px · Transparência Alpha ativa
            </span>
            {project && pngPaths.length > 0 && (
              <select
                aria-label="Abrir textura do projeto"
                value={pngPaths.includes(targetPath) ? targetPath : ''}
                onChange={(e) => {
                  const p = e.target.value;
                  if (p && project.files[p]?.binaryBase64) {
                    loadBase64IntoCanvas(project.files[p].binaryBase64!, p);
                  }
                }}
                className="max-w-[240px] rounded border border-[#232B3B] bg-[#121722] px-2 py-1 font-mono text-xs text-slate-200"
              >
                <option value="">Abrir textura existente...</option>
                {pngPaths.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="max-h-[440px] max-w-full overflow-auto rounded border border-[#232B3B] p-2">
            <canvas
              ref={canvasRef}
              data-testid="texture-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={() => setIsDrawing(false)}
              onPointerCancel={() => setIsDrawing(false)}
              className="alpha-checkerboard touch-none cursor-crosshair block"
            />
          </div>
        </section>

        {/* Right: Layers & Project Path Binding */}
        <aside className="space-y-4 rounded-lg border border-[#232B3B] bg-[#121722] p-4 lg:col-span-3">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Layers className="h-3.5 w-3.5" />
                Camadas ({layers.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  pushUndoSnapshot(layers);
                  const id = `layer-${Date.now()}`;
                  setLayers((prev) => [
                    ...prev,
                    {
                      id,
                      name: `Camada ${prev.length + 1}`,
                      visible: true,
                      opacity: 1,
                      data: new Uint8ClampedArray(size * size * 4),
                    },
                  ]);
                  setActiveLayerId(id);
                }}
                className="flex items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2 py-1 text-[11px] text-emerald-300"
              >
                <Plus className="h-3 w-3" />
                Nova
              </button>
            </div>

            <div className="space-y-1.5">
              {layers.map((layer) => (
                <div
                  key={layer.id}
                  className={`flex items-center justify-between gap-2 rounded border px-2.5 py-2 text-xs ${
                    layer.id === activeLayerId
                      ? 'border-emerald-500/60 bg-emerald-500/10 text-slate-100'
                      : 'border-[#232B3B] bg-[#0E131C] text-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveLayerId(layer.id)}
                    className="flex-1 truncate text-left font-medium"
                  >
                    {layer.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Alternar visibilidade ${layer.name}`}
                    onClick={() =>
                      setLayers((prev) =>
                        prev.map((l) => (l.id === layer.id ? { ...l, visible: !l.visible } : l)),
                      )
                    }
                    className="text-slate-400 hover:text-slate-200"
                  >
                    {layer.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                  {layers.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Excluir ${layer.name}`}
                      onClick={() => {
                        pushUndoSnapshot(layers);
                        setLayers((prev) => {
                          const filtered = prev.filter((l) => l.id !== layer.id);
                          if (activeLayerId === layer.id && filtered[0]) {
                            setActiveLayerId(filtered[0].id);
                          }
                          return filtered;
                        });
                      }}
                      className="text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Save Path & Project Catalog Sync */}
          <div className="border-t border-[#232B3B] pt-3 space-y-2.5">
            <h2 className="text-xs font-semibold text-slate-200">Destino no Projeto</h2>
            <div>
              <label htmlFor="tex-target-path" className="block text-[11px] text-slate-400">
                Caminho no Resource Pack
              </label>
              <input
                id="tex-target-path"
                type="text"
                value={targetPath}
                onChange={(e) => setTargetPath(e.target.value)}
                className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="tex-link-cat" className="block text-[11px] text-slate-400">
                Sincronizar definição JSON
              </label>
              <select
                id="tex-link-cat"
                value={linkCategory}
                onChange={(e) => setLinkCategory(e.target.value as typeof linkCategory)}
                className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="none">Somente salvar arquivo PNG</option>
                <option value="block">Registrar em terrain_texture.json</option>
                <option value="item">Registrar em item_texture.json</option>
              </select>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
