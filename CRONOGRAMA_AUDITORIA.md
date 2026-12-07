# CRONOGRAMA DE AUDITORIA E CORREÇÕES — NEXUS CRM

> **Objetivo:** acompanhar de forma organizada todas as revisões, correções e validações técnicas do Nexus CRM.
>
> **Documento operacional:** este arquivo deve ser atualizado sempre que uma atividade mudar de status.
>
> **Última atualização:** 05/12/2026

---

## 1. CONTROLE GERAL

### Status do projeto

- [x] Auditoria inicial da estrutura do projeto
- [x] Levantamento inicial de segurança
- [x] Identificação dos principais riscos
- [ ] Correções de segurança P0
- [ ] Correções de segurança P1
- [ ] Melhorias de estabilidade P2
- [ ] Melhorias evolutivas P3
- [ ] Validação final para liberação a clientes

**Situação atual:** diagnóstico inicial concluído; correções ainda não iniciadas nesta etapa de trabalho.

### Legenda de status

| Status | Significado |
|---|---|
| [ ] Não iniciada | Atividade ainda não começou |
| [~] Em andamento | Atividade em execução |
| [V] Aguardando validação | Implementação realizada, aguardando testes |
| [x] Concluída | Implementação e validação concluídas |
| [!] Bloqueada | Existe impedimento que precisa ser resolvido |

**Importante:** revisão concluída não significa correção concluída. Os dois estados devem ser acompanhados separadamente.

---

## 2. PRIORIDADE P0 — SEGURANÇA CRÍTICA

Objetivo: eliminar os riscos que podem permitir execução não autorizada ou comprometer o controle de acesso antes da liberação para clientes.

### P0.1 — Webhook Telegram

- [x] Revisar `api/telegram-webhook.js`
- [x] Revisar `api/_webhookGuard.js`
- [x] Identificar processamento de sessões por GET sem autenticação
- [ ] Separar processamento de sessões do webhook público
- [ ] Implementar autenticação específica para processamento agendado
- [ ] Validar método HTTP antes de executar operações
- [ ] Criar testes para requisições não autorizadas
- [ ] Validar processamento legítimo de atualizações do Telegram
- [ ] Validar em ambiente de homologação

**Critério de conclusão:** nenhuma requisição pública sem autenticação apropriada pode disparar operações administrativas ou processamento de sessões.

### P0.2 — Proteção de rotas e perfil de usuário

- [x] Revisar `src/components/RotaProtegida.jsx`
- [x] Revisar `src/contexts/AuthContext.jsx`
- [x] Identificar liberação de acesso com perfil ausente
- [ ] Definir estados explícitos de carregamento e validade do perfil
- [ ] Bloquear acesso quando o perfil não existir
- [ ] Bloquear acesso quando houver erro na leitura do perfil
- [ ] Validar usuários inativos
- [ ] Revisar comportamento de `RotaAdmin.jsx`
- [ ] Testar usuário autenticado sem documento em `usuarios`
- [ ] Testar usuário inativo
- [ ] Testar usuário ativo e válido
- [ ] Testar usuário sem permissão administrativa

**Critério de conclusão:** somente usuários autenticados com perfil válido e ativo podem acessar a área correspondente às suas permissões.

### P0.3 — Isolamento entre empresas

- [x] Revisar estrutura inicial de `firestore.rules`
- [x] Revisar testes de isolamento existentes
- [ ] Mapear todas as coleções com `empresaId`
- [ ] Revisar operações de leitura entre empresas
- [ ] Revisar operações de criação entre empresas
- [ ] Revisar operações de atualização entre empresas
- [ ] Revisar operações de exclusão entre empresas
- [ ] Testar tentativa de acesso cruzado com dois usuários de empresas diferentes
- [ ] Validar regras com Firebase Emulator
- [ ] Validar permissões de Super Admin

**Critério de conclusão:** usuários comuns não conseguem acessar ou modificar registros de outra empresa, mesmo manipulando requisições no cliente.

---

## 3. PRIORIDADE P1 — SEGURANÇA E INTEGRIDADE

### P1.1 — Aceite de convites

- [x] Revisar `api/aceitar-convite.js`
- [x] Revisar `src/services/authService.js`
- [x] Identificar ausência de validação de e-mail verificado
- [ ] Definir política de validação do token de convite
- [ ] Exigir comprovação de propriedade do e-mail
- [ ] Validar expiração e uso único do convite
- [ ] Impedir associação indevida de contas existentes
- [ ] Revisar atribuição de empresa e papel
- [ ] Criar testes de segurança do fluxo
- [ ] Validar aceite legítimo e tentativas inválidas

**Critério de conclusão:** somente o destinatário autorizado pode aceitar o convite, respeitando empresa, validade e papel definido.

### P1.2 — Firestore Security Rules

- [x] Revisar regras de usuários
- [x] Identificar atualizações administrativas sem lista de campos permitidos
- [x] Revisar regras de convites
- [x] Identificar atualizações excessivamente permissivas
- [x] Revisar solicitações de desbloqueio
- [x] Identificar ausência de vínculo obrigatório entre solicitante e empresa
- [ ] Definir campos permitidos por operação
- [ ] Restringir transições de estado
- [ ] Validar vínculo entre usuário e empresa
- [ ] Impedir alterações administrativas indevidas
- [ ] Criar testes negativos e positivos
- [ ] Executar testes com Firebase Emulator

**Critério de conclusão:** cada operação permite somente os campos e transições necessários para o papel autorizado.

### P1.3 — Gerenciamento de usuários e equipe

- [x] Revisar `src/services/equipeService.js`
- [x] Revisar `src/pages/Equipe.jsx`
- [x] Identificar inconsistência na identificação do próprio usuário
- [x] Identificar contexto de ator opcional em operações administrativas
- [ ] Padronizar identificação do usuário autenticado
- [ ] Validar permissões no serviço e nas Rules
- [ ] Impedir autodesativação ou autoremoção indevida
- [ ] Validar usuário de destino na redistribuição de negócios
- [ ] Revisar criação e remoção de membros
- [ ] Validar consistência entre Auth e Firestore
- [ ] Criar testes de permissões administrativas

**Critério de conclusão:** operações de equipe respeitam empresa, identidade, papel e estado do usuário.

### P1.4 — Solicitações de desbloqueio

- [x] Revisar criação de solicitações
- [x] Revisar aprovação
- [x] Revisar recusa
- [x] Identificar ausência de transação na aprovação
- [x] Identificar uso potencial de dados antigos do cliente
- [ ] Validar dados diretamente no Firestore
- [ ] Exigir vínculo entre solicitante e empresa
- [ ] Validar estado pendente antes da decisão
- [ ] Tornar aprovação consistente e atômica
- [ ] Registrar auditoria de forma confiável
- [ ] Criar testes de concorrência e permissões

**Critério de conclusão:** uma solicitação só pode ser decidida por administrador autorizado, com dados atuais e transição válida.

### P1.5 — Exclusão de empresas

- [x] Revisar `src/services/empresaService.js`
- [x] Confirmar proteção por Super Admin no serviço
- [x] Identificar exclusão apenas do documento principal
- [x] Identificar auditoria posterior à exclusão
- [ ] Definir política de exclusão de empresa
- [ ] Definir tratamento dos dados relacionados
- [ ] Avaliar exclusão lógica e período de retenção
- [ ] Implementar operação consistente
- [ ] Validar registro de auditoria
- [ ] Criar testes para permissões e integridade

**Critério de conclusão:** exclusão ou desativação da empresa segue uma política documentada, preservando integridade, rastreabilidade e requisitos de retenção.

### P1.6 — Webhooks e idempotência

- [x] Revisar webhook WhatsApp
- [x] Revisar webhook Telegram
- [x] Revisar mecanismo de idempotência
- [x] Identificar registro do evento antes do processamento
- [x] Definir estados de evento/efeitos CRM/entrega para WhatsApp
- [x] Cobrir recuperação de reservas e reprocessamento WhatsApp sem repetir efeitos CRM
- [ ] Concluir recuperação segura de eventos no Telegram
- [ ] Avaliar colisões de identificadores
- [ ] Avaliar limpeza de eventos antigos
- [x] Criar testes unitários WhatsApp de duplicidade, falha parcial de lote e entrega da resposta com dependências simuladas
- [ ] Validar assinaturas e payloads contra serviços reais em homologação

**Limites WhatsApp:** estados `enviando` e `indeterminada` não são reenviados automaticamente; exigem reconciliação. Ainda não há validação em Firestore/Graph API reais nem em implantação Vercel.

**Critério de conclusão:** eventos duplicados não geram operações repetidas e eventos que falham podem ser recuperados com segurança.

### P1.7 — Contrato de autorização e Super Admin

- [x] Identificar diferença entre `superAdmin` e `isSuperAdmin`
- [x] Revisar `serviceContext.js`
- [x] Revisar `api/_auth.js`
- [ ] Definir contrato único de contexto de autenticação
- [ ] Padronizar identificação de Super Admin
- [ ] Validar permissões no frontend e backend
- [ ] Criar testes de autorização

**Critério de conclusão:** todas as camadas reconhecem as permissões a partir de uma política consistente e validada.

---

## 4. PRIORIDADE P2 — QUALIDADE E ESTABILIDADE

### P2.1 — Testes automatizados

- [x] Levantar testes existentes
- [x] Confirmar execução de `npm test`
- [x] Identificar ausência do Firebase CLI no ambiente analisado
- [ ] Preparar execução reproduzível do Firebase Emulator
- [ ] Ampliar testes de integração
- [ ] Testar endpoints de API
- [ ] Testar fluxos de autenticação
- [ ] Testar permissões de equipe
- [ ] Testar operações críticas de negócio
- [ ] Configurar execução automatizada no CI

### P2.2 — ESLint e React

- [x] Executar `npm run lint`
- [x] Identificar 17 erros de `react-hooks/set-state-in-effect`
- [ ] Revisar cada ocorrência individualmente
- [ ] Corrigir problemas reais de efeitos
- [ ] Executar novamente o lint
- [ ] Confirmar ausência de regressões

### P2.3 — Performance

- [x] Executar build de produção
- [x] Identificar bundle principal acima de 500 kB
- [ ] Mapear dependências pesadas
- [ ] Avaliar divisão de código
- [ ] Avaliar carregamento sob demanda
- [ ] Revisar carregamento de bibliotecas de PDF
- [ ] Medir impacto das melhorias
- [ ] Validar build final

### P2.4 — Ambientes e CI

- [x] Revisar `vercel.json`
- [x] Identificar ausência de Firebase CLI no ambiente analisado
- [ ] Revisar configuração de homologação
- [ ] Revisar variáveis de ambiente
- [ ] Garantir proteção de credenciais
- [ ] Preparar pipeline de testes
- [ ] Validar build e testes antes de deploy

---

## 5. PRIORIDADE P3 — GOVERNANÇA E EVOLUÇÃO

- [ ] Revisar política de privacidade e LGPD
- [ ] Definir política de retenção de dados
- [ ] Definir política de exclusão e exportação
- [ ] Revisar logs e auditoria
- [ ] Implementar monitoramento de erros
- [ ] Definir alertas operacionais
- [ ] Revisar limites e planos SaaS
- [ ] Revisar fluxo de cobrança
- [ ] Documentar procedimentos operacionais
- [ ] Preparar processo de suporte e incidentes

---

## 6. CRITÉRIOS PARA LIBERAÇÃO A CLIENTES

- [ ] Nenhuma falha P0 pendente
- [ ] Riscos P1 de segurança resolvidos ou formalmente tratados
- [ ] Isolamento entre empresas testado
- [ ] Autenticação e autorização validadas
- [ ] Firestore Rules testadas
- [ ] Webhooks protegidos e testados
- [ ] Fluxos críticos de cadastro e convite validados
- [ ] Backup e recuperação avaliados
- [ ] Ambiente de homologação disponível
- [ ] Build de produção validado
- [ ] Testes automatizados executados
- [ ] Monitoramento básico preparado
- [ ] Política de privacidade e tratamento de dados revisada

**A liberação não deve ocorrer enquanto houver falhas críticas de segurança sem tratamento.**

---

## 7. REGISTRO DE ATIVIDADES

Cada atividade concluída deve gerar um registro com:

- Data:
- Módulo:
- Prioridade:
- Atividade:
- Status da revisão:
- Status da correção:
- Arquivos envolvidos:
- Testes executados:
- Resultado:
- Pendências:
- Próxima atividade:

---

## 8. REGRAS DE ATUALIZAÇÃO

1. Atualizar este cronograma ao concluir cada revisão ou correção.
2. Não marcar revisão como concluída sem evidências.
3. Não marcar correção como concluída sem testes.
4. Registrar problemas descobertos durante a execução.
5. Não apagar atividades concluídas.
6. Alterações de prioridade devem ser justificadas.
7. Preservar o histórico de execução.
8. Não realizar alterações destrutivas sem autorização.
9. Revisar o estado do Git antes de iniciar cada módulo.
10. Atualizar a data da última modificação do documento.

---

## 9. PRÓXIMA ATIVIDADE

**Módulo:** Webhook Telegram  
**Prioridade:** P0  
**Status da revisão:** Concluída  
**Status da correção:** Não iniciada  

**Próxima ação:** separar o processamento de sessões ociosas do endpoint público do webhook e implementar proteção específica para sua execução.
