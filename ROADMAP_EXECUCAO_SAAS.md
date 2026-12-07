# Nexus CRM — Roadmap Executável de Evolução SaaS

**Documento de referência:** `DOCUMENTO_NEXUS_CRM.md`  
**Meta:** ~100 empresas nos primeiros 12 meses  
**Estratégia:** Evolução incremental (monólito modular), diagnóstico antes de refatoração, evidência e testes em cada entrega.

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

- [ ] **`[SEC-005]` Proteger fluxo de convites e gestão de equipe por tenant** (`P1`)
  - **Critérios de aceite:**
    - [ ] Tokens aleatórios não previsíveis, com expiração e uso único.
    - [ ] Listagem pública de convites bloqueada nas regras do Firestore.
    - [ ] Aceite validado no servidor vinculando empresa e papel definidos no convite.
  - **Evidências:** `PR: #__` | `Commit: _______` | `Concluído em: ____-__-__`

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
