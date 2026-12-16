# ARCHITECTURE.md — Nexus Hub (Nexus CRM)

> **Documento Canônico 2 de 3:** Lei arquitetural do projeto. Descreve a estrutura estável em produção, camadas, modelo de dados multi-tenant, fluxos de mensageria, versionamento e regras de segurança.  
> **Documentos Irmãos:** `DIAGNOSTICO_E_ROADMAP.md` (estado atual, pendências e evolução) e `CHANGELOG.md` (histórico cronológico).

---

## 1. Visão Geral e Stack Tecnológica

O **Nexus Hub** é um SaaS multi-tenant de CRM B2B/B2C projetado para gestão comercial ponta a ponta (captação omnichannel de leads, funil Kanban, catálogo de produtos/serviços, tarefas individuais, suporte interno e inteligência gerencial).

* **Frontend:** React + Vite + Tailwind CSS + React Router + Lucide React + Recharts (`react-hot-toast`, `jspdf`, `papaparse`).
* **Backend-as-a-Service:** Firebase Authentication (JWT + Custom Claims) e Cloud Firestore (NoSQL multi-tenant).
* **Backend Serverless / Webhooks:** Vercel Serverless Functions (`/api/*.js`) em Node.js utilizando `firebase-admin` (privilégio administrativo isolado do cliente).
* **Hospedagem e CI/CD:** Vercel com preview automático em branches `feat/*` e produção contínua na branch `main`.

---

## 2. Arquitetura de Pastas e Separação de Responsabilidades (SoC)

```text
nexus-crm/
├── api/                           # Vercel Serverless Functions (Node.js + firebase-admin)
│   ├── _auth.js                   # Helper de validação JWT Firebase Admin para rotas internas
│   ├── convites.js                # Emissão, rotação, listagem e backfill do índice de convites
│   ├── aceitar-convite.js         # Aceite por token validado no backend
│   ├── whatsapp-webhook.js        # Ingestão WhatsApp Business Cloud API + extração IA
│   └── telegram-webhook.js        # Ingestão Telegram Bot API + fluxo conversacional IA
├── public/
│   └── version.json               # Manifesto de versão gerado automaticamente no build
├── scripts/                       # Utilitários administrativos locais (gitignored secrets)
│   ├── seed-nexus-hub.mjs         # Carga inicial de ambiente de testes
│   └── set-super-admin.js         # Atribuição de Custom Claim superAdmin via Admin SDK
├── src/
│   ├── components/
│   │   ├── ajuda/                 # ModalAbrirChamado.jsx
│   │   ├── layouts/               # Layout.jsx, Sidebar.jsx, AuthLayout.jsx
│   │   ├── ui/                    # Botao, Modal, ConfirmModal, PageHeader, BannerNovaVersao, SelectProdutos
│   │   ├── NotificacoesLeads.jsx  # Listener em tempo real de leads (WhatsApp/Telegram) + Web Audio
│   │   ├── RotaAdmin.jsx          # Guarda de rota para perfil admin
│   │   └── RotaProtegida.jsx      # Guarda de sessão autenticada
│   ├── constants/                 # Tokens e domínios estáticos (artigosAjuda.js, funilCores.js)
│   ├── contexts/                  # AuthContext.jsx (perfil + claims + inatividade), ThemeContext.jsx
│   ├── features/
│   │   └── negocios/              # Módulo Kanban (useNegociosKanban, KanbanColumn, KanbanCard, ListView, NegocioDrawer, ModalConfigurarFunil)
│   ├── hooks/                     # useAuth.js, useInactivityLogout.js, useTheme.js, useVersionCheck.js
│   ├── pages/                     # Landing, Login, Cadastro (2 etapas), Dashboard, Relatorios, Contatos, Negocios, Tarefas, Produtos, Equipe, Configuracoes, CentralDeAjuda, ControleChamados
│   ├── services/                  # Camada de acesso ao Firestore e regras de domínio (contatoService, negocioService, tarefaService, dashboardService, relatorioService, etc.)
│   └── utils/                     # Funções puras (negocioStatus.js, sanitização numérica, datas, slugs)
├── firestore.indexes.json       # Índices compostos versionados (tarefas)
├── firestore.rules                # Regras de segurança multi-tenant e RBAC no Firestore
└── vite.config.js                 # Build config, injeção de __APP_VERSION__ e plugin gerarVersionJsonPlugin
```

### Princípios Arquiteturais
1. **Isolamento Multi-Tenant Obrigatório:** Toda coleção operacional carrega `empresaId`. Nenhuma consulta de negócio pode ocorrer sem filtro explícito por `empresaId`.
2. **Services vs. UI:** Componentes React (`pages/` e `features/`) não contêm regras cruas de persistência; operações de escrita e normalização residem em `src/services/`.
3. **Resiliência contra Dados Incompletos:** Inputs numéricos/monetários passam por sanitização defensiva (`toNumeroSeguro`) para impedir propagação de `NaN` na interface e nos relatórios.

---

## 3. Modelo de Dados (Cloud Firestore)

### 3.1. Coleções Principais

| Coleção | Chave / Identificador | Campos Críticos | Regras de Domínio e Isolamento |
| :--- | :--- | :--- | :--- |
| `empresas` | `{empresaId}` (slug ou ID) | `nome`, `nomeEquipe`, `cnpj`/`cpf`, `endereco`, `metaMensal`, `metasMensais` (`{ "YYYY-MM": number }`), `etapasFunil[]` | Leitura restrita aos membros da empresa; edição e alteração de metas restritas a `role == 'admin'`. |
| `usuarios` | `{uid}` (mesmo UID do Auth) | `uid`, `nome`, `email`, `empresaId`, `role` (`'admin' \| 'vendedor' \| 'leitor'`), `cargo`, `telefone`, `ativo` | Usuário comum edita apenas dados básicos do próprio perfil (bloqueado de alterar `role` e `empresaId`); `admin` gerencia membros da mesma empresa. |
| `contatos` | `{docId}` | `empresaId`, `nome`, `email`, `telefone`, `cargo`, `empresa`, `endereco`, `tipo` (`'lead' \| 'cliente'`), `status` (`'Novo' \| 'Em Atendimento' \| 'Cliente'`), `vendedorResponsavelId`, `vendedorResponsavelNome`, `observacoes`, `origem` | Compartilhado dentro da `empresaId`. Vendedor assume atendimento (`Em Atendimento`); promoção automática para `Cliente` ao ganhar negócio. |
| `negocios` | `{docId}` | `empresaId`, `titulo`, `contatoId`, `status`/`etapaId`, `valor`, `pedidos[]` (`produto`, `quantidade`, `valorUnitario`, `subtotal`, `origem`), `responsavelId`, `vendedorId`, `vendedorNome`, `tipoNegocio` | Leitura por toda a empresa; criação/edição/exclusão pelo `admin` ou pelo `vendedor` dono (`responsavelId`/`vendedorId`). |
| `tarefas` | `{docId}` | `empresaId`, `usuarioId`, `titulo`, `descricao`/`observacoes`, `dataVencimento`, `horaVencimento`, `antecedenciaLembrete`, `concluida`, `negocioId` | **Escopo estritamente individual:** leitura, criação, edição e exclusão permitidas apenas para `usuarioId == request.auth.uid` dentro da `empresaId`. |
| `produtos` | `{docId}` | `empresaId`, `nome`, `tipoItem` (`'produto' \| 'servico'`), `categoria`, `preco`, `estoque`, `unidade`, `ativo` | CRUD restrito a `admin` e `vendedor` da mesma `empresaId`. |
| `solicitacoes_compra` | `{docId}` | `empresaId`, `contatoId`, `origem`, `itens[]`, `status`, `dataCriacao` | Alertas de intenção de compra/recompra originados pelos bots de mensageria. |
| `convites` | `{conviteId}` | `empresaId`, `email` (normalizado), `role`, `status`, `tokenHash`, `tokenVersion`, `expiraEm`, `criadoPor` | Token original não é persistido. Emissão, rotação, listagem e cancelamento passam pelo backend autenticado; o cliente não lê nem grava diretamente a coleção. |
| `conviteLocks` | chave determinística de `empresaId` + e-mail normalizado | `conviteId`, `empresaId`, `email` | Índice de unicidade por tenant/e-mail; lock preservado e validado contra o estado do convite referenciado em transação. |
| `conviteIndexMigracoes` | `{empresaId}` | `status`, `cursor`, progresso e conflitos | Estado de backfill por tenant; novas emissões são bloqueadas até validação integral sem conflitos. |
| `whatsapp_sessoes` / `sessoes_telegram` | `{chatId / phone}` | Estado conversacional temporário do bot de IA | Acesso exclusivo via `firebase-admin` (webhooks) e `superAdmin`. |
| `audit_logs` | `{docId}` | `empresaId`, `usuarioId`, `acao`, `detalhes`, `timestamp` | Trilha de auditoria append-only (`create` autenticado na empresa, `read` restrito a `superAdmin`). |

---

## 4. Fluxos Críticos do Sistema

### 4.1. Resiliência do Funil Kanban (Prevenção de Negócios Órfãos)
Como o funil permite configuração dinâmica de etapas (`empresas/{empresaId}.etapasFunil`), um negócio pode ficar com `status`/`etapaId` inexistente caso uma etapa seja removida ou alterada no banco:
1. **Trava no Modal (`ModalConfigurarFunil.jsx`):** Impede exclusão ou renomeação de etapas que possuam negócios ativos (`buscarContagemNegociosPorEtapa`).
2. **Coluna Virtual (`useNegociosKanban.js`):** Negócios cujo status não corresponde a nenhuma etapa ativa são agrupados automaticamente na coluna virtual `"⚠️ Sem Etapa"` (`isVirtual: true`) ao final do board.
3. **Fluxo de Resgate:** Cards válidos não podem ser arrastados para `"⚠️ Sem Etapa"`, mas cards órfãos podem ser movidos de volta para qualquer etapa válida.

### 4.2. Pipeline Omnichannel (WhatsApp & Telegram → CRM → Notificação)
1. **Recepção (`api/whatsapp-webhook.js` e `api/telegram-webhook.js`):** Endpoints serverless recebem eventos `POST` das plataformas, extraem entidades (`nome`, `telefone`, `interesse`, `empresa`, `email`) via LLM (Groq / Gemini com fallback local) e gravam diretamente via `firebase-admin`.
2. **Persistência Padronizada:** Cria/atualiza documentos em `contatos` (com `status: 'Novo'` e `observacoes` detalhando o interesse), registra oportunidades/solicitações quando aplicável e mantém estado de conversa nas coleções de sessão.
3. **Alerta Instantâneo na UI (`NotificacoesLeads.jsx`):** Listener `onSnapshot` filtrado por `empresaId` ignora o snapshot inicial (`primeiraCargaRef`) e, a cada novo lead (`added`), dispara sinal sonoro via Web Audio API, exibe `toast` interativo e incrementa o badge do sino no cabeçalho.

#### WhatsApp: segurança e processamento

- O handler lê `req.rawBody` quando fornecido ou consome o fluxo bruto da requisição antes de interpretar JSON. `_webhookGuard.js` valida `x-hub-signature-256` com HMAC-SHA256 sobre esses bytes e comparação de tempo constante; objeto `req.body` reserializado não é aceito como substituto.
- A assinatura é validada antes da resolução do tenant e do parsing do payload. Segredo ausente, corpo bruto indisponível, assinatura inválida ou JSON que não possa ser interpretado são rejeitados com `401`; corpo acima do limite de leitura de 6 MiB resulta em `413`. O `GET` de verificação da Meta continua usando `WHATSAPP_VERIFY_TOKEN`.
- O payload é percorrido por `entry`, `changes` e `messages`. Mensagens textuais são processadas sequencialmente e isoladas por evento; mensagens duplicadas não repetem efeitos do CRM e não impedem a continuação do lote. Falhas por mensagem são acumuladas e o handler continua o lote; se houver falha recuperável, responde `503` para que a entrega possa ser repetida.
- O ID de evento usa `message.id` da Meta; quando ausente, usa hash determinístico de `entry.id`, telefone, timestamp, tipo e texto. A reserva fica em `webhook_eventos`, com lease de 60 segundos e token. Uma reserva expirada pode ser retomada. A sessão também usa lock transacional de 60 segundos em `whatsapp_sessoes`, impedindo processamento simultâneo do mesmo tenant e telefone.

#### WhatsApp: efeitos no CRM e respostas

- Criações de contatos novos, negócios e solicitações de recompra usam ID determinístico derivado da coleção, tenant e evento e são protegidas por transação create-if-absent. Contatos existentes continuam sendo localizados por telefone e, quando necessário, por e-mail ou nome+empresa e são atualizados. Pedidos anexados a um negócio existente guardam `eventoId` para não anexar o mesmo item duas vezes.
- Depois de persistir CRM e sessão, `efeitosCRMConcluidos` é gravado junto com a intenção de resposta. A reserva do evento e a entrega da resposta têm estados separados. Uma repetição de evento com CRM concluído não reexecuta CRM; ela retoma apenas uma resposta pendente ou falha conhecida.
- `respostaWhatsApp.status` pode ser `pendente` (aguarda envio), `enviando` (tentativa reservada), `falhou` (falha HTTP explícita, elegível a nova tentativa), `enviada` (Graph API confirmou e o estado foi salvo), `indeterminada` (resultado ou persistência incertos; não reenviar automaticamente) ou `nao_necessaria` (sem resposta para enviar). Falha HTTP da Graph API retorna `503`; uma nova entrega do webhook tenta novamente sem reexecutar CRM.
- Se a conexão falhar com resultado ambíguo, ou a Meta confirmar o envio mas o Firestore falhar ao salvar `enviada`, o estado permanece `indeterminada` ou `enviando`. Esses casos exigem reconciliação para evitar resposta duplicada; não há worker automático de reconciliação.

#### Telegram: sessões ociosas e limite de tenant

- `api/telegram-idle.js` é o endpoint `POST` separado para o agendador. Ele valida `TELEGRAM_IDLE_SECRET` e exige `TELEGRAM_EMPRESA_ID` configurado no servidor antes de inicializar o Admin SDK; não aceita `empresaId` do request nem usa `DEFAULT_EMPRESA_ID` como fallback.
- `processarSessoesOciosas` consulta apenas sessões com o `empresaId` configurado. Locks transacionais por empresa/chat e gravação determinística de negócio/solicitação protegem chamadas concorrentes e repetições.
- **Limite atual:** existe uma configuração de bot e tenant por implantação. Não há registro nem roteamento dinâmico de múltiplos bots para empresas distintas; esse comportamento não deve ser descrito como suporte Telegram multiempresa.

**Limitações operacionais do WhatsApp:** O tenant continua selecionado por `WHATSAPP_EMPRESA_ID` em produção e pelo fallback `DEFAULT_EMPRESA_ID` fora de produção; não há roteamento dinâmico de vários números para tenants. Firestore e Graph API são dependências do processamento e da resposta. Os testes unitários locais usam Firestore e chamadas HTTP simulados; o fluxo não foi validado contra serviços reais ou uma implantação Vercel ativa.

### 4.3. Versionamento Semântico (`X.Y.Z`) e Atualização Sem Perda de Sessão
1. **Build Time (`vite.config.js`):** O plugin `gerarVersionJsonPlugin` lê `version` do `package.json`, injeta `__APP_VERSION__` no bundle e grava `public/version.json` (`version`, `data`, `obrigatoria`, `destaques`).
2. **Runtime (`useVersionCheck.js` + `BannerNovaVersao.jsx`):** Consulta `/version.json?t=<timestamp>` com `cache: 'no-store'` na inicialização, ao retornar o foco para a aba (`visibilitychange`) e a cada 5 minutos. Havendo divergência com `__APP_VERSION__`, exibe aviso ao usuário (`admin` e `vendedor`) para concluir formulários em andamento e clicar em **Atualizar agora** (limpa `caches` do navegador e recarrega mantendo o token do Firebase Auth).

---

### 4.4. Convites — emissão, índice e aceite

1. **Emissão e rotação (`api/convites.js`):** o backend autentica o Firebase ID Token com verificação de revogação, carrega o perfil pelo UID e resolve tenant e papel no servidor. A emissão verifica `conviteIndexMigracoes/{empresaId}` e consulta `conviteLocks/{chave}` dentro da transação. Convite, lock e `audit_logs` são gravados atomicamente. Rotação valida tenant, status, validade e `tokenVersion` na transação.
2. **Segredo do convite:** o token é gerado no backend, retornado somente na resposta autorizada de criação/rotação e persistido somente como SHA-256 em `tokenHash`; `tokenVersion` permite controlar versões durante rotação. Respostas de listagem contêm metadados sem token nem hash.
3. **Backfill (`migrateIndex`):** rotina administrativa autenticada processa documentos legados em páginas limitadas, com cursor e progresso retomáveis. Duplicidades ativas são registradas como conflitos; o tenant permanece bloqueado para novas emissões até a validação terminar. A validação de backfill foi feita no Firestore Emulator; não representa migração executada no Firebase real.
4. **Aceite (`api/aceitar-convite.js`):** todo aceite exige token não vazio. O backend calcula SHA-256 e procura pelo `tokenHash`, sem busca por e-mail e sem fallback para tokens legados em texto puro. E-mail é comparado após `trim().toLowerCase()`; status, expiração, tenant, papel e uso único são verificados e consumidos na mesma transação. As Firestore Rules negam leitura e escrita direta do cliente na coleção `convites`.

**Validação registrada:** 50 testes unitários de `api/convites.js`, 31 de `api/aceitar-convite.js`, 9 testes de Rules e 9 testes de integração no Firestore Emulator aprovados; a execução `npm run test:all` aprovou 169 testes (0 falhos, 0 ignorados). O backfill de 205 convites foi exercitado em três lotes, com retomada por cursor, criações concorrentes e migrações simultâneas. O retry automático interno do SDK não foi comprovado deterministicamente.

---

### 4.5 Reserva global de identidade Auth

- `api/aceitar-convite.js` e `api/provisionar-empresa.js` usam `reserveIdentityInTransaction` de `api/_identity.js` na transação Firestore que já controla cada operação. O helper lê o marcador de cobertura, a chave HMAC e o perfil antes de gravar; reserva `identityEmailKeys/{chaveOpaca}` e cria o perfil `usuarios/{uid}` na mesma transação.
- `api/equipe-membros.js` centraliza criação e manutenção de membros pelo backend. A criação de placeholder valida o token e o perfil admin ativo, deriva o tenant do perfil do autor, rejeita e-mails já associados a contas Auth e reserva a identidade global e a auditoria na mesma transação.
- A aprovação de solicitações de desbloqueio também passa por `api/equipe-membros.js`; o endpoint valida o tenant no servidor e atualiza o perfil, a solicitação e a auditoria em uma única transação, com repetição idempotente.
- Placeholder usa `tipoIdentidade: 'placeholder'`, não possui `uid`, permanece `ativo: false` para autenticação e usa `statusEquipe` (`ativo`, `inativo`, `removido`) para o estado operacional. A remoção pela interface é lógica e mantém o documento/reserva para evitar reutilização silenciosa do e-mail.
- `src/services/equipeService.js` encaminha criação, atualização, status e remoção ao endpoint. `email` e campos de identidade são imutáveis nesses fluxos; `src/services/usuarioService.js` bloqueia edição de e-mail/identidade e exclusão direta pelo serviço.
- Os seeds Admin exigem chave HMAC e marcador de cobertura já existente, completo e com zero perfis legados; limpam os registros HMAC junto dos perfis e criam novos perfis via helper. `scripts/set-super-admin.js` só atribui a custom claim após validar Auth ativo, perfil Root ativo sem tenant e reserva global Root coerente. Esses scripts não foram executados nesta etapa.
- O perfil Auth recém-criado contém `uid`, `tipoIdentidade: 'auth'`, `emailNormalizado`, tenant, papel e atividade explícitos. A normalização considera apenas espaços externos e caixa; não aplica regras específicas de alias de provedores.
- A ausência de configuração HMAC ou do marcador completo resulta em resposta fail-closed (`503`). Colisão, placeholder ou perfil preexistente sem reserva indexada resulta em conflito e exige revisão; não existe associação automática de perfil legado.
- Repetições de provisionamento já concluído e aceite de convite já consumido pelo mesmo UID mantêm o retorno idempotente sem criar novas reservas ou auditorias.
- A harness E2E gera um segredo sintético por execução e cria um marcador de cobertura somente no Firestore Emulator `demo-nexus-e2e`. Isso valida o fluxo local; não comprova configuração de produção nem autoriza backfill real.
- **Regras locais da Etapa E.2.2.4:** o Client SDK não pode criar ou excluir perfis; só permite ao próprio usuário ativo alterar `nome` e `atualizadoEm`, mantendo os demais campos existentes. Admin e Root gerenciam perfis por endpoints; as coleções `identityEmailKeys` e `identityEmailKeyCoverage` são inacessíveis pelo cliente. Root não tem exceção para mutações de identidade.
- **Limite operacional:** as regras foram alteradas e validadas somente no repositório e no Firestore Emulator. Não foram publicadas. Até uma publicação autorizada, não se deve presumir que o Firebase remoto esteja protegido por estas restrições. Nenhum backfill, marcador de cobertura real, segredo ou alteração real foi executado.
- **Gate operacional:** antes de habilitar o fluxo em produção, deve haver chave HMAC versionada e marcador de cobertura sustentado por backfill auditado; a etapa de Rules deve restringir mutações diretas de identidade e manter apenas os campos/permissões necessários. Nenhuma migração, backfill, configuração de segredo ou alteração real foi feita aqui.
- **Inventário/backfill local de identidades (Etapa E.2.2.5):** `scripts/identity-inventory-backfill.mjs` executa inventário paginado de perfis, contas Auth e reservas em modo somente leitura por padrão; `--apply --confirm-emulator-write` inicia a barreira `in_progress`, bloqueia reservas pelo helper, normaliza apenas `emailNormalizado` em perfis compatíveis e cria reservas HMAC ou bloqueios de colisão. `--resume=<runId>` retoma a execução interrompida desde o início de forma idempotente. A ferramenta usa o guard local, projeto `demo-nexus-e2e`, Auth/Firestore Emulator e a configuração HMAC sintética; não altera custom claims nem contas Auth. O marcador só é `complete` após reconciliar digest e reservas e quando não há inconsistências manuais; colisões ficam bloqueadas, sem associação automática. Marcadores legados sem atestação verificável deixam de autorizar novas reservas. A execução em ambiente real não foi autorizada nem realizada.

## 5. Arquitetura de Segurança (Defesa em Profundidade)

1. **Camada 1 — Firestore Security Rules (`firestore.rules`):**
   * Exige `request.auth != null` em todas as coleções operacionais.
   * Valida pertencimento ao tenant via `getUserDoc().empresaId`.
   * Impede auto-escalação de privilégio bloqueando alteração de `role` e `empresaId` em `usuarios/{userId}` (`!request.resource.data.diff(resource.data).affectedKeys().hasAny(['role', 'empresaId'])`) para usuários não-admin.
   * Isola `tarefas` por `usuarioId == request.auth.uid` em `create`, `read`, `update` e `delete`.
   * Separa explicitamente regras de `create`/`update` (`request.resource.data`) de `delete` (`resource.data`) para evitar erros de avaliação nula em exclusões.
2. **Camada 2 — Identidade e Sessão:**
   * Suporte a `superAdmin` exclusivamente via Custom Claim criptografado no JWT (`request.auth.token.superAdmin == true`).
   * Logout automático após `30 minutos` de inatividade (`useInactivityLogout.js`).
3. **Camada 3 — Isolamento de Privilégios no Backend:**
   * Credenciais de serviço (`FIREBASE_SERVICE_ACCOUNT_JSON` / chaves privadas) existem apenas nas variáveis de ambiente da Vercel para uso exclusivo do `firebase-admin` em `/api/*`, nunca expostas em variáveis `VITE_*`.

## Coordenacao operacional do indice global de identidade

O documento `identityEmailKeyCoverage/legacyProfiles` tambem guarda o lock compartilhado entre backfill de identidades e escritores administrativos. Aquisicao e liberacao ocorrem em transacao Firestore e exigem cobertura previamente comprovada, proprietario, `runId` e operacao validos. Escritores comuns verificam cobertura e lock nas proprias transacoes; nao adquirem lock global, preservando concorrencia entre operacoes normais.

Locks abandonados permanecem bloqueantes mesmo apos `leaseExpiresAt`. A recuperacao requer confirmacao explicita de que a execucao anterior cessou; a cobertura permanece `blocked` ate nova reconciliacao. Efeitos externos do Auth e custom claims nao sao desfeitos automaticamente. A validacao foi feita com dados sinteticos nos Firebase Emulators locais; nao comprova estado ou configuracao Firebase remota.

## Finalidade empresarial antes do primeiro vínculo

**Decisão H.6.1.5.4.3, 15/12/2026.** Aprovada a alternativa B. O servidor controla
`identityOnboarding/{uid}` no Firestore para que a autorização de ingresso possa
ser consumida na mesma transação do vínculo. Não há nova custom claim. Nesta
subetapa inclui o contrato puro em `api/_onboarding.js`, a consulta autenticada
em `api/onboarding-status.js` e o consumo transacional em
`api/provisionar-empresa.js`. Nenhuma coleção foi criada ou regra publicada.
O arquivo com prefixo `_` é auxiliar e não expõe uma rota.

### Contrato v1

O documento só admite os campos da combinação abaixo. Campos inaplicáveis
devem estar ausentes. IDs usam de 1 a 128 caracteres ASCII alfanuméricos ou
`_.:-`, exceto `.`, `..` e nomes reservados `__*__`. O emissor deve gerar
`grantId` opaco, aleatório e único, com no mínimo 16 caracteres.

| Campo | Regra |
|---|---|
| `schemaVersion`, `uid`, `grantId` | Versão 1, UID do caminho e identificador da concessão corrente |
| `purpose` | `company_owner` ou `invite_only` |
| `source`, `grantedBy` | `admin` com `onboarding_admin`, identificação lógica da operação administrativa confiável. O par `commercial` e `commercial_service` é reservado a proprietários, sem autorização ativa nesta versão |
| `grantedAt`, `expiresAt` | Obrigatórios, Date ou Timestamp do servidor, precisão de milissegundos. Início inclusivo, vencimento exclusivo. A política de duração cabe ao emissor |
| `hmacKeyVersion`, `identityKeyId` | Versão inteira positiva igual à configuração confiável vigente e referência derivada por `deriveIdentityKey`. Homologação usa v2. Sem e-mail em claro, segredo ou token |
| `empresaId`, `conviteId` | Ambos obrigatórios para convidado desde a concessão. Proprietário só recebe `empresaId` no consumo e nunca recebe `conviteId` |
| `status` | `granted` pode passar uma única vez para `consumed` com `consumedAt`, `revoked` com `revokedAt`, ou `expired` a partir de `expiresAt`. Estados terminais não reativam |

### Fronteiras de confiança

- `assertOnboardingRecord` valida estrutura, inclusive histórica. Não autoriza.
  `assertNewOnboardingGrant` exige ausência comprovada (`null`) e emissor
  administrativo. O nome do emissor no documento não autentica o operador.
  A futura ferramenta deve verificar o principal autorizado, auditar o operador
  e fornecer em `context.invitation` os IDs de empresa e convite verificados
  para a concessão de convidados. Administradores de tenant
  não podem classificar identidades externas. Um convite recebido não redefine
  a finalidade global de seu destinatário.
- O chamador deve montar o contexto exclusivamente com Auth validado, relógio e
  configuração do servidor e leituras transacionais protegidas. Conferir UID do
  caminho, concessão esperada, identidade ativa, ausência de ROOT (claim e perfil),
  perfil e provisionamento. Recusar dados ausentes ou divergentes. Nunca usar
  parâmetros, armazenamento local ou campos enviados pelo cliente como autoridade.
  O SDK cliente não deve ter acesso direto à coleção, inclusive para ROOT.
- `consumeOnboardingGrant` exige e-mail verificado e compara a derivação HMAC
  do e-mail do Auth, preservando aliases. O endpoint fixa a operação e fornece
  a empresa gerada ou o convite verificado, inclusive estado, destinatário,
  tenant, papel e validade. A concessão vencida é inválida mesmo em `granted`.
  `closeOnboardingGrant` permite encerramento administrativo mesmo com conta
  desabilitada. As funções devolvem o novo estado sem gravá-lo.
- Antes de consumir, resolver replay legítimo pelo contrato existente, sem
  novas escritas, inclusive para vínculos legados. Ler a finalidade na mesma
  transação das verificações de perfil, cobertura e locks. Preservar as leituras
  anteriores às escritas, a reserva definitiva, o índice de convites e a auditoria.
  Uma referência HMAC na finalidade não constitui reserva. Reconciliar concessões
  pendentes antes de rotacionar a chave. Não aceitar versões antigas automaticamente.
- Auth e Firestore não compartilham transação. Uma conta sem concessão permanece
  bloqueada para provisionamento até reconciliação autorizada. Não inferir finalidade
  de conta legada, ausência de perfil, rota ou e-mail verificado. Não apagar contas
  em falha parcial.

### Próximas subetapas planejadas

1. H.6.1.5.4.5 — aceite, revogação, compatibilidade com vínculos existentes e concorrência (implementado localmente).
2. H.6.1.5.4.6 — retomada autenticada sem inscrição ou dependência de dados locais (implementado localmente).
3. H.6.1.5.4.7 — ferramenta administrativa separada do bootstrap ROOT, com dry-run e auditoria (implementado localmente).
4. H.6.1.5.4.8 — Emulators, Rules, regressão e navegação Playwright pelos botões reais.
5. H.6.1.5.4.9 e .10 — publicação controlada e validação supervisionada, com autorizações próprias.

O lançamento comercial depende de um emissor confiável de intenções de uso único,
com validade, origem validada e vínculo ao UID e ao e-mail confirmado. A criação
isolada no Auth não concede autorização. Impedir reclassificação pública de
convidados. Planejar a reconciliação de cadastros pendentes antes de ativar a
exigência em ambientes existentes. Não publicar uma integração parcial que
bloqueie usuários legítimos sem caminho autorizado de concessão.

## Bootstrap administrativo da homologação

O bootstrap inicial de `nexus-crm-homolog` é uma ferramenta local, fora das APIs públicas, descrita em [docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md](docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md). O destino é fixo, `--dry-run` é padrão e toda escrita exige confirmação explícita do projeto e operação. O Admin SDK só inicializa depois da validação da credencial exclusiva do projeto.

A cobertura inicial exige inventário vazio e verificável de Auth e Firestore. Um lock na cobertura impede os escritores de identidade do Nexus; o primeiro Root recebe UID de operação e sua reserva HMAC e perfil são criados em transação. `superAdmin` só é aplicado após perfil/reserva e inventário coerentes. O lock Firestore não bloqueia Admin SDK externo; credenciais/IAM precisam ser exclusivos e provedores públicos devem ser congelados durante inventário e finalização. Nenhuma execução remota foi realizada.
### H.6.1.5.4.4 implementation note

The authenticated `api/onboarding-status.js` endpoint is consultive only and
returns no internal grant, HMAC, or third-party data. New company provisioning
requires a valid `company_owner` grant and consumes it in the same Firestore
transaction as the profile, company, HMAC reservation, provisioning record,
invite index, and audit record. Legacy consistent replays remain supported;
inconsistent or consumed-without-provisioning grants require review.

The directed Emulator scenarios cover rollback, idempotency, same-UID and
cross-route concurrency. Invite acceptance integration remains in H.6.1.5.4.5.

### H.6.1.5.4.5 implementation note

Novos aceites de convite exigem uma concessão `invite_only` válida, vinculada ao
UID, e-mail HMAC, empresa e convite. A concessão é consumida na mesma transação
que reserva a identidade, cria o perfil, atualiza o convite e grava a auditoria.
`company_owner`, concessões ausentes ou terminais são recusados; concessões
consumidas sem aceite correspondente exigem revisão. Replays do mesmo UID e
vínculos legados consistentes preservam o comportamento idempotente sem exigir
nova concessão ativa. Não há emissor administrativo/comercial nesta subetapa.

### H.6.1.5.4.6 implementation note

The authenticated resume path uses `GET /api/onboarding-status` with the
current Firebase ID token and `Cache-Control: no-store`. Responses are scoped
to the current UID, cancelled when the identity changes, and never interpreted
as authorization by the client. `owner_ready` renders the authenticated
business form; invite, blocked, pending, provisioned, and review states remain
non-authorizing states.

`retomarCadastroEmpresarial` is structurally separate from public signup and
cannot call `createUserWithEmailAndPassword`. It keeps a recoverable
UID-scoped idempotency key and payload, tolerates unavailable local storage in
memory for the current session, reconciles `already_provisioned` before POST,
and reuses the same payload after an uncertain response. No remote draft,
claim, Rules, or Auth configuration is introduced.

H.6.1.5.4.8 local validation used only the synthetic Admin credential with
`demo-nexus-e2e` and loopback Auth/Firestore Emulators. The explicit
`identityOnboarding` deny Rules passed for all tested Client SDK identities;
the administrative integration and Alice resume scenario passed, including
zero `accounts:signUp` calls. The full Vitest/Rules/integration suite, ten
concurrency cycles, ESLint and build also passed. After deterministic fixture
cleanup and isolation, two consecutive integral Playwright rounds passed
4/4. No remote identity, grant, or provisionment was created.

### H.6.1.5.4.7 implementation note

The administrative tool is isolated in `scripts/homolog-onboarding.mjs`; it is
not a Vercel function. It defaults to dry-run, fixes the future remote target
to `nexus-crm-homolog`, requires an explicitly identified loopback Emulator for
synthetic tests, rejects implicit credentials and production markers, and
never creates Auth accounts, profiles, companies, or definitive HMAC reserves.
Owner and invite grants validate Auth, coverage, locks, HMAC v2, and invite
bindings. Grant/revoke plus audit are transactional, idempotent where safe,
and terminal grants cannot be reactivated. The proposed operational validity
is 24 hours (maximum 72 hours and never beyond an invite's expiry).
