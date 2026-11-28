# CHANGELOG.md — Nexus Hub (Nexus CRM)

> **Documento Canônico 3 de 3:** Histórico cronológico completo do projeto, ordenado **da atualização mais recente para a mais antiga**.  
> **Documentos Irmãos:** `DIAGNOSTICO_E_ROADMAP.md` (estado atual e roadmap) e `ARCHITECTURE.md` (arquitetura do sistema).

---

## [1.1.0] — 2026-11-28

### Segurança (`firestore.rules`) & Consolidação Arquitetural
* **Endurecimento de `usuarios/{userId}`:** Bloqueada a alteração dos campos `role` e `empresaId` por usuários comuns na atualização do próprio perfil (`!request.resource.data.diff(resource.data).affectedKeys().hasAny(['role', 'empresaId'])`), eliminando vetor de auto-elevação de privilégio enquanto preserva a edição de perfil e o gerenciamento da equipe pelo `admin`.
* **Isolamento de `tarefas/{docId}` no Banco:** Aplicada trava de propriedade por dono (`usuarioId == request.auth.uid`) dentro da `empresaId` para `create`, `read`, `update` e `delete`.
* **Correção de Avaliação em `delete`:** Separadas as regras de `update` (`request.resource.data`) e `delete` (`resource.data`) nas coleções operacionais (`contatos`, `produtos`, `tarefas`), corrigindo erro `Missing or insufficient permissions` ao excluir itens no painel administrativo.
* **Consolidação Documental:** Unificados os documentos dispersos do projeto em 3 arquivos canônicos (`DIAGNOSTICO_E_ROADMAP.md`, `ARCHITECTURE.md` e `CHANGELOG.md`).

### Adicionado (Release `1.1.0`)
* **Sistema de Versionamento Semântico (`1.1.0`) e Notificação de Atualização:**
  * Configurada injeção de `__APP_VERSION__` no `vite.config.js` a partir do `package.json` (`"version": "1.1.0"`) e criado o plugin `gerarVersionJsonPlugin()` para gerar `public/version.json` automaticamente durante o build.
  * Implementado o hook `src/hooks/useVersionCheck.js` com consulta sem cache (`no-store`) na montagem, ao focar a aba (`visibilitychange`) e em polling periódico, além de limpeza de `caches` e recarregamento preservando a sessão.
  * Criado o componente `src/components/ui/BannerNovaVersao.jsx` e integrado ao layout autenticado e ao rodapé da `Sidebar` (`Versão 1.1.0 • Pro`) para notificar `admin` e `vendedor` sobre novas releases.
* **Dashboard — Meta Mensal Dinâmica e Comparativos Reais:**
  * Implementada persistência mensal de metas (`empresas/{empresaId}.metasMensais[YYYY-MM]`), barra de progresso proporcional e restrição de edição exclusiva para `admin` (oculta para `vendedor`).
  * Substituídos indicadores estáticos por cálculos comparativos reais (`vs. mês anterior`) nos cards de KPI.
* **Minhas Tarefas — Escopo Individual, Horários e Escala de Urgência:**
  * Implementado isolamento individual de tarefas por `usuarioId` dentro da `empresaId` (aplicado inclusive para perfis `admin`).
  * Adicionados campos de horário de vencimento (`horaVencimento`), antecedência de lembrete (`0`, `15m`, `1h`, `1d`), escala dinâmica de cores por prazo/atraso, faixa superior de alertas ativos e modal rápido de renovação de data.
* **Autenticação Corporativa e Cadastro em 2 Etapas:**
  * Removidos provedores sociais do `Login.jsx` e implementada política de senha forte com validação visual no `Cadastro.jsx`.
  * Evoluído o cadastro para fluxo em 2 etapas (Etapa 1: credenciais e workspace; Etapa 2: dados fiscais `CPF`/`CNPJ`, endereço com CEP e método de pagamento `PIX`/`Boleto`/`Cartão`).

### Corrigido (Release `1.1.0`)
* **Relatórios (`Relatorios.jsx`):** Reorganizada a barra de filtros combináveis para responsividade total em desktop, notebook (15,6") e mobile, garantindo recálculo instantâneo de KPIs, gráficos e exportação PDF/CSV.
* **Negócio Drawer (`NegocioDrawer.jsx`):** Aplicada sanitização numérica nos itens/produtos vinculados para evitar exibição de `R$ NaN`.

---

## [2026-11-26]

### Adicionado
* **Central de Ajuda (`CentralDeAjuda.jsx`):** Criação da página inicial da Central de Ajuda com barra de busca instantânea, filtros por categoria/módulo e seção expansível (acordeão) de Perguntas Frequentes (FAQ), integrada ao `App.jsx` e ao menu lateral (`Sidebar`).
* **Documentação Técnica:** Especificação da expansão da Central de Ajuda (artigos detalhados por módulo, abertura de chamados e Central de Controle de Chamados).

### Corrigido
* **Relatórios (`Relatorios.jsx` e `useNegociosKanban.js`):** Correção do estado de carregamento infinito (skeleton) e exibição de negócios ao repassar `role` e `uid || id` para o hook `useNegociosKanban` e tratar estados sem parâmetros iniciais.
* **Responsividade e Scroll (`Relatorios.jsx`):** Ajuste do contêiner principal para garantir rolagem vertical completa tanto em telas de notebook (15,6" / 1080p) quanto em dispositivos móveis.

---

## [2026-11-25]

### Adicionado
* **Coluna Observações em Contatos (`Contatos.jsx`):** Exibição dedicada do interesse/descrição do lead captado via mensageria, com suporte na busca textual e layout mobile.
* **Notificações em Tempo Real (`NotificacoesLeads.jsx`):** Listener `onSnapshot` no Firestore integrado ao `Layout.jsx`, com alerta sonoro via Web Audio API, toast interativo e sino de notificações com contador de não lidas.
* **Fluxo de Atendimento em Contatos:** Implementada ação **Assumir Atendimento** pelo vendedor (`status: 'Em Atendimento'`, gravando `vendedorResponsavelId` e `vendedorResponsavelNome`) com visibilidade do responsável para o perfil `admin`.

### Corrigido
* **Webhook WhatsApp (`api/whatsapp-webhook.js`):** Removidos marcadores residuais de conflito de merge (`SyntaxError: Unexpected token '<<'`), alinhado o schema de documentos criados em `contatos` e corrigida divergência de `empresaId` (`DEFAULT_EMPRESA_ID`).

---

## [2026-11-24] — Sessão 25

### Adicionado
* **Base de Super Admin e Deploy em Produção:** Validado deploy público na Vercel e implementada infraestrutura de `superAdmin` via Custom Claim (`scripts/set-super-admin.js`), exposição no `AuthContext.jsx` (`getIdTokenResult(true)`) e regras correspondentes em `firestore.rules`.

---

## [2026-11-22] — Sessões 22 a 24

### Adicionado
* **Gestão de Equipe:** Edição do nome da equipe (`empresas/{empresaId}.nomeEquipe`), cadastro direto de membros, edição de perfil/cargo/permissão, busca rápida e cards de resumo.
* **Vínculo Automático Negócio ↔ Contato:** Criação/vinculação automática na coleção `contatos` (`garantirContatoVinculado`) ao cadastrar negócio para cliente/lead ainda não cadastrado, e promoção automática para `Cliente` ao marcar negócio como `Ganho`.
* **Segurança de Sessão:** Implementado logout automático após 30 minutos de inatividade (`useInactivityLogout.js`) integrado ao `AuthContext.jsx`.
* **Planejamento WhatsApp Business Cloud API:** Modelagem inicial do fluxo de captação de leads e estrutura de sessões.

### Alterado
* **Identidade Visual (Nexus Hub):** Atualização global da marca para **Nexus Hub** em verde esmeralda (`emerald`), centralizada no cabeçalho mobile e na barra lateral.
* **Configurações:** Padronização da interface para o tema esmeralda e seleção direta entre modos Claro e Escuro.

### Corrigido
* Corrigido o botão do menu hambúrguer mobile em `Layout.jsx` (`setIsSidebarOpen`).
* Corrigido o mapeamento de `status` no formulário de **Negócios** para impedir envio acidental de novos registros para a coluna **Sem Etapa**.

---

## [2026-11-21] — Sessões 38 a 40 & Padronização Visual

### Adicionado
* **Resiliência do Kanban e Prevenção de Dados Órfãos (Sessão 39):**
  * Criada função `buscarContagemNegociosPorEtapa` e bloqueio de exclusão/edição de etapas com negócios ativos no `ModalConfigurarFunil.jsx`.
  * Implementada coluna virtual `"⚠️ Sem Etapa"` (`isVirtual: true`) no `useNegociosKanban.js` e `KanbanColumn.jsx` para capturar negócios órfãos e permitir resgate sem quebra de UI.
* **Paleta Configurável de Etapas e Responsividade Mobile (Sessão 40):**
  * Criado `src/constants/funilCores.js` com paleta personalizável por etapa do funil, cabeçalho fixo (`sticky`) nas colunas e empilhamento vertical responsivo (`flex-col md:flex-row`).
* **Tarefas em Formato Kanban:** Implementada visualização em Kanban (`Pendentes`, `Vencidas`, `Concluídas`) alternável com Lista, campo de observações e renovação de data.

### Alterado
* **Padronização Esmeralda Global (`AuthLayout`, `Login`, `Cadastro`, `Sidebar`, `PageHeader`, `Dashboard`, `Contatos`, `Negocios`):** Migração completa de tons azuis residuais para paleta verde esmeralda com suporte aos temas claro e escuro, alinhamento de altura entre Login e Cadastro e adição do bloco **Pulso Comercial** no Dashboard.
* **Consolidação Inicial de Documentação (Sessão 38):** Redução dos primeiros rascunhos do repositório para documentos estruturados.

---

## [Sessões 16 a 37] — Evolução Core do Produto

* **Sessão 37 — Refinamento UI/UX:** Ajustes de contraste, limpeza de IDs técnicos no drawer, botões no rodapé e enriquecimento da aba Visão Geral.
* **Sessões 32 a 36 — Funil Dinâmico e Full Bleed:** `ModalConfigurarFunil` com CRUD e reordenação via drag-and-drop; ajuste de altura full bleed (`calc(100vh - Xpx)`).
* **Sessões 29 a 31 — Switcher de Views:** Implementação de `ListView` e alternância Kanban/Lista com persistência em `localStorage`.
* **Sessões 26 a 28 — Drawer e Tarefas Vinculadas:** Criação do `NegocioDrawer` com abas e tarefas associadas por `negocioId`.
* **Sessões 22 a 25 — Refatoração SoC do Kanban:** Extração da lógica do board para `useNegociosKanban`, `KanbanCard` e `KanbanColumn`.
* **Sessões 20 a 21 — Auditoria Inicial e Fuso Horário:** Primeira versão multi-tenant de `firestore.rules`, correção de fuso horário e sincronização do nome do responsável.
* **Sessões 16 a 19 — Integração Produtos ↔ Negócios, Exportação e Perfil:** Seletor customizado de produtos no modal de negócios, exportação PDF/CSV (`jspdf` + `papaparse`), edição de perfil e painel de configurações com `onSnapshot`.

---

## [Sessões 1 a 15] — Fundação do Projeto

* **Setup & Arquitetura Base:** Inicialização do projeto com Vite, React, Tailwind CSS e configuração do Firebase (Auth + Firestore).
* **Autenticação & Rotas:** Fluxo inicial de Login, Cadastro, `AuthContext` e proteção de rotas (`RotaProtegida`).
* **Módulos CRUD Iniciais:** Estruturação das telas base de Contatos, Negócios (Kanban), Produtos, Tarefas, Relatórios, Convites e Design System responsivo Mobile First.