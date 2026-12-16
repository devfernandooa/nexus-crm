# Concessões de finalidade empresarial — homologação

`scripts/homolog-onboarding.mjs` é uma ferramenta administrativa local, fora de
`api/` e sem função Vercel. O destino remoto permitido no desenho é fixo em
`nexus-crm-homolog`; o modo de teste é explicitamente `demo-nexus-e2e` com Auth
e Firestore Emulator em loopback.

## Pré-requisitos

- branch `developer` e revisão local aprovada;
- credencial de serviço exclusiva de `nexus-crm-homolog`, em arquivo absoluto
  fora do repositório, indicado por `NEXUS_HOMOLOG_ADMIN_CREDENTIAL_FILE`;
- `FIREBASE_PROJECT_ID=nexus-crm-homolog` no modo remoto;
- `NEXUS_IDENTITY_HMAC_SECRET` e `NEXUS_IDENTITY_HMAC_KEY_VERSION` fornecidos
  somente pelo ambiente seguro, sem registro em argumentos ou saída;
- no Emulator, `demo-nexus-e2e`, `127.0.0.1:9099` e `127.0.0.1:8080`, com a
  credencial sintética isolada exigida pela harness.

Credenciais implícitas, ADC, proxies, produção e projetos divergentes são
recusados.

## Operações

Toda execução é dry-run por padrão e a saída contém somente estado, contagens
ou IDs operacionais necessários. A validade de uma concessão deve ser explícita;
a política recomendada para homologação é 24 horas, com máximo de 72 horas e,
para `invite_only`, nunca além do vencimento do convite.

Exemplos de planejamento no Emulator:

```text
node scripts/homolog-onboarding.mjs --mode=emulator --reconcile --uid=<uid>
node scripts/homolog-onboarding.mjs --mode=emulator --grant-owner --uid=<uid> --expires-in-hours=24
node scripts/homolog-onboarding.mjs --mode=emulator --grant-invite --uid=<uid> --empresa-id=<empresa> --convite-id=<convite> --expires-in-hours=24
node scripts/homolog-onboarding.mjs --mode=emulator --revoke --uid=<uid> --grant-id=<grantId>
```

Escritas exigem simultaneamente `--confirm-write`, a confirmação do projeto e
da operação; no Emulator também exigem `--confirm-emulator-write`. Sem essas
flags, nenhuma transação grava documentos.

Cada concessão valida Auth, conta habilitada, ROOT, perfil/provisionamento,
cobertura HMAC v2, reserva existente, locks administrativos e, para convite,
empresa, destinatário, convite, lock e validade. A concessão e sua auditoria
são gravadas na mesma transação. Revogação e auditoria também são atômicas;
concessões consumidas não são reativadas. Não são criados usuários Auth,
perfis, empresas ou reservas HMAC definitivas.

## Procedimento futuro

Para Alice e as demais identidades, o responsável deverá primeiro criar ou
verificar a conta Auth administrativamente, fora desta ferramenta, sem claims
privilegiadas. Depois deverá reconciliar a identidade, obter aprovação da
finalidade, executar uma única concessão com validade explícita e só então
permitir o login e o fluxo empresarial. Uma conta Auth sem concessão permanece
bloqueada por padrão. A emissão de convite por administrador de tenant não
concede finalidade automaticamente.

O procedimento não foi executado nesta subetapa e não contém e-mails, UIDs,
credenciais ou segredos reais.

## Limitações e próxima validação

Auth e Firestore não compartilham transação; uma falha entre as operações exige
reconciliação manual. O emissor comercial ainda não existe. A H.6.1.5.4.8 foi
validada localmente com harness Auth+Firestore, credencial sintética, Rules
Emulator, duas rodadas Playwright integrais e regressão integral, sempre sem
credenciais reais. A publicação de homologação segue a H.6.1.5.4.9.
