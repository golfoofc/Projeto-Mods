import type { AddonProject, ConversationMessage } from '../types/addon.ts';

const GENERIC_SUGGESTION_PATTERNS = [
  /adicionar um novo item especial/i,
  /criar evento em script api/i,
  /balancear atributos/i,
  /adicionar um novo bloco decorativo/i,
  /adicionar receita ou loot personalizado/i,
  /equilibrar atributos e testar/i,
  /adicionar script de boas-vindas/i,
  /adicionar um item especial/i,
  /adicionar um novo bloco/i,
  /criar script/i,
  /adicionar receita/i,
];

export function isGenericSuggestion(suggestion: string): boolean {
  if (!suggestion || typeof suggestion !== 'string') return true;
  const trimmed = suggestion.trim();
  if (trimmed.length < 10) return true;
  return GENERIC_SUGGESTION_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export interface ExtractedConversationTopic {
  primarySubject: string;
  category: 'entity' | 'item' | 'block' | 'script' | 'mechanic' | 'meta';
  elementOrModifier?: string;
  recentTerms: string[];
}

const STOP_WORDS = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das',
  'em', 'no', 'na', 'nos', 'nas', 'por', 'pelo', 'pela', 'pelos', 'pelas',
  'com', 'sem', 'para', 'pra', 'pro', 'pras', 'pros', 'que', 'se', 'mas', 'ou',
  'e', 'como', 'quando', 'onde', 'porque', 'por que', 'eu', 'voce', 'você',
  'ele', 'ela', 'eles', 'elas', 'nós', 'nos', 'meu', 'minha', 'seu', 'sua',
  'quero', 'gostaria', 'queria', 'adicione', 'crie', 'faca', 'faça', 'coloque',
  'mude', 'altere', 'ajuste', 'modifique', 'tem', 'ter', 'estar', 'fica', 'ficar',
  'muito', 'mais', 'menos', 'bem', 'agora', 'depois', 'apenas', 'so', 'só',
  'tambem', 'também', 'aqui', 'ali', 'la', 'lá', 'esse', 'essa', 'este', 'esta',
  'isso', 'isto', 'aquilo', 'jogo', 'minecraft', 'bedrock', 'mod', 'addon',
]);

function cleanWord(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9áéíóúâêîôûãõçü]/gi, '').trim();
}

export function extractConversationTopic(
  history: ConversationMessage[],
  project?: AddonProject,
): ExtractedConversationTopic {
  const recentMessages = [...history].slice(-6);
  const textCorpus = recentMessages
    .map((m) => m.content)
    .join(' ')
    .toLowerCase();

  // 1. Detectar tópicos a partir de palavras-chave do histórico recente
  const isQuestionOrMeta =
    textCorpus.includes('como testar') ||
    textCorpus.includes('como instalar') ||
    textCorpus.includes('no celular') ||
    textCorpus.includes('no mobile') ||
    textCorpus.includes('exportar') ||
    textCorpus.includes('como funciona') ||
    textCorpus.includes('me explica') ||
    textCorpus.includes('duvida') ||
    textCorpus.includes('dúvida');

  // Categorias temáticas
  const isAquatic =
    textCorpus.includes('golfinho') ||
    textCorpus.includes('tubarão') ||
    textCorpus.includes('tubarao') ||
    textCorpus.includes('peixe') ||
    textCorpus.includes('lula') ||
    textCorpus.includes('água') ||
    textCorpus.includes('agua') ||
    textCorpus.includes('marinho') ||
    textCorpus.includes('oceano');

  const isDragonOrMonster =
    textCorpus.includes('dragão') ||
    textCorpus.includes('dragao') ||
    textCorpus.includes('boss') ||
    textCorpus.includes('chefe') ||
    textCorpus.includes('monstro') ||
    textCorpus.includes('zumbi') ||
    textCorpus.includes('esqueleto') ||
    textCorpus.includes('golem') ||
    textCorpus.includes('mutante') ||
    textCorpus.includes('criatura');

  const isWeaponOrTool =
    textCorpus.includes('espada') ||
    textCorpus.includes('katana') ||
    textCorpus.includes('machado') ||
    textCorpus.includes('arco') ||
    textCorpus.includes('besta') ||
    textCorpus.includes('adaga') ||
    textCorpus.includes('picareta') ||
    textCorpus.includes('lança') ||
    textCorpus.includes('lanca') ||
    textCorpus.includes('arma') ||
    textCorpus.includes('armadura') ||
    textCorpus.includes('escudo');

  const isBlockOrOre =
    textCorpus.includes('bloco') ||
    textCorpus.includes('minério') ||
    textCorpus.includes('minerio') ||
    textCorpus.includes('rubi') ||
    textCorpus.includes('ametista') ||
    textCorpus.includes('safira') ||
    textCorpus.includes('cristal') ||
    textCorpus.includes('pedra') ||
    textCorpus.includes('fornalha');

  const isMagicOrElement =
    textCorpus.includes('fogo') ||
    textCorpus.includes('chama') ||
    textCorpus.includes('raio') ||
    textCorpus.includes('trovão') ||
    textCorpus.includes('trovao') ||
    textCorpus.includes('elétrico') ||
    textCorpus.includes('eletrico') ||
    textCorpus.includes('gelo') ||
    textCorpus.includes('congelar') ||
    textCorpus.includes('veneno') ||
    textCorpus.includes('cura') ||
    textCorpus.includes('magia') ||
    textCorpus.includes('sombrio') ||
    textCorpus.includes('luz');

  // Extrair termos significativos
  const words = textCorpus
    .split(/\s+/)
    .map(cleanWord)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));

  // Tentar encontrar o sujeito no projeto caso o histórico esteja vazio
  const projectTitle = (project?.name || '').trim();
  const fileNames = Object.keys(project?.files || {})
    .filter((p) => p.endsWith('.json') && !p.endsWith('manifest.json'))
    .map((p) => {
      const parts = p.split('/');
      return parts[parts.length - 1].replace('.json', '').replace(/_/g, ' ');
    });

  let primarySubject = 'o mod';
  let category: ExtractedConversationTopic['category'] = 'mechanic';

  if (isAquatic) {
    primarySubject = textCorpus.includes('tubarão') || textCorpus.includes('tubarao') ? 'o tubarão' : 'o golfinho';
    category = 'entity';
  } else if (isDragonOrMonster) {
    if (textCorpus.includes('dragão') || textCorpus.includes('dragao')) primarySubject = 'o dragão';
    else if (textCorpus.includes('boss') || textCorpus.includes('chefe')) primarySubject = 'o chefe';
    else primarySubject = 'a criatura';
    category = 'entity';
  } else if (isWeaponOrTool) {
    if (textCorpus.includes('katana')) primarySubject = 'a katana';
    else if (textCorpus.includes('machado')) primarySubject = 'o machado';
    else if (textCorpus.includes('arco')) primarySubject = 'o arco';
    else primarySubject = 'a espada';
    category = 'item';
  } else if (isBlockOrOre) {
    if (textCorpus.includes('rubi')) primarySubject = 'o minério de rubi';
    else if (textCorpus.includes('ametista')) primarySubject = 'o bloco de ametista';
    else primarySubject = 'o bloco';
    category = 'block';
  } else if (isQuestionOrMeta) {
    primarySubject = 'os recursos do mod';
    category = 'meta';
  } else if (fileNames.length > 0) {
    primarySubject = fileNames[0];
    if (project?.templateId === 'entity') category = 'entity';
    else if (project?.templateId === 'item') category = 'item';
    else if (project?.templateId === 'block') category = 'block';
  } else if (projectTitle && projectTitle !== 'Projeto IA' && projectTitle !== 'Guardião Inicial') {
    primarySubject = projectTitle;
  }

  let elementOrModifier: string | undefined;
  if (isMagicOrElement) {
    if (textCorpus.includes('raio') || textCorpus.includes('trovão') || textCorpus.includes('eletrico') || textCorpus.includes('elétrico')) {
      elementOrModifier = 'elétrico';
    } else if (textCorpus.includes('fogo') || textCorpus.includes('chama')) {
      elementOrModifier = 'flamejante';
    } else if (textCorpus.includes('gelo') || textCorpus.includes('congelar')) {
      elementOrModifier = 'de gelo';
    } else if (textCorpus.includes('veneno')) {
      elementOrModifier = 'venenoso';
    } else if (textCorpus.includes('sombrio')) {
      elementOrModifier = 'sombrio';
    }
  }

  return {
    primarySubject,
    category,
    elementOrModifier,
    recentTerms: Array.from(new Set(words)).slice(0, 10),
  };
}

export function generateContextualSuggestions(
  history: ConversationMessage[],
  project: AddonProject,
): string[] {
  // 1. Se a última mensagem do assistente já tem sugestões válidas e não-genéricas, preservamos!
  const lastAssistant = [...history]
    .reverse()
    .find((m) => m.role === 'assistant' && Array.isArray(m.suggestedNextPrompts) && m.suggestedNextPrompts.length > 0);

  if (lastAssistant && lastAssistant.suggestedNextPrompts) {
    const nonGenericAssistant = lastAssistant.suggestedNextPrompts.filter(
      (sug) => !isGenericSuggestion(sug),
    );
    if (nonGenericAssistant.length >= 2) {
      return nonGenericAssistant.slice(0, 4);
    }
  }

  // 2. Extrair contexto real da conversa e do projeto
  const topic = extractConversationTopic(history, project);
  const subj = topic.primarySubject;
  const mod = topic.elementOrModifier ? ` ${topic.elementOrModifier}` : '';
  const fullSubj = `${subj}${mod}`;

  switch (topic.category) {
    case 'entity':
      return [
        `Fazer ${fullSubj} usar uma habilidade especial com partículas ao avistar o jogador`,
        `Permitir domesticar e montar ${fullSubj} usando uma sela ou item especial`,
        `Adicionar animação e sons realistas de movimentação e ataque para ${fullSubj}`,
        `Fazer ${fullSubj} soltar itens ou ingredientes raros ao ser derrotado`,
      ];

    case 'item':
      return [
        `Adicionar um golpe especial com partículas de efeito ao atacar com ${fullSubj}`,
        `Criar uma receita de fabricação na bancada usando minérios raros para ${fullSubj}`,
        `Conceder efeito de velocidade ou regeneração ao jogador enquanto segurar ${fullSubj}`,
        `Adicionar script em @minecraft/server para ativar poder com o botão direito`,
      ];

    case 'block':
      return [
        `Fazer ${fullSubj} emitir luz e partículas quando o jogador caminhar por cima`,
        `Adicionar receita de fundição na fornalha para transformar ${fullSubj} em lingote`,
        `Fazer ${fullSubj} soltar minérios valiosos ao ser quebrado com picareta de ferro`,
        `Adicionar geração natural de ${fullSubj} nas profundezas do mundo`,
      ];

    case 'meta':
      return [
        `Como testar e invocar os novos recursos criados usando comandos no mundo`,
        `Personalizar o ícone e a descrição oficial do pacote de comportamento`,
        `Exportar o arquivo .mcaddon pronto para instalar no Minecraft (celular ou PC)`,
        `Verificar compatibilidade com Bedrock ${project.targetMinecraftVersion || '1.26.20'}`,
      ];

    case 'script':
    case 'mechanic':
    default: {
      const projName = project.name && project.name !== 'Projeto IA' ? project.name : 'este mod';
      return [
        `Adicionar mensagem e partículas sonoras ao ativar a mecânica principal de ${projName}`,
        `Criar comando ou atalho para testar os efeitos de ${projName} no jogo`,
        `Adicionar receita de criação para os itens e blocos relacionados a ${projName}`,
        `Ajustar a duração e a intensidade dos efeitos para equilibrar a jogabilidade`,
      ];
    }
  }
}
