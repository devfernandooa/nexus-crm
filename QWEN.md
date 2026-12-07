# REGRAS DE DESENVOLVIMENTO E AUDITORIA — NEXUS CRM

## Stack e Arquitetura
- Stack: React, Vite, Tailwind CSS, Firebase Authentication, Cloud Firestore, Firebase Admin SDK e Vercel (`api/`).
- Isolamento Multi-tenant: Toda leitura/escrita deve validar `empresaId` e permissões no backend/Rules, nunca confiando apenas no frontend.

## Regras Obrigatórias de Execução
1. **Preservação:** Nunca descarte alterações locais existentes (especialmente em `ROADMAP.md` e `src/pages/Auditoria.jsx`) e mantenha a arquitetura atual sem reescritas desnecessárias.
2. **Alterações Controladas:** Faça alterações pequenas, focadas apenas na tarefa solicitada no prompt atual.
3. **Atualização Documental Obrigatória:** Ao concluir a implementação e validar os testes da tarefa atual, atualize obrigatoriamente os 3 arquivos de controle na raiz do projeto:
   - `CRONOGRAMA_AUDITORIA.md`: Marque os checkboxes concluídos (`[x]`), atualize a data de modificação, preencha a seção `7. REGISTRO DE ATIVIDADES` e atualize a seção `9. PRÓXIMA ATIVIDADE`.
   - `HISTORICO_AUDITORIA.md`: Acrescente o novo bloco na seção `4. REGISTRO DE CORREÇÕES` seguindo exatamente o modelo existente (sem apagar registros anteriores) e atualize a seção `7. PRÓXIMOS REGISTROS`.
   - `ROADMAP.md`: Atualize o status da tarefa correspondente (`[SEC-001]`, `[SEC-002]`, `[SEC-003]`, etc.) e os critérios de aceite atingidos.
