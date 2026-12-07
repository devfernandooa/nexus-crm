# HISTÓRICO DE AUDITORIA E CORREÇÕES — NEXUS CRM

> **Objetivo:** manter o registro cronológico das revisões, problemas identificados, decisões técnicas, correções implementadas e validações realizadas no Nexus CRM.
>
> **Regra:** os registros anteriores não devem ser apagados ou substituídos. Novas atividades devem ser acrescentadas ao final deste documento.

---

## 1. IDENTIFICAÇÃO DO PROJETO

- **Projeto:** Nexus CRM
- **Repositório:** https://github.com/devfernandooa/nexus-crm
- **Stack:** React, Vite, Tailwind CSS, Firebase Authentication, Cloud Firestore, Firebase Admin SDK e Vercel.
- **Objetivo:** fortalecer segurança, estabilidade, integridade e confiabilidade antes da expansão comercial.

---

## 2. LEGENDA

| Status | Significado |
|---|---|
| Revisão concluída | Código investigado e diagnóstico registrado |
| Correção pendente | Problema identificado, ainda sem alteração |
| Correção implementada | Alteração realizada |
| Aguardando validação | Alteração realizada, testes pendentes |
| Validado | Testes executados com resultado esperado |
| Bloqueado | Existe impedimento técnico ou operacional |

---

## 3. REGISTRO INICIAL DA AUDITORIA

### 3.1 — Diagnóstico de ambiente e estrutura

**Status:** Revisão concluída

**Verificações realizadas:**

- Identificação da branch principal.
- Verificação de sincronização com `origin/main`.
- Verificação de alterações locais.
- Análise de scripts do `package.json`.
- Identificação de dependências.
- Verificação de build.
- Verificação de testes.
- Verificação de lint.

**Resultados:**

- Build de produção executado com sucesso.
- 5 arquivos de teste executados.
- 23 testes aprovados.
- 17 erros de ESLint relacionados a `react-hooks/set-state-in-effect`.
- Testes de regras não executados pelo script `test:rules` devido à ausência do Firebase CLI.
- Bundle principal acima do limite recomendado pelo Vite.

**Observação:** as alterações locais existentes em `ROADMAP.md` e `src/pages/Auditoria.jsx` devem ser preservadas.

---

### 3.2 — Firestore Security Rules

**Status:** Revisão inicial concluída

**Pontos positivos:**

- Existência de verificações de autenticação.
- Verificação de empresa vinculada ao usuário.
- Proteção de dados entre empresas em diversas coleções.
- Bloqueio de alterações sensíveis pelo próprio usuário.
- Testes existentes para cenários de isolamento.

**Problemas identificados:**

1. Administradores podem alterar campos excessivos em documentos de usuários.
2. Administradores podem alterar campos excessivos em convites.
3. Solicitações de desbloqueio não validam adequadamente o vínculo da empresa com o usuário solicitante.
4. Atualizações de solicitações permitem mudanças além das transições necessárias.

**Prioridade:** P1.

**Correção:** pendente.

---

### 3.3 — Autenticação e proteção de rotas

**Arquivos revisados:**

- `src/contexts/AuthContext.jsx`
- `src/components/RotaProtegida.jsx`
- `src/components/RotaAdmin.jsx`
- `src/App.jsx`
- `api/_auth.js`

**Problemas identificados:**

1. Usuário autenticado sem perfil correspondente no Firestore pode acessar a área protegida.
2. Falhas na leitura do perfil são tratadas de maneira semelhante à ausência do documento.
3. Proteção administrativa verifica principalmente o papel `admin`, sem tratamento explícito de todos os estados de autorização.
4. Existe inconsistência entre `superAdmin` e `isSuperAdmin` nos contratos de contexto.

**Prioridade:** P0 para perfil inválido e P1 para padronização do contrato administrativo.

**Correção:** pendente.

---

### 3.4 — Webhook Telegram

**Arquivos revisados:**

- `api/telegram-webhook.js`
- `api/_webhookGuard.js`

**Problema identificado:**

O endpoint permite que requisições GET, sem validação do secret do Telegram, executem o processamento de sessões ociosas.

Esse processamento pode modificar dados no Firestore, finalizar sessões e enviar mensagens.

**Impacto:** execução não autenticada de operações com efeitos reais.

**Prioridade:** P0.

**Correção:** pendente.

**Próxima ação:** separar o processamento de sessões do webhook público e implementar autenticação específica para a execução agendada.

---

### 3.5 — Webhook WhatsApp

**Arquivo revisado:**

- `api/whatsapp-webhook.js`

**Pontos positivos:**

- A validação HMAC-SHA256 da Meta usa os bytes brutos originais e ocorre antes do parsing; corpo ou assinatura inválidos são rejeitados.
- Cada mensagem é processada individualmente, com reserva idempotente recuperável, lock por sessão e continuação do lote após falha isolada.
- Criações de contato, negócio e solicitação de recompra usam IDs determinísticos por evento; pedidos em negócios existentes guardam o evento para deduplicação.
- O marcador `efeitosCRMConcluidos` separa gravações do CRM da entrega da resposta; uma nova tentativa não reexecuta o CRM.
- A entrega da resposta mantém estado independente, grava falha HTTP para nova tentativa e evita reenviar automaticamente quando o resultado é incerto.

**Pontos de atenção:**

- O roteamento continua limitado a `WHATSAPP_EMPRESA_ID` em produção (e `DEFAULT_EMPRESA_ID` fora de produção); não há resolução dinâmica por número/integração.
- Estados de resposta `enviando` e `indeterminada` exigem reconciliação para prevenir envio duplicado; não há reconciliação automática implementada.
- Os testes unitários isolam Firestore e Graph API com mocks. Não foi feita validação de integração em Firestore/Meta reais nem verificação em uma implantação Vercel ativa.

**Prioridade:** concluída no código e nos testes unitários locais; validação em serviços reais permanece pendente.

**Correção:** implementada em `api/whatsapp-webhook.js` e coberta pelos testes WhatsApp em `tests/unit/whatsapp*.test.js`.

---

### 3.6 — Aceite de convites

**Arquivos revisados:**

- `api/aceitar-convite.js`
- `src/services/authService.js`

**Problemas identificados:**

1. O endpoint não exige `email_verified`.
2. O token do convite pode ser omitido.
3. O fluxo permite localizar convites pendentes pelo e-mail autenticado.

A combinação desses comportamentos permite risco de aceite indevido de convite quando alguém cria uma conta usando um endereço de e-mail que ainda não comprovou controlar.

**Prioridade:** P1.

**Correção:** pendente.

---

### 3.7 — Gerenciamento de equipe

**Arquivos revisados:**

- `src/services/equipeService.js`
- `src/pages/Equipe.jsx`

**Problemas identificados:**

1. Algumas operações aceitam ator nulo.
2. Algumas validações de empresa dependem da presença do ator.
3. A comparação de identidade usada para impedir autodesativação ou autorremoção pode falhar porque o perfil utiliza `id`, enquanto a interface compara `uid`.
4. A redistribuição de negócios depende de validações que também precisam existir no serviço.

**Prioridade:** P1.

**Correção:** pendente.

---

### 3.8 — Solicitações de desbloqueio

**Arquivo revisado:**

- `src/services/equipeService.js`

**Problemas identificados:**

1. Aprovação utiliza dados que podem vir de um snapshot antigo da interface.
2. Atualização do usuário e da solicitação não ocorre em uma única transação.
3. A auditoria ocorre depois das alterações.
4. A validação do vínculo entre empresa e solicitante precisa ser fortalecida.

**Prioridade:** P1.

**Correção:** pendente.

---

### 3.9 — Serviço de usuários

**Arquivo revisado:**

- `src/services/usuarioService.js`

**Pontos positivos:**

- Bloqueio explícito de campos sensíveis na atualização de perfil.

**Pontos de atenção:**

1. A atualização utiliza uma lista de campos bloqueados em vez de uma lista explícita de campos permitidos.
2. A exclusão do perfil depende das Firestore Security Rules para autorização.
3. A busca retorna `null` tanto para documento inexistente quanto para erro.

**Prioridade:** melhoria de segurança e confiabilidade.

**Correção:** pendente.

---

### 3.10 — Serviço de empresas

**Arquivo revisado:**

- `src/services/empresaService.js`

**Pontos positivos:**

- Exclusão exige contexto de tenant.
- Serviço verifica o atributo `superAdmin` antes da exclusão.

**Problemas identificados:**

1. Exclusão remove somente o documento principal da empresa.
2. Dados vinculados podem permanecer no Firestore.
3. Auditoria ocorre depois da exclusão.
4. Algumas operações de atualização aceitam ator nulo.

**Prioridade:** P1.

**Correção:** pendente.

---

### 3.11 — Configuração Vercel

**Arquivo revisado:**

- `vercel.json`

**Resultado:**

Configuração simples, com deploy automático na branch `main`, rewrites para a aplicação e duração específica para o webhook WhatsApp.

**Ponto de atenção:**

Verificar o mecanismo de execução agendada ou acionamento do processamento de sessões Telegram.

**Prioridade:** investigação complementar.

---

## 4. REGISTRO DE CORREÇÕES

> Esta seção deve receber novos registros conforme as correções forem implementadas.

### Modelo de registro

#### [DATA] — [NOME DO MÓDULO]

**Prioridade:** P0 / P1 / P2 / P3

**Problema original:**

Descrever o problema encontrado.

**Arquivos modificados:**

- `caminho/do/arquivo`

**Alteração realizada:**

Descrever a solução implementada.

**Testes executados:**

- Teste 1
- Teste 2

**Resultado:**

Descrever o resultado real dos testes.

**Pendências:**

Informar eventuais limitações.

**Status final:**

Pendente / Aguardando validação / Validado.

---

## 5. DECISÕES TÉCNICAS

As decisões abaixo devem ser registradas sempre que influenciarem a arquitetura ou a segurança do projeto.

### 5.1 — Não realizar reescrita geral

O projeto deve evoluir progressivamente, preservando sua arquitetura atual sempre que possível.

### 5.2 — Não introduzir complexidade antecipada

Novas tecnologias, serviços ou bancos devem ser adotados somente quando houver necessidade técnica comprovada.

### 5.3 — Segurança antes de dados reais

Não liberar o uso de dados reais de clientes antes da validação do isolamento entre empresas, autenticação e autorização.

### 5.4 — Alterações controladas

Cada correção deve ser pequena, revisada e testada.

### 5.5 — Preservação do trabalho existente

Nenhuma alteração local do desenvolvedor deve ser descartada sem autorização explícita.

---

## 6. LIMITAÇÕES DA AUDITORIA INICIAL

A auditoria inicial foi baseada principalmente na inspeção do código e nos resultados de comandos e testes fornecidos pelo desenvolvedor.

Não foram realizados nesta etapa:

- Testes de penetração em produção.
- Testes com clientes reais.
- Verificação direta de todos os dados do Firestore de produção.
- Validação de todos os endpoints implantados.
- Testes completos de integração com WhatsApp e Telegram em produção.
- Auditoria independente de infraestrutura e credenciais.

Os achados devem ser interpretados dentro desse escopo.

---

## 7. PRÓXIMOS REGISTROS

Próxima atividade planejada:

**Módulo:** Webhook Telegram  
**Prioridade:** P0  
**Revisão:** Concluída  
**Correção:** Pendente  
**Validação:** Pendente

---

**Regra permanente:** todo novo diagnóstico, correção, teste ou decisão técnica relevante deve ser registrado neste arquivo com data e evidências.
