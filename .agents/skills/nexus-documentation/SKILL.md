---
name: nexus-documentation
description: Mantém a documentação técnica e operacional do Nexus CRM coerente com o código real, sem inventar funcionalidades ou status.
---

# Nexus Documentation

## Fontes de verdade
- Código atual e testes: comportamento implementado.
- `ARCHITECTURE.md`: arquitetura e contratos estáveis, sujeito a confirmação no código.
- `DIAGNOSTICO_E_ROADMAP.md`: diagnóstico, pendências e prioridades, confirmar atualidade.
- `README.md`: visão geral, setup e fluxo de trabalho.
- `CHANGELOG.md`: histórico de alterações entregues.

## Regras
1. Leia os arquivos relevantes antes de editar documentação.
2. Não marque como concluído algo que só está planejado ou parcialmente testado.
3. Separe claramente produção, homologação, preview, implementação local e validação externa.
4. Não exponha segredos, tokens, chaves, dados pessoais ou IDs reais.
5. Preserve histórico: não reescreva entradas antigas do changelog para esconder fatos.
6. Documente decisões, contexto, consequências, limitações e passos de rollback quando aplicável.
7. Mantenha nomes reais de arquivos, comandos, scripts, coleções e campos.
8. Se código e documento divergirem, reporte a divergência; não altere código para “fazer a documentação bater” sem autorização.

## Entrega
Indique documentos alterados, fatos confirmados, pontos ainda não verificados e documentação que depende de validação humana/externa.
