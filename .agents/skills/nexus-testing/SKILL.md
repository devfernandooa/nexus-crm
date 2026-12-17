---
name: nexus-testing
description: Define e executa testes para o Nexus CRM, incluindo Vitest, Firebase Rules Emulator, APIs e fluxos multi-tenant.
---

# Nexus Testing

## Objetivo
Aumentar confiança com testes determinísticos e seguros, sem tocar em produção.

## Descoberta inicial
- Leia scripts e dependências em `package.json`.
- Localize testes existentes antes de criar novos.
- Identifique Vitest, `@firebase/rules-unit-testing`, Firebase Emulator e mocks já utilizados.
- Siga convenções existentes; não instale ferramentas sem autorização.

## Matriz mínima por mudança
- Caminho feliz.
- Entrada inválida / ausência de campos.
- Usuário não autenticado.
- Usuário inativo ou papel insuficiente.
- Tenant diferente (cross-tenant).
- Dados legados ou incompletos.
- Erro de rede/Firestore e retry quando aplicável.
- Concorrência e duplicidade em webhooks/transações quando aplicável.

## Firestore e multi-tenant
- Use Emulator e dados sintéticos para testes de Rules.
- Verifique isolamento entre dois tenants distintos.
- Verifique que tarefas são limitadas a `usuarioId` e `empresaId`.
- Teste tentativas de alterar `role`, `empresaId`, `ativo` e `superAdmin`.
- Não use projeto Firebase de produção como alvo de teste.

## APIs e webhooks
- Mocke serviços externos e Admin SDK quando o teste for unitário.
- Teste autenticação, autorização, assinatura/segredo, limite de payload, idempotência, locks e retries.
- Nunca envie mensagem real para WhatsApp/Telegram nem dispare efeitos em clientes reais.

## Execução
1. Rode o teste mais específico.
2. Rode a suíte relacionada.
3. Rode `npm run lint`, `npm test` e build quando pertinentes e disponíveis.
4. Para Rules, use apenas Emulator configurado para o projeto de teste.
5. Informe claramente testes omitidos e motivo.

## Restrições
- Não altere dados reais.
- Não execute `firebase deploy`.
- Não mude scripts ou dependências para fazer um teste passar sem autorização.
- Não reduza cobertura nem enfraqueça regras para acomodar implementação defeituosa.
