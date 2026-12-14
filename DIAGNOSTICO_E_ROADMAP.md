# Diagnóstico Técnico Unificado e Roadmap — Nexus Hub

**Data da Atualização:** 03 de Dezembro de 2026  
**Versão em Produção:** `1.5.0`  
**Documento Canônico 1 de 3:** Estado Atual, Auditoria Crítica, Correções e Roadmap (`DIAGNOSTICO_E_ROADMAP.md` + `ARCHITECTURE.md` + `CHANGELOG.md`)  
**Stack em Produção:** React 19 + Vite + Tailwind CSS + Firebase (Auth, Firestore, Admin SDK) + Vercel Serverless Functions (`/api`)

---

## Parecer Crítico de Engenharia Sênior

Ao cruzar a evolução recente até a release **`1.5.0`** com o código em produção, o panorama técnico atual do **Nexus Hub** é o seguinte:

1. **Maturação Funcional Comercial (`v1.1.0` → `v1.5.0`):**
   * O ciclo de vendas ganhou profundidade operacional: além da captação omnichannel (WhatsApp/Telegram) e do funil Kanban, o sistema agora cobre checkout (incluindo PIX), emissão de comprovante em PDF, histórico cronológico de atividades/follow-up por negócio, redistribuição automática ao remover membros da equipe, reordenação vertical no Kanban e cadastro fiscal completo (PF/PJ + ViaCEP).
2. **Estabilização de Regras de Segurança (`firestore.rules`):**
   * Foram corrigidos bloqueios críticos de permissão no onboarding inicial de empresa (`empresaId` vazio antes da vinculação), na criação de atividades em negócios e na exclusão de itens em `produtos` (separando `delete` com `resource.data` de `create/update` com `request.resource.data`).
3. **Pontos de Atenção Prioritários para a Próxima Fase (`v1.6.0`):**
   * **Webhook WhatsApp:** a identificação de contatos por telefone, e-mail e nome + empresa, a assinatura HMAC sobre o corpo bruto, a idempotência das gravações CRM e a entrega independente da resposta estão implementadas e cobertas por testes unitários locais. Ainda não foram validadas contra Firestore/Meta reais ou em implantação Vercel.
   * **Higiene de Dados Legados e outros Webhooks:** persiste a necessidade de limpar registros órfãos antigos no Firestore; as pendências de segurança/execução assinaladas para Telegram continuam em seus itens específicos.
   * **Cobertura de Testes Automatizados:** há testes unitários WhatsApp com dependências simuladas; testes de regras no Firebase Emulator e validação de integração em serviços reais continuam pendentes.

---

## Sessão 1 — O que está Implementado e Validado em Produção (`main` — v1.5.0)

| Frente / Módulo | Status | Evidência Técnica e Escopo Operante |
| :--- | :---: | :--- |
| **Infraestrutura, Deploy & Versionamento** | ✅ | Deploy contínuo na Vercel (`main` = Production, `dev` = Homologação, `feat/*` = Preview). Versionamento semântico `1.5.0` via `vite.config.js` (`__APP_VERSION__`), geração automática de `public/version.json`, hook `useVersionCheck`, limpeza de `caches`, `BannerNovaVersao`, helper `api/_auth.js` e índices em `firestore.indexes.json`. |
| **Autenticação, Equipe & Controle de Acesso** | ✅ | Login corporativo, cadastro em 2 etapas, logout automático após `30 min` de inatividade, ativação/bloqueio de membros (`ContaBloqueada.jsx`, `solicitacoesDesbloqueio`), redistribuição de negócios ao remover membro (`equipeService.js`) e suporte a `superAdmin` via Custom Claim. |
| **Segurança Base (`firestore.rules`)** | ✅ | Isolamento multi-tenant por `empresaId`, onboarding inicial protegido sem auto-escalação de `role`, regras para `atividades` em `negocios`, `solicitacoesDesbloqueio`, `chamados` e separação de `delete` (`resource.data`) em `produtos`. |
| **Dashboard & Relatórios** | ✅ | KPIs em tempo real com comparativo mensal, Meta Mensal dinâmica (`metasMensais[YYYY-MM]`), 4 gráficos Recharts, filtro de produtos/serviços mais vendidos, regra unificada de negócio ganho (`negocioStatus.js`) e exportação em **PDF** (`jspdf`) e **CSV** (`papaparse`). |
| **Contatos & Atendimento Omnichannel** | ✅ | Listagem unificada (`Todos`, `Leads`, `Clientes`), cadastro PF/PJ (`CPF`/`CNPJ`, Razão Social, Nome Fantasia), integração **ViaCEP**, vínculo de vendedor responsável, etiqueta de canal, ação **Assumir Atendimento**, webhooks `/api/whatsapp-webhook.js` e `/api/telegram-webhook.js`, deduplicação por telefone normalizado e pill **Novo Pedido** com alerta sonoro para recompra de clientes. |
| **Negócios (Kanban), Atividades & Checkout** | ✅ | Quadro Kanban com drag-and-drop horizontal e reordenação vertical no eixo Y (`useNegociosKanban.js`), coluna virtual `"⚠️ Sem Etapa"`, visualização em Lista, `NegocioDrawer` com aba de atividades/timeline e follow-up (`negocioAtividadeService.js`), fluxo de pagamento (incluindo **PIX**) e geração de **comprovante de venda em PDF** (`gerarComprovanteVendaPdf.js`). |
| **Catálogo & Minhas Tarefas** | ✅ | CRUD de `Produtos / Serviços` com filtros e tratamento detalhado de erros; `Tarefas` com escopo individual estrito (`usuarioId` + `empresaId`), Kanban/Lista, horários e lembretes. |
| **Central de Ajuda & Chamados** | ✅ | Guias por módulo (`artigosAjuda.js`), FAQ expansível em `CentralDeAjuda.jsx`, abertura de chamados (`ModalAbrirChamado.jsx`) e painel de triagem em tempo real (`ControleChamados.jsx`). |

---

## Sessão 2 — Módulos e Funcionalidades que Precisam de Correções / Ajustes

### 2.1. Separação por Horizonte de Necessidade

#### Curto Prazo (Imediato — Próximos 7 a 15 dias)
1. **Identificação Secundária no Webhook WhatsApp (`api/whatsapp-webhook.js`) — concluída:**
   * A busca atual cruza telefone normalizado, e-mail e nome + empresa para localizar e atualizar contatos existentes, inclusive quando o número remetente é diferente.
2. **Saneamento de Dados Legados no Firestore (`usuarios`, `empresas`, `contatos`):**
   * Corrigir ou remover documentos antigos sem `empresaId` em `usuarios` e registros legados de teste que não pertencem aos tenants ativos.
3. **Assinatura Criptográfica nos Endpoints Serverless (`/api`):**
   * WhatsApp: HMAC `X-Hub-Signature-256` sobre corpo bruto original implementado e testado localmente. Permanecem as verificações específicas do Telegram e a revisão das rotas internas com `api/_auth.js` conforme seus itens próprios.

#### Médio Prazo (30 a 60 dias)
1. **Persistência da Ordenação Vertical (`order` float) e UX Mobile no Kanban:**
   * Garantir persistência resiliente do campo numérico `order` (com rebalanceamento automático) nas movimentações intra-coluna e substituir os botões de seta no mobile por um bottom-sheet `"Mover para…"`.
2. **Roteamento Multi-Tenant Dinâmico nos Webhooks:**
   * Proposta futura, ainda não implementada: definir um registro server-side para `phone_number_id` / `bot_id` → `empresaId` antes de habilitar múltiplas empresas. O Telegram atual usa uma configuração de bot/tenant por implantação e não deve ser apresentado como multiempresa.
3. **Alinhamento da Máquina de Estados de IA no Telegram (`api/telegram-webhook.js`):**
   * Aplicar o mesmo fluxo de reconhecimento de cliente existente, recompra e fallback determinístico em caso de timeout (`>6s`) ou `HTTP 429`.
4. **Unificação do Sininho Global de Notificações:**
   * Integrar alertas de **Tarefas** vencendo/atrasadas ao popover/sino global já utilizado para leads de WhatsApp e Telegram.
5. **Polimento de UI e Limpeza de Warnings no Console:**
   * Ajustar truncamento com `title` completo do nome da empresa no topo da `Sidebar`, melhorar espaçamento do `BannerNovaVersao` em viewports mobile estreitos e eliminar o warning de tag de mídia com `src` vazio.

#### Longo Prazo (90+ dias)
1. **Suíte Automatizada de Testes no CI:**
   * Testes unitários (sanitização financeira, normalização de telefone/CPF/CNPJ), integração de webhooks, testes de `firestore.rules` com `@firebase/rules-unit-testing` no Emulator e E2E com Playwright.
2. **Fila Assíncrona para Webhooks:**
   * Responder `200 OK` imediato à Meta/Telegram e processar chamadas de IA em fila/worker para evitar reenvios por timeout HTTP.

---

### 2.2. Separação por Níveis de Urgência e Risco Operacional

| Urgência | Impacto Real | Ações Técnicas Prioritárias |
| :--- | :--- | :--- |
| **P0 — Crítico**<br>*(Segurança & Integridade)* | Pendências de execução/autenticação do Telegram identificadas em `ROADMAP.md` e registros órfãos antigos no banco. O WhatsApp valida HMAC do corpo bruto. | 1. Concluir correções específicas do Telegram.<br>2. Limpar/corrigir documentos sem `empresaId` em `usuarios` e registros legados.<br>3. Restringir leitura aberta em `convites` ao fluxo de validação por token/autenticação. |
| **P1 — Alto**<br>*(Qualidade de Dados & Atendimento)* | Pendências de fallback `429`/timeout e reconhecimento de cliente no Telegram; o WhatsApp já busca contatos por telefone, e-mail e nome + empresa e protege efeitos por evento. | 1. Concluir o fluxo de reconhecimento e fallback em `api/telegram-webhook.js`. |
| **P2 — Médio**<br>*(Operação & Escalabilidade)* | WhatsApp usa tenant configurado por `WHATSAPP_EMPRESA_ID` em produção (fallback `DEFAULT_EMPRESA_ID` somente fora de produção); não há roteamento dinâmico. Alertas de tarefas e UX mobile do Kanban também seguem pendentes. | 1. Avaliar roteamento dinâmico por `empresaId` nos webhooks.<br>2. Unificar alertas de Tarefas no sino global.<br>3. Sheet `"Mover para…"` no Kanban mobile. |
| **P3 — Baixo**<br>*(Acabamento Visual)* | Pequenos ajustes visuais em telas estreitas e limpeza de warning de mídia no DevTools. | 1. Tooltip/truncamento na `Sidebar`.<br>2. Responsividade do `BannerNovaVersao` no mobile.<br>3. Correção da tag de mídia com `src` vazio. |

---

## Sessão 3 — Novos Módulos e Funcionalidades Pendentes de Desenvolvimento

### 3.1. Pendências Já Mapeadas no Escopo do Produto (Backlog Funcional)
1. **Importação e Exportação em Lote de Contatos:**
   * Importação via CSV/Excel com mapeamento de colunas e atribuição automática ao vendedor selecionado; exportação filtrada de leads/clientes.
2. **Customização de Colunas e Tempo de Espera na Fila de Contatos:**
   * Seletor de colunas visíveis na tabela de `Contatos.jsx` (permitindo ocultar *Empresa* e exibir *Tempo de Espera* desde a última mensagem/interação do cliente).
3. **Autenticação em Dois Fatores (2FA) e Gestão de Sessões:**
   * Segundo fator no login (TOTP ou OTP por e-mail) e encerramento remoto de sessões ativas em `Configurações`.
4. **Gateway de Pagamentos e Assinatura Recorrente:**
   * Integração real dos métodos do cadastro (`PIX`, `Boleto`, `Cartão Tokenizado` via Stripe/Mercado Pago) com atualização automática do plano em `empresas/{empresaId}`.
5. **Painel Técnico Super Admin:**
   * Seletor de contexto (`empresaId`) para suporte multi-tenant e monitor de sessões em `whatsapp_sessoes` e `sessoes_telegram`.

### 3.2. Sugestões de Segurança, Governança e Evolução Comercial
* **Trilha de Auditoria Ativa (`audit_logs`):** Popular registros nos serviços críticos (`empresaService`, `negocioService`, `equipeService`, `produtoService`) para alterações de meta, exclusões, mudanças de `role` e exportações.
* **Rate Limiting Distribuído nas APIs (`/api`):** Limite de requisições por remetente/IP para proteger cota de IA e escritas no Firestore.
* **Conformidade LGPD:** Rotina administrativa de exportação e anonimização de dados pessoais (`PII`) de titulares.
* **Módulo de Propostas Comerciais e Aceite Digital:** Link público de proposta com aceite eletrônico que converte automaticamente o negócio em `Ganho` e gera o comprovante.
* **Automações e Cadências de Follow-up:** Gatilhos configuráveis pelo `admin` para negócios parados ou alertas periódicos de recompra.

---

## Atualização de auditoria — Ciclo 6 / Etapa 5

As referências anteriores deste documento a leitura aberta ou validação de convites “por token/autenticação” são registros do diagnóstico histórico e foram substituídas pela política atual: as Firestore Rules negam leitura e escrita direta do cliente na coleção `convites`; criação, rotação, listagem de metadados, cancelamento e aceite são mediados pelo backend autenticado. Todo aceite exige token e localiza o convite pelo SHA-256 armazenado em `tokenHash`; não há fallback para token legado em texto puro.

O índice por tenant/e-mail normalizado usa `conviteLocks`; `conviteIndexMigracoes` mantém o estado e cursor do backfill. Os testes unitários e as execuções no Firestore Emulator validaram os cenários registrados abaixo, sem implicar migração no Firebase real ou conclusão da auditoria geral das Rules.

- 50 testes unitários de `api/convites.js` e 31 de `api/aceitar-convite.js` aprovados.
- 9 testes reais de Rules e 9 testes de integração aprovados no Firestore Emulator.
- Backfill de 205 convites em três lotes e retomada por cursor validados; criações concorrentes e migrações simultâneas exercitadas no Emulator.
- `npm run test:all`: 169 aprovados, 0 falhos e 0 ignorados; scripts separados para testes unitários, Rules, integração e execução completa.

**Pendências:** o retry interno automático do SDK não foi comprovado deterministicamente; a migração no Firebase real, CI, lint e a auditoria global de isolamento multi-tenant/Firestore Rules continuam pendentes.
