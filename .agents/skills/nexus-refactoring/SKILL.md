---
name: nexus-refactoring
description: Planeja e executa refatorações incrementais no Nexus CRM preservando comportamento, contratos, dados e compatibilidade.
---

# Nexus Refactoring

## Regra central
Refatorar é mudar a estrutura sem mudar o comportamento observável. Se a tarefa também mudar comportamento, trate isso como mudança funcional separada e obtenha autorização clara.

## Antes de editar
1. Leia `AGENTS.md`, `ARCHITECTURE.md` e os arquivos envolvidos.
2. Verifique `git status` e diff; não sobrescreva alterações locais.
3. Trace consumidores, importadores, rotas, serviços, Rules e testes.
4. Registre comportamento atual e critérios de aceitação.
5. Proponha passos pequenos e reversíveis. Aguarde aprovação quando o usuário pediu apenas diagnóstico/plano.

## Estratégia
- Faça uma mudança conceitual por vez.
- Preserve assinaturas públicas, formatos Firestore, nomes de campos, IDs e payloads.
- Evite migração de dados e alteração de Rules como efeito colateral.
- Não misture atualização de dependências, mudança visual e refatoração estrutural.
- Prefira extrair funções puras e manter lógica de persistência nos services.
- Preserve fluxos de autenticação, onboarding, tarefas individuais, Kanban e webhooks.
- Não introduza TypeScript ou novas dependências sem autorização.
- Atualize documentação somente quando o escopo incluir isso.

## Validação
Execute primeiro testes focados; depois lint/build/testes relevantes disponíveis no `package.json`. Não alegue que um teste passou se não foi executado. Se um comando falhar por ambiente ou dependência, informe o bloqueio.

## Relatório
Liste arquivos alterados, comportamento preservado, riscos residuais, comandos executados e resultados.
