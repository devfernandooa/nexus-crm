# Bootstrap inicial de identidade — homologação

## Estado nesta etapa

A ferramenta local está implementada em `scripts/homolog-identity-bootstrap.mjs`. O destino é fixo em `nexus-crm-homolog`; ela não é endpoint HTTP, não é chamada pelo cadastro e não foi executada contra Firebase nesta etapa. O `--dry-run` é o padrão. A ferramenta exige um arquivo explícito de service account fora do repositório, HMAC de identidade e versão configurados no ambiente do processo; recusa ADC, Emulator, proxy e configuração Firebase paralela.

O Admin SDK valida o projeto da credencial antes da inicialização. A ferramenta também consulta a configuração administrativa da Identity Toolkit e enumera provedores locais, OIDC e SAML. Se não conseguir provar o bloqueio exigido, aborta sem atestar cobertura. A leitura de `signIn` usa a API administrativa documentada `projects.getConfig`; o inventário de provedores usa os recursos administrativos `defaultSupportedIdpConfigs` e `listProviderConfigs`.

## Pré-requisitos para uma futura execução H.4

1. Confirmar no Console Firebase o projeto `nexus-crm-homolog`, as Rules/índices e que nenhuma outra rotina Admin está criando usuários durante a janela.
2. Manter todos os métodos de entrada públicos desabilitados durante o inventário inicial. O programa verifica e recusa configuração incompleta ou habilitada.
3. Disponibilizar em arquivo local protegido, fora do repositório, a service account exclusiva do projeto. Definir `NEXUS_HOMOLOG_ADMIN_CREDENTIAL_FILE` com caminho absoluto; não usar ADC nem credenciais da Vercel.
4. Disponibilizar à execução o mesmo `NEXUS_IDENTITY_HMAC_SECRET` e `NEXUS_IDENTITY_HMAC_KEY_VERSION` já usados pela aplicação. O repositório não contém cópia do HMAC da Vercel e a ferramenta não tenta recuperá-lo. Sem acesso seguro à mesma chave, parar; eventual rotação exige autorização específica.
5. Definir `FIREBASE_PROJECT_ID=nexus-crm-homolog`, conferir que variáveis de projeto Admin coincidem e fornecer `NEXUS_HOMOLOG_FIREBASE_WEB_API_KEY` para que Firebase Auth envie os e-mails de redefinição de senha e verificação. A Web API key não substitui credencial Admin.
6. Executar primeiro sem argumentos. A saída informa somente contagens, nunca e-mails, UIDs, credenciais ou digest.

## Sequência controlada

Todos os comandos abaixo são instruções futuras; não foram executados nesta etapa.

```powershell
node scripts/homolog-identity-bootstrap.mjs
node scripts/homolog-identity-bootstrap.mjs --initialize-coverage --confirm-project=nexus-crm-homolog --confirm-operation=initialize-coverage
```

O inventário inicial é paginado em Auth e nas coleções `usuarios`, `empresas`, `identityEmailKeys` e `identityEmailKeyCoverage`. Qualquer registro existente, inconsistência ou lock faz a ferramenta abortar sem excluir dados nem inventar cobertura. O marcador inicial mantém `maintenanceLock` ativo; a atestação não libera escritores.

Para criar o primeiro Root, o operador habilita temporariamente **somente e-mail/senha** no Console; telefone, anônimo, provedores padrão, OIDC e SAML permanecem desabilitados. Essa janela mantém o lock Firestore ativo, portanto escritores de identidade do Nexus seguem bloqueados. Em seguida, o operador define `NEXUS_HOMOLOG_ROOT_EMAIL` no processo e executa:

```powershell
node scripts/homolog-identity-bootstrap.mjs --start-root --confirm-project=nexus-crm-homolog --confirm-operation=start-root
```

A ferramenta cria um UID aleatório associado ao `runId` persistido sob o lock, sem senha e sem `emailVerified`. Firebase Auth envia ao endereço informado um e-mail de redefinição de senha e um e-mail de verificação. O operador não recebe links ou tokens na saída. A conta sem perfil não passa a ser um usuário autorizado no Nexus. A chamada pode ser repetida para retomar o mesmo UID; uma conta preexistente ou com UID divergente nunca é adotada.

Após o Root configurar a senha e concluir a verificação por e-mail, o operador desabilita novamente **todos** os provedores públicos e executa:

```powershell
node scripts/homolog-identity-bootstrap.mjs --finalize-root --confirm-project=nexus-crm-homolog --confirm-operation=finalize-root
```

A finalização exige a mesma operação/UID/e-mail, `emailVerified === true`, Auth habilitado, nenhuma outra conta Auth/perfil/empresa/reserva, cobertura e HMAC coerentes. Perfil Root e reserva global HMAC são gravados pela mesma transação. Apenas depois da reconciliação, a ferramenta preserva claims existentes e aplica `superAdmin: true`; confere novamente o estado final e conclui cobertura, removendo o lock. O operador pode então reabilitar os provedores aprovados para homologação.

## Estados e recuperação

- **Sem marcador:** apenas dry-run e `initialize-coverage` são possíveis; a inicialização só aceita inventário comprovadamente vazio.
- **`coverage_locked`:** cobertura inicial atestada para zero perfis legados; lock ativo. Retomada usa os dados de operação persistidos, não cria uma nova operação.
- **`auth_creation_pending` / `awaiting_email_verification`:** a identidade Auth pertence ao UID aleatório da operação; `start-root` repetido recupera criação interrompida e reenvia os e-mails somente se o usuário ainda não estiver verificado.
- **Transação de perfil/reserva:** atomicidade Firestore; repetição para o mesmo UID é idempotente pelo helper de identidade. Colisão ou divergência aborta.
- **Claim aplicada, atestação ainda bloqueada:** `finalize-root` pode ser repetido com a mesma operação; não remove contas nem claims automaticamente.
- **`complete`:** nova repetição de finalização valida Auth, perfil, reserva e claim, e retorna sucesso sem gravação.
- **Estado divergente:** o lock não expira automaticamente nem é liberado. Não excluir Auth, não remover claims e não inventar cobertura; requer diagnóstico e autorização humana para recuperação.

O Firestore lock coordena os escritores do Nexus, mas não impede chamadas Admin externas. Por isso, a credencial de homologação precisa ser exclusiva, IAM restrito e outras rotinas Admin devem ficar paradas durante o bootstrap. O bloqueio de todos os provedores impede cadastro público durante inventário/finalização; durante o passo de e-mail/senha, a cobertura permanece travada e qualquer cadastro Auth inesperado é detectado na reconciliação final, que aborta sem liberar os escritores. O Admin SDK usado pela ferramenta não configura provedores nem altera Rules.

## Testes e limites

Testes unitários validam projeto/credencial/HMAC, rejeição de ADC/Emulator, confirmação de escrita, modos de provedores e inventário inicial vazio. A integração `tests/integration/homolog-identity-bootstrap.emulator.test.js` chama as funções de fluxo compartilhadas pelo CLI e valida Auth/Firestore Emulator sintéticos. Ela não valida a API administrativa remota de configuração de provedores, que o Emulator não implementa; essa dependência exige verificação autorizada em H.4.

Não usar a ferramenta em produção. Não executar antes de confirmar a disponibilidade segura da mesma chave HMAC da Vercel e os pré-requisitos do Console. A validação remota, a criação real do Root e a execução do bootstrap não fazem parte da H.2; testes locais não comprovam o projeto Firebase remoto.

## Validação H.2.1 (2026-12-13)

- A causa da indisponibilidade reportada na H.2 foi a verificação do artefato Auth como se fosse um JAR separado. Na versão local da Firebase CLI, o Auth Emulator está integrado ao pacote (`lib/emulator/auth/server.js`). O artefato foi encontrado localmente; Firestore Emulator também estava no cache. Nenhum download ou instalação foi realizado.
- A harness `scripts/e2e/run.mjs` foi executada em sandbox com `demo-nexus-e2e`, Auth e Firestore em `127.0.0.1`. A opção `--bootstrap-only` permite executar apenas a integração do bootstrap; `--skip-concurrency` omite as dez repetições gerais reservadas à H.3.
- `tests/integration/homolog-identity-bootstrap.emulator.test.js` agora chama as funções de fluxo compartilhadas pelo CLI. Testa dry-run sem gravação, disputa de lock, inventário incompatível, conta Auth preexistente, retomada após falha Auth, custom token com Auth Emulator, reset e verificação OOB, signup externo durante a janela, HMAC divergente, perfil/reserva atômicos, falhas antes e depois do claim, reconciliação e repetição idempotente.
- O leitor da configuração administrativa Auth é injetado no teste porque `projects.getConfig` e listagem de provedores são APIs remotas, fora do suporte do Emulator. O envio OOB e o login custom token usam Auth Emulator; os códigos OOB são obtidos pelo endpoint local de inspeção do Emulator. A camada REST de troca de custom token usada em produção é substituída no teste pelo SDK Firebase conectado ao Auth Emulator.
- Validação: integração isolada do bootstrap 1/1; backfill 3/3; lock de manutenção 3/3; suíte Vitest geral 423/423 em 36 arquivos; Playwright 2/2; build isolado aprovado; ESLint direcionado aprovado; comando externo `node scripts/e2e/run.mjs --skip-concurrency` terminou com código 0.
- Compatibilidade Spark: a documentação Firebase lista Authentication entre os recursos geralmente disponíveis no Spark e documenta quotas para e-mails de ação. Os endpoints `projects.getConfig` e `defaultSupportedIdpConfigs.list` estão documentados no Identity Platform Admin REST API e requerem `firebaseauth.configs.get`; a documentação consultada não declara explicitamente o plano de cobrança necessário para essas leituras. Portanto, disponibilidade em Spark permanece a confirmar no projeto de homologação, sem upgrade ou chamadas remotas nesta etapa.
- HMAC real, permissão IAM e configuração remota Auth permanecem pendentes de verificação autorizada em H.4. H.3 não foi iniciada.

## Roteiro H.4 — checklist executável, não executado

Este roteiro é futuro. Leituras remotas exigem autorização operacional para H.4; comandos mutáveis exigem autorização específica de publicação/bootstrap. Nenhum passo abaixo foi executado durante H.3.

### Preflight somente leitura

1. No Console Firebase, confirmar visualmente o ID `nexus-crm-homolog`, plano, domínios autorizados, provedores, aplicativo Web e permissões mínimas da service account. Não copiar chaves para o repositório ou chat. Suspender outros processos/operadores Admin durante o bootstrap.
2. Obter a mesma chave HMAC/version usada pelos escritores de identidade por fonte de segredos aprovada. Não usar `vercel env pull`, logs ou histórico de terminal. Se a mesma chave não puder ser obtida, parar; rotação exige nova autorização após comprovar que não há reservas, cobertura ou dependências associadas à chave antiga.
3. Definir apenas no ambiente do processo local: `NEXUS_HOMOLOG_ADMIN_CREDENTIAL_FILE` para arquivo protegido fora do repositório; `FIREBASE_PROJECT_ID=nexus-crm-homolog`; `NEXUS_IDENTITY_HMAC_SECRET` e `NEXUS_IDENTITY_HMAC_KEY_VERSION` para a mesma chave/version; e `NEXUS_HOMOLOG_FIREBASE_WEB_API_KEY` somente para iniciar o Root. Nunca incluir valores secretos em comandos, arquivos ou logs.
4. Executar o dry-run, que só lê configuração e inventário e reporta contagens redigidas:

   ```powershell
   node scripts/homolog-identity-bootstrap.mjs
   ```

   Confirmar projeto fixo, configuração Auth verificável, inventário vazio e nenhum lock existente. Qualquer divergência encerra a operação; não limpar dados para satisfazer o preflight.
5. No Console, comprovar que nenhum provedor público está habilitado e que a aplicação Vercel não foi exposta. O Emulator não comprova `projects.getConfig`, permissões IAM, plano Spark, proteção de Preview ou valores do painel.

### Passos mutáveis — autorização específica necessária

1. Antes do bootstrap ou abertura da aplicação, publicar Rules e índices separadamente apenas no projeto explicitamente indicado. Conferir o projeto antes de confirmar:

   ```powershell
   firebase deploy --config firebase.homolog.json --project nexus-crm-homolog --only firestore:rules
   firebase deploy --config firebase.homolog.json --project nexus-crm-homolog --only firestore:indexes
   ```

   Depois, verificar a versão no Console Firebase. Não usar alias default nem omitir `--project`.
2. Manter provedores desativados e inicializar cobertura vazia, adquirindo o lock global:

   ```powershell
   node scripts/homolog-identity-bootstrap.mjs --initialize-coverage --confirm-project=nexus-crm-homolog --confirm-operation=initialize-coverage
   ```

   Confirmar `coverage_locked`. Pausar APIs, scripts, seeds, backfills e qualquer escritor Admin externo enquanto o lock existir.
3. Proteger o Preview por controle de acesso Vercel e mantê-lo fechado a externos. No Console Firebase, habilitar temporariamente somente e-mail/senha; manter telefone, anônimo, provedores sociais, OIDC e SAML desabilitados. Definir `NEXUS_HOMOLOG_ROOT_EMAIL` no ambiente seguro e executar:

   ```powershell
   node scripts/homolog-identity-bootstrap.mjs --start-root --confirm-project=nexus-crm-homolog --confirm-operation=start-root
   ```

   O destinatário Root conclui redefinição de senha e verificação de e-mail. Repetir somente para retomar a mesma operação/UID; nunca adotar conta preexistente.
4. Desativar novamente todos os provedores de entrada. Confirmar no Console que nenhum cadastro adicional ocorreu e finalizar:

   ```powershell
   node scripts/homolog-identity-bootstrap.mjs --finalize-root --confirm-project=nexus-crm-homolog --confirm-operation=finalize-root
   ```

   Exigir `status=complete`; executar dry-run e confirmar contagens esperadas (um Root, nenhum tenant, uma reserva e cobertura completa). Não reabrir cadastro público: o provedor e-mail/senha não separa login de criação pública. Smoke de UI autenticada depende de acesso protegido e decisão explícita sobre cadastro sem perfil.
5. Se uma etapa falhar, manter lock e provedores desativados, Preview fechado. `start-root` e `finalize-root` são retomáveis com a mesma chave, e-mail e operação após conferir estado. Não excluir usuários, remover claims, editar cobertura manualmente nem usar o recuperador local (fixo para Emulator). Lock divergente exige triagem e autorização específica para recuperação homolog.

### Limites de liberação

- O HMAC da Vercel não está disponível localmente e nenhum valor foi lido. Sem a mesma chave, H.4 para antes de qualquer mutação.
- Bloqueio de cadastro e restrição Vercel precisam ser comprovados no Console. `vercel.json` continua desabilitando deploy Git da branch `developer`; não alterá-lo sem autorização específica.
- Telegram segue limitado a um tenant por implantação. Em homolog, `TELEGRAM_EMPRESA_ID` deve apontar somente ao tenant de testes; nunca usar bot, token ou tenant de produção.
- Não configurar integrações reais WhatsApp/Telegram no primeiro smoke. Sem credenciais exclusivas e destino de teste, mantê-las desabilitadas.
## Validação H.3 — integração local (2026-12-13)

- Revisão integrada cobriu guards de destino, Firebase Client/Admin, Rules, índice HMAC de identidade, locks, Root, cadastro, convites, equipe, provisionamento, Vercel e integrações externas. Nenhuma chamada a Firebase real ou credencial real foi usada. `firebase.homolog.json` foi validado localmente: contém somente Rules e índices Firestore.
- A primeira execução integral interrompida revelou contaminação determinística do marcador `identityEmailKeyCoverage/legacyProfiles`: o teste `provisionar-empresa.emulator.test.js` sobrescrevia um marcador existente e não o removia. O fixture foi corrigido para preservar cobertura preexistente e remover somente marcador de teste que criou.
- O Auth Emulator respondeu sucesso ao REST `signInWithCustomToken` sem `localId`. O bootstrap deixou de depender desse campo de resposta e valida o UID de `idToken` com `Admin Auth.verifyIdToken` antes de solicitar os e-mails OOB. A integração usa Auth Emulator real para a troca REST; os unitários cobrem status HTTP, JSON incompleto, rede, URL, método, timeout e redaction.
- Validação focada: 17/17 testes de bootstrap; 38/38 testes unitários focados de bootstrap/provisionamento; ESLint direcionado aprovado. A integração de bootstrap no Auth/Firestore Emulator passou 1/1.
- Harness completa `node scripts/e2e/run.mjs`: 10/10 repetições em cinco grupos — bootstrap contra escritor, lock/recuperação, reserva global, placeholders/equipe e disputa convite/provisionamento. Foram 110 execuções de casos focados, todas aprovadas, sem flakiness observada. Integrações adicionais: bootstrap 1/1, backfill 3/3 e manutenção 3/3. A suíte geral unitária/Rules/integração passou 432/432 em 36 arquivos; Playwright 2/2; ESLint direcionado e build isolado aprovados. O build mantém aviso de chunk >500 kB e SDK imprime aviso de `credentials` depreciado. O processo externo encerrou naturalmente com código 0.
- Emuladores Auth/Firestore e Vercel Dev usaram somente loopback e `demo-nexus-e2e`; Playwright confirmou IDs de projeto e hosts de Emulator nos perfis sintéticos. Todas as portas E2E estavam livres ao final. Nenhum deploy, publicação de Rules/índices, bootstrap remoto ou alteração real foi executado.
- A sandbox desta execução tinha owner marker consistente e foi limpa pelo guard até restar apenas `tmp\Intel`. A remoção segura adicional retornou `EPERM`; não foram alteradas permissões nem forçada exclusão. O diretório é exclusivo da execução e não há listeners E2E.
- SHA-256 dos arquivos protegidos e dos arquivos de ambiente permaneceu igual à linha de base H.2.1; conteúdo de `.env*` não foi lido. `git diff --check` continua falhando somente pelos espaços em branco preexistentes em `src/index.css`; não foram corrigidos.
- `docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md` contém o roteiro sequencial H.4, ainda não executado: leituras remotas exigem autorização operacional; deploy/bootstrap exigem autorizações específicas. HMAC real, IAM, plano Spark, configurações do Console, proteção Vercel e existência do projeto remoto continuam sem comprovação local. Sem acesso seguro à mesma chave HMAC, H.4 deve parar antes de mutações.
- Limitação preservada: o cadastro público não deve ser aberto; provedor e-mail/senha não separa login de auto-cadastro. Telegram segue um tenant por implantação. Integrações WhatsApp/Telegram reais permanecem desabilitadas no primeiro smoke sem credenciais e destinos exclusivos de teste.

## H.4.1.1 — hardening local do bootstrap (2026-12-13)

- `listProviderConfigs` usa `maxResults: 100`, percorre todas as páginas e aborta diante de resposta inconsistente ou token repetido. A paginação REST dos provedores também valida a forma da resposta e detecta repetição de token.
- As verificações de configuração exigem explicitamente `client.permissions.disabledUserSignup=true`, `disabledUserDeletion=true` e `emailPrivacyConfig.enableImprovedEmailPrivacy=true`, tanto com cadastro congelado quanto durante a janela de Root. A janela Root permite e-mail/senha habilitado somente com o auto-cadastro bloqueado.
- Para os campos booleanos escalares documentados de `signIn`, ausência é interpretada como default proto3 `false` somente nos caminhos enumerados no código; `null` e tipos incorretos bloqueiam. Provedores externos continuam exigindo `enabled=false` explícito.
- Revalidação da configuração ocorre imediatamente antes de criar a conta Auth e antes das operações de finalização/claim. A integração Emulator usa as asserções reais com leitor da configuração administrativa simulado; não comprova a configuração remota do projeto.
- Validação local: unitários de bootstrap 18/18; ESLint direcionado aprovado; integração bootstrap Auth/Firestore Emulator 1/1, incluindo bloqueio de Root quando signup está habilitado. Harness ampla: 36 arquivos e 433 testes aprovados; build isolado aprovado com aviso de chunk >500 kB. Playwright 1/2: o fluxo isolado passou, mas o fluxo abrangente expirou após 15 s em uma chamada concorrente a `/api/provisionar-empresa`; harness encerrou com código 1. Essa falha permanece pendente e não foi atribuída ao bootstrap sem evidência.
- Nenhum serviço Firebase remoto foi consultado; nenhum segredo, HMAC real, configuração, Rules ou dado remoto foi alterado.

### Encerramento H.4.1.1 — validação local (2026-12-13)

- O timeout original de 15 s no POST concorrente não teve causa comprovada. Uma execução focalizada do cenário completo não reproduziu esse timeout; falhou depois por timeout do teste/teardown, com `DEADLINE_EXCEEDED` do Firestore Emulator durante limpeza. A harness completa subsequente passou, o que demonstra não reprodução sob execução integral, mas não explica a falha anterior.
- O relógio UTC do Node ficou dentro do intervalo das duas amostras do Windows (diferença de aproximadamente 252 ms em relação à primeira amostra); não há evidência de desvio relevante no processo. Não foi repetida autenticação OAuth nem usada credencial administrativa.
- A semântica Proto3 foi aplicada somente aos booleanos escalares documentados: `signIn.email.enabled`, `signIn.phoneNumber.enabled`, `signIn.anonymous.enabled` e `signIn.allowDuplicateEmails`. Ausência do escalar equivale ao default `false` no modelo proto3 de presença implícita; ausência, `null` ou tipo inválido nos objetos-pai `signIn`, `email`, `phoneNumber` ou `anonymous` continua bloqueando. `disabledUserSignup=true`, `disabledUserDeletion=true` e `emailPrivacyConfig.enableImprovedEmailPrivacy=true` seguem explícitos e obrigatórios. Referências oficiais: https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config ; https://docs.cloud.google.com/identity-platform/docs/reference/rpc/google.cloud.identitytoolkit.admin.v2 ; https://protobuf.dev/programming-guides/proto3/ .
- Validação final: unitários focados 29/29; integração bootstrap Auth/Firestore Emulator 1/1; suíte isolada 434/434 em 36 arquivos; Playwright 2/2, incluindo o cenário abrangente de provisionamento; build isolado aprovado; ESLint direcionado aprovado. Harness completa com `--skip-concurrency` encerrou naturalmente com código externo 0. Repetições dedicadas de concorrência não foram executadas, pois os mecanismos de lock/transação não mudaram.
- Build manteve o aviso de chunk acima de 500 kB; SDK manteve aviso de `credentials` depreciada. `git diff --check` segue falhando apenas no whitespace preexistente de `src/index.css`, preservado.
- Auth/Firestore Emulator, Vercel Dev e projeto sintético `demo-nexus-e2e` foram usados localmente. A execução focalizada deixou somente `tmp\\Intel` por `EPERM`; não houve exclusão forçada nem mudança de permissões. Todas as portas verificadas ficaram livres após a harness. Os hashes SHA-256 dos arquivos protegidos (`public/version.json`, configurações Firebase, índices, log e `.env*`) permaneceram iguais à linha de base; nenhum conteúdo `.env` foi lido.
- Nenhuma chamada ao Firebase remoto foi feita. A semântica do contrato REST remoto foi fundamentada pelo esquema oficial, mas configuração IAM/Auth efetiva do projeto de homologação permanece fora desta validação local.
### H.4.2 — pré-verificação remota para regularização HMAC (2026-12-13)

- Operador confirmou ausência de outros escritores Admin durante esta janela. Branch local `developer`; nenhuma alteração preexistente foi descartada.
- A credencial local foi validada sem imprimir caminho ou chave: arquivo regular fora do repositório, proprietário correspondente ao usuário atual, sem ACE de leitura para Everyone/Authenticated Users/Users; `project_id` e domínio da service account correspondem a `nexus-crm-homolog`; token Admin foi obtido.
- Consulta REST Auth confirmou `disabledUserSignup=true`, `disabledUserDeletion=true`, `enableImprovedEmailPrivacy=true`, email sign-in desabilitado, `allowDuplicateEmails=false`, zero provedores enumerados e zero habilitados. A validação fail-closed da H.4.1.1, contudo, falha porque os objetos `signIn.phoneNumber` e `signIn.anonymous` estão ausentes. A ausência de objeto-pai não é convertida em booleano `false`; essa precondição impede geração e rotação do HMAC. Auth não foi alterado.
- Inventário remoto paginado completo: zero usuários Auth/claims Root, perfis, empresas, chaves de identidade, documentos de cobertura, locks, operações de bootstrap ou operações de manutenção.
- Vercel CLI confirmou `devfernandooa/nexus-crm`, repositório Git conectado `devfernandooa/nexus-crm` e branch de produção `main`. Os HEADs remotos `developer`/`main` coincidiram com os refs locais de rastreamento. O `vercel.json` no HEAD remoto de `developer` contém regra `* = false`, `main = true`; como `developer` não tem exceção positiva, deploy Git automático dessa branch está desabilitado pela configuração versionada aplicável. Inspeção de projeto/variáveis foi feita em modo leitura.
- Metadados Vercel das variáveis foram consultados sem valores: HMAC `Secret`, versão `Config`, ambas exclusivamente em `Preview (developer)`. Nenhuma variável foi atualizada. A primeira chamada CLI sem acesso de rede retornou `fetch failed`; as chamadas autenticadas de leitura subsequentes, com permissão de rede, concluíram.
- Nenhuma chave foi gerada ou armazenada; versão 2 não foi aplicada; nenhum bootstrap, lock ou escrita Firebase/Vercel ocorreu. A rotação permanece bloqueada até que a ausência dos objetos Auth seja resolvida por procedimento autorizado e a validação completa passe. Nenhum valor secreto foi registrado.
### H.4.2 — análise da ausência dos objetos Auth (2026-12-13)

- A configuração real retornou `signIn` e `signIn.email`, mas omitiu os objetos `signIn.phoneNumber` e `signIn.anonymous`. Os booleanos de controles obrigatórios e provedores previamente verificados permanecem conforme registrado acima.
- A API REST oficial define `phoneNumber` e `anonymous` como objetos `PhoneNumber` e `Anonymous`; o esquema RPC os define como campos de mensagem. Proto3 dá presença a campos de mensagem; ProtoJSON emite campos com presença somente quando definidos. Logo, ausência do objeto não estabelece `enabled=false`; representa campo de mensagem não presente e não permite concluir que o provedor esteja desabilitado. Não existe base oficial específica que autorize converter esses objetos ausentes em provedores desabilitados.
- Firebase Admin SDK instalado: `firebase-admin` 14.5.1. O manipulador interno `getProjectConfig()` retorna a resposta sem normalização. O `ProjectConfigManager` público constrói `ProjectConfig`, cujo tipo de resposta não expõe `signIn`; não fornece uma fonte independente para os dois provedores. A enumeração de IdPs OIDC/SAML e default IdPs não substitui a configuração local phone/anonymous.
- Por falta de evidência suficiente, nenhuma alteração de produção/script foi feita e a validação continua fail-closed. A rotação HMAC não ocorreu; nenhuma chave foi gerada, nenhum arquivo secreto foi criado e variáveis Vercel/Firebase não foram alteradas.
- Adicionado teste unitário da forma observada da resposta, verificando bloqueio de objetos-pai ausentes, nulos ou inválidos e bloqueio também na janela Root. Unitários: 19/19; integração isolada Auth/Firestore Emulator: 1/1; ESLint direcionado aprovado. A harness de bootstrap encerrou naturalmente com código externo 0. Não foram repetidos os testes gerais nem concorrência, e não houve acesso Firebase remoto nesta validação local.
- Referências oficiais: [Identity Platform Config REST](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config), [Identity Platform Admin RPC](https://docs.cloud.google.com/identity-platform/docs/reference/rpc/google.cloud.identitytoolkit.admin.v2), [ProtoJSON](https://protobuf.dev/programming-guides/json/) e [guia Proto3](https://protobuf.dev/programming-guides/proto3/).
### H.4.2 — separacao local das precondicoes (2026-12-13)

- `scripts/homolog-identity-bootstrap.mjs` agora separa a validacao da credencial/projeto Admin (`validateAdminEnvironment`) da validacao HMAC usada pelo bootstrap (`validateBootstrapEnvironment`). A nova operacao somente leitura `--verify-hmac-rotation` nao exige variaveis HMAC, exige `disabledUserSignup=true` explicitamente e valida inventario completo e vazio; nao executa writes. Ela reporta explicitamente que writers, consumidores e metadados Vercel nao foram verificados pelo proprio comando.
- `assertPublicSignupFrozen` e `assertRootSetupWindow` continuam intactas e seguem exigindo configuracao verificavel para cobertura e janela Root. O fluxo de inicializacao/finalizacao, lock, reserva, transacao e claims nao foi alterado. A validacao combinada da H.4.2 recusa signup nao comprovado, inventario nao vazio/incompleto, writers ou consumidores nao quiescentes, projeto/branch/ambiente Vercel incorretos, tipos incompatíveis ou escopo diferente de Preview/developer.
- Testes direcionados nesta execucao: unitarios bootstrap 21/21; ESLint nos tres arquivos alterados sem achados; harness `node scripts/e2e/run.mjs --bootstrap-only --skip-concurrency` usou `demo-nexus-e2e`, Auth e Firestore Emulator em loopback, integração 2/2 e encerrou com codigo externo 0. Avisos informativos: opcao `credentials` depreciada no SDK e links OOB do Emulator omitidos pela harness.
- Leitura remota autorizada nao foi concluida. `vercel whoami` falhou com `fetch failed`; a tentativa com permissao ampliada foi rejeitada pela revisao automatica, que interpretou a solicitacao como proibindo acesso remoto. A mesma revisao bloqueou a chamada somente leitura ao Firebase usando credencial Admin, pela mesma interpretacao. Nenhuma rota alternativa foi tentada.
- Por falta de evidencia remota atual sobre inventario, credencial, deployments/consumidores e variaveis Vercel, nenhuma chave foi gerada ou armazenada e nenhuma variavel foi alterada. A H.4.2 permanece bloqueada para regularizacao remota ate a liberacao das consultas autorizadas e aprovacao dos gates. H.4.3 nao foi iniciada.

### H.4.2 — revalidacao remota e bloqueio por deployments Preview (2026-12-13)

- Apos reafirmacao do operador, a consulta somente leitura ao Firebase `nexus-crm-homolog` autenticou com a credencial local e validou correspondencia de projeto/domínio da conta de servico. `disabledUserSignup=true`; inventario paginado reportou zero usuarios Auth, perfis, empresas, reservas, coberturas e locks. Os objetos phone/anonymous nao foram interpretados nem convertidos em `false`.
- Vercel CLI 65.3.1 autenticada como `devfernando`; projeto selecionado foi `devfernandooa/nexus-crm`. A listagem segura confirmou as duas variaveis no filtro Preview/developer: segredo como `Secret`, versao como `Config`; valores nao foram consultados/exibidos.
- A listagem retornou oito deployments: cinco `production` e tres `preview` READY, estes originados de branches de feature anteriores; cada um tinha alias. A inspeção dos tres nao expôs metadados de proteção de acesso. Logo nao foi possível provar que os previews antigos estão inacessíveis ou não consomem a chave anterior. Eles são consumidores potenciais e bloqueiam a rotação; nenhum foi excluído ou desativado.
- A configuração do projeto não expôs metadados de proteção no `project inspect`; o estado remoto atual de bloqueio de deploy Git da branch `developer` também não foi confirmado nesta leitura. O histórico local de `vercel.json` não é evidência remota atual.
- Nenhuma variável foi alterada, nenhuma chave HMAC foi gerada ou gravada, nenhuma configuração Auth foi modificada e nenhum deployment foi alterado. O bloqueio é operacional: proteger/remover ou comprovar inacessíveis os previews antigos exige decisão e validação humana específicas. H.4.3 continua não iniciada.

### H.4.2 — retomada apos auditoria manual Vercel (2026-12-13)

- Branch local `developer`; estado Git preserva alteracoes preexistentes. O HEAD remoto de `developer` foi comparado com `origin/developer` (mesmo commit `6f89c2e6dd91d19a8d8957f61b90ce2ccf5d76be`). O `vercel.json` desse HEAD tem `git.deploymentEnabled['*']=false` e `main=true`, sem excecao positiva para `developer`; portanto deploy Git da branch `developer` esta desabilitado. Relatos anteriores que diziam apenas que `developer` nao tinha excecao e que a branch estava bloqueada descrevem o mesmo resultado efetivo; esta leitura resolve a divergencia.
- Evidencia manual do operador: projeto `nexus-crm`, repo `devfernandooa/nexus-crm`, Vercel Authentication/Require Log In/Standard Protection ativos; nenhum bypass, Shareable Link, excecao de Deployment Protection ou Deploy Hook; Ignored Build Step Automatic e Root Directory `./`. Nenhuma configuracao foi alterada.
- Os tres deployments nao-production READY correlacionam exatamente aos commits/branches `7cf2c81` (`feat/implementa-modulo-de-auditoria`), `8cb01d4` (`feat/contato-duplicado-webhook-whatsapp`) e `9182694` (`feat/contatos-tabela-recompra-paginacao-webhook`); nenhum e `developer`. Cada deployment tem um alias. Requisicoes anonimas sem cookies aos tres aliases retornaram HTTP 302 com destino `vercel.com`, consistente com o login Vercel. As seis tentativas manuais nao podem ser vinculadas uma a uma as capturas porque elas nao incluem os enderecos; a correlacao commit/alias e a verificacao HTTP complementar estao registradas aqui.
- Listagem segura Vercel confirmou `NEXUS_IDENTITY_HMAC_SECRET` como `Secret` e `NEXUS_IDENTITY_HMAC_KEY_VERSION` como `Config` em Preview/developer; ambas estao ausentes nos tres branches feature. Isto prova o escopo atual e reduz a possibilidade de consumo pelos previews antigos, mas nao prova o escopo historico no instante em que cada deployment foi criado.
- Inventario Firebase vazio e `disabledUserSignup=true` foram confirmados em consulta remota anterior nesta mesma H.4.2; nao houve nova consulta nesta retomada. A regularizacao continua condicionada a nova verificacao imediatamente antes de atualizar as variaveis, confirmacao operacional de ausencia de escritores Admin e esclarecimento de que as variaveis nunca estiveram em Preview geral. Nenhuma chave foi gerada e nenhuma variavel foi atualizada. H.4.3 nao iniciada.

### H.4.2 — regularizacao do HMAC concluida (2026-12-13)

- Operador confirmou que nenhum escritor Admin, script ou automacao atuaria durante a operacao e que as variaveis nunca tiveram escopo Preview geral. O historico confirma que os deployments antigos pertencem a branches feature, as variaveis atuais so existem em Preview/developer e os aliases antigos exigem login Vercel. As verificacoes de `vercel.json` remoto developer e os commits estao registradas acima.
- Imediatamente antes da atualizacao, consulta somente leitura ao projeto `nexus-crm-homolog` confirmou credencial/projeto correspondentes, `disabledUserSignup=true` e inventario completo vazio: zero Auth, perfis, empresas, chaves de identidade, coberturas e locks. Consulta posterior confirmou novamente os mesmos controles e contagens. Nenhum registro Firebase foi criado ou alterado.
- Foi gerada exatamente uma chave de 32 bytes (43 caracteres Base64URL canonicos), validada por `api/_identity.js` para key version 2, e armazenada sem newline em `~/.codex/nexus-homolog-hmac-v2/identity-hmac-v2.txt`. O diretorio tem heranca ACL protegida, dono operador e apenas tres entradas Allow (operador, SYSTEM, Administrators); nenhum grupo amplo tem leitura. Conteudo, hash ou valor nao foram registrados.
- Vercel confirmou atualizacao de `NEXUS_IDENTITY_HMAC_SECRET` como Secret e `NEXUS_IDENTITY_HMAC_KEY_VERSION=2` como Config, ambos exclusivamente em Preview/developer. A leitura posterior confirmou presenca e tipos; nenhuma outra variavel foi modificada. A CLI emitiu alerta de heuristica: o nome/valor parece credencial e Config pode ser revelado. O tipo Config foi preservado porque a versao inteira nao e segredo; a documentacao Vercel descreve Config como legivel e Secret como write-only. O alerta nao impediu a atualizacao.
- Mudancas de variaveis Vercel aplicam-se a novos deployments; deployments anteriores nao recebem os novos valores automaticamente, conforme [documentacao Vercel](https://vercel.com/docs/environment-variables). Nenhum deploy foi executado. Portanto, a configuracao Preview/developer esta regularizada, mas nao se afirma que algum runtime/backend em execucao use a chave nova. O bloqueio de deploy Git da `developer` permanece conforme a regra versionada.
- SHA-256 antes/depois permaneceu igual para `public/version.json`, `firebase.json`, `firebase.homolog.json`, `firestore.indexes.json`, `firestore-debug.log` e os tres arquivos `.env*` (nomes e conteudos omitidos). Sem instalacao, deploy, commit, push, alteracao Auth, IAM, Rules, indices ou dados. Testes locais aprovados anteriormente foram reutilizados sem repeticao.
- H.4.2 encerrada quanto a regularizacao segura do segredo e versao. H.4.3 permanece nao iniciada e requer autorizacao humana propria.

### H.4.3.1 — preparo local e preflight remoto (2026-12-13)

- O guard Auth foi ajustado sem inferir `false` para os objetos-pai ausentes `signIn.phoneNumber` e `signIn.anonymous`. Ausencia permanece desconhecida; `null`, tipos/valores invalidos e `enabled=true` explicitamente continuam bloqueando. A aceitacao da ausencia depende dos controles globais explicitos: `disabledUserSignup=true`, `disabledUserDeletion=true` e protecao de enumeracao ativa.
- O provedor de E-mail/senha pode permanecer habilitado com o auto-cadastro global bloqueado. Isso e necessario porque `src/pages/Login.jsx` autentica por `signInWithEmailAndPassword`; desabilitar esse provedor apos criar Root impediria o login operacional do Root. `finalizeRoot` agora revalida o estado controlado de Root, mantendo somente E-mail/senha habilitado e o cadastro global bloqueado. Nenhum ajuste remoto de Auth foi feito.
- Fundamentacao: a referencia Identity Platform Config descreve `disabledUserSignup=true` como bloqueio de novas contas para usuarios finais por qualquer metodo de API. Essa garantia nao substitui controle de Admin SDK: `auth.createUser` e privilegiado e pode criar a conta Root. A documentacao de custom tokens informa que `signInWithCustomToken` cria um registro se o UID ainda nao existir. No codigo Nexus, o unico emissor encontrado e o bootstrap local; ele persiste primeiro um UID aleatorio na operacao bloqueada e emite token somente para esse UID ja criado. Nenhum endpoint publico emite custom tokens. Locks Firestore e Rules nao restringem escritores Admin que nao cooperem; isolamento de escritores Admin continua precondicao operacional para cada fase de escrita.
- Consulta Auth somente leitura em `nexus-crm-homolog`: `disabledUserSignup`, `disabledUserDeletion` e `enableImprovedEmailPrivacy` verdadeiros; objeto `email` presente com escalar `enabled` omitido; objetos-pai phone e anonymous omitidos; escalar `allowDuplicateEmails` omitido; zero configuracoes externas enumeradas e zero habilitadas. Os escalares omitidos seguem somente a interpretacao proto3 ja documentada na H.4.1.1; nenhum objeto-pai ausente foi convertido em desabilitado. O guard revisado aceitou a configuracao.
- `--dry-run` autenticado validou projeto/credencial e guard Auth, enumerou todas as paginas Auth e Firestore, e retornou zero usuarios, perfis, empresas, chaves de identidade, documentos de cobertura e locks. A operacao nao grava nem cria lock. A verificacao `testIamPermissions` confirmou as nove permissoes necessarias a leitura de configuracao/usuarios e a transacoes Firestore: `firebaseauth.configs.get`, `firebaseauth.users.create/get/update`, `datastore.databases.get`, `datastore.entities.create/get/list/update`. Uma chamada inicial com nomes de permissao invalidos retornou HTTP 400; a consulta corrigida, baseada nas permissoes oficiais, concluiu sem alterar IAM.
- Chave local HMAC v2: arquivo existente validado sem exibir valor; 32 bytes, Base64URL canonico, sem newline, aceito por `api/_identity.js`; proprietario operador, pasta com ACL protegida, tres ACEs Allow e nenhum leitor amplo. O `--dry-run` executou com a chave v2 carregada no processo, sem imprimir segredo. Isso nao prova igualdade com runtime Vercel, pois nao houve deployment.
- Validacao local apos as correcoes: unitarios de bootstrap 21/21; ESLint direcionado aprovado; harness `node scripts/e2e/run.mjs --bootstrap-only --skip-concurrency` executou Auth e Firestore Emulator em `127.0.0.1` no projeto `demo-nexus-e2e`, integracao 2/2, encerramento externo natural com codigo 0. A integracao usou provedor Auth simulado com os objetos-pai omitidos; nao representa consulta remota dentro do Emulator. Aviso existente de API `credentials` depreciada.
- Inicializacao de cobertura e criacao Root podem ocorrer em processos separados: a transacao de cobertura grava lock e operacao; `--start-root` retoma pelo owner/run persistidos. O fluxo persiste o UID antes de `createUser`, suporta retomada, exige e-mail verificado, grava perfil/reserva antes da claim e so libera lock apos reconciliacao. Interrupcoes/divergencias mantem o lock para recuperacao controlada. Antes de qualquer escrita remota, exigir nova confirmacao humana de escritor exclusivo, email operacional e acesso ao mailbox para senha/verificacao; nao enviar senha pelo chat.
- Limitacao de produto: com `disabledUserSignup=true`, o cadastro de novas contas do fluxo de convites via `createUserWithEmailAndPassword` tambem fica bloqueado, conforme a protecao global. O fluxo de usuarios convidados nao foi alterado nesta etapa; resolver esse contrato e prerequisito para homologar onboarding multiusuario depois do Root. Nenhuma conta, perfil, cobertura, reserva ou lock foi criado remotamente. H.4.3.2/H.4.3.3 nao iniciadas.

Referencias oficiais: [Identity Platform Config](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config), [Identity Platform IAM](https://docs.cloud.google.com/identity-platform/docs/access-control), [Firebase custom tokens](https://firebase.google.com/docs/auth/admin/create-custom-tokens), [Firebase Admin user management](https://firebase.google.com/docs/auth/admin/manage-users) e [Firebase password authentication](https://firebase.google.com/docs/auth/web/password-auth).

### H.4.3.2 - inicializacao remota da identidade (2026-12-13)

- Operador confirmou isolamento operacional: nenhum escritor Admin, script ou automacao atuaria durante a etapa. Branch local `developer`; credencial explicita conferida contra `nexus-crm-homolog`, sem exibir chave. HMAC local v2 passou pela validacao do bootstrap e foi fornecido somente no ambiente do processo.
- Preflight Auth somente leitura confirmou `disabledUserSignup=true`, `disabledUserDeletion=true`, protecao contra enumeracao ativa, E-mail/senha desabilitado (`signIn.email.enabled` omitido, escalar interpretado conforme semantica ja aprovada na H.4.1.1), objetos-pai phone/anonymous omitidos e zero provedores externos. Nenhuma configuracao Auth foi alterada.
- Dry-run anterior a escrita retornou zero usuarios Auth, perfis, empresas, reservas de identidade, coberturas e locks. Listagem completa das colecoes de primeiro nivel tambem retornou zero colecoes.
- A primeira invocacao foi interrompida pela interacao do PowerShell com o aviso de deprecacao escrito em stderr. A leitura imediatamente posterior encontrou zero colecoes, portanto nenhum documento/lock persistiu. A operacao nao foi repetida ate essa leitura. A segunda invocacao do mesmo `--initialize-coverage`, com captura sanitizada da saida, encerrou com codigo 0 e status `coverage_locked`; identificadores de retomada foram omitidos.
- Pos-validacao somente leitura: exatamente um documento em `identityEmailKeyCoverage/legacyProfiles`, sem outras colecoes de primeiro nivel. Documento `schemaVersion=1`, `status=complete`, `attestationVersion=1`, `hmacKeyVersion=2`; contagens legadas/indexadas/colisoes/pendencias iguais a zero; `writersBlocked=true`, `inventoryReconciled=true`; timestamp valido e digest igual ao digest do inventario vazio.
- `maintenanceLock` ativo pertence ao `bootstrapOperation`; operacao `identity_bootstrap`, estado `coverage_locked`, owner/run consistentes, lease valida e ainda ativa. `bootstrapOperation.rootUid` e `emailNormalizado` permanecem nulos. Nenhum usuario Auth, perfil, empresa, reserva ou claim Root existe. Inventario final Auth e Firestore permanece vazio fora do unico documento administrativo esperado.
- `disabledUserSignup`, `disabledUserDeletion`, protecao contra enumeracao e estado do provedor E-mail/senha permaneceram iguais ao preflight. Nenhum usuario, claim, configuracao Auth, IAM, Rules, indice, variavel Vercel ou dado de producao foi alterado. HMAC nao foi regenerado; nenhum teste local foi repetido e nenhum codigo foi modificado nesta etapa.
- Retomada da H.4.3.3: requer nova autorizacao humana de escrita e nova confirmacao de escritores Admin quiescentes. Manter o documento/lock existente; o comando `--start-root` retoma owner/run persistidos e exige confirmacoes explicitas `--confirm-project=nexus-crm-homolog` e `--confirm-operation=start-root`, HMAC v2, credencial Admin e configuracao operacional de e-mail/API key por ambiente seguro. Antes dele, operador habilita E-mail/senha no Console Firebase mantendo `disabledUserSignup=true`, exclusao bloqueada, enumeracao protegida e demais provedores desativados; o mailbox do Root precisa estar acessivel para senha e verificacao. Nao fornecer senha ou segredo pelo chat. O lock nao foi renovado, substituido nem liberado.
- Limitacao mantida: `disabledUserSignup=true` tambem impede a criacao Auth de novos convidados no fluxo atual. A compatibilidade do onboarding de membros continua pendente e nao foi alterada nesta subetapa. H.4.3.3 nao iniciada.

### H.4.3.3 — ROOT finalizado em homologação (2026-12-14)

O operador autorizou a finalização e confirmou o encerramento do executor anterior e o isolamento de escritores Admin, scripts e automações durante a janela. A consulta local identificou zero executores administrativos conhecidos. A confirmação externa depende do operador.

Na branch `developer`, o processo isolado usou a credencial local de homologação e o HMAC v2 existentes. Às 12:41:50 UTC, o inventário confirmou `awaiting_email_verification`, usuário habilitado e verificado, UID e e-mail da operação, ausência da claim e cobertura compatível com o inventário inicial. A lease havia expirado às 01:47:30 UTC. A validação de titularidade em `api/_identity.js` exige lock válido e correspondência de owner e runId. A expiração não transfere titularidade. A operação continuou sem renovação ou remoção manual.

Execução única do comando de finalização documentado acima. Saída sanitizada `{"projectId":"nexus-crm-homolog","operation":"finalize-root","status":"complete"}` e código de saída 0. O fluxo gravou perfil e reserva na mesma transação, reconciliou o inventário antes da claim e concluiu a cobertura após a reconciliação final.

| Escopo consultado | Antes | Depois, 12:42:03 UTC |
| --- | ---: | ---: |
| Firebase Auth | 1 | 1 |
| usuarios | 0 | 1 |
| empresas | 0 | 0 |
| identityEmailKeys | 0 | 1 |
| Documentos de cobertura | 1 | 1 |
| Locks ativos ou persistidos na cobertura | 1 | 0 |

A releitura confirmou UID comum ao Auth, perfil ROOT ativo com papel `superadmin` e reserva ROOT derivada com HMAC v2. Perfil e reserva sem vínculo empresarial. Conta habilitada, e-mail verificado e claim `superAdmin=true`. Cobertura e digest reconciliados, mesma operação e última manutenção em `complete`, `maintenanceLock=null`. O guard `root_setup` passou antes e depois, com senha obrigatória, cadastro e exclusão direta bloqueados e proteção contra enumeração ativa.

H.4.3.3 concluída. Não repetir o bootstrap. Divergências futuras exigem reconciliação de leitura e autorização específica antes de qualquer recuperação. A limitação de onboarding permanece. H.4.4 não iniciada.

### H.4.4 — Rules e índices publicados em homologação (2026-12-14)

Na branch `developer`, a sessão da Firebase CLI 15.38.1 passou na consulta de permissões de publicação, separada da credencial administrativa de leitura. Destino confirmado em `nexus-crm-homolog`, banco `(default)` nativo. Antes da publicação havia Rules deny-all, nenhum índice composto e somente a configuração global padrão de campos.

As Rules exigem claim ROOT, perfil ativo e ausência de vínculo empresarial para acesso global. Para usuários comuns, as tarefas exigem empresa e UID do próprio usuário. O cliente não pode gravar privilégios nem ler ou gravar reservas e cobertura. A publicação substituiu deny-all pelas permissões do aplicativo. O Admin SDK continua sujeito à autorização do backend.

O cache do Vitest registrava aprovação de `tests/rules/firestore.rules.test.js` em 13/12, após as últimas alterações locais das Rules e do teste em 11/12. Reaproveitada a evidência de 432/432 da H.3. A comparação de hashes com a H.4.3.3 confirmou estabilidade das Rules e dos dois JSON de configuração e índices. Não há um hash independente das Rules anexado ao resultado Vitest. Não houve nova execução da suíte.

Comando executado uma vez, com código de saída 0

```powershell
firebase.cmd deploy --config firebase.homolog.json --project nexus-crm-homolog --only "firestore:rules,firestore:indexes" --non-interactive
```

A CLI compilou as Rules. A release ativa de `cloud.firestore` contém um único arquivo de conteúdo idêntico ao local. A consulta final retornou somente estes índices compostos de `tarefas`, de escopo `COLLECTION`, com o sufixo implícito `__name__` na direção do último campo.

| Campos declarados | Estado |
| --- | --- |
| empresaId ASC, usuarioId ASC | READY |
| empresaId ASC, usuarioId ASC, dataCriacao DESC | READY |

Inventário idêntico às 12:48:14 e 12:53:32 UTC. Uma conta verificada e habilitada com claim superAdmin, um perfil ROOT ativo sem empresa, uma reserva HMAC v2 válida para o mesmo UID, uma cobertura completa com digest reconciliado, zero empresas e zero locks. Guard Auth aprovado nas duas leituras, com senha obrigatória, cadastro e exclusão direta bloqueados e proteção contra enumeração ativa.

Hashes dos arquivos protegidos e dos três arquivos de ambiente preservados. Nenhuma exclusão, alteração IAM, gravação de dados de teste ou publicação em outro serviço. H.4.4 e H.4 concluídas no escopo de homologação. A restrição de onboarding permanece. Em caso de divergência futura, consultar a release ativa e os estados dos índices antes de qualquer nova publicação autorizada.

### H.5 — Planejamento aprovado, execução pendente

Proposta `0.9.0-beta.1`. Conferir a numeração atual antes de definir a versão definitiva. Reutilizar o mecanismo de versionamento existente para exibição no login e no menu lateral. Primeiro deployment exclusivamente em Preview da branch `developer`. Aguardar autorização específica.

### H.5.1 — Preparação local da beta (2026-12-14)

Base local `developer` em `6f89c2e`, sem divergência do último `origin/developer` disponível. Nenhuma consulta remota ao Git. O histórico registra 1.5.0 e depois 1.6.0 (commits `14744e2` e `8833ff1` para pacote e manifesto). Não há tags locais. O CHANGELOG é parcial. A proposta 0.9.0-beta.1 retrocede. Recomenda-se 1.7.0-beta.1, pendente de autorização. Mantidos pacote e manifesto em 1.6.0 e os dois campos raiz do lockfile em 1.5.0 até a decisão.

O Vite lê a versão de package.json, injeta `__APP_VERSION__` e gera public/version.json. O login usa a constante já lida por useVersionCheck, sem iniciar polling. A Sidebar mantém a exibição existente. Removida a referência fixa v1.0 do rodapé móvel. Teste de renderização estática com React verifica uma ocorrência da versão no login e no layout autenticado com menu. Não houve login remoto.

Build Vite isolado com indicadores Preview/developer e valores sintéticos, sem copiar arquivos de ambiente. Versão 1.6.0 presente no bundle e no manifesto gerado. Aviso de chunk acima de 500 kB. Vitest direcionado aprovado em 26/26 (versaoInterface, firebaseEnvironment, firebaseAdminConfig). ESLint direcionado aprovado. ESLint global com 18 erros de react-hooks/set-state-in-effect e 9 de no-undef fora das mudanças da H.5.1. Há espaços finais e uma linha em branco no fim de src/index.css. A CI em .github/workflows/ci.yml cobre main e dev, sem developer.

#### Seleção proposta para o futuro commit

Os grupos se aplicam apenas aos caminhos modificados ou novos revisados na H.5.1. Não selecionar diretórios inteiros nem exclusões automaticamente.

- Aplicação e infraestrutura da beta — package.json, package-lock.json, public/version.json após alinhamento, vite.config.js, firestore.rules, firebase.homolog.json, api/{_auth,_identity,aceitar-convite,convites,equipe-membros,provisionar-empresa,telegram-idle}.js, src/firebase-config.js, src/contexts/AuthContext.jsx, src/components/{RotaProtegida,layouts/Layout}.jsx, src/hooks/useVersionCheck.js, src/pages/{Cadastro,Equipe,Login}.jsx, src/services/{authService,equipeService,usuarioService}.js e src/utils/{authSession,firebaseEnvironment}.js.
- Desenvolvimento — .gitignore, playwright.config.js, vitest.config.js, os seis scripts de manutenção e seed modificados, scripts/_localEmulatorGuard.mjs, os três scripts de identidade, scripts/e2e e os testes revisados em tests/{unit,rules,integration,e2e}. A harness exige firebase.json local ignorado. Não copiar esse arquivo para o commit.
- Documentação — README.md, ARCHITECTURE.md, CHANGELOG.md, DIAGNOSTICO_E_ROADMAP.md, ROADMAP.md, ROADMAP_EXECUCAO_SAAS.md, CRONOGRAMA_AUDITORIA.md, HISTORICO_AUDITORIA.md, docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md e tests/e2e/README.md.
- Confirmar separadamente — conjunto visual index.html, public/favicon.svg, src/index.css e src/pages/LandingPage.jsx. Revisar como conjunto para não perder dependências de estilo. Confirmar também README-INSTALACAO.md, AGENTS.md, .agents/skills e as exclusões de QWEN.md e public/icons.svg. Sem referência encontrada a public/logo_.webp, manter fora.
- Excluir — .env*, .vercel, credenciais, HMAC, caches, logs, relatórios temporários, node_modules e dist. A varredura local por padrões não identificou segredos reais nos candidatos. Repetir no diff selecionado.

#### Isolamento e critérios de liberação

O frontend e api/_auth.js usam src/utils/firebaseEnvironment.js. Preview exige developer e ambos os IDs Firebase de homologação. api/_identity.js aceita HMAC v2. Os valores efetivamente usados pelo runtime só podem ser comprovados após implantação. Não fornecer chaves de integrações reais. Há referências a WhatsApp, Telegram, provedores de IA, ViaCEP, fontes e imagens externas. Verificar o escopo das variáveis e manter Preview protegido. Não houve chamadas de negócio na validação local.

O bloqueio do cadastro público deve permanecer. A criação de contas para novas empresas e convidados depende de createUserWithEmailAndPassword em src/services/authService.js. Esses fluxos e a validação completa entre tenants ficam pendentes para homologação funcional. O primeiro Preview pode existir sem esses fluxos. Login online do ROOT e validação HMAC no runtime são critérios de aceite funcional após o deployment.

#### H.5.2 — Sequência proposta, não executada

1. Aguardar decisão de versão e autorização. Alinhar pacote, duas versões raiz do lockfile e manifesto, preservando dependências. Validar a seleção exata em cópia isolada, inclusive os arquivos visuais aceitos. Revisar lint, testes, versão e ausência de segredos.
2. Conferir branch, HEAD e referência remota atualizada. Interromper se houver divergência. Selecionar apenas caminhos aprovados. Acrescentar somente `"developer": true` a git.deploymentEnabled em vercel.json, mantendo main=true e *=false. Incluir o arquivo e revisar o diff staged integralmente.
3. Com autorização específica, criar o commit da beta e enviar somente a origin/developer, sem tag, merge ou force. Confirmar Preview protegido, branch e SHA. Não disparar outro deployment se houver falha.
4. Conferir logs sanitizados, destino de homologação, versão no login e menu, sessão ROOT, escopo de tenant, HMAC v2 e ausência de integrações indevidas. Não criar dados nem alterar Auth sem autorização adicional.

### H.5.1.1 — Reinício aprovado e qualidade local (2026-12-14)

Decisão final do responsável pelo projeto: 0.9.0-beta.1 substitui a recomendação anterior de 1.7.0-beta.1. A redução após 1.6.0 é intencional. O novo ciclo tem como objetivo 1.0.0 comercial. Histórico anterior preservado.

O pacote define a versão. O lockfile teve apenas as duas versões raiz alinhadas, com igualdade do conteúdo restante confirmada por hash. O manifesto público preserva a atualização opcional e registra a data e os destaques do novo ciclo. O plugin Vite mantém esses metadados e gera a versão a partir do pacote. A comparação textual por diferença reconhece a redução. O hook usa URL com timestamp, no-store e no-cache. A atualização manual limpa Cache Storage e recarrega. Não há registro de service worker no código revisado. Uma resposta defasada de outro ambiente também seria detectada como diferente, por isso conferir origem e manifesto no Preview.

O ESLint global passou sem desativar regras. Nove referências Node foram explicitadas nos testes e no Vitest. Os 18 apontamentos de estado síncrono em efeitos foram tratados em oito páginas e no Kanban. Listas usam escopo por consulta e rejeitam respostas de assinaturas anteriores. Filtros e formulários acompanham navegação ou mudança de origem. O dashboard distingue a UF da cotação e a landing respeita movimento reduzido.

Validações locais: 36/36 testes em oito arquivos, incluindo renderização estática das páginas, login e layout com menu. Chrome isolado com rede bloqueada e manifesto simulado confirmou aviso de 1.6.0 para a beta, ausência de aviso na mesma beta, troca de escopo e descarte de respostas antigas. Build Vite isolado com contexto Preview/developer sintético confirmou bundle e manifesto. Permanece o aviso de chunk acima de 500 kB. CI de push e pull_request inclui developer, main e dev e conserva apenas instalação, lint, testes e build. Não houve execução remota da CI. Permanecem os espaços preexistentes de src/index.css.

#### Seleção definitiva recomendada para a beta

101 caminhos no estado local revisado. Cada nome é relativo ao diretório da linha. A lista substitui a seleção provisória da H.5.1. Nenhum arquivo foi colocado no índice Git. A futura alteração de vercel.json exige autorização da H.5.2.

| Diretório | Arquivos |
| --- | --- |
| .github/workflows | `ci.yml` |
| Raiz | `.gitignore`, `ARCHITECTURE.md`, `CHANGELOG.md`, `CRONOGRAMA_AUDITORIA.md`, `DIAGNOSTICO_E_ROADMAP.md`, `HISTORICO_AUDITORIA.md`, `README.md`, `ROADMAP.md`, `ROADMAP_EXECUCAO_SAAS.md`, `firebase.homolog.json`, `firestore.rules`, `index.html`, `package-lock.json`, `package.json`, `playwright.config.js`, `vite.config.js`, `vitest.config.js` |
| api | `_auth.js`, `_identity.js`, `aceitar-convite.js`, `convites.js`, `equipe-membros.js`, `provisionar-empresa.js`, `telegram-idle.js` |
| docs | `BOOTSTRAP_IDENTIDADE_HOMOLOG.md` |
| public | `favicon.svg`, `version.json` |
| scripts | `_localEmulatorGuard.mjs`, `homolog-identity-bootstrap.mjs`, `identity-inventory-backfill.mjs`, `limpar-contatos-teste.mjs`, `padronizarTelefonesContatos.mjs`, `recover-identity-maintenance-lock.mjs`, `seed-emulator.mjs`, `seed-nexus-hub.js`, `seed-nexus-hub.mjs`, `set-super-admin.js` |
| scripts/e2e | `execute.mjs`, `harness-utils.mjs`, `run.mjs` |
| src | `firebase-config.js`, `index.css` |
| src/components | `RotaProtegida.jsx` |
| src/components/layouts | `Layout.jsx` |
| src/contexts | `AuthContext.jsx` |
| src/features/negocios | `useNegociosKanban.js` |
| src/hooks | `useListaPorEscopo.js`, `useVersionCheck.js` |
| src/pages | `Cadastro.jsx`, `Configuracoes.jsx`, `Contatos.jsx`, `ControleChamados.jsx`, `Dashboard.jsx`, `Equipe.jsx`, `LandingPage.jsx`, `Login.jsx`, `Negocios.jsx`, `Produtos.jsx`, `Tarefas.jsx` |
| src/services | `authService.js`, `equipeService.js`, `usuarioService.js` |
| src/utils | `authSession.js`, `firebaseEnvironment.js` |
| tests/e2e | `README.md`, `provisionamento.spec.js` |
| tests/integration | `aceitar-convite.auth-emulator.test.js`, `convites.emulator.test.js`, `equipe-membros.emulator.test.js`, `homolog-identity-bootstrap.emulator.test.js`, `identity-inventory-backfill.emulator.test.js`, `identity-maintenance-lock.emulator.test.js`, `identity-reservation.emulator.test.js`, `provisionar-empresa.emulator.test.js`, `telegram-idle.emulator.test.js` |
| tests/rules | `convite.fluxo.test.js`, `firestore.rules.test.js` |
| tests/unit | `aceitar-convite.test.js`, `apiAuth.test.js`, `authContext.test.js`, `authService.test.js`, `convites.test.js`, `e2eHarness.test.js`, `equipeMembros.test.js`, `firebaseAdminConfig.test.js`, `firebaseEnvironment.test.js`, `homologIdentityBootstrap.test.js`, `identity.test.js`, `identityMaintenanceLock.test.js`, `identityReservation.test.js`, `localEmulatorGuard.test.js`, `paginasEstadoInicial.test.js`, `provisionar-empresa.test.js`, `rotaProtegida.test.js`, `telegramIdle.test.js`, `telegramWebhook.test.js`, `versaoInterface.test.js`, `whatsappWebhookBatch.test.js`, `whatsappWebhookGuard.test.js`, `whatsappWebhookPayload.test.js` |

Incluir index.html e public/favicon.svg como entrada e ícone da interface, src/index.css como folha global e src/pages/LandingPage.jsx como rota inicial usada no build. Preservar as alterações preexistentes desses arquivos. Varredura por padrões sem segredo real identificado. Conferir novamente o diff selecionado antes do commit.

| Fora do commit da beta | Motivo |
| --- | --- |
| AGENTS.md | Governança do repositório, separar da entrega do aplicativo |
| .agents/skills/nexus-architect/SKILL.md | Instruções de arquitetura |
| .agents/skills/nexus-code-review/SKILL.md | Instruções de revisão |
| .agents/skills/nexus-documentation/SKILL.md | Instruções de documentação |
| .agents/skills/nexus-refactoring/SKILL.md | Instruções de refatoração |
| .agents/skills/nexus-security/SKILL.md | Instruções de segurança |
| .agents/skills/nexus-testing/SKILL.md | Instruções de testes |
| README-INSTALACAO.md | Instalação das skills, agrupar com governança |
| public/logo_.webp | Sem consumidor identificado |
| Exclusão de public/icons.svg | Remoção dispensável para a beta |
| Exclusão de QWEN.md | Remoção de instruções fora do escopo funcional |

Não selecionar ambientes, credenciais, HMAC, .vercel, caches ou builds. A H.5.1 está aprovada localmente. Login real, variáveis e HMAC no runtime e validação funcional entre tenants continuam pendentes. A restrição de cadastro para novas contas permanece. H.5.2 aguarda autorização específica.
