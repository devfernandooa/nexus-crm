/**
 * @fileoverview Serviço de vínculo e deduplicação inteligente entre negócios e contatos/clientes.
 *
 * Garante que novos negócios ou recompras reaproveitem contatos já existentes dentro do mesmo
 * tenant (`empresaId`) por telefone normalizado (com ou sem DDI `55` e variação do 9.º dígito),
 * e-mail ou nome, evitando duplicações e sinalizando novo pedido quando o contato já é cliente.
 *
 * @module services/negocioContatoService
 */

import { db } from '@/firebase-config';
import {
  collection,
  query,
  where,
  getDocs,
  addDoc,
  updateDoc,
  doc,
  serverTimestamp,
} from 'firebase/firestore';
import { normalizarTelefoneSemDDI } from '@/services/contatoService';

/**
 * Remove caracteres não numéricos de um telefone.
 *
 * @param {string} [valor=''] - Telefone bruto ou formatado.
 * @returns {string} Apenas dígitos.
 */
function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * Gera variações candidatas de telefone brasileiro (com/sem DDI `55` e com/sem 9.º dígito)
 * para comparar contatos cadastrados em formatos diferentes.
 *
 * @param {string} [telefone=''] - Número de telefone.
 * @returns {Set<string>} Conjunto de variações numéricas normalizadas.
 */
function gerarVariacoesTelefone(telefone = '') {
  const digitos = somenteDigitos(telefone);
  const variacoes = new Set();
  if (!digitos) return variacoes;

  variacoes.add(digitos);

  const semDdi =
    (digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')
      ? digitos.slice(2)
      : digitos;

  if (semDdi.length >= 10) {
    variacoes.add(semDdi);
    variacoes.add(`55${semDdi}`);

    const ddd = semDdi.slice(0, 2);
    const corpo = semDdi.slice(2);

    // Celular com 9 dígitos -> versão sem o 9 inicial
    if (corpo.length === 9 && corpo.startsWith('9')) {
      const semNove = `${ddd}${corpo.slice(1)}`;
      variacoes.add(semNove);
      variacoes.add(`55${semNove}`);
    }

    // Número com 8 dígitos -> versão com 9 inicial
    if (corpo.length === 8) {
      const comNove = `${ddd}9${corpo}`;
      variacoes.add(comNove);
      variacoes.add(`55${comNove}`);
    }
  }

  return variacoes;
}

/**
 * Verifica se um documento de contato já possui perfil de cliente.
 *
 * @param {Object} [contato={}] - Dados do documento em `contatos`.
 * @returns {boolean}
 */
function ehPerfilCliente(contato = {}) {
  const tipo = String(contato.tipo || '').trim().toLowerCase();
  const status = String(contato.status || '').trim().toLowerCase();
  return tipo === 'cliente' || status === 'cliente';
}

/**
 * Localiza ou cria um contato vinculado a um negócio sem duplicar clientes existentes
 * dentro do mesmo tenant (`empresaId`).
 *
 * @async
 * @param {Object} params
 * @param {string} params.empresaId - ID da empresa no Firestore.
 * @param {string|null} [params.contatoIdSelecionado=null] - ID explícito selecionado no formulário.
 * @param {string} [params.nomeContato=''] - Nome do contato ou lead.
 * @param {string} [params.telefone=''] - Telefone do contato.
 * @param {string} [params.email=''] - E-mail do contato.
 * @param {string} [params.telefoneOuEmail=''] - Campo combinado caso não venham separados.
 * @param {string} [params.observacoes=''] - Observações ou descrição do pedido.
 * @param {'lead'|'cliente'} [params.tipo='lead'] - Tipo desejado quando o contato não existe.
 * @returns {Promise<{contatoId: string|null, jaExistia: boolean, ehCliente: boolean}>}
 */
export async function garantirContatoVinculado({
  empresaId,
  contatoIdSelecionado = null,
  nomeContato = '',
  telefone = '',
  email = '',
  telefoneOuEmail = '',
  observacoes = '',
  tipo = 'lead',
}) {
  const tenantId = String(empresaId || '').trim();
  const nomeLimpo = String(nomeContato || '').trim();
  const infoCombinada = String(telefoneOuEmail || '').trim();
  const emailLimpo = String(
    email || (infoCombinada.includes('@') ? infoCombinada : '')
  )
    .trim()
    .toLowerCase();
  const telefoneBruto = String(
    telefone || (!infoCombinada.includes('@') ? infoCombinada : '')
  ).trim();

  if (!tenantId || (!nomeLimpo && !emailLimpo && !somenteDigitos(telefoneBruto))) {
    return { contatoId: null, jaExistia: false, ehCliente: false };
  }

  const contatosRef = collection(db, 'contatos');
  const q = query(contatosRef, where('empresaId', '==', tenantId));
  const snap = await getDocs(q);

  const variacoesBusca = gerarVariacoesTelefone(telefoneBruto);
  let existenteDoc = null;

  if (contatoIdSelecionado) {
    existenteDoc = snap.docs.find((d) => d.id === contatoIdSelecionado) || null;
  }

  if (!existenteDoc) {
    existenteDoc =
      snap.docs.find((d) => {
        const data = d.data() || {};

        const emailDoc = String(data.email || '').trim().toLowerCase();
        if (emailLimpo && emailDoc && emailDoc === emailLimpo) {
          return true;
        }

        const variacoesDoc = gerarVariacoesTelefone(data.telefone || data.contato || '');
        for (const varBusca of variacoesBusca) {
          if (varBusca.length >= 10 && variacoesDoc.has(varBusca)) {
            return true;
          }
        }

        const nomeDoc = String(data.nome || '').trim().toLowerCase();
        if (
          !emailLimpo &&
          variacoesBusca.size === 0 &&
          nomeLimpo &&
          nomeDoc === nomeLimpo.toLowerCase()
        ) {
          return true;
        }

        return false;
      }) || null;
  }

  if (existenteDoc) {
    const dadosExistentes = existenteDoc.data() || {};
    const jaCliente = ehPerfilCliente(dadosExistentes);
    const obsLimpa = String(observacoes || '').trim();
    const telSemDdi = normalizarTelefoneSemDDI(telefoneBruto);

    const payloadUpdate = {
      ...(nomeLimpo && (!dadosExistentes.nome || dadosExistentes.nome === 'Lead WhatsApp')
        ? { nome: nomeLimpo }
        : {}),
      ...(emailLimpo && !dadosExistentes.email ? { email: emailLimpo } : {}),
      ...(telSemDdi && !dadosExistentes.telefone ? { telefone: telSemDdi } : {}),
      ...(jaCliente
        ? {
            tipo: 'cliente',
            status: 'Cliente',
            novoPedidoCliente: true,
            ...(obsLimpa ? { novoPedidoDescricao: obsLimpa } : {}),
            novoPedidoEm: serverTimestamp(),
          }
        : {}),
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(doc(db, 'contatos', existenteDoc.id), payloadUpdate);

    return {
      contatoId: existenteDoc.id,
      jaExistia: true,
      ehCliente: jaCliente,
    };
  }

  const telNormalizado = normalizarTelefoneSemDDI(telefoneBruto);
  const tipoInicial = tipo === 'cliente' ? 'cliente' : 'lead';

  const novoContato = await addDoc(contatosRef, {
    empresaId: tenantId,
    nome: nomeLimpo || emailLimpo || telNormalizado,
    telefone: telNormalizado,
    email: emailLimpo,
    tipo: tipoInicial,
    status: tipoInicial === 'cliente' ? 'Cliente' : 'Novo',
    origem: 'negocio',
    observacoes: String(observacoes || '').trim(),
    dataCriacao: new Date(),
    criadoEm: serverTimestamp(),
    atualizadoEm: serverTimestamp(),
  });

  return {
    contatoId: novoContato.id,
    jaExistia: false,
    ehCliente: tipoInicial === 'cliente',
  };
}