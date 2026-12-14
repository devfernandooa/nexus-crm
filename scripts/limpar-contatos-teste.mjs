import { initializeGuardedClientFirebase } from './_localEmulatorGuard.mjs';
import {
  collection,
  query,
  where,
  getDocs,
  writeBatch,
  doc,
} from 'firebase/firestore';

const EMPRESA_ID = ' agrotec-produtos-servicos-agropecuarios';

// A exclusão continua em dry-run por padrão; a flag é exigida também pelo guard.
const FLAG_EXCLUSAO = '--confirm-emulator-delete';
const EXECUTAR_EXCLUSAO = process.argv.includes(FLAG_EXCLUSAO);

// Critérios de segurança: só apaga se bater com algum filtro de teste E tiver a mesma empresaId
const TERMOS_TESTE = [
  'base de teste para extracao e importacao',
  'linha pdf (pág.',
  'linha pdf (pag.',
  'fazendaverde.com.br',
  'limaagro.com.br',
  'souzalog.com.br',
];

function ehContatoDeTeste(contato = {}) {
  const textoAlvo = [
    contato.nome,
    contato.email,
    contato.empresa,
    contato.observacoes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // Exemplo específico dos registros que apareceram nos testes de PDF/CSV
  const bateComTermo = TERMOS_TESTE.some((termo) => {
    const termoNorm = termo
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return textoAlvo.includes(termoNorm);
  });

  // Opcional: se quiser pegar exatamente o registro "Express" sem contato direto
  const ehExpressSemContato =
    String(contato.nome || '').trim().toLowerCase() === 'express' &&
    !contato.telefone &&
    !contato.email;

  return bateComTermo || ehExpressSemContato;
}

async function main() {
  if (!EMPRESA_ID || EMPRESA_ID === 'COLE_AQUI_O_EMPRESA_ID') {
    console.error('Defina EMPRESA_ID antes de rodar o script.');
    process.exit(1);
  }

  const { db } = initializeGuardedClientFirebase({
    operation: EXECUTAR_EXCLUSAO ? 'write' : 'read',
    confirmationFlag: EXECUTAR_EXCLUSAO ? FLAG_EXCLUSAO : null,
  });

  const q = query(
    collection(db, 'contatos'),
    where('empresaId', '==', EMPRESA_ID)
  );

  const snapshot = await getDocs(q);
  const candidatos = [];

  snapshot.forEach((snap) => {
    const dados = snap.data();
    if (ehContatoDeTeste(dados)) {
      candidatos.push({
        id: snap.id,
        nome: dados.nome || '(sem nome)',
        telefone: dados.telefone || '-',
        email: dados.email || '-',
        observacoes: dados.observacoes || '-',
      });
    }
  });

  console.log(`Total de contatos na empresa ${EMPRESA_ID}: ${snapshot.size}`);
  console.log(`Contatos identificados como teste: ${candidatos.length}\n`);

  if (candidatos.length === 0) {
    console.log('Nenhum registro correspondente encontrado.');
    process.exit(0);
  }

  console.table(candidatos);

  if (!EXECUTAR_EXCLUSAO) {
    console.log(
      '\nModo DRY-RUN ativo: nada foi apagado. Revise a tabela acima e, se estiver tudo certo, mude EXECUTAR_EXCLUSAO para true.'
    );
    process.exit(0);
  }

  // O Firestore limita batches a 500 operações por vez
  const TAMANHO_LOTE = 450;
  let apagados = 0;

  for (let i = 0; i < candidatos.length; i += TAMANHO_LOTE) {
    const fatia = candidatos.slice(i, i + TAMANHO_LOTE);
    const batch = writeBatch(db);

    for (const item of fatia) {
      batch.delete(doc(db, 'contatos', item.id));
    }

    await batch.commit();
    apagados += fatia.length;
    console.log(`Lote removido: ${apagados}/${candidatos.length}`);
  }

  console.log(`\nConcluído! ${apagados} contato(s) de teste removido(s).`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Erro ao executar limpeza:', err);
  process.exit(1);
});
