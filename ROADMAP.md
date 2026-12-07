# ROADMAP NEXUS CRM — ATUALIZADO

## 1. ROADMAP executável (P0 a P3)

### Tarefas P0 — Crítico (Segurança, isolamento multi-tenant e integridade de dados)

## [SEC-001] Bloquear auto-elevação e manipulação de tenant em usuários e convites

**Prioridade:** P0
**Fase:** Fase 1 — Segurança e fundação multi-tenant
**Status:** Em andamento — regras e serviços revisados; identificadas pendências no aceite de convites, validação de identidade e permissões administrativas.

### Problema

Evitar que o próprio utilizador altere `empresaId`, `role`/permissões ou estado ativo, ou aceite convites inválidos/expostos.

### Escopo

- [x] Rever regras/fluxos iniciais em `usuarios/{usuarioId}` e `convites/{conviteId}` (`firestore.rules` e `equipeService.js`).
- [~] Garantir tokens aleatórios, expiração obrigatória, uso único e validação durante o aceite do convite. O fluxo foi revisado em `equipeService.js` e `api/aceitar-convite.js`; ainda é necessário exigir comprovação da propriedade do e-mail e definir uma política obrigatória para o token.
- [x] Impedir que o cliente defina privilégios arbitrariamente no cadastro e atualização de perfil nos fluxos revisados (`AuthContext.jsx`, `authService.js`, `equipeService.js` e `usuarioService.js`).
- [ ] Revisar integralmente as possibilidades de alteração administrativa em documentos de usuários e convites.
- [ ] Validar o fluxo de cadastro e aceite de convite com Admin SDK.
- [ ] Criar testes negativos para tentativas de auto-elevação e associação indevida de empresas.

### Critérios de aceite

- [~] Utilizador comum não consegue alterar o próprio `empresaId`, `role` ou flags administrativas. Existem proteções e testes, mas foram identificadas permissões administrativas excessivamente amplas nas Rules.
- [ ] Convite expirado, reutilizado ou inválido é rejeitado em todos os caminhos de aceite.
- [ ] A propriedade do e-mail é comprovada antes da associação à empresa.
- [ ] Testes automatizados de permissão positiva e negativa cobrem `usuarios`, `convites`, `contatos`, `negocios` e `audit_logs`, executando no Emulator.

---

## [SEC-002] Auditar e endurecer Firestore Security Rules e endpoints com Admin SDK

**Prioridade:** P0
**Fase:** Fase 1 — Segurança e fundação multi-tenant
**Status:** Em andamento — estrutura das Rules e endpoints revisados; foram identificadas permissões excessivas em atualizações administrativas, solicitações de desbloqueio e proteção de rotas.

### Problema

Garantir isolamento estrito entre empresas (`empresaId`) tanto nas regras do Firestore quanto nos endpoints backend com Admin SDK (que ignoram as regras).

### Escopo

- [x] Rever leitura, criação, atualização e remoção em coleções principais no `firestore.rules` e revisar o reforço em `serviceContext.js`.
- [x] Validar estado original e resultante em atualizações (`resource.data` vs `request.resource.data`) nas regras revisadas.
- [x] Revisar exigência de token e identidade em rotas internas (`api/_auth.js`).
- [x] Revisar `AuthContext.jsx` e `RotaProtegida.jsx`.
- [x] Identificar liberação da área protegida quando o usuário autenticado não possui perfil válido.
- [x] Identificar atualizações administrativas sem lista restrita de campos permitidos em regras de usuários, convites e solicitações de desbloqueio.
- [ ] Implementar estados explícitos de carregamento, perfil ausente e erro de leitura.
- [ ] Bloquear acesso quando o perfil não existir ou não puder ser validado.
- [ ] Definir listas de campos permitidos por operação nas Rules.
- [ ] Revisar todas as rotas adicionais com Admin SDK.
- [ ] Validar autorização no backend independentemente das proteções do frontend.

### Critérios de aceite

- [~] Tentativas de acesso ou escrita entre `empresaId` distintos são bloqueadas nas coleções e cenários testados no Emulator. A cobertura atual ainda não representa todas as coleções e operações.
- [ ] Endpoints sensíveis rejeitam chamadas não autenticadas ou sem permissão adequada.
- [ ] Usuários sem perfil válido não conseguem acessar a área protegida.
- [ ] Atualizações administrativas permitem somente os campos necessários.
- [ ] Cobertura de testes de regras no Firebase Emulator Suite para todas as coleções críticas executando com sucesso.

---

## [SEC-003] Endurecer webhooks (WhatsApp / integrações) e segredos de ambiente

**Prioridade:** P0
**Fase:** Fase 1 — Segurança e fundação multi-tenant
**Status:** Em andamento — auditoria WhatsApp implementada e coberta por testes unitários locais; permanecem pendências do Telegram, roteamento multi-tenant e validação em serviços reais.

### Problema

Impedir webhooks forjados, duplicação por *retry*, resolução ambígua de tenant ou exposição de segredos no frontend.

### Escopo

- [x] Revisar validação da assinatura/segredo oficial nos webhooks (`validarAssinaturaMeta` / `validarSecretTokenTelegram`).
- [x] Revisar resolução de tenant e comportamento de produção sem configuração.
- [x] Revisar mecanismo de idempotência em `api/_webhookGuard.js`.
- [x] WhatsApp: validar HMAC sobre corpo bruto, processar e reservar cada mensagem individualmente e recuperar reservas após falhas.
- [x] WhatsApp: proteger criações e atualizações CRM por evento e separar o estado de entrega da resposta.
- [x] WhatsApp: cobrir lotes, duplicatas, falhas parciais, reenvio de resposta e conclusão CRM com testes unitários usando dependências simuladas.
- [ ] Validar o webhook WhatsApp contra Firestore, Graph API e uma implantação Vercel reais.
- [ ] Reconciliar entregas WhatsApp que permaneçam em `enviando` ou `indeterminada` sem reenviar automaticamente.
- [x] Identificar execução de processamento de sessões ociosas no webhook Telegram antes da validação do segredo.
- [ ] Corrigir a ordem de validação de método HTTP e autenticação no webhook Telegram.
- [ ] Separar processamento agendado de sessões do endpoint público de webhook.
- [ ] Implementar autenticação específica para o processamento agendado.
- [ ] Concluir a auditoria de idempotência e recuperação do webhook Telegram.
- [ ] Confirmar ausência de segredos privados em variáveis `VITE_*` no build/bundle.
- [ ] Completar testes de segurança e reprocessamento do webhook Telegram.

### Critérios de aceite

- [~] Requisições sem assinatura válida ou com segredo incorreto são rejeitadas nos caminhos revisados. O caminho alternativo do Telegram ainda precisa ser corrigido.
- [~] WhatsApp: eventos duplicados não repetem efeitos CRM; falhas HTTP da Graph API podem retomar apenas a resposta. Estados incertos exigem reconciliação.
- [ ] Telegram: eventos com falha podem ser recuperados sem perda ou duplicação indevida.
- [ ] Nenhuma operação administrativa pode ser disparada por requisição pública sem autenticação apropriada.
- [ ] Auditoria confirma zero segredos privados expostos no bundle do cliente.

---

### Tarefas P1 — Alto (Organização modular, testes e base comercial SaaS)

## [MOD-001] Modularizar serviços do CRM e desacoplar regras de negócio da UI

**Prioridade:** P1
**Fase:** Fase 2 — Qualidade e organização modular
**Status:** Em andamento — camada `src/services/` revisada; ainda existem páginas, componentes e fluxos de interface pendentes de análise e refatoração.

### Problema

Serviços e páginas concentram regras de negócio, consultas diretas e formatação, dificultando testes e evolução.

### Escopo

- [x] Auditar os serviços principais: `contatoService.js`, `negocioService.js`, `negocioContatoService.js`, `serviceContext.js`, `auditoriaService.js`, `empresaService.js`, `equipeService.js`, `produtoService.js` e `tarefaService.js`.
- [x] Auditar os serviços restantes: `authService.js`, `dashboardService.js`, `relatorioService.js`, `usuarioService.js`, `negocioAtividadeService.js` e `cotacaoBoiService.js`.
- [x] Revisar e documentar com JSDoc os serviços de `src/services/`.
- [x] Revisar `ModalImportarContatosCsv.jsx`, `ModalImportarContatosPdf.jsx` e `NegocioDrawer.jsx`.
- [ ] Revisar as demais páginas e componentes React (`src/pages/` e `src/components/`).
- [ ] Extrair regras de negócio ainda acopladas à UI quando houver benefício técnico comprovado.
- [ ] Revisar consultas diretas ao Firestore nas páginas.
- [ ] Validar build e fluxos críticos sem regressões.

### Critérios de aceite

- [~] Regras de negócio isoladas em funções testáveis sem dependência direta de componentes React nos módulos revisados.
- [ ] Build da aplicação e fluxos de contatos, negócios, equipe, cadastro e configurações sem regressões.
- [ ] Arquitetura modular documentada e consistente.

---

## [QA-001] Configurar Vitest, Firebase Emulator Suite e pipeline CI mínimo

**Prioridade:** P1
**Fase:** Fase 2 — Qualidade e organização modular
**Status:** Parcialmente concluído — testes unitários e testes de regras foram executados anteriormente com sucesso; no ambiente atual, o lint apresenta 17 erros e o Firebase CLI não está disponível para executar novamente a suíte de regras pelo comando do projeto.

### Problema

Ausência de rede de segurança automatizada para regras, serviços e regressões antes de escalar para 100 empresas.

### Escopo

- [x] Configurar `Vitest` para testes unitários.
- [x] Configurar testes de regras com `@firebase/rules-unit-testing`.
- [x] Criar testes para validadores, contexto, regras de domínio e isolamento entre empresas.
- [x] Executar `npm test`: 23 testes passaram em 5 arquivos de teste.
- [x] Executar `npm run build`: build de produção concluído.
- [x] Executar `npm run lint` e identificar 17 erros de `react-hooks/set-state-in-effect`.
- [ ] Revisar e corrigir individualmente os 17 erros de lint.
- [ ] Garantir execução reproduzível do Firebase Emulator Suite no ambiente atual.
- [ ] Validar a execução de todos os testes de regras pelo comando oficial do projeto.
- [ ] Confirmar pipeline CI com lint, testes unitários, testes de regras e build.
- [ ] Validar comportamento do CI em alterações de segurança.

### Critérios de aceite

- [x] Testes unitários executam localmente com resultado conhecido.
- [~] Testes de regras foram executados anteriormente com sucesso, mas a execução precisa ser reproduzida no ambiente atual.
- [ ] Comandos de validação executam localmente e no CI com resultado determinístico.
- [ ] Alterações de regras de segurança ficam bloqueadas se os testes falharem.
- [ ] Lint sem erros relevantes.

---

## [SAAS-001] Estruturar gestão de empresas, planos, assinaturas e limites no backend

**Prioridade:** P1
**Fase:** Fase 3 — Estrutura comercial SaaS
**Status:** A fazer

### Problema

Suportar ciclo de vida comercial de aproximadamente 100 empresas (avaliação, ativa, em atraso, suspensa, cancelada) e limites por plano aplicados no servidor.

### Escopo

- [ ] Definir entidades de `empresas`, `planos`, `assinaturas`, `faturas`, `pagamentos` e `uso_empresa`.
- [ ] Aplicar limites (ex.: utilizadores, integrações, volume) no backend/regras, não apenas ocultando botões na UI.
- [ ] Integrar *webhooks* de pagamento com idempotência e trilha de auditoria.

### Critérios de aceite

- [ ] Transições de estado da assinatura e suspensão/reativação funcionam de forma auditável.
- [ ] Tentativas de exceder limites fora da regra do plano são bloqueadas no servidor.

---

### Tarefas P2 — Médio (Observabilidade, backups, custos e performance)

## [OPS-001] Separar ambientes, configurar monitoramento, alertas e backups testados

**Prioridade:** P2
**Fase:** Fase 4 — Operação e estabilidade
**Status:** A fazer

### Problema

Garantir estabilidade operacional, rastreabilidade de erros/custos por empresa e recuperação de dados comprovada.

### Escopo

- [ ] Separar projetos/configurações de desenvolvimento, homologação e produção (sem dados reais não anonimizados em dev).
- [ ] Configurar logs estruturados, rastreamento de erros e alertas para falhas críticas e *webhooks*.
- [ ] Configurar backups automatizados e executar/documentar teste real de restauração (RPO/RTO).

### Critérios de aceite

- [ ] Restauração de backup testada e documentada.
- [ ] Alertas ativos para erros críticos e falhas de integração.

---

## [PERF-001] Otimizar consultas Firestore, paginação e métricas de custo por tenant

**Prioridade:** P2
**Fase:** Fase 4 e Fase 6 — Operação e expansão
**Status:** Em análise — build executado e identificados bundles acima do limite recomendado; otimizações ainda não iniciadas.

### Problema

Evitar crescimento descontrolado de leituras/gravações e latência à medida que o volume de dados e empresas aumenta.

### Escopo

- [ ] Rever listeners `onSnapshot`, filtros, índices compostos e paginação.
- [ ] Medir leituras, gravações, execuções serverless e consumo de integrações/IA por empresa ativa.
- [x] Executar build de produção e identificar bundles grandes.
- [ ] Avaliar divisão de código e carregamento sob demanda.
- [ ] Medir impacto das melhorias de performance.

### Critérios de aceite

- [ ] Consultas críticas possuem índices adequados e paginação consistente.
- [ ] Métricas de custo por empresa levantadas para orientar precificação e limites.
- [ ] Build otimizado com divisão de código adequada às rotas e funcionalidades.

---

### Tarefas P3 — Baixo (Refinamentos de experiência e documentação)

## [DOC-001] Documentar decisões arquiteturais (ADRs) e guias operacionais

**Prioridade:** P3
**Fase:** Fase 2 e Fase 6
**Status:** Em andamento — JSDoc presente nos serviços e módulos revisados; documentação de arquitetura e operação ainda pendente.

### Problema

Manter clareza técnica para evolução contínua e onboarding.

### Escopo

- [ ] Registar decisões relevantes (monólito modular, isolamento multi-tenant, estratégia de filas/webhooks, limites).
- [ ] Documentar procedimentos de *deploy*, *rollback*, resposta a incidentes e suporte.
- [x] Documentar módulos, funções e contratos JSDoc nos serviços (`src/services/`) e nos módulos revisados de autenticação, webhooks e componentes de negócios/importação.
- [x] Criar documentos operacionais de acompanhamento da auditoria (`CRONOGRAMA_AUDITORIA.md` e `HISTORICO_AUDITORIA.md`).
- [ ] Criar ADRs para decisões arquiteturais relevantes.
- [ ] Documentar procedimentos operacionais e de segurança.

### Critérios de aceite

- [ ] Documentação arquitetural e operacional atualizada no repositório refletindo a arquitetura vigente.

---

## 2. Auditoria e refatoração dos próximos serviços e fronteiras

### Concluído nesta etapa

- **Testes automatizados (`QA-001`):** execução de `npm test` com 23 testes passando em 5 arquivos de teste. Os testes de regras foram executados anteriormente com sucesso, mas a execução pelo comando do projeto precisa ser reproduzida no ambiente atual.
- **Camada de serviços (`MOD-001` / `DOC-001`):** serviços em `src/services/` revisados e documentados com JSDoc. Foram identificados pontos de atenção relacionados a contexto de tenant, permissões e validação de operações administrativas.
- **Componentes de Negócios e Importação (`MOD-001` / `DOC-001`):** `ModalImportarContatosCsv.jsx`, `ModalImportarContatosPdf.jsx` e `NegocioDrawer.jsx` revisados.
- **Regras do Firestore (`SEC-001` / `SEC-002`):** regras revisadas e testes existentes analisados. Foram identificadas atualizações administrativas sem restrição suficiente de campos e pontos de atenção nas solicitações de desbloqueio.
- **Autenticação e rotas (`SEC-001` / `SEC-002`):** `AuthContext.jsx`, `RotaProtegida.jsx`, `RotaAdmin.jsx` e fluxos relacionados revisados. Identificada liberação de acesso quando o perfil está ausente ou não pode ser carregado.
- **Fronteira de API e Webhooks (`SEC-003`):** `api/_auth.js`, `api/_webhookGuard.js`, `api/whatsapp-webhook.js` e `api/telegram-webhook.js` revisados. Identificado caminho não autenticado que dispara processamento no webhook Telegram.
- **Build e qualidade (`QA-001` / `PERF-001`):** build de produção concluído; lint apresentou 17 erros; bundle principal acima do limite recomendado pelo Vite.

### Próxima ação

- Corrigir primeiro os riscos P0 do webhook Telegram e das rotas protegidas.
- Revisar o isolamento multi-tenant em todas as coleções e operações críticas.
- Corrigir as permissões excessivas identificadas nas Firestore Security Rules.
- Definir e implementar política segura de aceite de convites.
- Criar testes de segurança para os cenários identificados.
- Reproduzir a execução dos testes de regras no ambiente atual.
- Revisar os 17 erros de lint individualmente.
- Auditar variáveis `VITE_*` e o bundle de produção.

---

## 3. Checklist de diagnóstico da Fase 0

- [x] **Repositório e branch:** estrutura e estado do Git analisados.
- [x] **Inventário de pastas e módulos:** estrutura de `src/` e `api/` mapeada e camada `src/services/` revisada.
- [x] **Ambiente local e build:** `npm test` e `npm run build` executados com sucesso.
- [~] **Lint:** execução realizada; 17 erros de `react-hooks/set-state-in-effect` identificados e ainda pendentes de análise e correção.
- [~] **Autenticação e rotas:** `api/_auth.js`, `AuthContext.jsx`, `RotaProtegida.jsx`, `RotaAdmin.jsx` e fluxos de autenticação revisados; correções pendentes.
- [~] **Resolução de tenant e permissões:** `empresaId`, perfis e serviços revisados; pendente validar e corrigir todos os caminhos de acesso.
- [~] **Coleções e Firestore Security Rules:** regras e testes revisados; pendentes ajustes de campos permitidos e ampliação da cobertura.
- [~] **Endpoints com Admin SDK:** endpoints revisados; pendente corrigir e testar os caminhos identificados.
- [~] **Integrações e webhooks:** WhatsApp validado em código e testes unitários locais; pendem verificação em serviços reais, reconciliação de entregas incertas e correções de segurança/recuperação do Telegram.
- [~] **Fluxos críticos e testes:** 23 testes unitários passaram; execução dos testes de regras precisa ser reproduzida no ambiente atual.
- [ ] **Variáveis e segredos:** auditar variáveis `VITE_*` e confirmar ausência de segredos privados no bundle.
- [ ] **Classificação e backlog inicial:** consolidar classificação (`manter`, `refatorar`, `reconstruir`, `remover`) por módulo no repositório.
