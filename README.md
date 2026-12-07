# Nexus Hub (Nexus CRM) — SaaS CRM Multi-Tenant

O **Nexus Hub** é um SaaS multi-tenant de CRM B2B/B2C projetado para gestão comercial ponta a ponta: captação omnichannel de leads (WhatsApp e Telegram com IA), funil Kanban com reordenação, checkout e comprovantes em PDF, catálogo de produtos/serviços, tarefas individuais, gestão de equipe, central de ajuda, controle de chamados e inteligência gerencial.

---

## Stack Tecnológica

* **Frontend:** React 19 + Vite + Tailwind CSS + React Router + Lucide React + Recharts (`react-hot-toast`, `jspdf`, `papaparse`)
* **Backend-as-a-Service:** Firebase Authentication (JWT + Custom Claims `superAdmin`) e Cloud Firestore (NoSQL multi-tenant isolado por `empresaId`)
* **Backend Serverless / Webhooks:** Vercel Serverless Functions (`/api/*.js`) em Node.js utilizando `firebase-admin` e integração com LLMs (Groq / Gemini)
* **Integrações Externas:** Meta WhatsApp Cloud API, Telegram Bot API e ViaCEP
* **Hospedagem & CI/CD:** Vercel (`main` = Produção, `dev` = Homologação/Integração, `feat/*` = Preview)

---

## Documentação Canônica do Projeto

* **`README.md`:** Visão geral, stack, configuração de ambiente, fluxo de Git e estrutura do repositório.
* **`ARCHITECTURE.md`:** Arquitetura técnica, isolamento multi-tenant, modelo de dados Firestore, fluxos críticos e regras de segurança.
* **`DIAGNOSTICO_E_ROADMAP.md`:** Auditoria técnica, dívidas mapeadas, prioridades por urgência (P0–P3) e roadmap de evolução.
* **`CHANGELOG.md`:** Histórico cronológico de versões e entregas.

---

## Estrutura de Pastas

```text
nexus-crm/
├── api/                           # Vercel Serverless Functions (Node.js + firebase-admin)
│   ├── _auth.js                   # Validação JWT Firebase Admin para rotas internas
│   ├── whatsapp-webhook.js        # Ingestão WhatsApp Cloud API + extração IA + recompra
│   └── telegram-webhook.js        # Ingestão Telegram Bot API + fluxo conversacional IA
├── public/
│   └── version.json               # Manifesto de versão gerado automaticamente no build
├── scripts/                       # Utilitários administrativos locais (secrets no .gitignore)
│   ├── seed-nexus-hub.mjs         # Carga inicial de ambiente de testes
│   └── set-super-admin.js         # Atribuição de Custom Claim superAdmin via Admin SDK
├── src/
│   ├── components/
│   │   ├── ajuda/                 # ModalAbrirChamado.jsx
│   │   ├── layouts/               # Layout.jsx, Sidebar.jsx, AuthLayout.jsx
│   │   ├── ui/                    # Botao, Modal, ConfirmModal, PageHeader, BannerNovaVersao, SelectProdutos
│   │   ├── NotificacoesLeads.jsx  # Listener em tempo real de leads + Web Audio API
│   │   ├── RotaAdmin.jsx          # Guarda de rota para perfil admin
│   │   └── RotaProtegida.jsx      # Guarda de sessão autenticada e conta ativa
│   ├── constants/                 # artigosAjuda.js, funilCores.js
│   ├── contexts/                  # AuthContext.jsx (perfil + claims + inatividade), ThemeContext.jsx
│   ├── features/
│   │   └── negocios/              # KanbanColumn, KanbanCard, ListView, NegocioDrawer, ModalConfigurarFunil, ModalContatoForm
│   ├── hooks/                     # useAuth.js, useInactivityLogout.js, useTheme.js, useVersionCheck.js
│   ├── pages/                     # Landing, Login, Cadastro, ContaBloqueada, Dashboard, Relatorios, Contatos, Negocios, Tarefas, Produtos, Equipe, Configuracoes, CentralDeAjuda, ControleChamados
│   ├── services/                  # Camada de acesso ao Firestore (contatoService, negocioService, negocioAtividadeService, produtoService, tarefaService, equipeService, dashboardService, relatorioService, etc.)
│   └── utils/                     # contatoFormatadores.js, gerarComprovanteVendaPdf.js, negocioStatus.js, sanitização numérica
├── firestore.indexes.json       # Índices compostos versionados
├── firestore.rules                # Regras de segurança multi-tenant e RBAC no Firestore
└── vite.config.js                 # Build config, injeção de __APP_VERSION__ e plugin gerarVersionJsonPlugin
```

---

## Módulos Principais

* **Dashboard & Relatórios:** KPIs em tempo real, meta mensal dinâmica por período (`metasMensais[YYYY-MM]`), comparativos, gráficos Recharts, filtro de produtos/serviços mais vendidos e exportação em **PDF** e **CSV**.
* **Contatos & Atendimento Omnichannel:** Listagem unificada (`Todos`, `Leads`, `Clientes`), cadastro completo PF/PJ (CPF/CNPJ, Razão Social, Nome Fantasia), preenchimento automático de endereço via **ViaCEP**, vínculo de vendedor responsável, etiqueta automática de canal (WhatsApp, Instagram, Telegram, Outro) e destaque visual/sonoro (**Novo Pedido**) para recompra de clientes existentes.
* **Negócios (Kanban) & Checkout:** Quadro Kanban com drag-and-drop horizontal (etapas) e reordenação vertical (eixo Y), visualização em Lista, `NegocioDrawer` com aba de atividades/timeline e follow-up, fluxo de pagamento (incluindo PIX) e emissão de **comprovante de venda em PDF**.
* **Produtos / Serviços:** Catálogo multi-tenant com filtros por tipo, resumo quantitativo e CRUD protegido por RBAC.
* **Minhas Tarefas:** Escopo estritamente individual (`usuarioId` + `empresaId`), visualização Kanban e Lista, horários de vencimento e alertas de lembrete.
* **Gestão de Equipe & Segurança:** Convites por e-mail, ativação/bloqueio de membros com fluxo de solicitação de desbloqueio (`solicitacoesDesbloqueio`), redistribuição automática de negócios ao remover membro e logout automático após 30 minutos de inatividade.
* **Central de Ajuda & Chamados:** Guias por módulo, FAQ pesquisável, abertura de chamados e painel de triagem e respostas.

---

## Configuração e Execução Local

1. **Clone o repositório e instale as dependências:**
   ```bash
   git clone <url-do-repositorio>
   cd nexus-crm
   npm install
   ```

2. **Configure as variáveis de ambiente (`.env` na raiz):**
   ```env
   # Firebase Client (Vite)
   VITE_FIREBASE_API_KEY="sua-chave"
   VITE_FIREBASE_AUTH_DOMAIN="seu-projeto.firebaseapp.com"
   VITE_FIREBASE_PROJECT_ID="seu-projeto"
   VITE_FIREBASE_STORAGE_BUCKET="seu-projeto.appspot.com"
   VITE_FIREBASE_MESSAGING_SENDER_ID="seu-id"
   VITE_FIREBASE_APP_ID="seu-app-id"

   # Firebase Admin SDK (Vercel Serverless Functions em /api)
   FIREBASE_PROJECT_ID="seu-projeto"
   FIREBASE_CLIENT_EMAIL="firebase-adminsdk-xxx@seu-projeto.iam.gserviceaccount.com"
   FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"

   # WhatsApp Cloud API
   WHATSAPP_VERIFY_TOKEN="seu-token-verificacao"
   WHATSAPP_APP_SECRET="app-secret-da-meta"
   WHATSAPP_EMPRESA_ID="id-empresa-do-webhook"
   WHATSAPP_TOKEN="seu-token-meta-graph"
   PHONE_NUMBER_ID="seu-phone-number-id"

   # Fallback de tenant usado apenas fora de produção
   DEFAULT_EMPRESA_ID="id-empresa-padrao"

   # Provedores de IA (opcionais; sem chave, o webhook usa fallback local)
   GROQ_API_KEY="sua-chave-groq"
   GEMINI_API_KEY="sua-chave-gemini"
   ```

   `WHATSAPP_APP_SECRET` é necessário para validar o HMAC das requisições POST. Em produção, configure `WHATSAPP_EMPRESA_ID`; o webhook não resolve tenant por número de telefone. `WHATSAPP_TOKEN` e `PHONE_NUMBER_ID` habilitam o envio das respostas pela Graph API. Sem essas credenciais, o CRM ainda pode concluir os efeitos, mas a entrega fica registrada como falha e pode ser tentada novamente.

3. **Execute em modo de desenvolvimento:**
   ```bash
   npm run dev
   ```

4. **Gere o build de produção (atualiza automaticamente `public/version.json`):**
   ```bash
   npm run build
   ```

---

## Fluxo de Versionamento e Deploy

* **SemVer (`X.Y.Z`):** A versão é controlada no `package.json` e propagada para `public/version.json` e `__APP_VERSION__` no build.
* **Branches:**
  * `feat/*` ou `fix/*`: desenvolvimento isolado com preview na Vercel.
  * `dev`: branch de homologação e integração.
  * `main`: branch de produção com tags anotadas (`git tag -a v1.5.0 -m "Release v1.5.0"`).
* **Regras do Firestore:** Sempre que `firestore.rules` for alterado, publique via Firebase Console ou CLI (`firebase deploy --only firestore:rules`).
