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

2. **Configure o cliente local (`.env.local` na raiz) para usar apenas os Emulators:**
   ```env
   VITE_FIREBASE_API_KEY="demo-nexus-e2e-public-key"
   VITE_FIREBASE_AUTH_DOMAIN="127.0.0.1"
   VITE_FIREBASE_PROJECT_ID="demo-nexus-e2e"
   VITE_FIREBASE_STORAGE_BUCKET="demo-nexus-e2e.appspot.com"
   VITE_FIREBASE_MESSAGING_SENDER_ID="0"
   VITE_FIREBASE_APP_ID="1:0:web:e2e-local-only"
   VITE_USE_FIREBASE_EMULATOR="true"
   VITE_AUTH_EMULATOR_URL="http://127.0.0.1:9099"
   VITE_FIRESTORE_EMULATOR_HOST="127.0.0.1"
   VITE_FIRESTORE_EMULATOR_PORT="8080"
   ```

   Inicie Auth e Firestore Emulator em loopback antes de `npm run dev` (projeto `demo-nexus-e2e`). O cliente aborta antes de inicializar Firebase se projeto, flag ou endpoints divergirem. Nunca coloque credenciais Admin, tokens, chaves privadas ou outros segredos em variáveis `VITE_*`: esse prefixo integra valores ao bundle público. Exercite APIs locais pela harness `npm run test:e2e`, que prepara credenciais sintéticas e ambiente isolado.

   Homologação e produção exigem variáveis configuradas separadamente no escopo correspondente do Vercel. Configure `VITE_FIREBASE_*` para o app Firebase do ambiente e as variáveis server-side `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON` (ou `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`), `NEXUS_IDENTITY_HMAC_SECRET`, `NEXUS_IDENTITY_HMAC_KEY_VERSION` e os segredos/IDs de integração necessários (`TELEGRAM_*`, `WHATSAPP_*` e provedores de IA). O backend exige correspondência entre projeto e credencial; Preview deve apontar somente para homologação e Production somente para produção. Essa configuração remota ainda precisa ser verificada no painel Vercel antes de disponibilizar uma versão.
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
