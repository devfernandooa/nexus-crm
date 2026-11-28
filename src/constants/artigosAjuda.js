export const CATEGORIAS_AJUDA = [
    {
        id: 'primeiros-passos',
        titulo: 'Primeiros Passos',
        descricao: 'Configure sua conta, dados da empresa e navegue pelos módulos principais.',
        badge: 'Essencial',
    },
    {
        id: 'contatos',
        titulo: 'Contatos e Leads',
        descricao: 'Cadastre, filtre e acompanhe leads e clientes vinculados à sua operação.',
        badge: 'CRM',
    },
    {
        id: 'negocios',
        titulo: 'Negócios e Funil',
        descricao: 'Movimente oportunidades no Kanban, acompanhe etapas e filtre por responsável.',
        badge: 'Vendas',
    },
    {
        id: 'relatorios',
        titulo: 'Relatórios e Exportação',
        descricao: 'Analise receita ganha, conversão, ranking de vendedores e exporte em PDF/CSV.',
        badge: 'Indicadores',
    },
    {
        id: 'catalogo',
        titulo: 'Produtos e Serviços',
        descricao: 'Gerencie itens do catálogo e identifique os produtos e serviços mais vendidos.',
        badge: 'Catálogo',
    },
    {
        id: 'equipe',
        titulo: 'Equipe e Permissões',
        descricao: 'Entenda as diferenças de acesso entre Admin, Vendedor e Leitor.',
        badge: 'Acesso',
    },
];

export const ARTIGOS_AJUDA = [
    {
        id: 'guia-primeiros-passos',
        categoria: 'primeiros-passos',
        titulo: 'Como estruturar sua operação inicial no Nexus Hub',
        resumo: 'Passo a passo para conferir dados da empresa, cadastrar catálogo inicial e iniciar o funil.',
        passos: [
            'Confirme os dados da empresa e a meta mensal em Configurações ou no Dashboard.',
            'Cadastre produtos e serviços em Catálogo para que pedidos e relatórios calculem valores automaticamente.',
            'Adicione os primeiros contatos e crie negócios nas etapas do Kanban para acompanhar o andamento comercial.',
        ],
    },
    {
        id: 'guia-contatos-leads',
        categoria: 'contatos',
        titulo: 'Organizando leads e clientes por origem e status',
        resumo: 'Boas práticas para manter o cadastro limpo e rastrear leads vindos de atendimento ou cadastro manual.',
        passos: [
            'Preencha nome, telefone e observações ao registrar um contato para facilitar o histórico comercial.',
            'Use os filtros da tela de Contatos para localizar leads recentes ou por status.',
            'Vincule o contato ao negócio correspondente no Kanban para manter o histórico unificado.',
        ],
    },
    {
        id: 'guia-negocios-kanban',
        categoria: 'negocios',
        titulo: 'Movimentando negócios pelo funil e fechando vendas',
        resumo: 'Como avançar oportunidades entre colunas e manter receita e conversão consistentes.',
        passos: [
            'Arraste o card ou use a opção de mover etapa no Kanban conforme o avanço da negociação.',
            'Confirme valor e itens vinculados antes de mover para a etapa ganha/concluída.',
            'Use os filtros de responsável, período e origem para auditar o pipeline da equipe.',
        ],
    },
    {
        id: 'guia-relatorios-exportacao',
        categoria: 'relatorios',
        titulo: 'Lendo indicadores de receita ganha e exportando relatórios',
        resumo: 'Entenda como os filtros afetam KPIs, gráficos e arquivos exportados em CSV ou PDF.',
        passos: [
            'Escolha o período, vendedor, origem ou etapa desejada na barra de filtros de Relatórios.',
            'Observe os cards de Receita Ganha, Taxa de Conversão e rankings de vendedor e catálogo.',
            'Clique em Exportar no topo da tela para gerar o arquivo em CSV ou PDF com os dados filtrados.',
        ],
    },
    {
        id: 'guia-catalogo-itens',
        categoria: 'catalogo',
        titulo: 'Configurando produtos e serviços para o ranking de vendas',
        resumo: 'Como classificar corretamente o tipo do item para separar produtos de serviços.',
        passos: [
            'Defina o tipo como Produto ou Serviço ao cadastrar ou editar cada item no catálogo.',
            'Mantenha o preço unitário atualizado para agilizar o cálculo nos negócios.',
            'Consulte os destaques de Produto mais vendido e Serviço mais vendido em Relatórios.',
        ],
    },
    {
        id: 'guia-equipe-permissoes',
        categoria: 'equipe',
        titulo: 'Perfis de acesso: Admin, Vendedor e Leitor',
        resumo: 'O que cada papel pode visualizar ou alterar dentro da mesma empresa.',
        passos: [
            'Admin gerencia configurações da empresa, usuários, convites e acompanha a visão geral.',
            'Vendedor opera contatos, tarefas próprias e negócios atribuídos ao seu usuário.',
            'Leitor possui acesso de consulta conforme as permissões da empresa.',
        ],
    },
];

export const FAQ_ITENS = [
    {
        id: 'visibilidade-vendedor',
        categoria: 'equipe',
        pergunta: 'Por que o vendedor vê apenas determinados negócios no Kanban e nos relatórios?',
        resposta:
            'Por padrão de segurança e visibilidade do CRM, contas com perfil de vendedor visualizam os negócios atribuídos a elas, enquanto administradores acompanham a visão geral da empresa.',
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
        pergunta: 'Os indicadores atualizam em tempo real?',
        resposta:
            'Sim. Os painéis escutam as alterações em tempo real no banco de dados e refletem novos cadastros, movimentações de etapa e atualizações assim que salvas.',
    },
];