import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from '@/components/ui/PageHeader';
import {
  HelpCircle,
  Search,
  Users,
  Briefcase,
  BarChart3,
  ShieldCheck,
  Package,
  CheckSquare,
  ChevronDown,
  MessageSquare,
  BookOpen,
  ArrowRight,
  PlayCircle,
  Lightbulb,
  Building2,
  BellRing,
  Lock,
  FileSpreadsheet,
} from 'lucide-react';

const CATEGORIAS_AJUDA = [
  {
    id: 'primeiros-passos',
    titulo: 'Primeiros Passos',
    descricao:
      'Configure sua conta, dados da empresa e navegue pelos módulos principais.',
    icon: BookOpen,
    badge: 'Essencial',
  },
  {
    id: 'contatos',
    titulo: 'Contatos e Leads',
    descricao:
      'Cadastre, filtre e acompanhe leads e clientes vinculados à sua operação.',
    icon: Users,
    badge: 'CRM',
  },
  {
    id: 'negocios',
    titulo: 'Negócios e Funil',
    descricao:
      'Movimente oportunidades no Kanban, acompanhe etapas e filtre por responsável.',
    icon: Briefcase,
    badge: 'Vendas',
  },
  {
    id: 'tarefas',
    titulo: 'Tarefas e Lembretes',
    descricao:
      'Crie tarefas, arraste no quadro e configure horários e alertas de vencimento.',
    icon: CheckSquare,
    badge: 'Rotina',
  },
  {
    id: 'catalogo',
    titulo: 'Produtos e Serviços',
    descricao:
      'Gerencie itens do catálogo e identifique os produtos e serviços mais vendidos.',
    icon: Package,
    badge: 'Catálogo',
  },
  {
    id: 'relatorios',
    titulo: 'Relatórios e Exportação',
    descricao:
      'Analise receita ganha, conversão, ranking de vendedores e exporte em PDF/CSV.',
    icon: BarChart3,
    badge: 'Indicadores',
  },
  {
    id: 'equipe',
    titulo: 'Equipe e Permissões',
    descricao:
      'Entenda papéis (Admin, Vendedor, Leitor), status de conta e desbloqueio.',
    icon: ShieldCheck,
    badge: 'Acesso',
  },
];

const PASSO_A_PASSO_TUTORIAIS = [
  {
    id: 'roteiro-inicial',
    categoria: 'primeiros-passos',
    titulo: 'Roteiro inicial para começar no Nexus Hub',
    resumo:
      'Sequência recomendada para deixar a conta, o catálogo, a equipe e o funil prontos para uso.',
    rota: '/app/configuracoes',
    rotuloBotao: 'Ir para Configurações',
    dica:
      'Todos os dados ficam vinculados à sua empresa (empresaId), garantindo organização e isolamento entre contas.',
    etapas: [
      'Revise seus dados de perfil e as informações da empresa nas Configurações.',
      'Cadastre os produtos ou serviços oferecidos em Produtos / Serviços.',
      'Adicione ou convide os membros da equipe definindo o papel de cada um (Admin, Vendedor ou Leitor).',
      'Cadastre os contatos iniciais, abra negócios no funil e agende suas tarefas diárias com horário e lembrete.',
    ],
  },
  {
    id: 'cadastrar-produto',
    categoria: 'catalogo',
    titulo: 'Como cadastrar um Produto ou Serviço',
    resumo:
      'Adicione itens ao catálogo para padronizar ofertas e acompanhar o desempenho comercial.',
    rota: '/app/produtos',
    rotuloBotao: 'Ir para Produtos / Serviços',
    dica:
      'Mantenha nomes claros, categorias e valores atualizados para facilitar o atendimento e a leitura dos relatórios.',
    etapas: [
      'No menu lateral, clique em "Produtos / Serviços".',
      'Clique no botão de novo cadastro no topo da página.',
      'Preencha o nome do produto ou serviço, valor, categoria e descrição.',
      'Salve o registro e confira se o item aparece na listagem do catálogo.',
    ],
  },
  {
    id: 'cadastrar-cliente',
    categoria: 'contatos',
    titulo: 'Como cadastrar um Cliente ou Lead',
    resumo:
      'Registre contatos e leads com informações essenciais para vincular às negociações.',
    rota: '/app/contatos',
    rotuloBotao: 'Ir para Contatos',
    dica:
      'Preencha telefone/WhatsApp e e-mail sempre que possível para agilizar o follow-up comercial.',
    etapas: [
      'Acesse "Contatos" no menu lateral.',
      'Clique em "Novo Contato" para abrir o formulário.',
      'Informe nome, telefone, e-mail e observações relevantes do lead ou cliente.',
      'Salve e use a busca rápida para encontrar o contato quando abrir um negócio.',
    ],
  },
  {
    id: 'adicionar-negocio',
    categoria: 'negocios',
    titulo: 'Como adicionar um novo Negócio',
    resumo:
      'Abra uma oportunidade vinculada ao cliente, valor estimado, etapa inicial e responsável.',
    rota: '/app/negocios',
    rotuloBotao: 'Ir para Negócios',
    dica:
      'Vincular o negócio ao contato correto mantém o histórico centralizado e facilita o acompanhamento por etapa.',
    etapas: [
      'Vá até "Negócios" no menu lateral.',
      'Clique em "Novo Negócio" para abrir o modal.',
      'Defina o título, selecione o contato, informe o valor estimado e o responsável.',
      'Escolha a coluna/etapa inicial do funil e salve para o cartão aparecer no quadro.',
    ],
  },
  {
    id: 'mover-negocio-coluna',
    categoria: 'negocios',
    titulo: 'Como mover um Negócio para outra coluna no Kanban',
    resumo:
      'Atualize o estágio da oportunidade arrastando o cartão entre as colunas do funil.',
    rota: '/app/negocios',
    rotuloBotao: 'Abrir Funil de Negócios',
    dica:
      'Ao mover o cartão, o status da negociação é atualizado e refletido nos indicadores do sistema.',
    etapas: [
      'Localize o cartão do negócio na coluna atual do Kanban.',
      'Clique e segure o botão do mouse (ou toque e segure no celular) sobre o cartão.',
      'Arraste o cartão até a coluna de destino desejada.',
      'Solte para confirmar a mudança de etapa.',
    ],
  },
  {
    id: 'adicionar-tarefa',
    categoria: 'tarefas',
    titulo: 'Como adicionar uma Tarefa, arrastar no Quadro e configurar lembrete',
    resumo:
      'Organize atividades pessoais com data, horário específico, antecedência de alerta e visão em Quadro ou Lista.',
    rota: '/app/tarefas',
    rotuloBotao: 'Ir para Tarefas',
    dica:
      'Cada usuário visualiza e gerencia suas próprias tarefas, com alertas visuais para compromissos próximos ou vencidos.',
    etapas: [
      'Abra "Tarefas" no menu lateral.',
      'Clique em "Nova Tarefa" e preencha título, descrição e prioridade.',
      'Defina data de vencimento, horário e ative o lembrete escolhendo a antecedência (no horário, 15 min, 30 min, 1 h, 2 h ou 1 dia antes).',
      'Salve e acompanhe em Lista ou arraste os cartões entre Pendentes, Em Andamento e Concluídas no Quadro.',
    ],
  },
  {
    id: 'gerenciar-equipe-status',
    categoria: 'equipe',
    titulo: 'Como convidar, inativar ou desbloquear membros da Equipe',
    resumo:
      'Controle funções, status de acesso (ativo/inativo) e solicitações de desbloqueio da empresa.',
    rota: '/app/equipe',
    rotuloBotao: 'Ir para Gestão de Equipe',
    dica:
      'Por segurança, o administrador não pode inativar a própria conta pela tela de equipe.',
    etapas: [
      'Acesse "Gestão de Equipe" no menu lateral.',
      'Para convidar ou cadastrar um membro, informe os dados e defina o papel (Admin, Vendedor ou Leitor).',
      'Para ativar ou inativar um membro, use o botão de status disponível no card do usuário.',
      'Quando um usuário inativo pedir desbloqueio, acesse o painel de solicitações e clique em "Aprovar e Ativar" ou "Recusar".',
    ],
  },
  {
    id: 'exportar-relatorios',
    categoria: 'relatorios',
    titulo: 'Como consultar indicadores e exportar Relatórios em CSV ou PDF',
    resumo:
      'Analise receita ganha, conversão e ranking, e exporte os dados filtrados.',
    rota: '/app/relatorios',
    rotuloBotao: 'Ir para Relatórios',
    dica:
      'Aplique primeiro o período e os filtros desejados para exportar exatamente o recorte que você está analisando.',
    etapas: [
      'Acesse "Relatórios" no menu lateral.',
      'Selecione o período, os filtros e a ordenação desejados.',
      'Confira os indicadores de receita, conversão, vendedores e itens mais vendidos.',
      'Clique em "Exportar" e escolha baixar em CSV ou gerar em PDF.',
    ],
  },
];

const REGRAS_E_VISIBILIDADE = [
  {
    id: 'regra-empresa',
    titulo: 'Isolamento por Empresa',
    descricao:
      'Contatos, negócios, produtos, tarefas, membros e chamados ficam vinculados ao ID da empresa para manter os dados separados.',
    icon: Building2,
  },
  {
    id: 'regra-papeis',
    titulo: 'Perfis: Admin, Vendedor e Leitor',
    descricao:
      'Administradores têm visão geral e gerenciam equipe/status; Vendedores operam suas oportunidades atribuídas; Leitores têm acesso de consulta.',
    icon: Lock,
  },
  {
    id: 'regra-tarefas',
    titulo: 'Tarefas e Alertas Individuais',
    descricao:
      'As tarefas são organizadas por usuário, com cálculo de prazos, tarefas vencidas e lembretes programados por data e horário.',
    icon: BellRing,
  },
  {
    id: 'regra-exportacao',
    titulo: 'Relatórios e Dados Portáteis',
    descricao:
      'Acompanhe o desempenho comercial em tempo real e exporte relatórios em CSV ou PDF sempre que precisar.',
    icon: FileSpreadsheet,
  },
];

const FAQ_ITENS = [
  {
    id: 'visibilidade-vendedor',
    categoria: 'equipe',
    pergunta:
      'Por que o vendedor vê apenas determinados negócios no Kanban e nos relatórios?',
    resposta:
      'Por padrão de segurança e visibilidade do CRM, contas com perfil de vendedor visualizam os negócios atribuídos a elas, enquanto administradores acompanham a visão geral da empresa.',
  },
  {
    id: 'inativacao-desbloqueio',
    categoria: 'equipe',
    pergunta:
      'O que acontece quando um membro é inativado e como funciona o fluxo de desbloqueio?',
    resposta:
      'Quando um membro é inativado, ele é redirecionado para a tela de conta bloqueada e não consegue acessar as rotas internas nem os dados operacionais da empresa. Nessa tela, ele pode enviar uma solicitação de desbloqueio, que aparece para o administrador na Gestão de Equipe para aprovar e reativar ou recusar.',
  },
  {
    id: 'tarefas-isoladas-lembretes',
    categoria: 'tarefas',
    pergunta:
      'Como funcionam as tarefas, o quadro drag-and-drop e os lembretes por horário?',
    resposta:
      'Cada usuário gerencia suas próprias tarefas e pode alternar entre Lista e Quadro (clicando, segurando e arrastando entre Pendentes, Em Andamento e Concluídas). Ao informar data, horário e antecedência do lembrete, o sistema destaca tarefas vencidas ou do dia e dispara alertas quando o horário chega.',
  },
  {
    id: 'exportar-relatorios',
    categoria: 'relatorios',
    pergunta: 'Como exportar os dados de negócios em CSV ou PDF?',
    resposta:
      'Na tela de Relatórios, aplique os filtros de período, ordenação ou destaque desejados e clique no botão "Exportar" no canto superior direito para baixar em CSV ou gerar o relatório em PDF.',
  },
  {
    id: 'itens-mais-vendidos',
    categoria: 'catalogo',
    pergunta: 'Como os produtos e serviços mais vendidos são contabilizados?',
    resposta:
      'Os rankings consideram os itens vinculados aos negócios marcados como ganhos dentro do período e dos filtros selecionados na tela de Relatórios.',
  },
  {
    id: 'atualizar-dados',
    categoria: 'primeiros-passos',
    pergunta: 'Os indicadores e listas atualizam em tempo real?',
    resposta:
      'Sim. As telas escutam as alterações em tempo real e refletem novos cadastros, movimentações de etapa, alterações de status e atualizações assim que salvas.',
  },
];

export default function CentralDeAjuda() {
  const navigate = useNavigate();
  const [busca, setBusca] = useState('');
  const [categoriaAtiva, setCategoriaAtiva] = useState('todas');
  const [tutorialSelecionadoId, setTutorialSelecionadoId] =
    useState('roteiro-inicial');
  const [abertaId, setAbertaId] = useState(FAQ_ITENS[0]?.id || null);

  const tutoriaisFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return PASSO_A_PASSO_TUTORIAIS.filter((tut) => {
      const bateCategoria =
        categoriaAtiva === 'todas' || tut.categoria === categoriaAtiva;

      const bateBusca =
        !termo ||
        tut.titulo.toLowerCase().includes(termo) ||
        tut.resumo.toLowerCase().includes(termo) ||
        tut.dica.toLowerCase().includes(termo) ||
        tut.etapas.some((etapa) => etapa.toLowerCase().includes(termo));

      return bateCategoria && bateBusca;
    });
  }, [busca, categoriaAtiva]);

  const tutorialAtivo = useMemo(() => {
    if (!tutoriaisFiltrados.length) return null;
    return (
      tutoriaisFiltrados.find((t) => t.id === tutorialSelecionadoId) ||
      tutoriaisFiltrados[0]
    );
  }, [tutoriaisFiltrados, tutorialSelecionadoId]);

  const faqsFiltradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return FAQ_ITENS.filter((item) => {
      const bateCategoria =
        categoriaAtiva === 'todas' || item.categoria === categoriaAtiva;
      const bateBusca =
        !termo ||
        item.pergunta.toLowerCase().includes(termo) ||
        item.resposta.toLowerCase().includes(termo);
      return bateCategoria && bateBusca;
    });
  }, [busca, categoriaAtiva]);

  function handleSelecionarCategoria(id) {
    setCategoriaAtiva((prev) => {
      const proximo = prev === id ? 'todas' : id;
      const primeiroDaCategoria = PASSO_A_PASSO_TUTORIAIS.find(
        (t) => proximo === 'todas' || t.categoria === proximo
      );
      if (primeiroDaCategoria) {
        setTutorialSelecionadoId(primeiroDaCategoria.id);
      }
      return proximo;
    });
  }

  return (
    <div className="w-full min-h-full flex flex-col px-4 sm:px-6 lg:px-7 py-3.5 sm:py-4 pb-32 md:pb-12 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left space-y-5 overflow-x-hidden">
      <PageHeader
        icon={<HelpCircle size={18} />}
        title="Central de Ajuda"
        subtitle="Guias rápidos, passo a passo das operações, regras de acesso e dúvidas frequentes do Nexus Hub."
      />

      {/* Busca e Filtro Rápido */}
      <div className="bg-white dark:bg-[#0b192c] p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-3">
        <div className="relative">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar passo a passo ou dúvida (ex.: produto, cliente, negócio, coluna, tarefa, lembrete, CSV)..."
            className="w-full pl-10 pr-4 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCategoriaAtiva('todas')}
            className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
              categoriaAtiva === 'todas'
                ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            Todos os tópicos
          </button>

          {CATEGORIAS_AJUDA.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleSelecionarCategoria(cat.id)}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                categoriaAtiva === cat.id
                  ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              {cat.titulo}
            </button>
          ))}
        </div>
      </div>

      {/* Grade de Categorias */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {CATEGORIAS_AJUDA.map((cat) => {
          const IconComponent = cat.icon;
          const selecionada = categoriaAtiva === cat.id;

          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleSelecionarCategoria(cat.id)}
              className={`text-left bg-white dark:bg-[#0b192c] p-4 rounded-xl border transition-all shadow-2xs flex flex-col justify-between gap-3 ${
                selecionada
                  ? 'border-emerald-500 ring-1 ring-emerald-500/30'
                  : 'border-slate-200/90 dark:border-slate-800 hover:border-emerald-400/70'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                  <IconComponent size={18} />
                </div>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {cat.badge}
                </span>
              </div>

              <div className="space-y-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {cat.titulo}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {cat.descricao}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Passo a Passo Prático do Dia a Dia */}
      <div className="bg-white dark:bg-[#0b192c] p-4 sm:p-5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <PlayCircle
              size={18}
              className="text-emerald-600 dark:text-emerald-400 shrink-0"
            />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Passo a Passo Operacional
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Selecione uma ação para ver como executar no dia a dia e acessar a tela correspondente.
              </p>
            </div>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {tutoriaisFiltrados.length} guia(s)
          </span>
        </div>

        {tutoriaisFiltrados.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 flex flex-col gap-1.5">
              {tutoriaisFiltrados.map((tut) => {
                const ativo = tutorialAtivo?.id === tut.id;
                return (
                  <button
                    key={tut.id}
                    type="button"
                    onClick={() => setTutorialSelecionadoId(tut.id)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-all flex items-center justify-between gap-2 ${
                      ativo
                        ? 'bg-emerald-50/90 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
                        : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-emerald-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span className="truncate">{tut.titulo}</span>
                    <ArrowRight
                      size={14}
                      className={`shrink-0 ${
                        ativo
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {tutorialAtivo && (
              <div className="lg:col-span-7 bg-slate-50/70 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      {tutorialAtivo.titulo}
                    </h3>

                    {tutorialAtivo.rota && (
                      <button
                        type="button"
                        onClick={() => navigate(tutorialAtivo.rota)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 transition-colors self-start sm:self-auto shrink-0"
                      >
                        {tutorialAtivo.rotuloBotao}
                        <ArrowRight size={13} />
                      </button>
                    )}
                  </div>

                  <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300">
                    {tutorialAtivo.resumo}
                  </p>

                  <ol className="space-y-2 pt-1">
                    {tutorialAtivo.etapas.map((etapa, idx) => (
                      <li
                        key={etapa}
                        className="flex items-start gap-2.5 text-xs sm:text-[13px] text-slate-700 dark:text-slate-200"
                      >
                        <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-bold bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950 shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="leading-relaxed">{etapa}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {tutorialAtivo.dica && (
                  <div className="p-3 rounded-lg bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/20 flex items-start gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                    <Lightbulb
                      size={15}
                      className="shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-300"
                    />
                    <span>
                      <strong>Dica:</strong> {tutorialAtivo.dica}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
            Nenhum passo a passo encontrado para esse filtro.
          </p>
        )}
      </div>

      {/* Como o Sistema Funciona (Regras e Visibilidade) */}
      <div className="bg-white dark:bg-[#0b192c] p-4 sm:p-5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-3.5">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
            Como o Sistema Funciona
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Regras principais de organização, segurança e operação do Nexus Hub.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {REGRAS_E_VISIBILIDADE.map((regra) => {
            const Icone = regra.icon;
            return (
              <div
                key={regra.id}
                className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <Icone size={16} className="shrink-0" />
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    {regra.titulo}
                  </h3>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {regra.descricao}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Perguntas Frequentes */}
      <div className="bg-white dark:bg-[#0b192c] p-4 sm:p-5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
            Perguntas Frequentes
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {faqsFiltradas.length} resposta(s)
          </span>
        </div>

        {faqsFiltradas.length > 0 ? (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
            {faqsFiltradas.map((item) => {
              const aberta = abertaId === item.id;
              return (
                <div key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() =>
                      setAbertaId((prev) => (prev === item.id ? null : item.id))
                    }
                    className="w-full flex items-center justify-between gap-3 text-left py-1"
                  >
                    <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100">
                      {item.pergunta}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`text-slate-400 shrink-0 transition-transform ${
                        aberta
                          ? 'rotate-180 text-emerald-600 dark:text-emerald-400'
                          : ''
                      }`}
                    />
                  </button>

                  {aberta && (
                    <p className="mt-1.5 text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed pr-6">
                      {item.resposta}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
            Nenhuma dúvida encontrada para esse filtro. Tente outro termo ou limpe a busca.
          </p>
        )}
      </div>

      {/* Rodapé / Contato de Suporte */}
      <div className="bg-emerald-50/70 dark:bg-emerald-500/10 p-4 rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950 shrink-0">
            <MessageSquare size={17} />
          </div>
          <div>
            <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              Ainda precisa de ajuda?
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Fale com o administrador da conta ou utilize a seção de chamados para registrar sua dúvida ou solicitação.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}