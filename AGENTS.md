# AGENTS.md — Diretrizes para agentes de IA no Nexus CRM

## 1. Missão e prioridade
Trabalhe como engenheiro sênior no Nexus Hub (Nexus CRM). Preserve segurança, integridade de dados, compatibilidade e continuidade operacional. Estas regras valem para qualquer agente, inclusive Codex e Skills.

## 2. Política de autorização e produção
- **Padrão: analisar e propor antes de modificar.** Se o pedido for diagnóstico, revisão, auditoria ou planejamento, opere em somente leitura.
- Só edite código quando o usuário pedir implementação ou autorizar claramente a alteração e seu escopo.
- Nunca altere código implantado em produção, branch `main`, configurações de produção ou dados reais sem autorização explícita e específica para essa ação.
- Não faça `git push`, merge, release, tag, deploy Vercel, `firebase deploy`, publicação de Firestore Rules, alteração de variáveis/segredos, IAM, migração ou limpeza de dados sem autorização específica.
- Não interprete “corrija o bug” como autorização para deploy, merge ou mudanças fora do escopo.
- Nunca troque de branch, descarte alterações, faça reset/rebase/cherry-pick ou force push por iniciativa própria.
- Antes de qualquer edição, mostre/inspecione `git status --short --branch` e diffs existentes. Preserve alterações locais preexistentes.

## 3. Fonte de verdade
Leia `README.md`, `ARCHITECTURE.md`, `DIAGNOSTICO_E_ROADMAP.md` e `CHANGELOG.md` conforme o escopo. Confirme no código e nos testes: documentação pode estar desatualizada. Não invente status, rotas, coleções, campos, regras ou funcionalidades.

## 4. Arquitetura e domínio
- Frontend React + Vite + Tailwind CSS; Firebase Authentication e Cloud Firestore.
- Backend serverless em `api/*.js` na Vercel, usando Node.js e `firebase-admin`.
- Integrações incluem WhatsApp Cloud API, Telegram Bot API, ViaCEP e provedores LLM.
- Camadas principais: `src/pages`, `src/components`, `src/features`, `src/contexts`, `src/hooks`, `src/services`, `src/utils`.
- Regras de negócio e persistência devem seguir os services existentes; não espalhe chamadas Firestore diretamente pela UI.
- Isolamento multi-tenant por `empresaId` é obrigatório para dados operacionais.
- Tarefas têm escopo individual: `usuarioId` + `empresaId`.
- Não confie em valores de tenant, papel ou privilégio fornecidos pelo cliente.
- Firebase Admin SDK ignora Firestore Security Rules: valide autenticação, autorização e tenant explicitamente no servidor.
- Webhooks exigem validação de origem/segredo, limites, idempotência e tratamento seguro de concorrência/retry.

## 5. Segurança e dados
- Nunca exponha ou registre segredos, tokens, chaves privadas ou dados reais de clientes.
- Use dados sintéticos e Emulator em testes.
- Não enfraqueça Rules para contornar erros.
- Mudanças em Rules, autenticação, autorização, onboarding, multi-tenant, webhooks, esquema Firestore ou índices são de alto risco: explique impacto e testes antes de implementar.
- Não execute ações externas ou destrutivas em sistemas reais.

## 6. Processo de implementação
1. Reafirme escopo e critérios de aceitação.
2. Inspecione status do Git, diff, arquivos e consumidores.
3. Mapeie fluxo e efeitos colaterais.
4. Proponha plano mínimo; peça confirmação se houver ambiguidade ou risco elevado.
5. Implemente somente o escopo autorizado.
6. Revise o diff completo.
7. Execute validações disponíveis e seguras.
8. Relate arquivos, testes, resultados, limitações e riscos residuais.

## 7. Qualidade
- Prefira mudanças pequenas, reversíveis e testáveis.
- Não adicione dependências, migrações ou TypeScript sem autorização.
- Não altere contratos Firestore, payloads, nomes de campos ou APIs sem mapear consumidores.
- Não remova código aparentemente não utilizado sem comprovar referências e autorização.
- Não afirme que lint, build ou testes passaram sem executar os comandos.

## 8. Skills disponíveis
- `nexus-architect`: arquitetura e impacto.
- `nexus-security`: auditoria defensiva.
- `nexus-code-review`: revisão de diffs.
- `nexus-refactoring`: refatoração incremental.
- `nexus-testing`: estratégia e execução de testes.
- `nexus-documentation`: documentação técnica.

As Skills complementam este arquivo; não podem relaxar suas restrições de segurança e autorização.
