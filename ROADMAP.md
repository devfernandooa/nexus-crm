# ROADMAP NEXUS CRM — ATUALIZADO

## 1. ROADMAP executável (P0 a P3)

### Tarefas P0 — Crítico (Segurança, isolamento multi-tenant e integridade de dados)

## [SEC-001] Bloquear auto-elevação e manipulação de tenant em usuários e convites
**Prioridade:** P0
**Fase:** Fase 1 — Segurança e fundação multi-tenant
**Status:** Em andamento (`firestore.rules` corrigido; `AuthContext.jsx`, `authService.js`, `equipeService.js` e `usuarioService.js` endurecidos; pendente alinhar aceite de convite no frontend/backend com Admin SDK e testes de convite)

### Problema
Evitar que o próprio utilizador altere `empresaId`, `role`/permissões ou estado ativo, ou aceite convites inválidos/expostos.

### Escopo
- [x] Rever regras/fluxos iniciais em `usuarios/{usuarioId}` e `convites/{conviteId}` (`firestore.rules` e `equipeService.js`).
- [~] Garantir tokens aleatórios, expiração obrigatória, uso único e validação durante o aceite do convite (`equipeService.js` gera token forte e expiração; `authService.js` valida token, e-mail, expiração e transação; pendente endpoint/fluxo servidor com Admin SDK para compatibilizar aceite direto com `firestore.rules`).
- [x] Impedir que o cliente defina privilégios arbitrariamente no cadastro e atualização de perfil (`AuthContext.jsx`, `authService.js`, `equipeService.js` e `usuarioService.js` bloqueando `superAdmin`, `empresaId` e `role` indevidos).

### Critérios de aceite
- [~] Utilizador comum não consegue alterar o próprio `empresaId`, `role` ou flags administrativas (validado em regra, serviços e testes de regras no Emulator).
- [~] Convite expirado, reutilizado ou inválido é rejeitado (validado na transação do serviço; pendente alinhamento de regra/endpoint de aceite e teste automatizado).
- [~] Testes automatizados de permissão positiva e negativa cobrindo `usuarios`, `convites`, `contatos`, `negocios` e `audit_logs` rodando no Emulator.

---

## [SEC-002] Auditar e endurecer Firestore Security Rules e endpoints com Admin SDK
**Prioridade:** P0
**Fase:** Fase 1 — Segurança e fundação multi-tenant
**Status:** Em andamento (`firestore.rules` corrigido e validado no Emulator em ambos os ambientes com 6 testes passando; `AuthContext.jsx`, `authService.js`, `equipeService.js`, `usuarioService.js`, `serviceContext.js` e `api/_auth.js` auditados; pendente auditar rotas adicionais com Admin SDK e páginas de cadastro/convite)

### Problema
Garantir isolamento estrito entre empresas (`empresaId`) tanto nas regras do Firestore quanto nos endpoints backend com Admin SDK (que ignoram as regras).

### Escopo
- [x] Rever leitura, criação, atualização e remoção em coleções principais no `firestore.rules` e aplicar reforço em `serviceContext.js`.
- [x] Validar estado original e resultante em atualizações (`resource.data` vs `request.resource.data`) e evitar acesso direto a campo `superAdmin` indefinido.
- [x] Exigir verificação de token e identidade em rotas internas (`api/_auth.js`); pendente auditar eventuais rotas adicionais com Admin SDK (incluindo aceite de convite).

### Critérios de aceite
- [x] Tentativas de acesso ou escrita entre `empresaId` distintos bloqueadas e testadas no Emulator.
- [~] Endpoints sensíveis rejeitam chamadas não autenticadas ou sem permissão adequada.
- [x] Cobertura de testes de regras no Firebase Emulator Suite para coleções críticas executando com sucesso.

---

## [SEC-003] Endurecer webhooks (WhatsApp / integrações) e segredos de ambiente
**Prioridade:** P0
**Fase:** Fase 1 — Segurança e fundação multi-tenant
**Status:** Em andamento (`_webhookGuard.js`, `whatsapp-webhook.js` e `telegram-webhook.js` corrigidos e documentados; pendente auditoria completa de variáveis `VITE_*` no bundle)

### Problema
Impedir webhooks forjados, duplicação por *retry*, resolução ambígua de tenant ou exposição de segredos no frontend.

### Escopo
- [x] Validar assinatura/segredo oficial em cada webhook (`validarAssinaturaMeta` / `validarSecretTokenTelegram`) e falhar em produção se segredo estiver ausente.
- [x] Resolver o tenant pela integração cadastrada/validada, sem *fallback* silencioso para tenant padrão em produção.
- [x] Implementar idempotência transacional por identificador de evento (`verificarERegistrarIdempotencia` em `webhook_eventos`).
- [ ] Confirmar ausência de segredos privados em variáveis `VITE_*` no build/bundle.

### Critérios de aceite
- [x] Requisições sem assinatura válida ou com segredo incorreto são rejeitadas.
- [x] Eventos duplicados não geram efeitos colaterais repetidos.
- [ ] Auditoria confirma zero segredos privados expostos no bundle do cliente.

---

### Tarefas P1 — Alto (Organização modular, testes e base comercial SaaS)

## [MOD-001] Modularizar serviços do CRM e desacoplar regras de negócio da UI
**Prioridade:** P1
**Fase:** Fase 2 — Qualidade e organização modular
**Status:** Em andamento (camada `src/services/` 100% auditada e documentada; componentes de Negócios/Contatos `ModalImportarContatosCsv.jsx`, `ModalImportarContatosPdf.jsx` e `NegocioDrawer.jsx` revisados, documentados e corrigidos de lint/pureza React; pendente revisar demais páginas/componentes e validar build)

### Problema
Serviços e páginas concentram regras de negócio, consultas diretas e formatação, dificultando testes e evolução.

### Escopo
- [x] Auditar e refatorar `contatoService.js`, `negocioService.js`, `negocioContatoService.js`, `serviceContext.js`, `auditoriaService.js`, `empresaService.js`, `equipeService.js`, `produtoService.js` e `tarefaService.js`.
- [x] Auditar, documentar e padronizar os serviços restantes (`authService.js`, `dashboardService.js`, `relatorioService.js`, `usuarioService.js`, `negocioAtividadeService.js`, `cotacaoBoiService.js`).
- [~] Revisar páginas e componentes React (`src/pages/` e `src/components/`) para extrair regras de negócio acopladas à UI, corrigir regras de hooks/pureza (`ModalImportarContatosCsv.jsx`, `ModalImportarContatosPdf.jsx`, `NegocioDrawer.jsx` concluídos) e validar build sem regressões.

### Critérios de aceite
- [~] Regras de negócio isoladas em funções testáveis sem dependência direta de componentes React.
- [ ] Build da aplicação e fluxos de contatos, negócios, equipe, cadastro e configurações sem regressões.

---

## [QA-001] Configurar Vitest, Firebase Emulator Suite e pipeline CI mínimo
**Prioridade:** P1
**Fase:** Fase 2 — Qualidade e organização modular
**Status:** Concluído (13 testes unitários no Vitest, 6 testes de regras em `tests/rules/firestore.rules.test.js` passando no Firestore Emulator com Java 21 nos dois ambientes, e pipeline CI configurado)

### Problema
Ausência de rede de segurança automatizada para regras, serviços e regressões antes de escalar para 100 empresas.

### Escopo
- [x] Configurar `Vitest` para testes unitários (13 testes passando em validadores, contexto e regras de domínio).
- [x] Configurar `Firebase Emulator Suite` (`@firebase/rules-unit-testing` + Java 21) e `tests/rules/firestore.rules.test.js` (6 testes passando).
- [x] Criar pipeline CI executando lint, testes unitários, testes de regras e build.

### Critérios de aceite
- [x] Comando de testes executa localmente (trabalho e casa) e no CI com resultado determinístico.
- [x] Alterações de regras de segurança ficam bloqueadas se os testes falharem.

---

## [SAAS-001] Estruturar gestão de empresas, planos, assinaturas e limites no backend
**Prioridade:** P1
**Fase:** Fase 3 — Estrutura comercial SaaS
**Status:** A fazer

### Problema
Suportar ciclo de vida comercial de ~100 empresas (avaliação, ativa, em atraso, suspensa, cancelada) e limites por plano aplicados no servidor.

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
**Status:** A fazer

### Problema
Evitar crescimento descontrolado de leituras/gravações e latência à medida que o volume de dados e empresas aumenta.

### Escopo
- [ ] Rever listeners `onSnapshot`, filtros, índices compostos e paginação.
- [ ] Medir leituras, gravações, execuções serverless e consumo de integrações/IA por empresa ativa.

### Critérios de aceite
- [ ] Consultas críticas possuem índices adequados e paginação consistente.
- [ ] Métricas de custo por empresa levantadas para orientar precificação e limites.

---

### Tarefas P3 — Baixo (Refinamentos de experiência e documentação)

## [DOC-001] Documentar decisões arquiteturais (ADRs) e guias operacionais
**Prioridade:** P3
**Fase:** Fase 2 e Fase 6
**Status:** Em andamento (JSDoc completo aplicado em todos os serviços de `src/services/`, `AuthContext.jsx`, webhooks em `api/` e componentes de negócios/importação; pendente ADRs e guias operacionais no repositório)

### Problema
Manter clareza técnica para evolução contínua e onboarding.

### Escopo
- [ ] Registar decisões relevantes (monólito modular, isolamento multi-tenant, estratégia de filas/webhooks, limites).
- [ ] Documentar procedimentos de *deploy*, *rollback*, resposta a incidentes e suporte.
- [x] Documentar módulos, funções e contratos JSDoc nos serviços (`src/services/`), contexto de autenticação (`AuthContext.jsx`), webhooks (`api/`) e componentes auditados (`ModalImportarContatosCsv.jsx`, `ModalImportarContatosPdf.jsx`, `NegocioDrawer.jsx`).

### Critérios de aceite
- [ ] Documentação arquitetural e operacional atualizada no repositório refletindo a arquitetura vigente.

---

## 2. Auditoria e refatoração dos próximos serviços e fronteiras

### Concluído nesta etapa
- **Testes automatizados e ambiente de regras (`QA-001`):** 13 testes unitários passando no Vitest, suíte `tests/rules/firestore.rules.test.js` com 6 testes passando no Firestore Emulator (com Java 21 configurado em ambos os ambientes) e pipeline CI estruturado.
- **Camada completa de serviços (`MOD-001` / `DOC-001`):** todos os serviços em `src/services/` (`auditoriaService.js`, `authService.js`, `contatoService.js`, `cotacaoBoiService.js`, `dashboardService.js`, `empresaService.js`, `equipeService.js`, `negocioAtividadeService.js`, `negocioContatoService.js`, `negocioService.js`, `produtoService.js`, `relatorioService.js`, `serviceContext.js`, `tarefaService.js` e `usuarioService.js`) auditados, documentados com JSDoc e padronizados com resolução de tenant e proteção contra alteração indevida de permissões.
- **Componentes de Negócios e Importação (`MOD-001` / `DOC-001`):** `ModalImportarContatosCsv.jsx`, `ModalImportarContatosPdf.jsx` e `NegocioDrawer.jsx` auditados, documentados com JSDoc e corrigidos para conformidade estrita com ESLint React Hooks (`set-state-in-effect`, `exhaustive-deps` e pureza de render sem `Date.now()`).
- **Regras do Firestore e Contexto de Autenticação (`SEC-001` / `SEC-002`):** `firestore.rules` corrigido e validado no Emulator; `AuthContext.jsx`, `authService.js`, `equipeService.js` e `usuarioService.js` endurecidos contra auto-elevação de privilégios.
- **Fronteira de API e Webhooks (`SEC-003`):** `api/_auth.js`, `api/_webhookGuard.js`, `api/whatsapp-webhook.js` e `api/telegram-webhook.js` revisados, documentados e protegidos com assinatura HMAC/secret token, resolução estrita de tenant e idempotência transacional.

### Próxima ação do passo 2
- Auditar as páginas e fluxos de **cadastro, login e aceite de convite** no frontend (e alinhar o aceite de convite com endpoint servidor/Admin SDK) para concluir **SEC-001** e **SEC-002**, além de validar o `npm run lint` / `npm run build` e auditoria de variáveis `VITE_*` (**SEC-003**).

---

## 3. Checklist de diagnóstico da Fase 0

- [x] **Repositório e branch:** Fluxo de branches (`dev` / `main` / branches de correção e feature) consolidado.
- [ ] **Ambiente local e build:** Validar execução em desenvolvimento, lint (`npm run lint`) e build de produção (`npm run build`) e auditar ausência de segredos em `VITE_*` (`SEC-003`).
- [x] **Inventário de pastas e módulos:** Estrutura de `src/` e `api/` mapeada e camada `src/services/` documentada.
- [~] **Autenticação e rotas:** `api/_auth.js`, `AuthContext.jsx`, `authService.js`, `equipeService.js` e `usuarioService.js` revisados; pendente alinhar fluxo de aceite de convite nas páginas UI e endpoint Admin SDK.
- [~] **Resolução de tenant e permissões:** `empresaId` e perfis auditados em toda a camada de serviços e regras; pendente validar chamadas nas páginas UI.
- [x] **Coleções e Firestore Security Rules:** `firestore.rules` corrigido e validado no Firestore Emulator para coleções críticas.
- [x] **Endpoints com Admin SDK:** `api/_auth.js`, `api/_webhookGuard.js`, `api/whatsapp-webhook.js` e `api/telegram-webhook.js` auditados e refatorados.
- [x] **Integrações e webhooks:** Assinatura HMAC/secret token, idempotência e resolução de tenant aplicadas nos webhooks.
- [x] **Fluxos críticos e testes:** Vitest (13 testes unitários) e testes de regras no Firestore Emulator (`QA-001`) configurados e validados.
- [ ] **Classificação e backlog inicial:** Consolidar classificação (`manter`, `refatorar`, `reconstruir`, `remover`) por módulo no repositório.