import React, { useMemo, useState } from 'react';
import { BookOpen, ExternalLink, Search } from 'lucide-react';
import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase';

export const DocsView: React.FC = () => {
  const [query, setQuery] = useState('');

  const filteredFormats = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BEDROCK_COMPATIBILITY_REGISTRY.formats;
    return BEDROCK_COMPATIBILITY_REGISTRY.formats.filter(
      (f) =>
        f.title.toLowerCase().includes(q) ||
        f.domain.toLowerCase().includes(q) ||
        f.notes.toLowerCase().includes(q) ||
        f.formatVersion.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100">
            Documentação e Base de Compatibilidade Bedrock
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            {BEDROCK_COMPATIBILITY_REGISTRY.maintenanceNotice}
          </p>
        </div>

        <a
          href={BEDROCK_COMPATIBILITY_REGISTRY.officialDocRoot}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-[40px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-sky-300 hover:bg-[#1E2638]"
        >
          <BookOpen className="h-4 w-4" />
          <span>Documentação Oficial Microsoft</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {/* Independent Version Tracking Strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Minecraft Bedrock estável</div>
          <div className="mt-1 font-mono text-lg font-bold text-emerald-400 tabular-nums">
            {BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion}
          </div>
        </div>
        <div className="rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Manifest format_version</div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
            {BEDROCK_COMPATIBILITY_REGISTRY.manifestFormatVersion}
          </div>
        </div>
        <div className="rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">@minecraft/server estável</div>
          <div className="mt-1 font-mono text-lg font-bold text-sky-400 tabular-nums">
            {BEDROCK_COMPATIBILITY_REGISTRY.scriptModules[0].stableVersion}
          </div>
        </div>
        <div className="rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Última verificação manual</div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-200 tabular-nums">
            {BEDROCK_COMPATIBILITY_REGISTRY.lastVerifiedDate}
          </div>
        </div>
      </section>

      {/* 2026 Bedrock Architecture & Independent Versioning Explainer */}
      <section className="rounded-lg border border-emerald-500/30 bg-emerald-950/10 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                BEDROCK 2026 READY
              </span>
              <h2 className="text-sm font-bold text-slate-100">
                Arquitetura de Versões Desacopladas no Minecraft Bedrock
              </h2>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              No ecossistema Minecraft Bedrock moderno, cada subsistema mantém seu próprio esquema de
              <code className="mx-1 rounded bg-[#101725] px-1.5 py-0.5 font-mono text-emerald-300">format_version</code>.
              O studio gerencia essas versões de forma independente e automática:
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="rounded-md border border-[#232B3B] bg-[#0E131C] p-3">
            <div className="font-semibold text-sky-400">1. Motor & Manifests</div>
            <div className="mt-1 font-mono text-emerald-300">min_engine_version: [1, 26, 0]</div>
            <div className="font-mono text-slate-400">manifest format: 2</div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Garante que o Minecraft carregue e valide o pacote com os recursos de 2026 (1.26.x / 1.22.0).
            </p>
          </div>

          <div className="rounded-md border border-[#232B3B] bg-[#0E131C] p-3">
            <div className="font-semibold text-sky-400">2. Entidades & Blocos BP</div>
            <div className="mt-1 font-mono text-emerald-300">format_version: "1.26.20"</div>
            <div className="font-mono text-slate-400">minecraft:custom_components</div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Usa componentes estáveis modernos sem risco de quebra por flags experimentais.
            </p>
          </div>

          <div className="rounded-md border border-[#232B3B] bg-[#0E131C] p-3">
            <div className="font-semibold text-sky-400">3. Visual RP & Geometrias</div>
            <div className="mt-1 font-mono text-emerald-300">geo: 1.12.0 / anim: 1.8.0</div>
            <div className="font-mono text-slate-400">client_entity: 1.10.0</div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Padrão oficial Mojang para render controllers, modelos 3D e texturas.
            </p>
          </div>

          <div className="rounded-md border border-[#232B3B] bg-[#0E131C] p-3">
            <div className="font-semibold text-sky-400">4. Script API Oficial</div>
            <div className="mt-1 font-mono text-emerald-300">@minecraft/server: 1.18.0</div>
            <div className="font-mono text-slate-400">@minecraft/server-ui: 1.4.0</div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Manipulação de eventos de mundo, blocos e entidades via TypeScript/JavaScript nativo.
            </p>
          </div>
        </div>
      </section>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filtrar formatos (entidade, bloco, molang, script, partícula)..."
          className="w-full rounded-md border border-[#232B3B] bg-[#121722] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-600"
        />
      </div>

      {/* Format Compatibility Matrix */}
      <section className="overflow-hidden rounded-lg border border-[#232B3B] bg-[#121722]">
        <div className="border-b border-[#232B3B] px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-100">
            Matriz de Formatos JSON e Conteúdo ({filteredFormats.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#232B3B] bg-[#0E131C] text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Área</th>
                <th className="px-4 py-2.5 font-medium">Conteúdo</th>
                <th className="px-4 py-2.5 font-medium">format_version</th>
                <th className="px-4 py-2.5 font-medium">Experimental</th>
                <th className="px-4 py-2.5 font-medium">Notas Técnicas</th>
                <th className="px-4 py-2.5 font-medium">Fonte</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232B3B]">
              {filteredFormats.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#151C2A]">
                  <td className="px-4 py-3 font-medium text-slate-300 whitespace-nowrap">
                    {entry.domain}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-100">{entry.title}</td>
                  <td className="px-4 py-3 font-mono text-emerald-400 tabular-nums whitespace-nowrap">
                    {entry.formatVersion}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {entry.experimental ? (
                      <span className="text-amber-300">Sim ({entry.experimentalFlag})</span>
                    ) : (
                      <span className="text-slate-400">Não (Estável)</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-400 max-w-md">{entry.notes}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <a
                      href={entry.docUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                    >
                      <span>Learn</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Script API & Deprecated Patterns */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-100">Módulos Script API Documentados</h2>
          <div className="divide-y divide-[#232B3B]">
            {BEDROCK_COMPATIBILITY_REGISTRY.scriptModules.map((mod) => (
              <div key={mod.moduleName} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-sky-300">
                    {mod.moduleName}
                  </span>
                  <span className="font-mono text-xs text-emerald-400 tabular-nums">
                    v{mod.stableVersion}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400">{mod.notes}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-100">
            Recursos Descontinuados Monitorados pelo Validador
          </h2>
          <div className="divide-y divide-[#232B3B]">
            {BEDROCK_COMPATIBILITY_REGISTRY.deprecatedPatterns.map((dep) => (
              <div key={dep.pattern} className="py-3 first:pt-0 last:pb-0 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-rose-300">{dep.pattern}</span>
                  <span className="font-mono text-emerald-300">→ {dep.replacement}</span>
                </div>
                <p className="mt-1 text-slate-400">{dep.reason}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
