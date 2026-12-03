/**
 * @fileoverview Webhook do WhatsApp Business Cloud API para o Nexus Hub.
 *
 * Responsabilidades:
 * - Validar o handshake de verificação (`GET`) e receber eventos de mensagens (`POST`).
 * - Extrair intenção, produto, quantidade e dados do contato via Groq (com fallback Gemini/local).
 * - Buscar contatos existentes de forma normalizada (telefone com/sem `55`, com/sem 9.º dígito,
 *   e-mail ou nome) para evitar duplicidade de clientes como `Caio Cavalcanti`.
 * - Preservar o perfil de cliente (`tipo: 'cliente'`, `status: 'Cliente'`) e acionar
 *   `novoPedidoCliente: true` quando um cliente já cadastrado fizer nova solicitação.
 *
 * @module api/whatsapp-webhook
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';

/**
 * Constrói a credencial do Firebase Admin a partir das variáveis de ambiente.
 *
 * @returns {import('firebase-admin/app').ServiceAccount}
 * @throws {Error} Quando nenhuma credencial válida está configurada.
 */
function obterCredencialFirebase() {
  if (
    process.env.FIREBASE_PROJECT_ID &&
    process.env.FIREBASE_CLIENT_EMAIL &&
    process.env.FIREBASE_PRIVATE_KEY
  ) {
    return {
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    if (parsed.private_key && typeof parsed.private_key === 'string') {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return parsed;
  }

  throw new Error(
    'Credenciais do Firebase ausentes: configure FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL e FIREBASE_PRIVATE_KEY na Vercel.'
  );
}

if (!getApps().length) {
  initializeApp({
    credential: cert(obterCredencialFirebase()),
  });
}

const db = getFirestore();

const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const DEFAULT_EMPRESA_ID =
  process.env.DEFAULT_EMPRESA_ID || 'agrotec-produtos-servicos-agropecuarios';
const TIMEOUT_IA_MS = 6000;

/**
 * Converte valores numéricos ou monetários formatados em PT-BR para número seguro.
 *
 * @param {unknown} valor
 * @param {number} [fallback=0]
 * @returns {number}
 */
function toNumeroSeguro(valor, fallback = 0) {
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor : fallback;
  }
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
 * Normaliza um item solicitado pelo cliente cruzando com o catálogo da empresa.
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
 * Normaliza um número de telefone adicionando DDI `55` quando contém DDD + número local.
 *
 * @param {string} tel
 * @returns {string}
 */
function normalizarTelefone(tel) {
  if (!tel) return '';
  const digitos = String(tel).replace(/\D/g, '');
  if (digitos.length === 10 || digitos.length === 11) {
    return `55${digitos}`;
  }
  return digitos;
}

/**
 * Gera variações possíveis do telefone (com/sem `55` e com/sem o 9.º dígito) para casar
 * registros antigos na coleção `contatos`.
 *
 * @param {string} tel
 * @returns {Set<string>}
 */
function gerarVariacoesTelefone(tel) {
  const digitos = String(tel || '').replace(/\D/g, '');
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

    if (corpo.length === 9 && corpo.startsWith('9')) {
      const semNove = `${ddd}${corpo.slice(1)}`;
      variacoes.add(semNove);
      variacoes.add(`55${semNove}`);
    }

    if (corpo.length === 8) {
      const comNove = `${ddd}9${corpo}`;
      variacoes.add(comNove);
      variacoes.add(`55${comNove}`);
    }
  }

  return variacoes;
}

/**
 * Verifica se o documento de contato já está classificado como cliente.
 *
 * @param {Object} [contato={}]
 * @returns {boolean}
 */
function ehContatoCliente(contato = {}) {
  const tipo = String(contato.tipo || '').trim().toLowerCase();
  const status = String(contato.status || '').trim().toLowerCase();
  return tipo === 'cliente' || status === 'cliente';
}

/**
 * Busca um contato existente na empresa por variações de telefone, e-mail ou nome.
 *
 * @async
 * @param {Object} params
 * @param {string} params.empresaId
 * @param {string} [params.telefone='']
 * @param {string} [params.email='']
 * @param {string} [params.nome='']
 * @param {string} [params.nomePerfilWa='']
 * @returns {Promise<Object|null>} Documento do contato encontrado com `id` e `ref`, ou `null`.
 */
async function localizarContatoExistente({
  empresaId,
  telefone = '',
  email = '',
  nome = '',
  nomePerfilWa = '',
}) {
  const snap = await db
    .collection('contatos')
    .where('empresaId', '==', empresaId)
    .get();

  if (snap.empty) return null;

  const variacoesBusca = gerarVariacoesTelefone(telefone);
  const emailBusca = String(email || '').trim().toLowerCase();
  const nomeCandidato = String(nome || '').trim().toLowerCase();
  const nomePerfilLimpo = String(nomePerfilWa || '').trim().toLowerCase();

  // 1. Prioridade máxima: telefone normalizado (com/sem 55 e com/sem 9.º dígito)
  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const variacoesDoc = gerarVariacoesTelefone(data.telefone || data.contato || '');
    for (const v of variacoesBusca) {
      if (v.length >= 10 && variacoesDoc.has(v)) {
        return { id: docSnap.id, ref: docSnap.ref, ...data };
      }
    }
  }

  // 2. Segunda prioridade: e-mail exato
  if (emailBusca) {
    for (const docSnap of snap.docs) {
      const data = docSnap.data() || {};
      if (String(data.email || '').trim().toLowerCase() === emailBusca) {
        return { id: docSnap.id, ref: docSnap.ref, ...data };
      }
    }
  }

  // 3. Terceira prioridade: nome exato (evitando nomes genéricos)
  const nomesGenericos = new Set(['', 'lead whatsapp', 'contato', 'cliente']);
  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const nomeDoc = String(data.nome || '').trim().toLowerCase();
    if (!nomeDoc || nomesGenericos.has(nomeDoc)) continue;

    if (
      (nomeCandidato && !nomesGenericos.has(nomeCandidato) && nomeDoc === nomeCandidato) ||
      (nomePerfilLimpo && !nomesGenericos.has(nomePerfilLimpo) && nomeDoc === nomePerfilLimpo)
    ) {
      return { id: docSnap.id, ref: docSnap.ref, ...data };
    }
  }

  return null;
}

/**
 * Identifica se o texto é apenas saudação ou agradecimento curto.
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
 * Busca os produtos/serviços cadastrados da empresa para enriquecer a extração da IA.
 *
 * @async
 * @param {string} empresaId
 * @returns {Promise<Array<Object>>}
 */
async function buscarProdutosEmpresa(empresaId) {
  try {
    const snap = await db
      .collection('produtos')
      .where('empresaId', '==', empresaId)
      .limit(30)
      .get();

    return snap.docs.map((doc) => ({
      id: doc.id,
      nome: doc.data().nome || '',
      preco: toNumeroSeguro(doc.data().preco, 0),
      tipo: doc.data().tipo || 'Produto',
    }));
  } catch (err) {
    console.warn('⚠️ Não foi possível listar produtos:', err.message);
    return [];
  }
}

/**
 * Extrai dados estruturados do lead/cliente a partir da mensagem recebida no WhatsApp.
 *
 * @async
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
  const listaProdutos =
    produtos.length > 0
      ? produtos.map((p) => `- ${p.nome} (R$ ${p.preco})`).join('\n')
      : 'Sementes de pastagem, fertilizantes NPK, nutrição animal, defensivos/adjuvantes, irrigação e assistência técnica';

  const resumoHistorico = Array.isArray(historico)
    ? historico
        .slice(-6)
        .map((h) => `${h.role === 'assistant' ? 'Atendente' : 'Cliente'}: ${h.text}`)
        .join('\n')
    : '';

  const nomeConhecido = contatoExistente?.nome || nomePerfilWa || 'Lead WhatsApp';

  const promptSistema = `Você é o assistente comercial da Agrotec (produtos e serviços agropecuários) no WhatsApp.
Responda de forma humana, natural, cordial e objetiva — sem repetir saudações se a conversa já estiver em andamento.

Contexto do cliente:
- Já cadastrado no CRM: ${
    contatoExistente
      ? `SIM (Nome: ${contatoExistente.nome}, Tipo: ${contatoExistente.tipo || 'lead'}, Status: ${contatoExistente.status || 'Novo'})`
      : 'NÃO'
  }
- Histórico recente:
${resumoHistorico || '(Primeira mensagem)'}

Produtos cadastrados no CRM:
${listaProdutos}

Analise a mensagem atual e retorne ESTRITAMENTE em JSON válido:
{
  "nome": "Nome do cliente (mantenha '${nomeConhecido}' se já conhecido e não houver nome novo no texto)",
  "telefone": "Apenas dígitos com DDI/DDD, padrão '${telefoneRemetente}'",
  "interesse": "Produto, serviço ou pedido específico identificado. Se for apenas saudação ('oi', 'bom dia') ou agradecimento ('obrigado'), retorne '' (string vazia)",
  "quantidade": 1,
  "empresa": "Nome da fazenda/empresa se mencionado, ou ''",
  "email": "E-mail se mencionado, ou ''",
  "respostaCurta": "Resposta humanizada e direta para enviar ao cliente no WhatsApp"
}

Responda APENAS com o JSON, sem markdown ou texto extra.`;

  const promptUsuario = `Remetente WhatsApp: ${nomePerfilWa} (${telefoneRemetente})\nMensagem atual: "${textoMensagem}"`;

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
        const raw = data.choices?.[0]?.message?.content || '{}';
        const parsed = JSON.parse(raw);
        return { ...parsed, provedorIA: 'groq' };
      }

      const errBody = await resp.text();
      console.error(`❌ Groq retornou HTTP ${resp.status}:`, errBody);
    } catch (err) {
      console.warn('⚠️ Falha/timeout na Groq, tentando Gemini:', err.message);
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
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        const parsed = JSON.parse(raw);
        return { ...parsed, provedorIA: 'gemini' };
      }

      const errBody = await resp.text();
      console.error(`❌ Gemini retornou HTTP ${resp.status}:`, errBody);
    } catch (err) {
      console.warn('⚠️ Falha/timeout no Gemini, usando fallback local:', err.message);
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
      ? `Oi, ${primeiroNome}! Tudo bem? Como posso te ajudar hoje na Agrotec?`
      : `Perfeito, ${primeiroNome}! Já anotei sua solicitação sobre "${textoMensagem}" para a equipe comercial da Agrotec. Se quiser acrescentar alguma quantidade ou detalhe, é só mandar por aqui.`,
  };
}

/**
 * Cria ou atualiza o contato no CRM sem duplicar clientes e registra o negócio/pedido.
 * Quando o contato já é cliente (`tipo === 'cliente'` ou `status === 'Cliente'`),
 * preserva seu perfil e marca `novoPedidoCliente: true` caso haja interesse/pedido.
 *
 * @async
 * @param {Object} params
 * @returns {Promise<{contatoId: string, negocioId: string|null, nomeFinal: string, telefoneFinal: string, interesseFinal: string, ehCliente: boolean}>}
 */
async function gerarOuAtualizarLeadNoCRM({
  empresaId,
  dados,
  textoOriginal,
  remetenteWa,
  sessaoAtual,
  catalogoProdutos,
}) {
  const agora = Timestamp.now();
  const agoraIso = new Date().toISOString();
  const telefoneFinal =
    normalizarTelefone(dados.telefone) || normalizarTelefone(remetenteWa);
  const interesseFinal = (dados.interesse || '').trim();
  const emailFinal = (dados.email || '').trim();
  const empresaCliente = (dados.empresa || '').trim();
  const quantidade = Math.max(1, Math.floor(toNumeroSeguro(dados.quantidade, 1)));
  const temPedidoValido = Boolean(interesseFinal && !ehSaudacaoOuAgradecimento(interesseFinal));

  const encontrado = await localizarContatoExistente({
    empresaId,
    telefone: telefoneFinal,
    email: emailFinal,
    nome: dados.nome,
    nomePerfilWa: sessaoAtual?.nome,
  });

  let contatoId;
  let nomeFinal = (dados.nome || '').trim() || 'Lead WhatsApp';
  let ehCliente = false;

  if (encontrado) {
    contatoId = encontrado.id;
    ehCliente = ehContatoCliente(encontrado);

    if (
      encontrado.nome &&
      encontrado.nome !== 'Lead WhatsApp' &&
      (!dados.nome || dados.nome === 'Lead WhatsApp')
    ) {
      nomeFinal = encontrado.nome;
    }

    const obsAtualizada = interesseFinal
      ? [encontrado.observacoes, `WhatsApp: ${interesseFinal}`]
          .filter(Boolean)
          .slice(-3)
          .join(' | ')
      : encontrado.observacoes || '';

    await encontrado.ref.update({
      nome: nomeFinal,
      ...(empresaCliente && { empresa: empresaCliente }),
      ...(emailFinal && !encontrado.email && { email: emailFinal }),
      ...(obsAtualizada && { observacoes: obsAtualizada }),
      ...(ehCliente
        ? {
            tipo: 'cliente',
            status: 'Cliente',
            ...(temPedidoValido && {
              novoPedidoCliente: true,
              novoPedidoDescricao: `${quantidade}x ${interesseFinal}`,
              novoPedidoEm: FieldValue.serverTimestamp(),
            }),
          }
        : {}),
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

  let negocioId = sessaoAtual?.ultimoNegocioId || null;

  if (temPedidoValido) {
    const itemPedido = normalizarItemComCatalogo(
      {
        produto: interesseFinal,
        quantidade,
        dataSolicitacao: agoraIso,
      },
      catalogoProdutos,
      0,
      'whatsapp'
    );

    let negocioAbertoRef = null;
    let negAntigoData = null;

    if (negocioId) {
      const negSnap = await db.collection('negocios').doc(negocioId).get();
      if (negSnap.exists) {
        const negData = negSnap.data();
        const statusAtual = String(negData.status || negData.etapa || '').toLowerCase();
        if (!statusAtual.includes('ganh') && !statusAtual.includes('perd')) {
          negocioAbertoRef = negSnap.ref;
          negAntigoData = negData;
        }
      }
    }

    if (negocioAbertoRef && negAntigoData) {
      const pedidosAtuais = Array.isArray(negAntigoData.pedidos)
        ? negAntigoData.pedidos.map((p, idx) =>
            normalizarItemComCatalogo(p, catalogoProdutos, idx, 'whatsapp')
          )
        : [];
      const pedidosAtualizados = [...pedidosAtuais, itemPedido];
      const valorTotalAtualizado = pedidosAtualizados.reduce(
        (acc, p) => acc + toNumeroSeguro(p.subtotal, 0),
        0
      );
      const obsAnteriorStr =
        typeof negAntigoData.observacoes === 'string' ? negAntigoData.observacoes : '';
      const novaObsStr = [obsAnteriorStr, `WhatsApp: ${textoOriginal}`]
        .filter(Boolean)
        .slice(-3)
        .join(' | ');

      await negocioAbertoRef.update({
        titulo: `${itemPedido.nome} - ${nomeFinal}`,
        contatoId,
        contato: nomeFinal,
        contatoNome: nomeFinal,
        tipoNegocio: ehCliente ? 'recompra' : 'primeiro_negocio',
        ehPrimeiroPedido: !ehCliente,
        observacoes: novaObsStr,
        pedidos: pedidosAtualizados,
        produtos: pedidosAtualizados,
        valor: valorTotalAtualizado,
        valorTotal: valorTotalAtualizado,
        atualizadoEm: FieldValue.serverTimestamp(),
      });
    } else {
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
        descricao: `Mensagem original: "${textoOriginal}"`,
        dataCriacao: agora,
        atualizadoEm: FieldValue.serverTimestamp(),
      });
      negocioId = novoNegocio.id;

      await db.collection('solicitacoes_compra').add({
        empresaId,
        contatoId,
        negocioId,
        contatoNome: nomeFinal,
        clienteNome: nomeFinal,
        produto: `${itemPedido.quantidade}x ${itemPedido.nome}`,
        telefone: telefoneFinal,
        tipoSolicitacao: ehCliente ? 'recompra' : 'primeiro_negocio',
        origem: 'whatsapp',
        itens: [itemPedido],
        valorEstimado: valorInicial,
        lida: false,
        criadoEm: FieldValue.serverTimestamp(),
      });
    }
  }

  return { contatoId, negocioId, nomeFinal, telefoneFinal, interesseFinal, ehCliente };
}

/**
 * Envia uma mensagem de texto pelo WhatsApp Business Cloud API.
 *
 * @async
 * @param {string} para - Destinatário no formato internacional.
 * @param {string} texto - Conteúdo da mensagem.
 * @returns {Promise<void>}
 */
async function tentarResponderWhatsApp(para, texto) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
    console.error('❌ Variáveis ausentes para envio WhatsApp:', {
      temToken: Boolean(WHATSAPP_TOKEN),
      temPhoneNumberId: Boolean(PHONE_NUMBER_ID),
      para,
    });
    return;
  }

  if (!para || !texto) {
    console.error('❌ Destinatário ou texto vazio para envio WhatsApp:', {
      para,
      temTexto: Boolean(texto),
    });
    return;
  }

  try {
    console.log('📤 Enviando resposta para Meta Graph API:', {
      phoneNumberId: PHONE_NUMBER_ID,
      to: para,
      tamanhoTexto: texto.length,
    });

    const resp = await fetch(
      `https://graph.facebook.com/v25.0/${PHONE_NUMBER_ID}/messages`,
      {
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
      }
    );

    const corpoResposta = await resp.text();

    if (!resp.ok) {
      console.error(
        `❌ Falha ao enviar mensagem WhatsApp (HTTP ${resp.status}):`,
        corpoResposta
      );
      return;
    }

    console.log('✅ Resposta enviada com sucesso pela Meta:', corpoResposta);
  } catch (err) {
    console.error('❌ Exceção de rede ao tentar responder WhatsApp:', err.message);
  }
}

/**
 * Handler HTTP principal da rota `/api/whatsapp-webhook`.
 *
 * @async
 * @param {import('next').NextApiRequest} req
 * @param {import('next').NextApiResponse} res
 * @returns {Promise<void>}
 */
export default async function handler(req, res) {
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Forbidden');
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const body = req.body;
    const value = body?.entry?.[0]?.changes?.[0]?.value;
    const message = value?.messages?.[0];

    if (!message) {
      const statusEvento = value?.statuses?.[0];
      console.log('ℹ️ Evento recebido sem message:', {
        temStatus: Boolean(statusEvento),
        status: statusEvento?.status || null,
        erroStatus: statusEvento?.errors?.[0] || null,
      });
      return res.status(200).json({ status: 'ignored_event' });
    }

    const messageId = message.id || '';
    const remetenteWa = message.from;
    const telefoneNorm = normalizarTelefone(remetenteWa);
    const nomePerfilWa = value?.contacts?.[0]?.profile?.name || '';
    const textoMensagem =
      message.text?.body ||
      message.button?.text ||
      message.interactive?.button_reply?.title ||
      '';

    console.log('📩 Mensagem recebida no webhook:', {
      messageId,
      remetenteWa,
      telefoneNorm,
      tipo: message.type,
      texto: textoMensagem,
    });

    if (!textoMensagem.trim()) {
      return res.status(200).json({ status: 'empty_message' });
    }

    const sessaoRef = db.collection('whatsapp_sessoes').doc(telefoneNorm);
    const sessaoSnap = await sessaoRef.get();
    const sessaoAtual = sessaoSnap.exists ? sessaoSnap.data() : {};

    if (messageId && sessaoAtual.ultimoMessageId === messageId) {
      return res.status(200).json({ status: 'duplicated_message' });
    }

    const empresaId = DEFAULT_EMPRESA_ID;
    const contatoExistente = await localizarContatoExistente({
      empresaId,
      telefone: telefoneNorm,
      nomePerfilWa,
    });

    const produtos = await buscarProdutosEmpresa(empresaId);
    const historicoAtual = Array.isArray(sessaoAtual.historico)
      ? sessaoAtual.historico
      : [];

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

    return res.status(200).json({
      status: 'processado',
      lead: resultadoLead,
    });
  } catch (error) {
    console.error('❌ Erro ao processar webhook WhatsApp:', error);
    return res.status(200).json({ status: 'erro_tratado', error: error.message });
  }
}