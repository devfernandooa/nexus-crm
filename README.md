# Nexus Hub (Nexus CRM) — SaaS CRM Multi-Tenant

O **Nexus Hub** é um SaaS multi-tenant de CRM B2B/B2C projetado para gestão comercial ponta a ponta: captação omnichannel de leads (WhatsApp e Telegram com IA), funil Kanban com reordenação, checkout e comprovantes em PDF, catálogo de produtos/serviços, tarefas individuais, gestão de equipe, central de ajuda, controle de chamados e inteligência gerencial.

---

## Stack Tecnológica

* **Frontend:** React 19 + Vite + Tailwind CSS + React Router + Lucide React + Recharts (`react-hot-toast`, `jspdf`, `papaparse`)
* **Backend-as-a-Service:** Firebase Authentication (JWT + Custom Claims `superAdmin`) e Cloud Firestore (NoSQL multi-tenant isolado por `empresaId`)
* **Backend Serverless / Webhooks:** Vercel Serverless Functions (`/api/*.js`) em Node.js utilizando `firebase-admin` e integração com LLMs (Groq / Gemini)
* **Integrações Externas:** Meta WhatsApp Cloud API, Telegram Bot API e ViaCEP
* **Hospedagem & CI/CD** — Vercel com `main` para produção e `developer` para Preview de homologação.

---

## Documentação Canônica do Projeto

* **`README.md`:** Visão geral, stack, configuração de ambiente, fluxo de Git e estrutura do repositório.
* **`ARCHITECTURE.md`:** Arquitetura técnica, isolamento multi-tenant, modelo de dados Firestore, fluxos críticos e regras de segurança.
* **`DIAGNOSTICO_E_ROADMAP.md`:** Auditoria técnica, dívidas mapeadas, prioridades por urgência (P0–P3) e roadmap de evolução.
* **`CHANGELOG.md`:** Histórico cronológico de versões e entregas.
* [Homologação administrativa do onboarding](docs/HOMOLOG_ONBOARDING.md#homologacao-administrativa-final)
* [Instalação do Codex e das skills no Windows](README-INSTALACAO.md)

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

1. **Restaure o ambiente Windows e instale as dependências.**

   Instale Git for Windows e Node.js 24 (mesma major da CI). Neste ambiente foram identificados Node `24.20.0` e npm `11.19.0`. Clone a branch `developer` e mantenha `package-lock.json` como referência de dependências. No PowerShell, use os executáveis `.cmd` do npm.

   ```powershell
   git clone --branch developer https://github.com/devfernandooa/nexus-crm.git
   cd nexus-crm
   npm.cmd ci
   ```

   Instale JDK 21 com `java.exe` no `PATH` e as CLIs Firebase e Vercel. As versões identificadas nesta estação foram Firebase CLI `15.38.1` e Vercel CLI `65.3.1`. Para reproduzir a harness no Windows, instale as CLIs no npm global do usuário (`%APPDATA%\npm\node_modules`) e o Chromium do Playwright (`npx.cmd playwright install chromium`). A harness espera o Firestore Emulator `cloud-firestore-emulator-v1.22.0.jar` em `%USERPROFILE%\.cache\firebase\emulators`. Prepare o cache com `firebase.cmd setup:emulators:firestore`. Veja o [guia E2E](tests/e2e/README.md).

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

   Recrie `firebase.json` local a partir de `firebase.homolog.json` e acrescente `emulators.auth` e `emulators.firestore` com `host` igual a `127.0.0.1` e portas `9099` e `8080`, respectivamente. Preserve as referências a `firestore.rules` e `firestore.indexes.json`. Inicie com `firebase.cmd emulators:start --project demo-nexus-e2e --only auth,firestore` antes de `npm.cmd run dev`.

   Para exercitar também as APIs, a harness `npm.cmd run test:e2e` inicia os Emulators e o Vercel Dev em uma cópia isolada com credenciais sintéticas. Deixe livres as portas `9099`, `8080`, `4178`, `4400` e `4500` antes da harness. A configuração local e os caches são recriados na nova máquina. Preserve `.env*`, `.vercel/`, credenciais e logs fora do Git. Variáveis `VITE_*` entram no bundle público e devem conter apenas configuração pública do cliente.

   Para acesso autorizado à homologação, confirme as permissões nas contas da equipe no GitHub, no Firebase `nexus-crm-homolog` e no projeto Vercel. Confirme no Vercel o vínculo do repositório, Node 24 como referência de reprodução, escopo Preview para `developer`, proteção de acesso, domínio e commit do deployment. Use no Preview somente os seis `VITE_FIREBASE_*` do app de homologação e, no servidor, `FIREBASE_PROJECT_ID` correspondente e `FIREBASE_SERVICE_ACCOUNT_JSON` ou o par `FIREBASE_CLIENT_EMAIL` e `FIREBASE_PRIVATE_KEY`. Para as ferramentas administrativas autorizadas, `NEXUS_HOMOLOG_ADMIN_CREDENTIAL_FILE` aponta para um arquivo absoluto fora do repositório.

   Preserve exatamente o segredo já emitido em `NEXUS_IDENTITY_HMAC_SECRET` (base64url canônico) com `NEXUS_IDENTITY_HMAC_KEY_VERSION=2`. Recupere o valor pelo cofre autorizado e entregue-o somente ao ambiente de homologação. Uma chave diferente altera os identificadores derivados e rompe a correspondência com as reservas existentes. Se a chave vigente estiver indisponível, mantenha suspensas as operações administrativas em homologação e continue o desenvolvimento com credenciais sintéticas.

   Se o escopo exigir integrações, recupere pelo cofre os valores de homologação dos nomes utilizados pelo código. WhatsApp usa `WHATSAPP_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `PHONE_NUMBER_ID` e `WHATSAPP_EMPRESA_ID`. Telegram usa `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_IDLE_SECRET` e `TELEGRAM_EMPRESA_ID`. Os provedores usam `GROQ_API_KEY` e `GEMINI_API_KEY` conforme a integração. Mantenha os escopos de homologação e produção separados.
3. **Execute em modo de desenvolvimento.**
   ```powershell
   npm.cmd run dev
   ```

4. **Gere o build local com a configuração sintética.** O build atualiza `public/version.json`.
   ```powershell
   npm.cmd run build
   ```

---

## Fluxo de Versionamento e Deploy

* **SemVer (`X.Y.Z`):** A versão é controlada no `package.json` e propagada para `public/version.json` e `__APP_VERSION__` no build.
* **Branches** — `developer` é a branch de Preview aceita pelo build e `main` é a branch de produção. `vercel.json` habilita deploy Git para ambas e define `* = false` para as demais. O push para `developer` exige autorização prévia que inclua o possível Preview automático. Preserve `main` e produção. [Configuração Git da Vercel](https://vercel.com/docs/project-configuration/git-configuration)
* **Regras e índices do Firestore** — publicação exige autorização específica e confirmação do projeto de destino.
