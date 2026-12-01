import 'dotenv/config';
import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  getDocs,
  updateDoc,
  doc,
  query,
  where,
  serverTimestamp,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const EMPRESA_ID =
  process.env.VITE_DEFAULT_EMPRESA_ID ||
  'agrotec-produtos-servicos-agropecuarios';

// --dry-run apenas simula e mostra o que seria alterado
const DRY_RUN = process.argv.includes('--dry-run');

export function padronizarTelefone9Digitos(valor) {
  if (!valor) return '';
  let digitos = String(valor).replace(/\D/g, '');

  // Remove DDI 55 se presente
  if (digitos.startsWith('55') && digitos.length >= 12) {
    digitos = digitos.slice(2);
  }

  // Se tiver DDD (2) + 8 dígitos = 10 -> insere o '9' após o DDD
  if (digitos.length === 10) {
    const ddd = digitos.slice(0, 2);
    const resto = digitos.slice(2);
    return `${ddd}9${resto}`;
  }

  // Se já tiver 11 dígitos (DDD + 9 dígitos), retorna
  if (digitos.length === 11) {
    return digitos;
  }

  return digitos;
}

async function executar() {
  const q = query(collection(db, 'contatos'), where('empresaId', '==', EMPRESA_ID));
  const snapshot = await getDocs(q);

  let atualizados = 0;
  let ignorados = 0;

  for (const snap of snapshot.docs) {
    const dados = snap.data();
    const telefoneAtual = String(dados.telefone || '');
    const telefoneNovo = padronizarTelefone9Digitos(telefoneAtual);

    if (!telefoneNovo || telefoneNovo === telefoneAtual) {
      ignorados += 1;
      continue;
    }

    console.log(
      `${DRY_RUN ? '[DRY-RUN] ' : ''}${dados.nome || snap.id}: "${telefoneAtual}" -> "${telefoneNovo}"`
    );

    if (!DRY_RUN) {
      await updateDoc(doc(db, 'contatos', snap.id), {
        telefone: telefoneNovo,
        atualizadoEm: serverTimestamp(),
      });
    }

    atualizados += 1;
  }

  console.log(
    `Concluído (${DRY_RUN ? 'simulação' : 'aplicado'}): ${atualizados} atualizados, ${ignorados} sem alteração.`
  );
}

executar().catch((err) => {
  console.error('Erro ao padronizar telefones:', err);
  process.exit(1);
});