# Diagnóstico Técnico Unificado e Roadmap — Nexus Hub

## [0.9.0-beta.1] — 2026-12-14 — início do novo ciclo comercial

O responsável pelo projeto aprovou o reinício intencional da numeração após 1.6.0. A primeira beta local do Nexus CRM modernizado inicia a homologação rumo à versão comercial 1.0.0. As versões anteriores continuam válidas como histórico. Para distinguir os ciclos, consultar também a data e o commit. Esta entrada não representa publicação em produção.

- Versão única no login e no menu lateral, proveniente do pacote via Vite. Manifesto de atualização e metadados raiz do lockfile alinhados.
- Ajustes de carregamento e troca de escopo, sincronização de formulários e filtros, preferência por movimento reduzido e validação de código.
- CI de validação inclui developer, main e dev. Deploy Git de developer continua desabilitado.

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
   * Proposta futura, ainda não implementada: definir um registro server-side para `phone_number_id` / `bot_id` → `empresaId` antes de habilitar múltiplas empresas. O Telegram atual usa uma configuração de bot/tenant por implantação e não deve ser apresentado como multiempresa.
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

---

## Registro técnico — Ciclo 6 / Etapa 5: convites

### Segurança e consistência

- O fluxo atual exige token em todos os aceites, localiza o convite pelo SHA-256 em `tokenHash` e não aceita fallback para o campo legado `token` em texto puro. Esta política substitui o fluxo histórico que permitia aceite com e-mail verificado sem token.
- As Firestore Rules bloqueiam leitura e escrita direta de `convites` pelo cliente. O backend autenticado administra emissão, rotação e cancelamento; a listagem retorna metadados sem token ou hash.
- A unicidade por empresa/e-mail normalizado é coordenada por `conviteLocks`; `conviteIndexMigracoes` mantém o cursor e o estado do backfill. Emissão grava convite, lock e auditoria atomicamente.

### Validação

- 50 testes unitários de `api/convites.js` e 31 de `api/aceitar-convite.js` aprovados.
- 9 testes de Rules e 9 testes de integração aprovados no Firestore Emulator.
- Backfill de 205 convites em três lotes, retomada por cursor, criações concorrentes e migrações simultâneas exercitados no Emulator.
- Scripts separados para execução unitária, Rules, integração e suíte completa; `npm run test:all`: 169 aprovados, 0 falhos e 0 ignorados.

### Limitações

- O retry interno automático do SDK não foi comprovado deterministicamente.
- Não houve migração no Firebase real, commit, push ou deploy. A auditoria geral das Firestore Rules, CI, lint e demais itens de auditoria permanecem fora do escopo desta validação.

## Registro técnico — Ciclo 6 / Etapa D: processamento ocioso do Telegram

- `api/telegram-idle.js` exige `POST`, valida `TELEGRAM_IDLE_SECRET` e usa somente `TELEGRAM_EMPRESA_ID` configurado no servidor. Configuração ausente/inválida é recusada antes do Admin SDK; `DEFAULT_EMPRESA_ID` e `empresaId` do request não selecionam o tenant.
- Testes unitários cobrem autorização, configuração, isolamento do request e respostas sem detalhes internos. Testes com Firestore Emulator validam isolamento entre dois tenants sintéticos, locks sob chamadas concorrentes, finalização única e repetição após conclusão.
- O modelo continua limitado a uma configuração Telegram por implantação. Múltiplos bots/tenants exigem evolução futura de registro e roteamento server-side; não foram implementados.
- Validação local: 237 testes unitários e 17 testes de integração passaram; ESLint dos arquivos desta etapa e build Vite passaram. Build realizado em diretório temporário e exibiu o aviso existente de chunk acima de 500 kB.
- Não houve consulta Firebase real, configuração de segredo real, deploy, commit ou push. As pendências gerais de recuperação do webhook, multiempresa Telegram, ESLint completo e demais itens do roadmap permanecem abertas.

## Registro técnico — Ciclo E / Etapa E.2.2.3.3: escritores de identidade

- Placeholders agora são criados via `api/equipe-membros.js`, com tenant derivado do perfil admin ativo, reserva HMAC e auditoria na mesma transação; a conta permanece inativa para autenticação e possui status operacional separado.
- Atualização, status e remoção lógica de membros passam pelo backend. E-mail/identidade não são editáveis por esses fluxos; remoção mantém perfil e reserva para não liberar silenciosamente o e-mail.
- `api/_identity.js` reserva placeholders sem UID e mantém a proteção contra associação automática. Seeds Admin usam o helper e bloqueiam sem cobertura completa pré-existente; o script Root exige perfil ativo independente de tenant e reserva coerente antes da custom claim.
- A etapa não alterou Firestore Rules. Enquanto as Rules permitirem writes administrativos diretos em `usuarios`, clientes podem contornar o endpoint; unicidade global não está garantida até o endurecimento previsto em E.2.2.4.
- Nenhum seed, dado Firebase real, backfill, commit, push ou deploy foi executado.

## Registro técnico — Ciclo E / Etapa E.2.2.4: Rules de identidade

- As Rules locais bloqueiam criação e exclusão de `usuarios`; atualização pelo Client SDK fica limitada ao próprio nome e `atualizadoEm`, com diff allowlist e sem remoção de campos. Admin e Root não têm bypass de escrita de identidade.
- `identityEmailKeys` e `identityEmailKeyCoverage` negam leitura e escrita pelo Client SDK. A regra de leitura de perfis do próprio usuário, equipe do tenant e Root permanece coberta por testes.
- A aprovação de desbloqueio foi movida para transação autenticada em `api/equipe-membros.js`, que valida tenant e atualiza perfil, solicitação e auditoria de forma atômica e idempotente.
- Validação local: `npm test` passou com 312 testes; Rules passaram 31 testes no Firestore Emulator; integrações Firestore/Auth passaram, incluindo concorrência; Playwright passou 2 testes; ESLint focado e build isolado passaram. Build apresentou o aviso existente de chunk acima de 500 kB.
- A harness executou somente `demo-nexus-e2e` em loopback e informou sucesso interno, mas a sessão externa permaneceu aberta após desligar os emuladores e precisou ser interrompida. Não houve publicação das Rules, acesso real, migração, seed, commit, push ou deploy.

## Registro técnico — Ciclo E / Etapa E.2.2.5: inventário e backfill de identidades

- `scripts/identity-inventory-backfill.mjs` adiciona inventário paginado Auth/Firestore, dry-run padrão, backfill com `--apply --confirm-emulator-write` e retomada com `--resume=<runId>`. Executa somente com `demo-nexus-e2e` e Emulators em loopback via guard local.
- Perfis compatíveis recebem somente `emailNormalizado`; reservas usam HMAC versionado. Colisões produzem bloqueios sem dados de e-mail. Root exige perfil ativo sem tenant e custom claim `superAdmin`; divergências, tenants ausentes, contas Auth desabilitadas e perfis legados incompatíveis ficam em revisão manual. Nenhuma conta Auth ou custom claim é alterada.
- O marcador `identityEmailKeyCoverage/legacyProfiles` exige uma atestação versionada, digest reconciliado, reservas compatíveis, zero inconsistências pendentes e barreira transacional ativa. O helper de reserva rejeita marcadores legados sem essa evidência; interrupções deixam o índice bloqueado e podem ser retomadas pelo `runId`.
- Validação local: 315 testes unitários passaram; teste dedicado Auth/Firestore Emulator passou com dry-run sem gravações, Auth/Root, colisão entre tenants, bloqueio de escritor, falha sem cobertura completa e retomada; a harness completa passou internamente com 383 testes, 1 teste isolado ignorado e 2 testes Playwright, além do build e ESLint. O comando externo da harness não encerrou após os serviços pararem e foi interrompido; o build apresentou o aviso existente de chunks acima de 500 kB.
- Nenhum Firebase real, seed, migração de produção, deploy, commit ou push foi executado. O arquivo ignorado `firestore-debug.log` preexistente foi truncado pela primeira tentativa do Firebase CLI; o conteúdo anterior não estava disponível para restauração.

## Registro tecnico ? Ciclo E / Etapa E.2.2.6: coordenacao de manutencao de identidades

- O marcador `identityEmailKeyCoverage/legacyProfiles` coordena backfill e escritores administrativos por lock Firestore transacional, com proprietario, execucao e operacao validados. APIs, seeds e `set-super-admin.js` verificam a barreira; operacoes normais nao adquirem lock global.
- Locks expirados nao sao liberados automaticamente. Recuperacao exige confirmacao explicita do operador e mantem a cobertura bloqueada ate reconciliacao; efeitos parciais de Auth/custom claims nao sao revertidos automaticamente.
- Validação operacional posterior em `demo-nexus-e2e`/loopback: backfill 3/3; lock 3/3; suíte unit/Rules/Emulator 396/396; Playwright 2/2; ESLint focado e build isolado aprovados. A harness externa terminou naturalmente com código 0. As dez execuções independentes de concorrência foram evidência histórica e não foram repetidas nesta validação.
- Causa raiz do encerramento: os marcadores localizaram a espera na remoção `fs.rm` recursiva do sandbox, após o Firebase CLI encerrar. A cópia tinha uma junction e `tmp\\Intel` que retorna `EPERM`; não foi possível atribuir a espera longa a um único desses elementos. O guard agora percorre com `lstat`, não segue links e continua limpando irmãos acessíveis. A execução final encerrou com código 0; os quatro sandboxes desta sessão mantêm somente `tmp\\Intel` após `EPERM`, sem listeners/processos e sem afetar o workspace. Uma tentativa inicial repetiu 10/10 execuções de concorrência e foi interrompida antes das outras suítes; a validação final omitiu essa repetição. Nenhum Firebase real, migração real, deploy, commit ou push foi usado.

## Registro técnico — Etapa 7.4.1

- Desenvolvimento local passou a falhar fechado sem configuração Firebase completa e Emulators em loopback; APIs locais rejeitam destinos remotos e a configuração Vite barra nomes `VITE_*` que indicam segredos.
- Harness isolada em `demo-nexus-e2e`: 405 testes, ESLint direcionado, build e Playwright 2/2 aprovados; comando externo encerrou com código 0. Builds continuam mostrando o aviso conhecido de chunk acima de 500 kB.
- Homologação Firebase/Vercel permanece não configurada e não verificada. Nenhum acesso real, deploy, migração, commit ou push foi realizado.
## Registro técnico — Etapa H.1: proteção local dos destinos Firebase

- O build valida contexto Vercel e restringe Preview à branch `developer`/projeto `nexus-crm-homolog`; produção exige branch `main` e igualdade entre os IDs do cliente e Admin. Sem marcadores confiáveis, builds locais só aceitam Emulator sintético ou CI placeholder. APIs validam o destino antes de inicializar Admin; o cliente verifica o contexto não secreto incluído no build.
- Adicionado `firebase.homolog.json` para Rules e índices, sem alterar o `firebase.json` local. Comandos documentados no roadmap usam `--config`, `--project nexus-crm-homolog` e `--only` explícitos; não foram executados.
- Testes: direcionados 35/35; `npm.cmd test` 343/343; harness local 414/414, build e Playwright 2/2; ESLint direcionado aprovado. Permanecem avisos de chunk >500 kB e de opção Admin `credentials` depreciada. Nenhum acesso ou deploy remoto foi feito.
- A configuração no painel Vercel, o isolamento remoto, os índices publicados e as Rules remotas ainda dependem de validação humana/operacional. O deploy de `developer` segue bloqueado.
- O Firebase CLI validou o arquivo de configuração em cópia temporária com Emulator local e projeto demo. Uma tentativa inicial sem cache apontou para fetch do artefato, bloqueado sem download; a execução posterior usou o artefato já disponível localmente e concluiu com código 0.

## Registro técnico — Etapa H.2: bootstrap de identidade na homologação

- Adicionada ferramenta administrativa local, sem endpoint HTTP, com alvo fixo `nexus-crm-homolog`, dry-run padrão e validações de destino, credencial Admin explícita, HMAC e bloqueio de provedores Firebase Auth. O inventário inicial só permite atestar projeto vazio e mantém lock de identidade durante o provisionamento.
- O primeiro Root é criado com UID aleatório da operação, e-mail não verificado inicialmente, envio dos fluxos de senha/verificação pelo Firebase Auth, perfil ativo sem tenant e reserva global HMAC atômica. A custom claim é aplicada somente após a reconciliação e preserva claims preexistentes. Inconsistências não liberam lock nem apagam Auth.
- Testes locais executados e disponibilidade de Emulator/limitações constam no registro da Etapa H.2 em `ROADMAP_EXECUCAO_SAAS.md`. Nenhum bootstrap real, acesso Firebase real, alteração de Rules/índices, migração, credencial/HMAC real, commit, push ou deploy foi realizado.

### Evidências de validação local H.2

- Suíte local: 352 testes em 29 arquivos aprovados; ESLint direcionado aprovado; build executado em cópia temporária isolada e aprovado, com aviso existente de chunk acima de 500 kB. `git diff --check` continua apontando apenas whitespace preexistente em `src/index.css`.
- Integração Auth/Firestore Emulator preparada, não executada: artefato Auth Emulator ausente do cache e Firebase CLI não pôde informar versão por falha no configstore local. Nenhuma instalação/download foi tentado.

## Evidências adicionais H.2.1 (2026-12-13)

- A Firebase CLI local contém o Auth Emulator em `lib/emulator/auth/server.js`; o Firestore Emulator também estava disponível. A execução foi feita pela harness em sandbox, somente no projeto sintético `demo-nexus-e2e`, sem download.
- A integração de bootstrap foi ampliada para usar o fluxo compartilhado com o CLI e cobrir recuperação, concorrência de lock, OOB no Auth Emulator, reconciliação, claim e idempotência. Integração bootstrap 1/1, backfill 3/3, lock 3/3, suíte Vitest geral 423/423 (36 arquivos), build isolado aprovado, ESLint direcionado aprovado e Playwright 2/2.
- `node scripts/e2e/run.mjs --skip-concurrency` concluiu com `emulators:exec` externo código 0. As dez repetições independentes permanecem para H.3.
- As APIs de configuração de provedores Auth exigem verificação remota e não são cobertas pelo Emulator. Nenhuma configuração/conta real, HMAC real, deploy, publicação de Rules, migração, commit ou push foi realizada. Compatibilidade efetiva dessas APIs com Spark e IAM permanece pendente de confirmação em H.4.
