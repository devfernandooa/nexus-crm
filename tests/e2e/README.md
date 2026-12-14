# E2E local

Execute `npm run test:e2e` no Windows com Node.js, as dependências já instaladas, o Firebase CLI e o Vercel CLI disponíveis.

O comando não carrega `.env*`, `.vercel`, `.firebaserc` nem credenciais da pasta original. Ele cria uma cópia temporária exclusiva, mantém a junction de `node_modules` apenas para resolução das dependências e redireciona os caches graváveis do Vite/Vitest para a cópia. Gera uma configuração de Emulator com hosts `127.0.0.1` e usa `firebase emulators:exec`, que mantém os Emulators sob o ciclo de vida da CLI. Na cópia, remove o rewrite de produção porque o fallback de SPA é fornecido pelo Vite local. O Vercel Dev usa `--local` e recebe somente variáveis necessárias, construídas por allowlist.

O Admin SDK recebe uma credencial sintética efêmera do projeto `demo-nexus-e2e`; a chave é gerada em memória e o token OAuth de teste só pode ser obtido de um servidor loopback temporário. A harness rejeita credenciais herdadas, não define `GOOGLE_APPLICATION_CREDENTIALS` e valida projeto, host e URL do token antes de iniciar o fluxo. Saída e erro padrão de todos os subprocessos passam pela redação de links OOB, tokens, cabeçalhos de autorização e campos de chave.

A execução aborta se detectar variáveis de credencial ou configuração incompatível, se não conseguir provar os hosts locais ou se alguma porta necessária já estiver ocupada. As mensagens de diagnóstico de Rules registram apenas UID, projeto, caminhos e campos de autorização necessários; tokens e e-mails não são impressos.

O fluxo de cadastro usa o formulário, o Auth Emulator e o endpoint real `/api/provisionar-empresa`. A verificação é aberta pelo link emitido pelo Auth Emulator. As regras são exercitadas pelo Firebase Client SDK; Admin SDK é usado apenas para conferir os documentos gravados pelo endpoint e para limpeza por UID/empresa pertencentes à execução.

O runner executa a suíte Vitest existente com os Emulators locais, ESLint direcionado, build e Playwright dentro da cópia temporária. A saída permanece filtrada inclusive para esses comandos. Após `emulators:exec` encerrar, verifica se as portas foram liberadas; não encerra um PID desconhecido. A limpeza valida o owner marker e remove somente a cópia da execução atual. Se um processo próprio não confirmar o encerramento ou a limpeza falhar, registra PID/caminho e preserva a cópia para inspeção.

Não use esta harness para Firebase real. O ID de projeto, hosts e portas são fixos e verificados como `demo-nexus-e2e`, `127.0.0.1:9099` e `127.0.0.1:8080`.
