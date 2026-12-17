# Nexus CRM — Roadmap Executável de Evolução SaaS

**Documento de referência:** `DOCUMENTO_NEXUS_CRM.md`  
**Meta:** ~100 empresas nos primeiros 12 meses  
**Estratégia:** Evolução incremental (monólito modular), diagnóstico antes de refatoração, evidência e testes em cada entrega.

---

<a id="homologacao-empresarial"></a>

## Homologação empresarial e sequência aprovada — 14/12/2026

**Referência histórica.** O plano abaixo descreve o cenário de 14/12. Consulte o [resultado administrativo e as pendências atuais](#pendencias-pos-homologacao-administrativa) antes de qualquer operação. Em `8e68cf5`, o provisionamento passou a criar o índice de convites das novas empresas na mesma transação. O fluxo autenticado atual usa a sessão existente, a verificação de e-mail e a concessão correspondente de onboarding.

**H.5 encerrada.** Beta `0.9.0-beta.1`, branch `developer`, commit `673cf8c`, CI aprovada (390/390), Preview protegido e ROOT validado manualmente nos sete critérios pelo responsável. O ROOT permanece global. A homologação empresarial independe do painel definitivo.

**H.6.1 diagnosticada.** A H.6.1.1 registra a proposta técnica. Nenhum cadastro, migração, ajuste remoto ou alteração funcional foi executado. O cenário de referência da [H.4.3.3 e H.4.4](docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md) deve ser reconfirmado antes de qualquer escrita.

| Etapa | Entrega e critério |
| --- | --- |
| H.6.1.1 | Diagnóstico de contenção B01 e índice de convites B02, concluído em planejamento |
| H.6.1.2 proposta | Implementar B02 para empresas novas e testar localmente o fluxo com contas Auth existentes, sob autorização |
| H.6.1.3 proposta | Após revisão e publicação autorizada em Preview, validar a configuração em leitura e preparar as identidades em operação separadamente autorizada |
| H.6.2 | Testes funcionais de Alfa e Beta, inclusive convite, aceite e login |
| H.6.3 | Isolamento entre tenants, papéis, tarefas individuais e negativas de acesso |
| H.6.4 | Consolidar evidências, corrigir regressões e revalidar |
| I | Painel administrativo ROOT |
| J | Melhorias funcionais e layout interno |
| K | Reformulação da página inicial |
| L | Integração WhatsApp |
| M | Homologação final e lançamento comercial |

**Pendência antes da abertura comercial.** Remediar em ciclo próprio as dependências identificadas na H.6.1. A auditoria anterior registrou 10 pacotes (2 críticos, 5 altos, 3 moderados), 16 avisos nas cadeias de cross-spawn, websocket-driver, grpc-js, DOMPurify e minimatch. Revisar compatibilidade, lockfile, CI e exposição residual. Auditoria não repetida nesta etapa.

### B01 — restringir as quatro contas sem abrir o cadastro

Recomendação para Spark: conservar `disabledUserSignup=true`, `disabledUserDeletion=true`, `enableImprovedEmailPrivacy=true` e e-mail/senha ativo. Um operador autorizado cria exclusivamente as contas Auth aprovadas pelo Console ou Admin SDK, em dois pares, sem claims, sem pré-verificar e-mails e sem criar perfis no Firestore. Conferir a lista privada exata e normalizada antes de cada criação. A restrição técnica bloqueia todos os clientes. A seleção dos quatro endereços depende do operador ou de uma rotina administrativa fechada, não de uma lista nativa por e-mail. Não registrar endereços, credenciais ou links de ação no repositório.

O [Firebase permite criação administrativa com o cadastro do cliente bloqueado](https://firebase.google.com/docs/auth/users). A [configuração de permissões](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config) é global. A [verificação de e-mail](https://firebase.google.com/docs/auth/limits) tem cota no Spark. O [Identity Platform admite Spark](https://firebase.google.com/docs/auth), mas o mecanismo documentado de [bloqueio antes da criação](https://firebase.google.com/docs/auth/extend-with-blocking-functions) exige Identity Platform e [implantar Cloud Functions exige Blaze](https://firebase.google.com/docs/functions/get-started). Não contratar nem ativar serviços.

Em `src/services/authService.js`, ambos os fluxos reutilizam `auth.currentUser` do mesmo e-mail. Sem sessão, tentam criar conta e falham com o bloqueio ativo. A conta pré-criada testa login, verificação, provisionamento e aceite reais, mas não exercita o autocadastro público. A senha ainda é exigida pelo formulário de cadastro e não é redefinida pelo reaproveitamento da sessão. Usar apenas o navegador privado do titular. Validar essa sequência no Emulator antes de usar o Preview.

Alternativa com risco, não recomendada para uma restrição estrita: duas janelas globais, a primeira para dois administradores e a segunda somente após os convites, para dois colaboradores. Exige aceite explícito do risco e autorização distinta. Definir operador, observador e hora-limite antes de cada janela. Alterar apenas o bloqueio de criação. Fechar ao atingir duas contas esperadas, o prazo ou qualquer anomalia, o que ocorrer primeiro. Confirmar por releitura os três controles, comparar os UIDs com a linha de base e só então prosseguir. Vercel SSO, domínio autorizado, filtro de interface ou de provisionamento não bloqueiam a API pública do Auth. Fechar não remove contas nem revoga sessões. Contas existentes podem verificar e-mail e concluir os endpoints sem nova criação. Não reabrir para corrigir uma falha de retomada.

### B02 — índice lógico de convites por empresa

`api/convites.js` exige `conviteIndexMigracoes/{empresaId}` concluído e sem conflitos antes de criar convites. Na linha de base deste diagnóstico, o provisionamento ainda não gravava esse controle. É independente dos índices compostos Firestore e da cobertura HMAC v2.

**A — operação existente para legado ou contingência.** Somente com autorização de migração, por administrador empresarial ativo, em cliente autenticado da mesma origem usando o service e o token da sessão em memória. A interface atual não expõe a ação. Preparar um acionador revisado antes do uso, sem copiar tokens nem aceitar tenant como entrada. Enviar `POST /api/convites` com `{"action":"migrateIndex"}`. O servidor valida a sessão, exclui ROOT, relê o perfil e a empresa na transação. Para empresa comprovadamente vazia exigir `concluido=true`, status `concluido`, zero processados, zero conflitos e cursor nulo. HTTP 200 isolado não comprova conclusão.

Cada chamada processa até 100 documentos por ID, agrupando pendentes vigentes por empresa e e-mail normalizado. A página, os locks elegíveis e o cursor avançam na mesma transação. Em legado, repetir somente com progresso em `migrando`, inclusive a leitura final vazia em múltiplos de 100. Parar em conflitos, falha ou cursor estagnado. Há detecção de duplicidades no lote e por lock ativo em outros lotes. Um estado de conflitos reinicia a varredura na próxima chamada. Um estado concluído é reutilizado sem revalidação. A operação não audita todos os locks órfãos, ignora expiração inválida e não oferece uma fotografia única entre páginas. Suspender escritores administrativos concorrentes e reconciliar antes de retomar. Não confundir locks de unicidade de convite com o lock administrativo de identidade.

**B — recomendada para novos clientes.** Em `api/provisionar-empresa.js`, somente no caminho de criação com ID gerado pelo servidor, após resolver replay e antes de qualquer escrita, inclusive `reserveIdentityInTransaction`, ler controle, convites e locks do novo tenant por `empresaId` com limite de um por coleção. Exigir ausência de histórico e controle, ID inédito, empresa criada com `tx.create` e escritores restritos aos fluxos que exigem empresa existente. Divergência aborta tudo. Se essas garantias não puderem ser demonstradas, não certificar o índice. Criar o controle com `tx.create` na mesma transação da empresa, identidade, perfil, provisionamento e auditoria. Usar o contrato de página vazia de `migrateIndex` com empresa, status concluído, cursor nulo, processados e conflitos zerados, exemplos vazios, UID iniciador e timestamps de servidor. Nunca sobrescrever controles ou reparar legado em replay. Nenhuma edição manual no Firestore.

**Testes antes da publicação.** Ampliar os testes unitários e de Emulator de provisionamento e convites. Cobrir empresa vazia, ausência de controle no legado, vestígios de convite ou lock, controle preexistente, rollback integral, repetição e concorrência com mesma chave, conflito de chave, primeiro convite imediato, duplicidade e separação Alfa/Beta. Preservar cobertura de paginação, retomada, conflitos e concorrência de `migrateIndex`. Testar negação a ROOT, inativo, não administrador e tenant forjado. Exercitar login pré-criado sem perfil, retomada, e-mail verificado e não verificado, convite de outra identidade, expiração, logout e troca de sessão. Rodar lint, build e suíte integrada isolada em `demo-nexus-e2e`. O Emulator não comprova as permissões reais do projeto remoto.

### Sequência operacional proposta em 14/12

1. Confirmar Preview protegido de `developer`, projeto `nexus-crm-homolog`, versão, controles Auth, cotas, caixas controladas distintas, verificação de e-mail, HMAC v2, cobertura completa e ausência de manutenção. Conferir inventário inicial de um ROOT verificado, um perfil, uma reserva e zero empresas. Não prosseguir com divergência.
2. Criar somente as identidades Auth dos administradores Alfa e Beta. Entregar acesso por canal privado. Em perfis de navegador separados, autenticar cada titular em `/login`. A ausência inicial de perfil é esperada. Abrir `/cadastro` diretamente na mesma sessão, usar o mesmo e-mail, nome fictício e empresa correspondente. Confirmar e-mail pela caixa controlada, voltar à aba e concluir. Preservar origem, armazenamento local e chave de idempotência. Conferir por empresa proprietário, perfil admin ativo, provisionamento concluído e reserva v2.
3. Verificar o controle B antes do primeiro convite de cada empresa. Se ausente, parar e decidir sobre A separadamente. Cada administrador gera um convite `vendedor` para seu colaborador. Compartilhar o link privadamente. Validade de sete dias. Nova rotação invalida o link anterior.
4. Criar apenas as duas identidades Auth convidadas. Autenticar cada uma em navegador separado e abrir seu link original na mesma sessão. Informar nome quando solicitado. Para conta preexistente ainda não verificada, usar o botão de reenvio da verificação se não houver mensagem. Abrir o e-mail, voltar ao convite e continuar o aceite. Conferir o login e as permissões sem usar ROOT.
5. Reconciliar após cada par e no encerramento. Esperar 5 contas verificadas, 5 perfis ativos e 5 reservas HMAC v2 consistentes por UID e e-mail normalizado, 2 empresas, 2 administradores, 2 vendedores, 2 provisionamentos concluídos, 2 controles válidos, 2 convites aceitos e nenhum pendente. ROOT único, sem empresa. Conferir cobertura e ausência de lock administrativo. Não inferir o total atual de reservas pelo contador histórico de cobertura.
6. Diante de identidade inesperada, divergência de tenant, reserva, cobertura ou lock administrativo, interromper imediatamente. Se aberto, fechar o cadastro e comprovar o fechamento. Preservar evidências sanitizadas. Retomar pendências apenas com a mesma identidade e chave ou convite válido após reconciliação. Não apagar, recriar, forçar verificação, liberar locks ou corrigir dados sem autorização própria.

---

## Painel de Acompanhamento por Fase

| Fase | Período Sugerido | Progresso | Status |
| :--- | :--- | :---: | :--- |
| **Fase 0** — Preparação e diagnóstico | Semanas 1–2 | `0 / 2` | Em andamento |
| **Fase 1** — Segurança e fundação multi-tenant | Meses 1–2 | `0 / 6` | A fazer |
| **Fase 2** — Qualidade e organização modular | Meses 2–3 | `0 / 4` | A fazer |
| **Fase 3** — Estrutura comercial SaaS | Meses 3–4 | `0 / 4` | A fazer |
| **Fase 4** — Operação e estabilidade | Meses 4–6 | `0 / 4` | A fazer |
| **Fase 5** — Piloto comercial (5–10 empresas) | Meses 6–9 | `0 / 3` | A fazer |
| **Fase 6** — Expansão até 100 empresas | Meses 9–12 | `0 / 3` | A fazer |

> **Regra de conclusão (Definition of Done):** só marcar uma tarefa como `[x] Concluída` após critérios de aceite atendidos, testes executados, build aprovado e commit/PR registrado.

---

## Fase 0 — Preparação e Diagnóstico

- [ ] **`[DIAG-001]` Mapear arquitetura atual, rotas e autenticação/tenant** (`P0`)
  - **Objetivo:** mapear rotas (`React Router`), providers de autenticação (`useAuth`), leitura/escrita de `empresaId` e `role`, e endpoints com Firebase Admin SDK.
  - **Critérios de aceite:**
    - [ ] Inventário técnico de pastas, dependências, rotas e fluxos de auth documentado.
    - [ ] Todos os pontos de uso de `empresaId` e `role` mapeados.
    - [ ] Endpoints Admin SDK listados com status de validação.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

- [ ] **`[DIAG-002]` Inventariar coleções, Firestore Security Rules e webhooks** (`P0`)
  - **Objetivo:** auditar coleções ativas no Firestore, revisar `firestore.rules` e mapear todos os webhooks externos.
  - **Critérios de aceite:**
    - [ ] Tabela de auditoria cobrindo 100% das coleções e subcoleções ativas.
    - [ ] Diagnóstico de validação de origem, segredo, tenant e idempotência dos webhooks.
    - [ ] Riscos preliminares confirmados ou descartados com evidência no código.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

---

## Fase 1 — Segurança e Fundação Multi-Tenant

- [ ] **`[SEC-001]` Impedir autoelevação de privilégios e vínculo arbitrário de tenant em usuários** (`P0`)
  - **Critérios de aceite:**
    - [ ] Usuário não consegue alterar seu próprio `role`, `empresaId` ou status ativo pelo cliente.
    - [ ] Fluxos de cadastro e onboarding vinculam `empresaId` e papel de forma confiável.
    - [ ] Testes positivos e negativos aprovados no emulador.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

- [ ] **`[SEC-002]` Endurecer Firestore Security Rules para isolamento estrito por `empresaId`** (`P0`)
  - **Critérios de aceite:**
    - [ ] Leitura, criação, atualização e exclusão cruzadas entre tenants bloqueadas em todas as coleções.
    - [ ] Troca de `empresaId` em `update` bloqueada (`resource.data` vs `request.resource.data`).
    - [ ] Coleção `auditoria` protegida contra `update` e `delete` pelo cliente.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

- [ ] **`[SEC-003]` Proteger endpoints backend com Firebase Admin SDK por middleware centralizado** (`P0`)
  - **Critérios de aceite:**
    - [ ] Verificação de `ID Token` aplicada em 100% dos endpoints com Admin SDK (`401` sem token válido).
    - [ ] `empresaId` e `role` resolvidos no servidor a partir do vínculo autenticado do usuário.
    - [ ] Tentativa de acesso a recurso de outro tenant retorna `403`.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

- [ ] **`[SEC-004]` Validar assinatura, tenant e idempotência nos Webhooks** (`P0`)
  - **Critérios de aceite:**
    - [ ] Assinatura/segredo oficial validado no raw body antes de processar qualquer payload.
    - [ ] Falha segura quando segredo obrigatório não estiver configurado.
    - [ ] Tenant resolvido exclusivamente pela integração validada (sem fallback padrão).
    - [ ] Controle de idempotência ativo para evitar duplicidade de eventos.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

  **Estado parcial do WhatsApp:** HMAC sobre corpo bruto, falha segura, tenant fixado por `WHATSAPP_EMPRESA_ID`, idempotência por mensagem, recuperação de reservas e estados separados para CRM/resposta estão implementados e cobertos por testes unitários locais com dependências simuladas. O aceite SEC-004 permanece aberto: o critério de tenant exige roteamento validado por integração, que não existe nesta etapa; validação em serviços reais também está pendente. Estados `enviando` e `indeterminada` exigem reconciliação para evitar reenvio duplicado; não há rotina automática de reconciliação implementada.

  **Telegram — limite atual:** o webhook e o endpoint de sessões ociosas usam uma única configuração de bot/tenant por implantação. O endpoint idle exige `TELEGRAM_EMPRESA_ID` explicitamente e não usa `DEFAULT_EMPRESA_ID` como fallback. As chamadas unitárias e o processamento concorrente/isolation foram validados com Firestore Emulator na Etapa D. Não há registro nem roteamento dinâmico de múltiplos bots por empresa; esse suporte permanece como evolução futura e SEC-004 continua aberto para auditoria completa de recuperação e roteamento.

- [ ] **`[SEC-005]` Proteger fluxo de convites e gestão de equipe por tenant** (`P1`)
  - **Critérios de aceite:**
    - [ ] Tokens aleatórios não previsíveis, armazenados como hash, com expiração, versão e uso único.
    - [ ] Leitura e escrita direta de convites bloqueadas nas Rules; listagem de metadados mediada pelo backend.
    - [ ] Aceite validado no servidor por token e hash, vinculando empresa e papel definidos no convite.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

  **Validação técnica do Ciclo 6 / Etapa 5:** 50 testes unitários de `api/convites.js`, 31 de `api/aceitar-convite.js`, 9 testes de Rules e 9 testes de integração no Firestore Emulator aprovados; `npm run test:all`: 169 aprovados, 0 falhos, 0 ignorados. Backfill de 205 convites em três lotes, retomada por cursor, criações concorrentes e migrações simultâneas exercitadas no Emulator. A tarefa SEC-005 permanece aberta até os critérios e a evidência de release exigidos pela Definition of Done serem formalizados; nenhum commit/PR nem migração no Firebase real foi registrado nesta etapa.

- [ ] **`[SEC-006]` Auditar segredos (`VITE_*`) e criar testes automatizados de isolamento** (`P1`)
  - **Critérios de aceite:**
    - [ ] Nenhuma chave privada ou credencial Admin SDK presente no bundle cliente.
    - [ ] Suíte de testes de regras multi-tenant (Tenant A vs Tenant B) rodando no Firebase Emulator Suite.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

---

## Fase 2 — Qualidade e Organização Modular

- [ ] **`[QA-001]` Configurar Vitest para testes unitários de regras de negócio e validadores** (`P1`)
- [ ] **`[QA-002]` Configurar Firebase Emulator Suite + `@firebase/rules-unit-testing`** (`P0`)
- [ ] **`[QA-003]` Modularizar serviços acoplados e padronizar validação/tratamento de erros** (`P1`)
- [ ] **`[QA-004]` Configurar pipeline CI (lint, testes unitários, testes de regras e build em PR)** (`P1`)

**Nota de validação de convites:** os scripts locais `test`/`test:unit`, `test:rules`, `test:integration` e `test:all` foram separados e executados com sucesso para as suítes informadas acima. Isso não configura nem valida pipeline CI e não encerra QA-001–QA-004.

---

## Fase 3 — Estrutura Comercial SaaS

- [ ] **`[SAAS-001]` Modelar entidades `planos`, `assinaturas`, `faturas`, `pagamentos` e `uso_empresa`** (`P1`)
- [ ] **`[SAAS-002]` Implementar ciclo de vida da empresa (avaliação, ativa, em atraso, suspensa, cancelada)** (`P1`)
- [ ] **`[SAAS-003]` Aplicar limites de plano no backend (usuários, integrações, registros/consumo)** (`P0`)
- [ ] **`[SAAS-004]` Integrar gateway de pagamento recorrente com webhook idempotente e painel SaaS** (`P1`)

---

## Fase 4 — Operação e Estabilidade

- [ ] **`[OPS-001]` Separar ambientes independentes (desenvolvimento, homologação e produção)** (`P0`)
- [ ] **`[OPS-002]` Configurar logs estruturados (sem PII), alertas de erro e métricas por tenant** (`P1`)
- [ ] **`[OPS-003]` Configurar backups automatizados do Firestore e validar procedimento de restauração** (`P0`)
- [ ] **`[OPS-004]` Otimizar consultas, índices compostos e paginação para escala** (`P2`)

---

## Fase 5 — Piloto Comercial (5 a 10 Empresas)

- [ ] **`[PLT-001]` Selecionar e onboardar 5 a 10 empresas piloto com critérios formais** (`P1`)
- [ ] **`[PLT-002]` Medir custo real por tenant (Firestore, funções, armazenamento e integrações)** (`P1`)
- [ ] **`[PLT-003]` Ajustar planos, limites e corrigir gargalos reportados no piloto** (`P1`)

---

## Fase 6 — Expansão até 100 Empresas

- [ ] **`[EXP-001]` Automatizar onboarding comercial e provisionamento de tenant** (`P1`)
- [ ] **`[EXP-002]` Executar testes de carga/concorrência e revisar capacidade operacional** (`P1`)
- [ ] **`[EXP-003]` Expandir aquisição gradual até ~100 empresas com monitoramento de margem e SLO** (`P1`)

---

## Histórico de Entregas Concluídas

| Data | ID | Descrição | Branch / PR |
| :--- | :--- | :--- | :--- |
| _AAAA-MM-DD_ | _Ex: DIAG-001_ | _Resumo objetivo do que foi entregue e validado_ | _#PR / commit_ |

## Registro de validação — Ciclo E / Etapa E.2.2.6

- Implementada coordenacao transacional compartilhada para backfill e operacoes administrativas de identidade; APIs, seeds e `set-super-admin.js` foram integrados. Recuperacao de lock e explicita e exige reconciliacao antes de liberar escritores.
- Resultados locais desta validação: backfill 3/3, lock 3/3, suíte Vitest unit/Rules/Emulator 396/396, ESLint direcionado aprovado, build isolado aprovado e Playwright 2/2. Concorrência repetida não foi executada nesta validação; o resultado histórico 10/10 permanece como evidência anterior. O build mantém aviso de chunk acima de 500 kB.
- A harness completa terminou naturalmente: Firebase CLI `exit 0` e `close 0`, comando externo `node scripts/e2e/run.mjs --skip-concurrency` `exit_code 0`. Auth e Firestore Emulator usaram `demo-nexus-e2e` em loopback; não houve acesso a Firebase real.
- Causa de encerramento corrigida: os marcadores de teardown localizaram o bloqueio após o Firebase CLI, dentro da remoção `fs.rm` recursiva do sandbox no Windows. A cópia continha uma junction para `node_modules` e um diretório `tmp\Intel` que retorna `EPERM`; não foi possível isolar qual desses dois elementos causava a espera longa. A limpeza agora percorre itens com `lstat`, remove links sem seguir destinos e continua removendo irmãos acessíveis quando um diretório é negado. A execução final retornou código 0; os quatro sandboxes desta sessão (`nXZF38`, `OMkfVn`, `kakYMv`, `klH4B9`) mantêm somente `tmp\Intel`, recusado com `EPERM`. Cópias, junctions e caches acessíveis foram removidos. A tentativa inicial sem `--skip-concurrency` executou 10/10 repetições e foi interrompida antes das demais suítes (código 1); a execução final omitiu as repetições. Portas ficaram livres e nenhum processo da harness permaneceu.
- Nenhum Firebase real, migração real, deploy, commit ou push foi usado. A Etapa E.2.2.6 está operacionalmente validada em ambiente local; a disponibilização de homologação ainda depende dos gates abaixo.

### Gates indispensáveis antes de disponibilizar a versão de testes

1. **Ambiente isolado:** aprovar/criar projeto Firebase dedicado de homologação, configurar endpoints e segredos somente nesse ambiente e comprovar que nenhum recurso aponta para produção. Depende de autorização operacional específica.
2. **Publicação controlada:** publicar Rules e backend/frontend apenas no projeto de homologação e verificar a versão efetivamente implantada. Depende do ambiente isolado e de autorização de deploy.
3. **Identidade e dados:** executar inventário e reconciliação no alvo de homologação; completar cobertura de reservas ou manter escritores bloqueados até resolução manual de colisões e perfis legados. Qualquer dado legado exige plano e autorização de migração próprios.
4. **Exposição do onboarding:** definir e aplicar controles proporcionais contra abuso do provisionamento público antes de abrir o cadastro a usuários externos. Não impede uma validação interna restrita, mas bloqueia exposição pública ampla.
5. **Smoke de homologação:** repetir cadastro, verificação de e-mail, provisionamento, convite, isolamento entre tenants e recuperação em ambiente homologado, com evidências e rollback operacional documentados. Depende dos gates 1–3; depende do gate 4 se o cadastro ficar publicamente acessível.

Podem ser adiados para antes do piloto/produção, se a homologação permanecer restrita: pipeline CI completo, correção dos erros preexistentes do ESLint global, validação de integrações com serviços reais, recuperação automática de webhooks, otimização do chunk e roteamento Telegram multiempresa (a integração segue explicitamente limitada a um tenant por implantação).

### Registro da Etapa 7.4.1 — preparo local e pendências de homologação

- O cliente agora exige configuração Firebase explícita; em desenvolvimento, exige `demo-nexus-e2e`, Auth Emulator `127.0.0.1:9099` e Firestore Emulator `127.0.0.1:8080` antes de inicializar SDKs. O build verifica nomes de variáveis `VITE_*` que indiquem segredos. APIs locais em `NODE_ENV=development` bloqueiam Firebase remoto e hosts Emulator remotos/incompletos.
- Validação local final: `node scripts/e2e/run.mjs --skip-concurrency` encerrou naturalmente com código externo 0; Firebase CLI registrou `exit 0` e `close 0`. Foram aprovados 405 testes em 35 arquivos (unitários, Rules e Emulator), os testes dedicados de backfill 3/3 e lock 3/3, ESLint direcionado, build isolado e Playwright 2/2. A repetição de dez execuções de concorrência foi omitida conforme autorizado; o resultado histórico 10/10 permanece como evidência anterior. Build mantém aviso conhecido de chunk maior que 500 kB e o SDK imprime aviso de opção `credentials` depreciada.
- Emuladores e Vercel Dev usaram somente loopback e `demo-nexus-e2e`; a cópia/harness removeu os temporários acessíveis. O diretório `tmp\Intel` permaneceu em cada sandbox novo por `EPERM`, sem forçar remoção. As portas de Emulator/Vercel ficaram livres. SHA-256 de `public/version.json`, `firebase.json`, `firestore-debug.log`, Rules, manifesto/lockfile, configuração Vite e documentos de instalação conferiu com a linha de base; nenhum segredo ou configuração Firebase real foi usado.
- O `vercel.json` local habilita deploy Git somente para `main` (`*` desabilitado), portanto a branch `developer` não está habilitada para publicação nele. Escopos de variáveis, branch de homologação, domínios e proteção de acesso no painel Vercel não foram verificáveis localmente. Antes de homologação, configurar branch Preview e escopos separados; validar também o plano Vercel: Hobby é restrito a uso pessoal/não comercial segundo as diretrizes atuais, incompatível com um SaaS comercial.
- Os cinco gates de homologação abaixo continuam sendo a lista canônica. A implementação local não cria projeto Firebase, não publica Rules, não configura segredos e não prova isolamento remoto; reconciliação de identidade, proteção contra abuso de cadastro e smoke de homologação permanecem pendentes conforme os gates existentes.
- Inventário pós-execução: doze diretórios antigos com marcador de propriedade válido ainda contêm cópias/artefatos sintéticos: `%LOCALAPPDATA%\Temp\nexus-crm-e2e-{74ba1G,AnVef3,G3Ahuo,G5yljS,HrB1r6,RP5Xyn,ubrRMI,wwsRUc,X08VJf,XmJiHN,XUfSUR,zwPIj8}`. Cinco diretórios sem marcador válido e vazios também permanecem: `{3fin7t,DbJxvT,erkecX,FcDLoJ,MEh70z}` no mesmo diretório Temp. Não removidos: embora vários marcadores provem a propriedade, a consulta de linha de comando de processos foi negada, a sessão de comando preexistente `64703` permanece sem saída e não se pode excluir que arquivos estejam abertos. Não foram alteradas permissões nem forçada exclusão; sem listeners nas portas usadas, esses nomes únicos não impedem novas execuções. A harness da execução atual tentou limpeza segura e deixou somente o diretório inacessível `tmp\Intel` (EPERM).

### Registro da Etapa H.1 — guard local de destino e configuração Firebase CLI

- Builds Vite exigem contexto coerente: Preview somente em `developer` com `nexus-crm-homolog`; produção somente em `main` e IDs Firebase frontend/backend iguais; desenvolvimento segue restrito ao Emulator sintético `demo-nexus-e2e` em loopback. Indicadores Vercel ausentes/contraditórios e credenciais Admin incompatíveis falham antes da inicialização do Admin SDK. O cliente revalida o contexto por metadados não secretos injetados no build.
- Build sem marcadores Vercel só permite Emulator sintético ou o marcador CI placeholder já usado pelo workflow. A disponibilidade/exposição de `VERCEL`, `VERCEL_ENV` e `VERCEL_GIT_COMMIT_REF` precisa ser confirmada no projeto Vercel antes de habilitar deploy de `developer`; painéis remotos não foram consultados.
- `firebase.homolog.json` referencia `firestore.rules` e `firestore.indexes.json`. Comandos futuros, após autorização específica: `firebase deploy --config firebase.homolog.json --project nexus-crm-homolog --only firestore:rules` e `firebase deploy --config firebase.homolog.json --project nexus-crm-homolog --only firestore:indexes`. Nenhum foi executado. Não há alias ou projeto padrão; o `firebase.json` local foi preservado.
- `tarefaService.js` filtra tarefas por `empresaId` e `usuarioId`, sem `orderBy`; ordena em memória. Os dois índices existentes foram preservados por falta de base para removê-los. O índice adicional de `dataCriacao` não corresponde a uma consulta atual identificada. Consultas compostas restantes precisam de validação no projeto de homologação; Emulator não comprova disponibilidade remota.
- Validação local: direcionados 35/35; `npm.cmd test` 343/343; harness isolada em `demo-nexus-e2e`/loopback 414/414, build aprovado e Playwright 2/2; ESLint dos arquivos H.1 aprovado. Build manteve aviso de chunk >500 kB; houve logs esperados de regras negadas em testes negativos e aviso de opção `credentials` depreciada. Nenhum Firebase real, publicação, deploy, backfill, segredo real, commit ou push foi utilizado.
- Configuração remota Firebase/Vercel, exposição dos marcadores no build/runtime, índices remotos e Rules remotas permanecem não verificados. A H.1 local não comprova isolamento remoto nem habilita `developer`.
- A validação do Firebase CLI usou cópia temporária de `firebase.homolog.json`, Rules e índices, projeto demo e Emulator local, com código 0. A primeira tentativa apontou para cache isolado vazio e o CLI tentou buscar o artefato Firestore; a requisição falhou, nenhum artefato foi baixado e a validação foi repetida apontando para o artefato já existente localmente. Nenhum serviço Firebase remoto foi consultado.

### Registro da Etapa H.2 — bootstrap local da identidade e Root

- Ferramenta local `scripts/homolog-identity-bootstrap.mjs` adicionada para o projeto fixo `nexus-crm-homolog`; modo dry-run padrão, credencial Admin explícita fora do repositório, HMAC/version obrigatórios, sem ADC/Emulator/proxy e confirmação explícita por projeto/operação para escrita.
- O inventário exige Auth e coleções `usuarios`, `empresas`, `identityEmailKeys` e `identityEmailKeyCoverage` vazias para cobertura inicial. A cobertura mantém lock ativo durante criação do Root. A janela de setup permite somente e-mail/senha; finalização exige provedores públicos desabilitados, e-mail verificado, perfil/reserva reconciliados e inventário contendo apenas o Root antes de aplicar `superAdmin`.
- Perfil e reserva HMAC são gravados por transação; a aplicação da claim é posterior. Falhas retêm lock, não removem usuários nem claims e podem ser retomadas pela mesma operação. Repetição pós-finalização verifica estado sem nova escrita.
- A API administrativa de configuração Auth não é coberta pelo teste Emulator preparado e não foi chamada nesta etapa. A ferramenta operacional não foi executada nem acessou Firebase real. O HMAC da Vercel continua indisponível localmente; a execução H.4 depende da disponibilização segura da mesma chave ou autorização específica para rotação.
- Cobertura desta etapa: unitários locais e ESLint direcionado executados nesta sessão; teste de integração Auth/Firestore preparado para o Emulator, mas não executado por indisponibilidade local dos artefatos/Auth Emulator. Resultado detalhado consta no relatório H.2.
- H.3 permanece pendente e não foi iniciada. Nenhum Root, marcador de cobertura remoto, Rules, dados, segredo real ou deploy foi alterado.
- Validação H.2 nesta sessão: `npm.cmd test -- --reporter=dot` aprovado (352 testes/29 arquivos); ESLint direcionado sem achados; build isolado aprovado, com aviso existente de chunk >500 kB. `git diff --check` global mantém somente whitespace preexistente em `src/index.css`; não corrigido.
- O teste Auth/Firestore Emulator H.2 foi preparado, mas não executado: o cache local contém Firestore Emulator, não contém artefato Auth Emulator, e `firebase.cmd --version` falhou no acesso ao configstore local. Nenhum download/instalação ou acesso Firebase real ocorreu. O build usou uma cópia temporária com variáveis públicas sintéticas e sandbox removido após inspeção `lstat` sem seguir a junction.

### Encerramento operacional H.2.1 — validação local

- Auth Emulator disponível no pacote local da Firebase CLI em `lib/emulator/auth/server.js`; Firestore Emulator disponível no cache. A hipótese de falta de um JAR Auth separado foi descartada. A harness foi iniciada em cópia isolada e projeto `demo-nexus-e2e`.
- Integração do bootstrap: 1/1; backfill: 3/3; lock de manutenção: 3/3; suíte Vitest geral: 423/423 em 36 arquivos; Playwright: 2/2; build e ESLint direcionado aprovados. Harness completa terminou com código externo 0 usando `--skip-concurrency`; as dez repetições gerais ficam para H.3.
- Teste de bootstrap cobre lock concorrente, dry-run, inventário incompatível, conta pré-existente, retomada após falha Auth, OOB e verificação pelo Auth Emulator, cadastro público durante a janela, HMAC divergente, reserva/perfil transacional, falhas simuladas ao aplicar claim e após seu commit, reconciliação e idempotência.
- `projects.getConfig` e `defaultSupportedIdpConfigs.list` não são suportados pelo Emulator e foram representados por fixture controlada na integração. Permissão IAM e disponibilidade efetiva desses endpoints no plano Spark continuam sem comprovação remota. HMAC real e configuração Firebase remota permanecem para H.4; H.3 não iniciada.
- `git diff --check` continua limitado aos espaços em branco preexistentes de `src/index.css`; nenhum deles foi alterado.
- A harness removeu as sandboxes desta validação, exceto uma pasta vazia `nexus-crm-e2e-4g6TgH\tmp\Intel`: propriedade confirmada pelo marcador da execução, mas a remoção segura retornou `EPERM`. Não há listener nas portas E2E; o resíduo fica em pasta temporária exclusiva e não bloqueia nova execução. Nenhuma permissão foi alterada.

### Registro da Etapa H.3 — validação técnica integrada

- Causa operacional resolvida em teste: fixture de provisionamento sobrescrevia e deixava marcador de cobertura global, impedindo que repetições subsequentes do bootstrap começassem com Emulator vazio. O teste agora valida e preserva cobertura compatível e remove apenas marcador criado pelo próprio run. A resposta real do Auth Emulator ao `signInWithCustomToken` não inclui `localId`; o bootstrap confirma o UID verificando o ID token pelo Admin Auth.
- Resultado final da harness limpa: bootstrap 1/1, backfill 3/3, manutenção de identidade 3/3, 10/10 ciclos em cinco grupos de concorrência (110 casos focados aprovados), suíte unitária/Rules/integração 432/432 em 36 arquivos, Playwright 2/2, ESLint direcionado aprovado, build isolado aprovado e processo externo encerrou naturalmente com código 0. Avisos remanescentes: bundle >500 kB e opção SDK `credentials` depreciada. A execução inicial interrompida devido ao marcador foi corrigida e documentada; não houve retry de teste falho sem correção causal.
- `firebase.homolog.json` passou validação estrutural local. SHA-256 dos arquivos protegidos e `.env*` conferiu com a linha de base; nenhum conteúdo `.env` foi lido. `git diff --check` mantém exclusivamente o whitespace preexistente em `src/index.css`. Todas as portas E2E foram liberadas.
- A sandbox temporária foi verificada por owner marker (`demo-nexus-e2e`) e limpeza sem seguir links. Permanece somente `tmp\Intel` por `EPERM`; nova tentativa segura recusada pelo mesmo erro. Nenhuma permissão foi alterada.
- H.3 não acessou o Firebase remoto. A lista dos cinco gates de homologação permanece: projeto/ambiente isolado; publicação controlada; reconciliação de identidade/dados; proteção contra abuso antes de exposição pública; smoke restrito. H.4 ainda depende da confirmação humana e da chave HMAC original ou autorização específica de rotação; IAM, provedor Auth, plano Spark e controle de acesso Vercel requerem confirmação humana nos painéis. O checklist executável está em `docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md`.

### Registro da H.4.1.1 — hardening do bootstrap local (2026-12-13)

- Paginação Auth limitada a 100 por chamada, com validação e detecção de token repetido; controles de signup, exclusão de usuários e proteção contra enumeração exigidos explicitamente. Durante a preparação do Root, somente e-mail/senha pode estar habilitado, mantendo `disabledUserSignup=true`.
- Revalidação imediatamente anterior a operações Auth críticas; integração testa o bloqueio pela mesma asserção de produção, com API de configuração remota simulada e Auth/Firestore Emulator reais.
- Unitários de bootstrap 18/18, ESLint direcionado e integração bootstrap 1/1 aprovados. Na harness ampla, 433 testes em 36 arquivos e build passaram; Playwright ficou 1/2 por timeout no POST concorrente de provisionamento (15 s), deixando código externo 1. A causa ainda não foi confirmada; não considerar a harness integral aprovada.

### Encerramento H.4.1.1 (2026-12-13)

Validação local final aprovada: 434/434 testes em 36 arquivos, Playwright 2/2, integração bootstrap 1/1, build isolado e ESLint direcionado aprovados; `scripts/e2e/run.mjs --skip-concurrency` encerrou naturalmente com código 0. O timeout Playwright anterior de 15 s não foi causalmente explicado: cenário focalizado não o reproduziu e encontrou depois `DEADLINE_EXCEEDED` do Firestore Emulator na limpeza; a execução completa passou. Não alterados locks/transações; as dez rodadas de concorrência não foram repetidas. Hashes dos arquivos protegidos e `.env*` preservados, portas livres. Whitespace preexistente em `src/index.css` continua fazendo `git diff --check` falhar. A fundamentação Proto3 e os limites desta validação constam em `docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md`. Não houve acesso remoto nem avanço para H.4.2.
### H.4.2 — pré-verificação interrompida (2026-12-13)

Leituras remotas confirmaram a credencial exclusiva de homologação, controles principais de Auth, inventário completamente vazio e Vercel `nexus-crm` ligado a `devfernandooa/nexus-crm`. O `vercel.json` no HEAD remoto `developer` mantém deploy desabilitado por `* = false` (produção `main = true`). As variáveis HMAC estão no escopo Preview/developer, tipos Secret/Config. A rotação foi bloqueada antes da geração porque a configuração Auth omite os objetos-pai `signIn.phoneNumber` e `signIn.anonymous`, fazendo a validação fail-closed H.4.1.1 reprovar; nenhum Firebase/Vercel foi alterado e nenhuma chave foi gerada. Detalhes em `docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md`.
### H.4.2 — bloqueio mantido após análise ProtoJSON (2026-12-13)

A resposta Auth remota omite os objetos de mensagem `signIn.phoneNumber` e `signIn.anonymous`. O esquema oficial e ProtoJSON não equiparam mensagem ausente a `enabled=false`; Firebase Admin SDK 14.5.1 não oferece fonte pública independente para esses campos. Mantido fail-closed: nenhum código de produção foi alterado, nenhuma chave foi gerada e a rotação não ocorreu. Testes: unidade focada 19/19, integração bootstrap Emulator 1/1, ESLint direcionado aprovado; harness externa code 0. Evidências e referências em `docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md`.

<a id="pendencias-pos-homologacao-administrativa"></a>

## Pendências após a homologação administrativa — 17/12/2026

O [registro do onboarding](docs/HOMOLOG_ONBOARDING.md#homologacao-administrativa-final) consolida as evidências aprovadas. O plano de 14/12 permanece como referência histórica. A homologação funcional e de segurança segue aberta.

| Pendência | Critério para revalidar |
| --- | --- |
| Indicador **Equipe ativa** | O Dashboard exibe `totalUsuarios`. A consulta do service filtra por `empresaId`, usa o tamanho do resultado com mínimo de 1 e também retorna 1 em caso de erro. Alinhar o indicador aos membros ativos do tenant e validar inclusão de ADMIN e VENDEDOR ativos e exclusão de inativos, removidos e ROOT. |
| Cópia e rotação de convites | Hoje os botões de copiar e rotacionar chamam o mesmo fluxo de rotação e geram novo link. Explicitar a invalidação antes da ação e validar cópia, falha de clipboard, uso do link vigente e rejeição do anterior após a rotação. |
| UX da verificação de e-mail | Validar envio, reenvio, orientação para retornar ao fluxo e retomada do cadastro ou aceite após verificar o e-mail, sem perder sessão ou contexto. Registrar o resultado por fluxo. |
| Divergência de domínio dos Previews | O link de convite usa a origem da página. Identificar a origem canônica e associar domínio, proteção de acesso, Firebase Auth e deployment (commit) de homologação. Revalidar convite, verificação e persistência na mesma origem, registrando o deployment de cada sessão. |

A homologação ampla ainda depende de comprovação dos critérios de isolamento entre empresas, papéis, tarefas individuais, negativas de acesso e dos gates de exposição pública já descritos no roadmap. Os critérios de liberação comercial continuam em aberto.
