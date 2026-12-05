/**
 * @fileoverview Webhook da WhatsApp Business Cloud API para o Nexus CRM.
 *
 * Responsabilidades:
 * - Validar verificação de webhook (`GET`) via `WHATSAPP_VERIFY_TOKEN`.
 * - Validar assinatura HMAC-SHA256 (`x-hub-signature-256`) via `_webhookGuard.js`.
 * - Resolver o tenant (`empresaId`) sem fallback silencioso em produção e aplicar
 *   idempotência transacional por evento em `webhook_eventos`.
 * - Extrair dados com IA (Groq / Gemini com fallback), identificar recompra de clientes
 *   existentes ou criar/atualizar leads e negócios isolados por `empresaId`, e enviar
 *   resposta automática via Graph API.
 *
 * @module api/whatsapp-webhook
 */

import { Timestamp, FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from './_auth.js';
import {
  validarAssinaturaMeta,
  verificarERegistrarIdempotencia,
} from './_webhookGuard.js';

const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const WHATSAPP_APP_SECRET = process.env.WHATSAPP_APP_SECRET;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const TIMEOUT_IA_MS = 6000;

/**
 * Obtém a instância do Firestore Admin SDK sob demanda.
 *
 * @returns {import('firebase-admin/firestore').Firestore}
 */
function obterDb() {
  return getAdminDb();
}

/**
 * Resolve o ID da empresa (tenant) associada ao webhook do WhatsApp.
 * Em produção, exige `WHATSAPP_EMPRESA_ID` explicitamente.
 *
 * @returns {string} ID da empresa ou string vazia quando não configurado.
 */
function resolverEmpresaWhatsApp() {
  const configurada = String(process.env.WHATSAPP_EMPRESA_ID || '').trim();
  if (configurada) return configurada;

  if (process.env.NODE_ENV !== 'production') {
    return String(process.env.DEFAULT_EMPRESA_ID || '').trim();
  }

  return '';
}

/**
 * Valida a assinatura da requisição recebida da Meta.
 * Fora de produção, permite execução local caso `WHATSAPP_APP_SECRET` não esteja definido.
 *
 * @param {Object} req - Requisição HTTP.
 * @returns {boolean}
 */
function assinaturaMetaValida(req) {
  if (!WHATSAPP_APP_SECRET) {
    return process.env.NODE_ENV !== 'production';
  }

  return validarAssinaturaMeta(
    req,
    req.headers?.['x-hub-signature-256'],
    WHATSAPP_APP_SECRET
  );
}

/**
 * Converte valores numéricos ou strings monetárias em número finito com fallback seguro.
 *
 * @param {unknown} valor
 * @param {number} [fallback=0]
 * @returns {number}
 */
function toNumeroSeguro(valor, fallback = 0) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : fallback;
  if (typeof valor === 'string') {
    const limpo = valor
      .replace(/[R$\s]/gi, '')
      .replace(/\.(?=\d{3}(\D|$))/g, '')
      .replace(',', '.');
    const num = Number(limpo);
    return Number.isFinite(num) ? num : fallback;
  }
  return fallback;
}

/**
 * Normaliza texto para comparações insensíveis a caixa, acentos e múltiplos espaços.
 *
 * @param {unknown} valor
 * @returns {string}
 */
function normalizarTexto(valor) {
  return String(valor || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Extrai apenas dígitos de uma string.
 *
 * @param {unknown} valor
 * @returns {string}
 */
function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * Normaliza número de telefone adicionando DDI `55` quando contém 10 ou 11 dígitos.
 *
 * @param {string} tel
 * @returns {string}
 */
function normalizarTelefone(tel) {
  if (!tel) return '';
  const digitos = somenteDigitos(tel);
  if (digitos.length === 10 || digitos.length === 11) {
    return `55${digitos}`;
  }
  return digitos;
}

/**
 * Gera variações de telefone brasileiro (com/sem `55` e com/sem 9.º dígito).
 *
 * @param {string} tel
 * @returns {Set<string>}
 */
function gerarVariacoesTelefone(tel) {
  const digitos = somenteDigitos(tel);
  const variacoes = new Set();
  if (!digitos) return variacoes;

  variacoes.add(digitos);
  const sem55 =
    (digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')
      ? digitos.slice(2)
      : digitos;

  if (sem55.length >= 10) {
    variacoes.add(sem55);
    variacoes.add(`55${sem55}`);
    const ddd = sem55.slice(0, 2);
    const corpo = sem55.slice(2);

    if (corpo.length === 9 && corpo.startsWith('9')) {
      const semNove = `${ddd}${corpo.slice(1)}`;
      variacoes.add(semNove);
      variacoes.add(`55${semNove}`);
    } else if (corpo.length === 8) {
      const comNove = `${ddd}9${corpo}`;
      variacoes.add(comNove);
      variacoes.add(`55${comNove}`);
    }
  }

  return variacoes;
}

/**
 * Indica se o contato já possui perfil de cliente.
 *
 * @param {Object} [contato={}]
 * @returns {boolean}
 */
function ehContatoCliente(contato = {}) {
  const tipo = normalizarTexto(contato.tipo);
  const status = normalizarTexto(contato.status);
  return tipo === 'cliente' || status === 'cliente';
}

/**
 * Normaliza um item de pedido cruzando com o catálogo de produtos da empresa.
 *
 * @param {Object} item
 * @param {Array<Object>} [catalogo=[]]
 * @param {number} [idx=0]
 * @param {string} [origem='whatsapp']
 * @returns {Object}
 */
function normalizarItemComCatalogo(item, catalogo = [], idx = 0, origem = 'whatsapp') {
  const nomeBruto = String(item?.produto || item?.nome || 'Item').trim() || 'Item';
  const match = catalogo.find(
    (p) =>
      p.nome &&
      (p.nome.toLowerCase() === nomeBruto.toLowerCase() ||
        nomeBruto.toLowerCase().includes(p.nome.toLowerCase()))
  );

  const quantidade = Math.max(1, Math.floor(toNumeroSeguro(item?.quantidade, 1)));
  const precoCatalogo = toNumeroSeguro(match?.preco, 0);
  const precoItem = toNumeroSeguro(
    item?.valorUnitario ?? item?.precoUnitario ?? item?.preco,
    0
  );
  const valorUnitario = precoItem > 0 ? precoItem : precoCatalogo;
  const subtotal = toNumeroSeguro(quantidade * valorUnitario, 0);

  return {
    id: item?.id || `${origem}_${Date.now()}_${idx}`,
    produtoId: match?.id || item?.produtoId || null,
    nome: match?.nome || nomeBruto,
    produto: match?.nome || nomeBruto,
    tipo: match?.tipo || item?.tipo || 'Produto',
    quantidade,
    valorUnitario,
    precoUnitario: valorUnitario,
    preco: valorUnitario,
    subtotal,
    origem,
    dataSolicitacao: item?.dataSolicitacao || new Date().toISOString(),
  };
}

/**
 * Identifica saudações ou agradecimentos simples que não representam pedido explícito.
 *
 * @param {string} [texto='']
 * @returns {boolean}
 */
function ehSaudacaoOuAgradecimento(texto = '') {
  const lower = String(texto).trim().toLowerCase();
  return /^(oi+|ol[aá]+|bom\s*dia|boa\s*tarde|boa\s*noite|e\s*a[ií]|tudo\s*bem|obrigad[oa]|valeu|ok|certo)\b[!?.]*$/.test(
    lower
  );
}

/**
 * Busca até 30 produtos cadastrados da empresa para apoiar a extração e precificação.
 *
 * @param {string} empresaId
 * @returns {Promise<Array<Object>>}
 */
async function buscarProdutosEmpresa(empresaId) {
  const db = obterDb();
  try {
    const snap = await db
      .collection('produtos')
      .where('empresaId', '==', empresaId)
      .limit(30)
      .get();

    return snap.docs.map((docSnap) => ({
      id: docSnap.id,
      nome: docSnap.data().nome || '',
      preco: toNumeroSeguro(docSnap.data().preco, 0),
      tipo: docSnap.data().tipo || 'Produto',
    }));
  } catch (err) {
    console.warn('Não foi possível listar produtos:', err.message);
    return [];
  }
}

/**
 * Verifica se o contato já é cliente dentro do tenant e registra sinalização de novo
 * pedido e solicitação de compra quando aplicável.
 *
 * @param {Object} params
 * @returns {Promise<{matchedCliente: boolean, contatoId: string|null, clienteNome: string, alertaGerado: boolean}>}
 */
export async function processarRecompraOuNovoPedidoCliente({
  db: firestoreDb = obterDb(),
  empresaId,
  telefone = '',
  email = '',
  nome = '',
  empresaCliente = '',
  descricaoPedido = '',
  quantidade = 1,
  valorEstimado = 0,
  negocioId = null,
}) {
  if (!firestoreDb || !empresaId) {
    return { matchedCliente: false, contatoId: null, clienteNome: nome || '', alertaGerado: false };
  }

  const snap = await firestoreDb
    .collection('contatos')
    .where('empresaId', '==', empresaId)
    .get();

  const docsClientes = snap.docs.filter((d) => ehContatoCliente(d.data() || {}));
  if (docsClientes.length === 0) {
    return { matchedCliente: false, contatoId: null, clienteNome: nome || '', alertaGerado: false };
  }

  const variacoesBusca = gerarVariacoesTelefone(telefone);
  const emailBusca = normalizarTexto(email);
  const nomeBusca = normalizarTexto(nome);
  const empresaBusca = normalizarTexto(empresaCliente);
  const nomesIgnorados = new Set(['', 'lead whatsapp', 'contato', 'cliente']);

  let clienteDoc =
    docsClientes.find((d) => {
      const variacoesDoc = gerarVariacoesTelefone(
        (d.data() || {}).telefone || (d.data() || {}).contato || ''
      );
      for (const v of variacoesBusca) {
        if (v.length >= 10 && variacoesDoc.has(v)) return true;
      }
      return false;
    }) || null;

  if (!clienteDoc && emailBusca) {
    clienteDoc =
      docsClientes.find((d) => normalizarTexto((d.data() || {}).email) === emailBusca) || null;
  }

  if (!clienteDoc && nomeBusca && !nomesIgnorados.has(nomeBusca)) {
    clienteDoc =
      docsClientes.find((d) => {
        const data = d.data() || {};
        if (normalizarTexto(data.nome) !== nomeBusca) return false;
        const empDoc = normalizarTexto(data.empresa);
        return empresaBusca && empDoc ? empDoc === empresaBusca : true;
      }) || null;
  }

  if (!clienteDoc) {
    return { matchedCliente: false, contatoId: null, clienteNome: nome || '', alertaGerado: false };
  }

  const dadosCliente = clienteDoc.data() || {};
  const clienteNome = dadosCliente.nome || nome || 'Cliente';
  const qtdSegura = Math.max(1, Number(quantidade) || 1);
  const textoPedido = String(descricaoPedido || '').trim() || 'Solicitou novo pedido via WhatsApp';
  const resumoPedido = `${qtdSegura}x ${textoPedido}`;

  await clienteDoc.ref.update({
    tipo: 'cliente',
    status: 'Cliente',
    novoPedidoCliente: true,
    novoPedidoDescricao: resumoPedido,
    novoPedidoEm: FieldValue.serverTimestamp(),
    atualizadoEm: FieldValue.serverTimestamp(),
  });

  await firestoreDb.collection('solicitacoes_compra').add({
    empresaId,
    contatoId: clienteDoc.id,
    negocioId: negocioId || null,
    contatoNome: clienteNome,
    clienteNome,
    telefone: somenteDigitos(telefone) || dadosCliente.telefone || '',
    produto: resumoPedido,
    descricao: `Deseja adquirir: ${resumoPedido}`,
    tipoSolicitacao: 'recompra',
    origem: 'whatsapp',
    valorEstimado: Number(valorEstimado) || 0,
    lida: false,
    criadoEm: FieldValue.serverTimestamp(),
  });

  return {
    matchedCliente: true,
    contatoId: clienteDoc.id,
    clienteNome,
    alertaGerado: true,
  };
}

/**
 * Localiza um contato existente no tenant por telefone, e-mail ou nome.
 *
 * @param {Object} params
 * @returns {Promise<Object|null>}
 */
async function localizarContatoExistente({
  empresaId,
  telefone = '',
  email = '',
  nome = '',
  empresaCliente = '',
}) {
  const db = obterDb();
  const snap = await db.collection('contatos').where('empresaId', '==', empresaId).get();
  if (snap.empty) return null;

  const variacoesBusca = gerarVariacoesTelefone(telefone);
  const emailBusca = normalizarTexto(email);
  const nomeBusca = normalizarTexto(nome);
  const empresaBusca = normalizarTexto(empresaCliente);
  const nomesIgnorados = new Set(['', 'lead whatsapp', 'contato', 'cliente']);

  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const variacoesDoc = gerarVariacoesTelefone(data.telefone || data.contato || '');
    for (const v of variacoesBusca) {
      if (v.length >= 10 && variacoesDoc.has(v)) {
        return { id: docSnap.id, ref: docSnap.ref, ...data };
      }
    }
  }

  if (emailBusca) {
    for (const docSnap of snap.docs) {
      const data = docSnap.data() || {};
      if (normalizarTexto(data.email) === emailBusca) {
        return { id: docSnap.id, ref: docSnap.ref, ...data };
      }
    }
  }

  if (nomeBusca && !nomesIgnorados.has(nomeBusca)) {
    for (const docSnap of snap.docs) {
      const data = docSnap.data() || {};
      const empDoc = normalizarTexto(data.empresa);
      if (
        normalizarTexto(data.nome) === nomeBusca &&
        (!empresaBusca || !empDoc || empDoc === empresaBusca)
      ) {
        return { id: docSnap.id, ref: docSnap.ref, ...data };
      }
    }
  }

  return null;
}

/**
 * Extrai intenção, dados de contato e resposta curta usando Groq ou Gemini,
 * com fallback local quando nenhuma chave ou provedor responde a tempo.
 *
 * @param {Object} params
 * @returns {Promise<Object>}
 */
async function extrairDadosLead({
  textoMensagem,
  nomePerfilWa,
  telefoneRemetente,
  produtos,
  contatoExistente,
  historico,
}) {
  const nomeConhecido = contatoExistente?.nome || nomePerfilWa || 'Lead WhatsApp';
  const resumoHistorico = Array.isArray(historico)
    ? historico
      .slice(-6)
      .map((h) => `${h.role === 'assistant' ? 'Atendente' : 'Cliente'}: ${h.text}`)
      .join('\n')
    : '';

  const listaProdutos =
    produtos.length > 0
      ? produtos.map((p) => `- ${p.nome} (R$ ${p.preco})`).join('\n')
      : 'Catálogo de produtos e serviços da empresa';

  const promptSistema = `Você é um assistente comercial no WhatsApp. Responda de forma objetiva e cordial em português.
Contato cadastrado: ${contatoExistente ? `SIM (${contatoExistente.nome})` : 'NÃO'}
Histórico:
${resumoHistorico || '(Primeira mensagem)'}
Produtos:
${listaProdutos}
Retorne APENAS JSON válido com: nome, telefone, interesse, quantidade, empresa, email, respostaCurta.`;

  const promptUsuario = `Remetente: ${nomePerfilWa} (${telefoneRemetente})\nMensagem: "${textoMensagem}"`;

  if (GROQ_API_KEY) {
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${GROQ_API_KEY}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(TIMEOUT_IA_MS),
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [
            { role: 'system', content: promptSistema },
            { role: 'user', content: promptUsuario },
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return {
          ...JSON.parse(data.choices?.[0]?.message?.content || '{}'),
          provedorIA: 'groq',
        };
      }
    } catch (err) {
      console.warn('Falha/timeout na Groq:', err.message);
    }
  }

  if (GEMINI_API_KEY) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_IA_MS),
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${promptSistema}\n\n${promptUsuario}` }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
          }),
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        return {
          ...JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}'),
          provedorIA: 'gemini',
        };
      }
    } catch (err) {
      console.warn('Falha/timeout no Gemini:', err.message);
    }
  }

  const apenasSaudacao = ehSaudacaoOuAgradecimento(textoMensagem);
  const primeiroNome = nomeConhecido.split(/\s+/)[0];
  return {
    nome: nomeConhecido,
    telefone: telefoneRemetente,
    interesse: apenasSaudacao ? '' : textoMensagem,
    quantidade: 1,
    empresa: '',
    email: '',
    provedorIA: 'fallback',
    respostaCurta: apenasSaudacao
      ? `Olá, ${primeiroNome}! Como posso ajudar hoje?`
      : `Recebi sua mensagem sobre "${textoMensagem}" e encaminhei para o atendimento.`,
  };
}

/**
 * Cria ou atualiza contato e negócio no Firestore dentro do `empresaId` resolvido,
 * evitando duplicar negócios em mensagens consecutivas da mesma sessão.
 *
 * @param {Object} params
 * @returns {Promise<Object>}
 */
async function gerarOuAtualizarLeadNoCRM({
  empresaId,
  dados,
  textoOriginal,
  remetenteWa,
  sessaoAtual,
  catalogoProdutos,
}) {
  const db = obterDb();
  const agora = Timestamp.now();
  const agoraIso = new Date().toISOString();
  const telefoneFinal = normalizarTelefone(dados.telefone) || normalizarTelefone(remetenteWa);
  const interesseFinal = (dados.interesse || '').trim();
  const emailFinal = (dados.email || '').trim();
  const empresaCliente = (dados.empresa || '').trim();
  const quantidade = Math.max(1, Math.floor(toNumeroSeguro(dados.quantidade, 1)));
  const temPedidoValido = Boolean(interesseFinal && !ehSaudacaoOuAgradecimento(interesseFinal));

  const itemPedido = temPedidoValido
    ? normalizarItemComCatalogo(
      { produto: interesseFinal, quantidade, dataSolicitacao: agoraIso },
      catalogoProdutos,
      0,
      'whatsapp'
    )
    : null;

  let negocioId = sessaoAtual?.ultimoNegocioId || null;

  const recompraResult = await processarRecompraOuNovoPedidoCliente({
    db,
    empresaId,
    telefone: telefoneFinal,
    email: emailFinal,
    nome: dados.nome,
    empresaCliente,
    descricaoPedido: interesseFinal || textoOriginal,
    quantidade,
    valorEstimado: itemPedido?.subtotal || 0,
    negocioId,
  });

  let contatoId = recompraResult.contatoId;
  let nomeFinal = recompraResult.clienteNome || (dados.nome || '').trim() || 'Lead WhatsApp';
  const ehCliente = recompraResult.matchedCliente;

  if (!contatoId) {
    const encontrado = await localizarContatoExistente({
      empresaId,
      telefone: telefoneFinal,
      email: emailFinal,
      nome: dados.nome,
      empresaCliente,
    });

    if (encontrado) {
      contatoId = encontrado.id;
      if (
        encontrado.nome &&
        encontrado.nome !== 'Lead WhatsApp' &&
        (!dados.nome || dados.nome === 'Lead WhatsApp')
      ) {
        nomeFinal = encontrado.nome;
      }
      await encontrado.ref.update({
        nome: nomeFinal,
        ...(empresaCliente && { empresa: empresaCliente }),
        ...(emailFinal && !encontrado.email && { email: emailFinal }),
        atualizadoEm: FieldValue.serverTimestamp(),
      });
    } else {
      const novoContato = await db.collection('contatos').add({
        empresaId,
        nome: nomeFinal,
        cargo: '',
        empresa: empresaCliente,
        email: emailFinal,
        telefone: telefoneFinal,
        endereco: '',
        tipo: 'lead',
        status: 'Novo',
        origem: 'whatsapp',
        observacoes: interesseFinal
          ? `Interesse via WhatsApp: ${interesseFinal}`
          : 'Contato iniciado via WhatsApp',
        dataCriacao: agora,
        criadoEm: FieldValue.serverTimestamp(),
        atualizadoEm: FieldValue.serverTimestamp(),
      });
      contatoId = novoContato.id;
    }
  }

  if (itemPedido) {
    if (negocioId) {
      const negocioRef = db.collection('negocios').doc(negocioId);
      const negocioSnap = await negocioRef.get();
      if (negocioSnap.exists && negocioSnap.data()?.empresaId === empresaId) {
        const atual = negocioSnap.data();
        const pedidosAtuais = Array.isArray(atual.pedidos) ? atual.pedidos : [];
        const pedidosAtualizados = [...pedidosAtuais, itemPedido];
        const valorTotal = pedidosAtualizados.reduce(
          (acc, p) => acc + toNumeroSeguro(p.subtotal, 0),
          0
        );

        await negocioRef.update({
          contatoId,
          contato: nomeFinal,
          contatoNome: nomeFinal,
          telefone: telefoneFinal,
          pedidos: pedidosAtualizados,
          produtos: pedidosAtualizados,
          valor: valorTotal,
          valorTotal,
          observacoes: `${atual.observacoes || ''} | Nova mensagem: "${textoOriginal}"`.trim(),
          atualizadoEm: FieldValue.serverTimestamp(),
        });
        return { contatoId, negocioId, nomeFinal, telefoneFinal, interesseFinal, ehCliente };
      }
    }

    const valorInicial = toNumeroSeguro(itemPedido.subtotal, 0);
    const novoNegocio = await db.collection('negocios').add({
      empresaId,
      titulo: `${itemPedido.nome} - ${nomeFinal}`,
      contatoId,
      contato: nomeFinal,
      contatoNome: nomeFinal,
      telefone: telefoneFinal,
      status: 'prospeccao',
      etapa: ehCliente ? 'Recompra' : 'Novo Lead',
      tipoNegocio: ehCliente ? 'recompra' : 'primeiro_negocio',
      ehPrimeiroPedido: !ehCliente,
      valor: valorInicial,
      valorTotal: valorInicial,
      origem: 'whatsapp',
      pedidos: [itemPedido],
      produtos: [itemPedido],
      observacoes: `Mensagem original: "${textoOriginal}"`,
      dataCriacao: agora,
      atualizadoEm: FieldValue.serverTimestamp(),
    });
    negocioId = novoNegocio.id;
  }

  return { contatoId, negocioId, nomeFinal, telefoneFinal, interesseFinal, ehCliente };
}

/**
 * Envia mensagem de texto ao destinatário via WhatsApp Cloud API.
 *
 * @param {string} para - Telefone de destino.
 * @param {string} texto - Conteúdo da mensagem.
 * @returns {Promise<void>}
 */
async function tentarResponderWhatsApp(para, texto) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID || !para || !texto) return;
  try {
    const resp = await fetch(`https://graph.facebook.com/v25.0/${PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: para,
        type: 'text',
        text: { body: texto },
      }),
    });
    if (!resp.ok) {
      console.error(
        `Falha ao enviar mensagem WhatsApp (HTTP ${resp.status}):`,
        await resp.text()
      );
    }
  } catch (err) {
    console.error('Exceção ao tentar responder WhatsApp:', err.message);
  }
}

/**
 * Handler HTTP serverless do webhook do WhatsApp.
 *
 * @param {Object} req
 * @param {Object} res
 * @returns {Promise<Object>}
 */
export default async function handler(req, res) {
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && VERIFY_TOKEN && token === VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Forbidden');
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  if (!assinaturaMetaValida(req)) {
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  const empresaId = resolverEmpresaWhatsApp();
  if (!empresaId) {
    return res.status(503).json({ error: 'Tenant do webhook WhatsApp não configurado.' });
  }

  try {
    const db = obterDb();
    const value = req.body?.entry?.[0]?.changes?.[0]?.value;
    const message = value?.messages?.[0];

    if (!message) {
      return res.status(200).json({ status: 'ignored_event' });
    }

    const messageId = String(message.id || '');
    const remetenteWa = message.from;
    const telefoneNorm = normalizarTelefone(remetenteWa);
    const nomePerfilWa = value?.contacts?.[0]?.profile?.name || '';
    const textoMensagem =
      message.text?.body ||
      message.button?.text ||
      message.interactive?.button_reply?.title ||
      '';

    if (!textoMensagem.trim()) {
      return res.status(200).json({ status: 'empty_message' });
    }

    const eventoId = messageId || `${telefoneNorm}_${msgTimestamp(message)}`;
    const jaDuplicado = await verificarERegistrarIdempotencia(
      'whatsapp',
      eventoId,
      empresaId
    );
    if (jaDuplicado) {
      return res.status(200).json({ status: 'duplicated_message' });
    }

    const sessaoRef = db.collection('whatsapp_sessoes').doc(`${empresaId}_${telefoneNorm}`);
    const sessaoSnap = await sessaoRef.get();
    const sessaoAtual = sessaoSnap.exists ? sessaoSnap.data() : {};

    const contatoExistente = await localizarContatoExistente({
      empresaId,
      telefone: telefoneNorm,
      nome: nomePerfilWa,
    });

    const produtos = await buscarProdutosEmpresa(empresaId);
    const historicoAtual = Array.isArray(sessaoAtual.historico) ? sessaoAtual.historico : [];

    const dadosExtraidos = await extrairDadosLead({
      textoMensagem,
      nomePerfilWa,
      telefoneRemetente: telefoneNorm,
      produtos,
      contatoExistente,
      historico: historicoAtual,
    });

    const resultadoLead = await gerarOuAtualizarLeadNoCRM({
      empresaId,
      dados: dadosExtraidos,
      textoOriginal: textoMensagem,
      remetenteWa: telefoneNorm,
      sessaoAtual,
      catalogoProdutos: produtos,
    });

    const respostaFinal = dadosExtraidos.respostaCurta;
    const agoraIso = new Date().toISOString();

    await sessaoRef.set(
      {
        empresaId,
        ultimoMessageId: messageId,
        nome: resultadoLead.nomeFinal,
        telefone: resultadoLead.telefoneFinal,
        interesse: resultadoLead.interesseFinal || sessaoAtual.interesse || '',
        contatoId: resultadoLead.contatoId,
        ultimoNegocioId: resultadoLead.negocioId,
        provedorUltimaIA: dadosExtraidos.provedorIA || 'groq',
        atualizadoEm: FieldValue.serverTimestamp(),
        historico: [
          ...historicoAtual.slice(-10),
          { role: 'user', text: textoMensagem, timestamp: agoraIso },
          ...(respostaFinal
            ? [{ role: 'assistant', text: respostaFinal, timestamp: agoraIso }]
            : []),
        ],
      },
      { merge: true }
    );

    await tentarResponderWhatsApp(remetenteWa, respostaFinal);

    return res.status(200).json({ status: 'processado', lead: resultadoLead });
  } catch (error) {
    console.error('Erro ao processar webhook WhatsApp:', error);
    return res
      .status(500)
      .json({ status: 'erro', error: 'Erro interno ao processar webhook.' });
  }
}

function msgTimestamp(message) {
  return String(message?.timestamp || Date.now());
}