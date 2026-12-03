# Diagnóstico Técnico Unificado e Roadmap — Nexus Hub

**Data da Auditoria:** 28 de Novembro de 2026  
**Versão em Produção:** `1.1.0`  
**Documento Canônico 1 de 3:** Estado Atual, Auditoria Crítica, Correções e Roadmap (`DIAGNOSTICO_E_ROADMAP.md` + `ARCHITECTURE.md` + `CHANGELOG.md`)  
**Stack em Produção:** React 19 + Vite + Tailwind CSS + Firebase (Auth, Firestore, Admin SDK) + Vercel Serverless Functions (`/api`)

---

## Parecer Crítico de Engenharia Sênior (Sem Filtro)

Ao cruzar todos os documentos históricos do repositório (`PROJECT_STATE.md`, `PLANO_IMPLEMENTACAO_NEXUS_HUB_2.md`, `DIAGNOSTICO.md`, `SEGURANCA_MODULOS.md` e `MODULO_WHATSAPP.md`) com o código e os testes reais executados em produção na release **`1.1.0`**, o diagnóstico técnico objetivo é o seguinte:

1. **O produto é funcional e comercialmente viável, mas sofria de "deriva documental" (Document Drift):**
   * O repositório acumulava 6+ arquivos `.md` contando histórias diferentes: `MODULO_WHATSAPP.md` ainda descrevia `functions/` (Firebase Cloud Functions), enquanto a arquitetura real roda em Vercel Serverless Functions (`api/whatsapp-webhook.js` e `api/telegram-webhook.js`) usando `firebase-admin`.
   * `PLANO_IMPLEMENTACAO_NEXUS_HUB_2.md` possuía duas seções numeradas como *Parte 5* e checklists marcados como `[x]` em blocos com status `[ ] Pendente`. A consolidação nestes 3 documentos elimina essa ambiguidade.
2. **Dívida de Higiene de Dados no Banco (Multi-Tenant Legacy):**
   * Durante a auditoria de produção, foram encontrados documentos de teste/legado em `usuarios` e `empresas` com padrões mistos de ID (ex.: IDs aleatórios antigos vs. o slug ativo `agrotec-produtos-servicos-agropecuarios` e usuários sem `empresaId`). Em sistemas multi-tenant, registros órfãos são bombas-relógio para regras de segurança e relatórios agregados.
3. **Divergência de Regra de Negócio em Receita (Risco Financeiro):**
   * A unificação da regra de negócio ganho entre `dashboardService.js`, `relatorioService.js` e `Relatorios.jsx` (`negocioStatus.js`) foi consolidada na `1.1.0`, eliminando divergências entre Dashboard e Relatórios. O ponto de atenção permanente é manter qualquer nova métrica ou cálculo financeiro reaproveitando a mesma definição de status.
4. **Cobertura Zero de Testes Automatizados e CI Gate:**
   * A regressão ocorrida ao publicar `firestore.rules` (onde `request.resource.data` foi avaliado em `delete`, derrubando a exclusão de contatos e produtos em produção) prova que alterar regras de segurança ou webhooks de IA sem emulador/testes automatizados antes do deploy é um risco operacional alto.

---

## Sessão 1 — O que está Implementado e Validado em Produção (`main` — v1.1.0)

| Frente / Módulo | Status | Evidência Técnica e Escopo Operante |
| :--- | :---: | :--- |
| **Infraestrutura, Deploy & Versionamento** | ✅ | Deploy contínuo na Vercel (`main` = Production, `feat/*` = Preview). Versionamento semântico `1.1.0` via `vite.config.js` (`__APP_VERSION__`), geração automática de `public/version.json`, hook `useVersionCheck` (polling + `visibilitychange`), limpeza de `caches`, `BannerNovaVersao` com reload preservando sessão, helper `api/_auth.js` e índices compostos em `firestore.indexes.json`. |
| **Autenticação & Controle de Sessão** | ✅ | Login corporativo limpo (e-mail/senha, sem provedores sociais), política de senha forte, cadastro em 2 etapas (administrador + dados fiscais `CPF`/`CNPJ` e cobrança), recuperação de senha e logout automático após `30 min` de inatividade (`useInactivityLogout`). |
| **Segurança Base (`firestore.rules`)** | ✅ | Isolamento multi-tenant por `empresaId`, suporte a `superAdmin` via Custom Claim, bloqueio de auto-promoção de `role` e troca de `empresaId` em `usuarios/{userId}`, isolamento estrito de `tarefas` por `usuarioId == request.auth.uid` e regras multi-tenant para `chamados` validados em produção sem quebra de CRUDs. |
| **Dashboard Executivo** | ✅ | KPIs em tempo real (Contatos, Negócios Abertos, Tarefas Pendentes, Receita Ganha) com comparativo percentual real (`vs. mês anterior`), Meta Mensal dinâmica por mês (`metasMensais[YYYY-MM]`) editável exclusivamente por `admin`, Contatos Recentes e Pulso Comercial. |
| **Relatórios & Exportação** | ✅ | 4 gráficos interativos (Recharts), cards de destaque (Campeão de Vendas, Produto/Serviço Mais Vendido), regra unificada de negócio ganho (`negocioStatus.js`), filtros combináveis responsivos (desktop, notebook 15,6" e mobile) e exportação em **PDF** (`jspdf`) e **CSV** (`papaparse`). |
| **Contatos, Atendimento & Mensageria** | ✅ | Listagem unificada (`Todos`, `Leads`, `Clientes`), paginação, coluna *Observações*, ação **Assumir Atendimento** (vinculando `vendedorResponsavelId` e `vendedorResponsavelNome` visíveis ao `admin`) e webhooks ativos em `/api/whatsapp-webhook.js` e `/api/telegram-webhook.js` via `firebase-admin` com alertas em tempo real (`NotificacoesLeads.jsx`). |
| **Negócios (Kanban) & Catálogo** | ✅ | Quadro Kanban por etapas (`etapaId`), cores configuráveis (`funilCores.js`), coluna virtual `"⚠️ Sem Etapa"` para resiliência de órfãos, visualização em Lista, `NegocioDrawer` com sanitização financeira contra `NaN`, promoção automática para `Cliente` ao ganhar negócio e CRUD de `Produtos / Serviços`. |
| **Minhas Tarefas** | ✅ | Escopo individual estrito (`usuarioId` + `empresaId`) inclusive para `admin`, Kanban (Pendentes, Vencidas, Concluídas) e Lista, horário de vencimento (`horaVencimento`), lembretes (`0`, `15m`, `1h`, `1d`), escala graduada de cores por urgência/atraso e modal de renovação de data. |
| **Central de Ajuda & Chamados** | ✅ | Guias passo a passo por módulo (`artigosAjuda.js`), FAQ expansível em `CentralDeAjuda.jsx`, abertura de chamados (`ModalAbrirChamado.jsx`), painel de triagem e respostas em tempo real (`ControleChamados.jsx`) e rotas/menu `/app/central-de-ajuda` e `/app/chamados`. |

---

## Sessão 2 — Módulos e Funcionalidades que Precisam de Correções

### 2.1. Separação por Horizonte de Necessidade

#### Curto Prazo (Imediato — Próximos 7 a 15 dias)
1. **Saneamento de Dados Legados no Firestore (`usuarios`, `empresas`, `contatos`):**
   * Preencher ou remover os 2 documentos órfãos sem `empresaId` em `usuarios` e arquivar/limpar registros antigos de teste que não pertencem ao tenant ativo (`agrotec-produtos-servicos-agropecuarios`), evitando falhas silenciosas em consultas e regras.
2. **Assinatura e Proteção Completa nos Endpoints Serverless (`/api`):**
   * Validar assinatura `X-Hub-Signature-256` (WhatsApp) e `X-Telegram-Bot-Api-Secret-Token` (Telegram) nos webhooks públicos, e aplicar o helper `api/_auth.js` em todas as rotas internas da pasta `/api`.

#### Médio Prazo (30 a 60 dias)
1. **Conclusão da Máquina de Estados de IA no Telegram (`api/telegram-webhook.js`):**
   * Garantir coleta obrigatória em etapas (`Nome`, `Telefone`, `Interesse`) antes de gravar novo lead, reconhecimento de cliente existente pelo chat/telefone (sem duplicar lead, diferenciando suporte de recompra) e fallback determinístico quando a API de IA sofrer timeout (`>6s`) ou rate limit (`HTTP 429`).
2. **Roteamento Multi-Tenant Dinâmico nos Webhooks:**
   * Substituir a dependência de `DEFAULT_EMPRESA_ID` por lookup dinâmico via coleção `integracoes_mensageria` (`phone_number_id` do WhatsApp / `bot_id` do Telegram -> `empresaId`), permitindo onboarding de múltiplas empresas clientes sem alterar variáveis de ambiente.
3. **Unificação do Sininho Global de Notificações:**
   * Integrar os alertas de **Tarefas** (`construirAlertasTarefas`) ao popover/sino global já utilizado para **WhatsApp** e **Telegram**, centralizando a caixa de entrada de alertas do usuário.
4. **Ordenação Persistente no Kanban (`order` float + UX Mobile):**
   * Implementar o campo numérico `order` (float com rebalanceamento automático) para permitir reordenação dentro da mesma coluna e substituir os botões de seta no mobile por um sheet `"Mover para…"`.
5. **Polimento de UI e Limpeza de Warnings:**
   * Adicionar `title` completo e ajuste de truncamento no nome da empresa no topo da `Sidebar`.
   * Ajustar largura/margens do `BannerNovaVersao` em viewports mobile estreitos para não sobrepor cartões inferiores.
   * Corrigir o elemento `<audio>`/`<video>` com `src` vazio que emite `URI inválida. Falha no carregamento do recurso de mídia` no Console.

#### Longo Prazo (90+ dias)
1. **Suíte Automatizada de Testes (4 Camadas) no CI:**
   * **Unitários:** sanitização financeira (`toNumeroSeguro`, prevenção de `NaN`), normalização DDI/DDD e cálculo de `order` float.
   * **Integração:** simulação de payloads Telegram/WhatsApp (deduplicação de `update_id`/`message.id` e fallback `429`).
   * **Regras de Segurança:** testes automatizados com `@firebase/rules-unit-testing` no Firestore Emulator antes de qualquer deploy de `firestore.rules`.
   * **E2E:** fluxos críticos (Login, Cadastro, Kanban, Tarefas, Relatórios) com Playwright.
2. **Processamento Assíncrono de Mensagens (Fila):**
   * Responder `200 OK` imediatamente aos webhooks da Meta/Telegram e processar chamadas de IA em fila/worker dedicado para evitar reenvios duplicados por timeout HTTP.

---

### 2.2. Separação por Níveis de Urgência e Risco Operacional

| Urgência | Impacto Real | Ações Técnicas Prioritárias |
| :--- | :--- | :--- |
| **P0 — Crítico**<br>*(Segurança & Integridade)* | Exposição de webhooks sem validação criptográfica de origem e dados órfãos no Firestore. | 1. Validar `X-Hub-Signature-256` (Meta) e `secret_token` (Telegram) em `/api/*`.<br>2. Limpar/corrigir os 2 documentos sem `empresaId` em `usuarios` e registros legados.<br>3. Bloquear leitura aberta em `convites` (`allow read: if isAuthenticated()` ou via token específico). |
| **P1 — Alto**<br>*(Inconsistência de Negócio)* | Risco de leads duplicados ou perda de contexto quando a IA oscila. | 1. Concluir fluxo de reconhecimento de cliente existente e fallback `429`/timeout no `api/telegram-webhook.js`. |
| **P2 — Médio**<br>*(Operação & Escalabilidade)* | Limitação a 1 tenant nos webhooks (`DEFAULT_EMPRESA_ID`), alertas de tarefas isolados na página de Tarefas e Kanban sem ordenação intra-coluna. | 1. Migrar webhooks para roteamento dinâmico por `empresaId`.<br>2. Unificar alertas de Tarefas no sino global.<br>3. Implementar `order` float e sheet mobile no Kanban. |
| **P3 — Baixo**<br>*(Layout & Acabamento)* | Não afeta segurança nem dados, mas melhora acabamento visual em telas pequenas e remove ruído no DevTools. | 1. Tooltip e truncamento do nome da empresa na `Sidebar`.<br>2. Ajuste responsivo do `BannerNovaVersao` no mobile.<br>3. Correção da tag de mídia com `src` vazio. |

---

## Sessão 3 — Novos Módulos e Funcionalidades Pendentes de Desenvolvimento

### 3.1. Pendências Já Mapeadas no Escopo do Produto
1. **Autenticação em Dois Fatores (2FA) e Gestão de Sessões:**
   * Segundo fator no login (TOTP via app autenticador ou OTP por e-mail), configuração de segurança na conta do usuário e encerramento remoto de sessões ativas.
2. **Gestão de Equipe e Configurações Avançadas:**
   * Fluxo completo de convite por e-mail vinculado à `empresaId`, ativação/desativação de membros e organização das abas *Conta / Segurança / Preferências* em `Configurações`.
3. **Gateway de Pagamentos e Assinatura Recorrente:**
   * Integração real dos métodos selecionados na Etapa 2 do cadastro (`PIX`, `Boleto`, `Cartão Tokenizado` via Stripe/Mercado Pago) com webhook de atualização do status de assinatura em `empresas/{empresaId}`.
4. **Painel Técnico Super Admin:**
   * Seletor de contexto (`empresaId`) para suporte multi-tenant sem troca de credenciais e monitor de sessões presas em `whatsapp_sessoes` e `sessoes_telegram`.

### 3.2. Sugestões de Segurança e Governança (Visão Sênior)
* **Trilha de Auditoria Ativa (`audit_logs`):** A coleção já existe nas `firestore.rules`, mas precisa ser populada nos serviços críticos (`empresaService`, `negocioService`, `usuarioService`) registrando alterações de meta mensal, exclusões de contatos/negócios/produtos, mudanças de `role` e exportações de relatórios (`usuarioId`, `empresaId`, `acao`, `antes`, `depois`, `timestamp`).
* **Rate Limiting Distribuído nas APIs (`/api`):** Implementar controle de taxa por `chatId`/telefone e IP (via Upstash Redis ou janela deslizante no Firestore) para impedir flood de mensagens que estoure a cota da API de IA ou gere custos inesperados de escrita.
* **Conformidade LGPD (Exportação e Anonimização):** Criar rotina administrativa para exportar todos os dados vinculados a um contato/titular ou anonimizar PII (`nome`, `email`, `telefone`, `endereco`) preservando apenas métricas financeiras agregadas.

### 3.3. Sugestões de Novos Módulos de Alto Valor Comercial
* **Módulo de Propostas Comerciais e Aceite Digital:**
  * Geração de proposta em PDF com marca da empresa, itens puxados do catálogo `Produtos / Serviços`, condições de pagamento e link público de aceite com assinatura simples que converte automaticamente o negócio para `Ganho` e o lead para `Cliente`.
* **Módulo de Automações e Cadências de Follow-up:**
  * Motor de gatilhos configuráveis pelo `admin` (ex.: *"Negócio parado há 3 dias em Proposta -> criar tarefa automática para o vendedor responsável"* ou *"Cliente sem compra há 60 dias -> criar oportunidade de recompra"*).
* **Módulo Financeiro Pós-Venda & Forecast Ponderado:**
  * Desdobramento de negócios ganhos em parcelas (`A Receber`, `Pago`, `Inadimplente`), alertas de renovação e cálculo de receita prevista ponderada pela probabilidade de fechamento de cada etapa do funil.


  ## [1.2.0] - 2026-11-30

### Adicionado
- **Controle de status de membros na Gestão de Equipe (`Equipe.jsx`, `equipeService.js`):** botão sempre visível para ativar ou inativar membros (com bloqueio para auto-desativação) e ações rápidas para copiar ou reenviar convites pendentes.
- **Bloqueio de acesso e solicitação de desbloqueio (`RotaProtegida.jsx`, `ContaBloqueada.jsx`, `ModalContaBloqueada.jsx`):** redirecionamento automático para `/conta-bloqueada` quando `dadosUsuario.ativo === false`, exibindo modal informativo e registro na coleção `solicitacoesDesbloqueio`.
- **Painel de solicitações para administradores (`Equipe.jsx`, `equipeService.js`):** listagem em tempo real de pedidos de desbloqueio pendentes da empresa com ações de **Aprovar e Ativar** ou **Recusar**.
- **Regras de segurança do Firestore (`firestore.rules`):** permissões da coleção `solicitacoesDesbloqueio` e validação de conta ativa (`isAtivo()`) nas coleções operacionais.



-----------------
# CHANGELOG — Nexus Hub (Nexus CRM)

Todas as alterações notáveis deste projeto são documentadas neste arquivo, seguindo o padrão [Semantic Versioning](https://semver.org/lang/pt-BR/).

---

## [1.5.0] - 2026-12-03

### Adicionado
- **Checkout, Pagamentos e Comprovante PDF (`Negocios.jsx`, `negocioService.js`, `gerarComprovanteVendaPdf.js`):**
  - Filtro de produtos e serviços mais vendidos.
  - Fluxo de pagamento integrado no fechamento de negócios (incluindo suporte a **PIX**).
  - Utilitário `src/utils/gerarComprovanteVendaPdf.js` para emissão e download de comprovante de venda em PDF.
- **Timeline de Atividades e Follow-up (`NegocioDrawer.jsx`, `negocioAtividadeService.js`):**
  - Nova aba de atividades dentro do drawer do negócio com timeline cronológica, registro de follow-ups e gestão integrada de produtos/serviços.
- **Reordenação Vertical no Kanban (`useNegociosKanban.js`, `Negocios.jsx`, `negocioService.js`):**
  - Implementação de ordenação persistente de cards no eixo Y dentro da mesma coluna do funil.
- **Redistribuição de Carteira na Gestão de Equipe (`Equipe.jsx`, `equipeService.js`, `Negocios.jsx`):**
  - Fluxo de redistribuição de negócios ao remover um membro da equipe, seleção de vendedor responsável e busca rápida em Negócios.
- **Cadastro Completo de Contatos PF/PJ, ViaCEP e Canal (`ModalContatoForm.jsx`, `contatoFormatadores.js`, `Modal.jsx`, `Contatos.jsx`):**
  - Suporte a Pessoa Física e Jurídica (formatação e validação de CPF/CNPJ, Razão Social e Nome Fantasia).
  - Preenchimento automático de endereço via **ViaCEP** com ponto de referência e localização opcionais.
  - Seleção de vendedor responsável e etiqueta automática de canal (`WhatsApp`, `Instagram`, `Telegram` ou `Outro`).
- **Fluxo de Recompra / Novo Pedido no WhatsApp (`api/whatsapp-webhook.js`, `Contatos.jsx`):**
  - Busca normalizada por variantes de telefone (máscara, DDI `55` e 9º dígito) para evitar duplicação de clientes já cadastrados.
  - Sinalização visual (**Novo Pedido**) para clientes existentes que enviam novas solicitações de compra.

### Corrigido
- **Regras de Segurança do Firestore (`firestore.rules`):**
  - Correção da regra `allow delete` na coleção `/produtos/{docId}` para validar `resource.data` em vez de `request.resource.data` (que é nulo em operações de exclusão).
  - Permissão para vínculo inicial de `empresaId` no documento `/usuarios/{userId}` durante o onboarding da conta e proteção contra campos ausentes com `.get()`.
- **Catálogo de Produtos e Serviços (`Produtos.jsx`, `produtoService.js`):**
  - Exibição detalhada da mensagem de erro em caso de falha na exclusão de itens e ordenação defensiva para itens sem nome.

---

## [1.2.0] - 2026-11-30

### Adicionado
- **Controle de status de membros na Gestão de Equipe (`Equipe.jsx`, `equipeService.js`):**
  - Botão sempre visível para ativar ou inativar membros (com bloqueio para auto-desativação) e ações rápidas para copiar ou reenviar convites pendentes.
- **Bloqueio de acesso e solicitação de desbloqueio (`RotaProtegida.jsx`, `ContaBloqueada.jsx`, `ModalContaBloqueada.jsx`):**
  - Redirecionamento automático para `/conta-bloqueada` quando `dadosUsuario.ativo === false`, exibindo modal informativo e registro na coleção `solicitacoesDesbloqueio`.
- **Painel de solicitações para administradores (`Equipe.jsx`, `equipeService.js`):**
  - Listagem em tempo real de pedidos de desbloqueio pendentes da empresa com ações de **Aprovar e Ativar** ou **Recusar**.
- **Regras de segurança do Firestore (`firestore.rules`):**
  - Permissões da coleção `solicitacoesDesbloqueio` e validação de conta ativa (`isAtivo()`) nas coleções operacionais.

---

## [1.1.0] - 2026-11-28

### Adicionado
- **Infraestrutura, Deploy & Versionamento Automático:**
  - Injeção de `__APP_VERSION__` e geração automática de `public/version.json` no build via `vite.config.js`.
  - Hook `useVersionCheck` e `BannerNovaVersao` para atualização limpa de cache sem perda de sessão do Firebase Auth.
  - Helper `api/_auth.js` e índices compostos versionados em `firestore.indexes.json`.
- **Dashboard Executivo & Relatórios:**
  - KPIs em tempo real com comparativo mensal, Meta Mensal dinâmica por mês (`metasMensais[YYYY-MM]`), regra unificada de negócio ganho (`negocioStatus.js`), gráficos Recharts e exportação em **PDF** e **CSV**.
- **Contatos, Mensageria & Funil Kanban:**
  - Ação **Assumir Atendimento**, webhooks serverless (`api/whatsapp-webhook.js` e `api/telegram-webhook.js`), alertas sonoros/visuais em tempo real (`NotificacoesLeads.jsx`) e coluna virtual `"⚠️ Sem Etapa"` para prevenção de negócios órfãos.
- **Minhas Tarefas, Central de Ajuda & Chamados:**
  - Escopo individual estrito por `usuarioId`, lembretes com horário de vencimento, base de conhecimento (`artigosAjuda.js`), abertura e triagem de chamados de suporte.