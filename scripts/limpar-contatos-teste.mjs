import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  query,
  where,
  getDocs,
  writeBatch,
  doc,
} from 'firebase/firestore';

// Substitua pelos dados do seu projeto (ou importe de um config local)
const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY || 'SUA_API_KEY',
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || 'SEU_AUTH_DOMAIN',
  projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'SEU_PROJECT_ID',
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || 'SEU_STORAGE_BUCKET',
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || 'SEU_SENDER_ID',
  appId: process.env.VITE_FIREBASE_APP_ID || 'SEU_APP_ID',
};

const EMPRESA_ID = ' agrotec-produtos-servicos-agropecuarios';

// Mude para `true` SOMENTE após conferir a listagem no dry-run
const EXECUTAR_EXCLUSAO = false;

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

  const app = initializeApp(firebaseConfig);
  const db = getFirestore(app);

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