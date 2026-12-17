# Instalação do Codex e das skills Nexus no Windows

O repositório reúne o `AGENTS.md`, que define as regras do projeto, e as seis skills Nexus em `.agents/skills/`. Use a branch `developer` para restaurar o ambiente de desenvolvimento.

## Clone e abertura do projeto

1. Instale o Git for Windows e confirme que sua conta tem acesso ao repositório no GitHub.
2. No PowerShell, abra a pasta onde deseja guardar o projeto e execute os comandos abaixo.

   ```powershell
   git clone --branch developer https://github.com/devfernandooa/nexus-crm.git
   cd nexus-crm
   git status --short --branch
   Test-Path -LiteralPath .\AGENTS.md
   Get-ChildItem -Path .\.agents\skills -Recurse -Filter SKILL.md
   ```

3. Abra a raiz de `nexus-crm` no Codex ou no VS Code com a extensão do Codex. Inicie uma nova sessão e peça ao Codex para ler `AGENTS.md` e listar as skills Nexus reconhecidas. Revise as instruções da equipe antes de delegar alterações.

Se já houver uma cópia local, confira a branch e as alterações em aberto antes de usar outra cópia. Se receber um pacote offline aprovado de instruções, confirme a versão e preserve os arquivos locais antes de extraí-lo na raiz do projeto.

## Skills disponíveis

Use o nome da skill na solicitação. Por exemplo, peça para usar `nexus-code-review` ao revisar um diff.

| Skill | Uso |
| --- | --- |
| `nexus-architect` | Mapear arquitetura, fluxo e impacto |
| `nexus-security` | Auditar segurança em modo somente leitura |
| `nexus-code-review` | Revisar o diff e apontar achados |
| `nexus-refactoring` | Planejar ou executar refatoração incremental autorizada |
| `nexus-testing` | Planejar e executar testes seguros |
| `nexus-documentation` | Atualizar documentação com base no código |

Cada skill fica em `.agents/skills/<nome-da-skill>/SKILL.md`. Se alguma não aparecer, confirme que todos os arquivos foram incluídos na branch `developer`, reabra a raiz e inicie uma nova sessão. As instruções do projeto acompanham o clone. Configure a conta do Codex na nova máquina com seu próprio acesso.

## Ambiente e acessos

- **Desenvolvimento local** — siga a [configuração do README](README.md#configuração-e-execução-local) para Node, `npm.cmd ci`, Firebase CLI, Java e Emulators. O [guia E2E](tests/e2e/README.md) documenta a execução isolada com Vercel Dev.
- **Homologação** — solicite acesso individual aos projetos existentes no Firebase e na Vercel, conforme a operação autorizada. O [guia de onboarding](docs/HOMOLOG_ONBOARDING.md#pré-requisitos) descreve a credencial administrativa exclusiva. O [registro de bootstrap](docs/BOOTSTRAP_IDENTIDADE_HOMOLOG.md#h433--root-finalizado-em-homologação-2026-12-14) documenta o ROOT existente. Preserve o ambiente já provisionado.
- **Segredos** — recupere a credencial de serviço e a chave HMAC v2 vigente pelo cofre autorizado. Conserve a chave original com `NEXUS_IDENTITY_HMAC_KEY_VERSION=2`. Mantenha `.env*`, arquivos de credenciais e configurações locais da Vercel fora do GitHub.
- **Publicação** — o clone é uma operação de leitura. Um push para `developer` pode acionar o Preview automático da Vercel e exige autorização prévia que inclua esse efeito. Preserve `main` e produção.
