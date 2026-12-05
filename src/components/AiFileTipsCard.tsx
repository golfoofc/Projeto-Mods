import React, { useMemo } from 'react';
import { Sparkles, Wand2, ShieldAlert, Cpu, Code2, Box, FileText, Image as ImageIcon } from 'lucide-react';
import type { ProjectFile } from '../types/addon';

interface AiFileTipsCardProps {
  activePath: string;
  activeFile?: ProjectFile;
  targetVersion: string;
  onRunAiAction: (action: 'explain' | 'edit' | 'fix', customInstruction?: string) => void;
  onOpenTextureLab?: (path: string) => void;
  onOpenModelStudio?: (path: string) => void;
  busy: boolean;
}

export interface FileAiTip {
  id: string;
  title: string;
  description: string;
  actionType: 'explain' | 'edit' | 'fix' | 'texture-lab' | 'model-studio';
  instruction?: string;
  icon: 'wand' | 'shield' | 'cpu' | 'code' | 'box';
}

export function AiFileTipsCard({
  activePath,
  activeFile,
  targetVersion,
  onRunAiAction,
  onOpenTextureLab,
  onOpenModelStudio,
  busy,
}: AiFileTipsCardProps) {
  const fileCategory = useMemo(() => {
    const p = activePath.toLowerCase();
    if (p.includes('/entities/')) return 'entity';
    if (p.includes('/blocks/')) return 'block';
    if (p.includes('/items/')) return 'item';
    if (p.includes('/scripts/')) return 'script';
    if (p.endsWith('.geo.json') || p.includes('/models/')) return 'model';
    if (p.endsWith('.lang')) return 'lang';
    if (p.endsWith('manifest.json')) return 'manifest';
    if (p.endsWith('.png') || p.endsWith('.tga')) return 'texture';
    if (p.endsWith('.json')) return 'json';
    return 'generic';
  }, [activePath]);

  const tips: FileAiTip[] = useMemo(() => {
    switch (fileCategory) {
      case 'entity':
        return [
          {
            id: 'ent-1',
            title: 'Otimizar Componentes de Entidade',
            description: `Adicione collision_box, type_family e comportamentos inteligentes para o Minecraft ${targetVersion}.`,
            actionType: 'fix',
            instruction: 'Adicione ou valide os componentes obrigatórios de colisão, física, saúde e type_family nesta entidade.',
            icon: 'shield',
          },
          {
            id: 'ent-2',
            title: 'Explicar Lógica da Criatura',
            description: 'Obtenha um resumo detalhado dos componentes de comportamento e spawns.',
            actionType: 'explain',
            instruction: 'Explique detalhadamente a estrutura, componentes e comportamento desta entidade Bedrock.',
            icon: 'code',
          },
          {
            id: 'ent-3',
            title: 'Adicionar Animações Molang',
            description: 'Vincule controladores de animação e estados de movimento fluidos.',
            actionType: 'edit',
            instruction: 'Adicione componentes de animação e controladores Molang avançados a esta entidade.',
            icon: 'wand',
          },
        ];
      case 'block':
        return [
          {
            id: 'blk-1',
            title: 'Configurar Mineração e Resistência',
            description: 'Ajuste destroy_time, tags de ferramenta e loot tables de queda.',
            actionType: 'fix',
            instruction: 'Garanta que o bloco possua componentes corretos de destrutibilidade por mineração, explosion_resistance e tags.',
            icon: 'shield',
          },
          {
            id: 'blk-2',
            title: 'Explicar Propriedades do Bloco',
            description: 'Entenda o mapeamento no terrain_texture.json e render_methods.',
            actionType: 'explain',
            instruction: 'Explique a definição deste bloco e como ele interage com o Resource Pack.',
            icon: 'code',
          },
        ];
      case 'item':
        return [
          {
            id: 'itm-1',
            title: 'Configurar Componentes de Item',
            description: 'Adicione durabilidade, max_stack_size e animações de uso (hand_equipped).',
            actionType: 'fix',
            instruction: 'Valide e adicione componentes essenciais como max_stack_size, icon e hand_equipped.',
            icon: 'wand',
          },
          {
            id: 'itm-2',
            title: 'Sugerir Receita de Fabricação',
            description: 'Crie uma receita shaped/shapeless compatível com a bancada.',
            actionType: 'edit',
            instruction: 'Adicione ou melhore a definição deste item para suportar receitas de fabricação e encantamentos.',
            icon: 'cpu',
          },
        ];
      case 'script':
        return [
          {
            id: 'scr-1',
            title: 'Adicionar Listener do @minecraft/server',
            description: 'Escute eventos de mundo, dano de entityHit e interações de jogadores.',
            actionType: 'edit',
            instruction: 'Adicione código robusto usando world.afterEvents para escutar interações e aplicar efeitos no mundo.',
            icon: 'code',
          },
          {
            id: 'scr-2',
            title: 'Corrigir Assincronicidade e Erros',
            description: 'Valide tratamento de exceções e chamadas assíncronas em JavaScript.',
            actionType: 'fix',
            instruction: 'Revise este script em busca de vazamentos de memória, erros de sintaxe ou uso incorreto da Script API.',
            icon: 'shield',
          },
        ];
      case 'model':
        return [
          {
            id: 'mod-1',
            title: 'Validar Geometria e Limites UV',
            description: 'Verifique se os ossos, pivôs e coordenadas UV estão dentro dos limites da textura.',
            actionType: 'fix',
            instruction: 'Analise e corrija eventuais loops de ossos, pivôs NaN ou UVs estourados nesta geometria.',
            icon: 'box',
          },
          {
            id: 'mod-2',
            title: 'Abrir no Estúdio 3D',
            description: 'Visualize e manipule os ossos em tempo real com renderização Three.js.',
            actionType: 'model-studio',
            icon: 'wand',
          },
        ];
      case 'texture':
        return [
          {
            id: 'tex-1',
            title: 'Abrir no Laboratório de Texturas',
            description: 'Edite pixels, aplique paletas temáticas ou gere texturas HD com IA.',
            actionType: 'texture-lab',
            icon: 'wand',
          },
        ];
      case 'manifest':
        return [
          {
            id: 'mnf-1',
            title: 'Verificar UUIDs e Dependências',
            description: `Confirme a versão do motor min_engine_version [1, 26, 20] e módulos do servidor.`,
            actionType: 'fix',
            instruction: 'Valide os UUIDs de cabeçalho/módulos e dependências do manifest.json para Bedrock.',
            icon: 'shield',
          },
        ];
      case 'lang':
        return [
          {
            id: 'lng-1',
            title: 'Completar Traduções pt_BR e en_US',
            description: 'Garanta chaves válidas para pack.name, entidades, blocos e itens.',
            actionType: 'edit',
            instruction: 'Adicione chaves de tradução faltantes para pack.name, pack.description e descrições de entidades/blocos.',
            icon: 'wand',
          },
        ];
      default:
        return [
          {
            id: 'gen-1',
            title: 'Assistente de Código Bedrock',
            description: 'Peça à IA para explicar, formatar ou refatorar este arquivo.',
            actionType: 'fix',
            instruction: 'Analise este arquivo e aplique melhorias estruturais seguindo as convenções Bedrock.',
            icon: 'wand',
          },
          {
            id: 'gen-2',
            title: 'Explicar Conteúdo',
            description: 'Entenda o papel deste arquivo na arquitetura do mod.',
            actionType: 'explain',
            instruction: 'Explique detalhadamente a função deste arquivo no pacote.',
            icon: 'code',
          },
        ];
    }
  }, [fileCategory, targetVersion]);

  const handleTipClick = (tip: FileAiTip) => {
    if (tip.actionType === 'model-studio' && onOpenModelStudio) {
      onOpenModelStudio(activePath);
      return;
    }
    if (tip.actionType === 'texture-lab' && onOpenTextureLab) {
      onOpenTextureLab(activePath);
      return;
    }
    onRunAiAction(tip.actionType === 'explain' ? 'explain' : tip.actionType === 'fix' ? 'fix' : 'edit', tip.instruction);
  };

  return (
    <div className="rounded-lg border border-[#232B3B] bg-[#121722]/95 p-3.5 shadow-xl backdrop-blur space-y-2.5 animate-fade-in">
      <div className="flex items-center justify-between border-b border-[#232B3B] pb-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
          <Sparkles className="h-4 w-4 text-emerald-400 animate-pulse" />
          <span>Dicas de IA & Ações Inteligentes</span>
        </div>
        <span className="rounded bg-[#192130] px-2 py-0.5 font-mono text-[10px] text-slate-400">
          {fileCategory.toUpperCase()}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {tips.map((tip) => (
          <button
            key={tip.id}
            type="button"
            disabled={busy}
            onClick={() => handleTipClick(tip)}
            className="card-interactive flex flex-col items-start rounded-md border border-[#232B3B] bg-[#171D2B] p-2.5 text-left transition hover:border-emerald-500/50 hover:bg-[#1E2638] disabled:opacity-50"
          >
            <div className="flex w-full items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-200">{tip.title}</span>
              <Wand2 className="h-3 w-3 shrink-0 text-emerald-400" />
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{tip.description}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
