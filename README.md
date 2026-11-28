# Nexus Hub — SaaS CRM Multi-Tenant

Sistema de CRM multi-tenant para gestão comercial, captação de leads (WhatsApp e Telegram), funil Kanban, tarefas, relatórios, central de ajuda e controle de chamados.

## Stack Principal
* **Frontend:** React, Vite, Tailwind CSS, React Router, Recharts, Lucide React
* **Banco e Autenticação:** Firebase Authentication e Cloud Firestore (regras multi-tenant por `empresaId` e RBAC)
* **Backend Serverless (`/api`):** Funções serverless em Node.js com `firebase-admin` (webhooks e helpers internos)

## Módulos Principais
* **Dashboard e Relatórios:** KPIs em tempo real, meta mensal dinâmica, comparativos, gráficos e exportação em PDF/CSV.
* **Contatos e Mensageria:** gestão de leads e clientes, fluxo de atendimento e notificações em tempo real.
* **Negócios e Tarefas:** funil Kanban e visualização em lista, catálogo de produtos/serviços e tarefas individuais com prazos e lembretes.
* **Central de Ajuda e Chamados:** guias por módulo, FAQ, abertura de chamados e painel de triagem e respostas.

## Como Rodar

1. Clone o repositório.
2. Instale as dependências:
   ```bash
   npm install
**Modelo do `.env`:**

```env
VITE_FIREBASE_API_KEY="sua-chave"
VITE_FIREBASE_AUTH_DOMAIN="seu-projeto.firebaseapp.com"
VITE_FIREBASE_PROJECT_ID="seu-projeto"
VITE_FIREBASE_STORAGE_BUCKET="seu-projeto.appspot.com"
VITE_FIREBASE_MESSAGING_SENDER_ID="seu-id"
VITE_FIREBASE_APP_ID="seu-app-id"

# Necessário para rotas/funções em /api com firebase-admin
FIREBASE_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'
```
npm run dev

npm run build