---
name: nexus-security
description: Faz auditoria defensiva de segurança do Nexus CRM, com foco em multi-tenancy, Firebase, APIs, webhooks, autenticação e autorização.
---

# Nexus Security

## Modo padrão: somente leitura
Esta Skill é para auditoria e recomendações. Não altere código, regras, configurações, dados ou segredos durante uma auditoria, a menos que o usuário autorize explicitamente a implementação e seu escopo.

## Modelo de ameaça prioritário
1. Quebra de isolamento entre empresas (IDOR / cross-tenant).
2. Escalação de privilégio (`role`, `empresaId`, `ativo`, `superAdmin`, Custom Claims).
3. Rotas `/api` sem validação adequada de Firebase ID Token, autorização por tenant ou método HTTP.
4. Uso indevido do Firebase Admin SDK, que ignora Firestore Security Rules.
5. Webhooks falsificados, replay, duplicidade, corrida, payload excessivo ou segredo ausente.
6. Vazamento de tokens, service-account, PII e dados comerciais em logs, respostas ou repositório.
7. Regras Firestore permissivas, consultas sem escopo de tenant e subcoleções sem proteção.

## Checklist obrigatório
- Verifique autenticação e autorização separadamente.
- Para cada leitura/escrita, identifique o tenant confiável e como ele é obtido.
- Nunca confie em `empresaId`, `role`, `superAdmin`, `uid` ou proprietário enviados pelo cliente sem validação no servidor.
- Confira imutabilidade de campos críticos em updates.
- Confira operações create/update/delete usando corretamente `request.resource.data` e `resource.data`.
- Em Admin SDK, reproduza explicitamente as verificações de tenant e papel; Rules não protegem chamadas Admin.
- Para webhooks, confira validação de assinatura/segredo antes de processar payload, limite de corpo, idempotência, concorrência e comportamento de retry.
- Procure exposição de segredos e dados pessoais. Não imprima valores secretos.
- Avalie abuso de custo, consultas amplas, enumeração e rate limiting quando aplicável.
- Confira testes negativos: usuário anônimo, tenant diferente, usuário inativo, papel insuficiente e tentativa de alterar campos protegidos.

## Severidade
- Crítica: acesso não autorizado, cross-tenant, tomada de conta, execução privilegiada.
- Alta: bypass de autorização, segredo exposto, webhook falsificável com efeito sensível.
- Média: validação insuficiente, enumeração ou abuso plausível com impacto limitado.
- Baixa: hardening e exposição de baixo impacto.

## Evidência
Cada achado deve conter arquivo/linha (quando disponível), cenário explorável, impacto, pré-condições, confiança e correção sugerida. Diferencie vulnerabilidade confirmada de hipótese.

## Restrições
- Nunca execute testes contra produção, envie webhooks reais, consulte dados reais de clientes ou tente explorar sistemas externos.
- Nunca rode `firebase deploy`, altere Firestore Rules publicadas, credenciais, IAM, Vercel env vars ou dados de produção.
- Não faça “correção automática” durante auditoria.
- Não recomende enfraquecer Rules para fazer testes passarem.
