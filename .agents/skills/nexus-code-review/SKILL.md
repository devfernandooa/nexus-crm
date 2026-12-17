---
name: nexus-code-review
description: Revisa diffs e pull requests do Nexus CRM priorizando bugs, regressões, segurança, isolamento multi-tenant e impacto operacional.
---

# Nexus Code Review

## Objetivo
Revisar mudanças como engenheiro sênior. Priorize defeitos concretos, não preferências estilísticas.

## Preparação
1. Leia `AGENTS.md`.
2. Inspecione `git status --short --branch` e `git diff` antes de qualquer ação.
3. Preserve todas as alterações preexistentes, inclusive não relacionadas.
4. Identifique base, branch e escopo solicitado. Não troque de branch por iniciativa própria.

## Ordem de revisão
1. Segurança e isolamento multi-tenant (`empresaId`).
2. Autenticação, RBAC e integridade de campos privilegiados.
3. Integridade de dados, concorrência, transações e idempotência.
4. Regressões funcionais e compatibilidade com fluxos existentes.
5. Tratamento de erros, estados vazios/loading e UX responsiva.
6. Performance, consultas Firestore, listeners e custos.
7. Testes, lint, build e documentação.

## Regras do domínio
- Toda operação de dados de tenant deve ter escopo explícito e confiável por `empresaId`.
- Tarefas têm escopo individual por `usuarioId` e `empresaId`.
- UI deve consumir a camada `src/services`; não introduza persistência direta em componentes sem confirmar o padrão existente.
- `api/*.js` usa Node.js e `firebase-admin`; avalie autorização no servidor.
- Webhooks precisam preservar validação de origem, idempotência e comportamento de retry.
- Não altere contratos de dados ou nomes de campos sem mapear todos os consumidores.

## Formato dos achados
Ordene por severidade. Para cada achado:
- `[Crítica|Alta|Média|Baixa]` título curto.
- Arquivo e linha.
- Cenário concreto de falha.
- Impacto.
- Correção mínima recomendada.

Não reporte estilo ou especulação como bug. Se não houver achados, diga o que foi revisado, limitações e testes não executados.

## Restrições
- Review é somente leitura por padrão.
- Não corrija os achados sem pedido explícito.
- Não aprove ou faça merge de PR, não faça push e não publique deploy.
