/**
 * @fileoverview Webhook do Bot do Telegram para o Nexus CRM.
 *
 * Responsabilidades:
 * - Validar o header secreto `x-telegram-bot-api-secret-token` via `_webhookGuard.js`.
 * - Resolver o tenant (`empresaId`) sem fallback silencioso em produção e aplicar
 *   idempotência transacional por `update_id` em `webhook_eventos`.
 * - Interpretar mensagens com Gemini (com fallback), consolidar rascunho de pedido e
 *   encerrar sessões ociosas gerando `negocios` e `solicitacoes_compra` no tenant.
 *
 * @module api/telegram-webhook
 */

import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from './_auth.js';
import {
  validarSecretTokenTelegram,
  reservarEventoTelegram,
  concluirEventoTelegram,
  liberarReservaEventoTelegram,
} from './_webhookGuard.js';

const TEMPO_OCIOSIDADE_MS = 60 * 1000;
const TIMEOUT_IA_MS = 6000;

/**
 * Resolve o ID da empresa (tenant) associada ao webhook do Telegram.
 * Em produção, exige `TELEGRAM_EMPRESA_ID` explicitamente.
 *
 * @returns {string} ID da empresa ou string vazia quando não configurado.
 */
function resolverEmpresaTelegram() {
  const empresaConfigurada = String(process.env.TELEGRAM_EMPRESA_ID || '').trim();
  if (empresaConfigurada) return empresaConfigurada;

  if (process.env.NODE_ENV !== 'production') {
    return String(process.env.DEFAULT_EMPRESA_ID || '').trim();
  }

  return '';
}

const normalizarTelefone = (tel = '') => String(tel || '').replace(/\D/g, '');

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

function normalizarItemComCatalogo(item, catalogo = [], idx = 0, origem = 'telegram') {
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

async function buscarProdutosEmpresa(db, empresaId) {
  if (!empresaId) return [];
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
    console.warn('Não foi possível listar produtos no Telegram:', err.message);
    return [];
  }
}

function itemPareceTelefoneOuNumeroSolto(produto = '', quantidade = 1) {
  const limpo = String(produto).replace(/\D/g, '');
  if (limpo.length >= 8) return true;
  if (/^\d{2}$/.test(String(quantidade)) && limpo.length >= 6) return true;
  return false;
}

async function enviarMensagemTelegram(chatId, texto) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN não configurado.');
  }

  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: texto,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Erro ao enviar mensagem no Telegram: ${errText}`);
  }
}

async function buscarContatoPorIdentificador(db, empresaId, { chatId, telefone, nome }) {
  const snap = await db
    .collection('contatos')
    .where('empresaId', '==', empresaId)
    .get();

  const contatos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const chatIdStr = String(chatId || '');
  const telLimpo = normalizarTelefone(telefone);
  const nomeLimpo = String(nome || '').trim().toLowerCase();

  if (chatIdStr) {
    const porChat = contatos.find((c) => String(c.telegramChatId || '') === chatIdStr);
    if (porChat) return porChat;
  }

  if (telLimpo.length >= 8) {
    const porTel = contatos.find((c) => {
      const telDoc = normalizarTelefone(c.telefone);
      return (
        telDoc &&
        (telDoc === telLimpo || telDoc.endsWith(telLimpo) || telLimpo.endsWith(telDoc))
      );
    });
    if (porTel) return porTel;
  }

  if (nomeLimpo.length >= 3) {
    const porNome = contatos.find(
      (c) => String(c.nome || '').trim().toLowerCase() === nomeLimpo
    );
    if (porNome) return porNome;
  }

  return null;
}

async function verificarComprasAnteriores(db, empresaId, contato) {
  if (!contato?.id) return false;

  const snap = await db
    .collection('negocios')
    .where('empresaId', '==', empresaId)
    .where('contatoId', '==', contato.id)
    .get();

  return snap.docs.some((d) => {
    const data = d.data();
    const st = String(data.status || '').toLowerCase();
    const temPedidos = Array.isArray(data.pedidos) && data.pedidos.length > 0;
    return st.includes('ganh') || data.tipoNegocio === 'recompra' || temPedidos;
  });
}

function mesclarItensPedido(existentes = [], novos = [], catalogo = []) {
  const mapa = new Map();

  for (const item of existentes) {
    const prod = String(item.produto || item.nome || '').trim();
    const qtd = Math.max(1, Math.floor(toNumeroSeguro(item.quantidade, 1)));
    if (!prod || itemPareceTelefoneOuNumeroSolto(prod, qtd)) continue;
    const norm = normalizarItemComCatalogo(item, catalogo, mapa.size, 'telegram');
    mapa.set(prod.toLowerCase(), norm);
  }

  for (const raw of novos) {
    const nomeProduto = String(raw.produto || raw.nome || '').trim();
    const quantidade = Math.max(1, Math.floor(toNumeroSeguro(raw.quantidade, 1)));
    if (!nomeProduto || itemPareceTelefoneOuNumeroSolto(nomeProduto, quantidade)) continue;

    const chave = nomeProduto.toLowerCase();
    const normNovo = normalizarItemComCatalogo(raw, catalogo, mapa.size, 'telegram');

    if (mapa.has(chave)) {
      const anterior = mapa.get(chave);
      const qtdFinal = quantidade > 1 ? quantidade : anterior.quantidade;
      const valFinal =
        normNovo.valorUnitario > 0 ? normNovo.valorUnitario : anterior.valorUnitario;
      mapa.set(chave, {
        ...anterior,
        nome: normNovo.nome,
        produto: normNovo.produto,
        quantidade: qtdFinal,
        valorUnitario: valFinal,
        precoUnitario: valFinal,
        preco: valFinal,
        subtotal: toNumeroSeguro(qtdFinal * valFinal, 0),
      });
    } else {
      mapa.set(chave, normNovo);
    }
  }

  return Array.from(mapa.values());
}

async function consolidarEFinalizarPedido(
  db,
  sessaoRef,
  sessaoData,
  motivo = 'cliente_finalizou',
  catalogoProdutos = []
) {
  const empresaId = String(sessaoData.empresaId || '').trim();
  if (!empresaId) return null;

  const itensValidos = (
    Array.isArray(sessaoData.itensRascunho) ? sessaoData.itensRascunho : []
  )
    .filter((p) => !itemPareceTelefoneOuNumeroSolto(p.produto || p.nome, p.quantidade))
    .map((p, idx) => normalizarItemComCatalogo(p, catalogoProdutos, idx, 'telegram'));

  const observacaoSolicitacao = String(sessaoData.observacaoPedido || '').trim();

  if (!sessaoData.contatoId || itensValidos.length === 0) {
    await sessaoRef.set(
      {
        aguardandoResposta: false,
        itensRascunho: [],
        observacaoPedido: '',
        atualizadoEm: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return null;
  }

  const subtotalNovo = itensValidos.reduce(
    (acc, p) => acc + toNumeroSeguro(p.subtotal, 0),
    0
  );
  const tipoNegocio = sessaoData.jaComprouAntes ? 'recompra' : 'primeiro_negocio';
  const nomeContato = sessaoData.nomeContato || sessaoData.nomeTelegram || 'Cliente Telegram';
  const telefoneContato = sessaoData.telefoneContato || '';
  const resumoProdutos = itensValidos.map((p) => `${p.quantidade}x ${p.nome}`).join(', ');
  const assinaturaAtual = `${empresaId}|${sessaoData.contatoId}|${resumoProdutos}`;

  if (sessaoData.ultimaAssinaturaFinalizada === assinaturaAtual) {
    await sessaoRef.set(
      {
        aguardandoResposta: false,
        itensRascunho: [],
        observacaoPedido: '',
        atualizadoEm: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return null;
  }

  const observacoesCompletas = [
    `Canal: Telegram (${sessaoData.chatId})`,
    `Itens solicitados: ${resumoProdutos}`,
    observacaoSolicitacao ? `Observação: ${observacaoSolicitacao}` : '',
    motivo === 'ociosidade_1min'
      ? 'Encerrado após 1 min de ociosidade.'
      : 'Encerrado pelo cliente.',
  ]
    .filter(Boolean)
    .join(' | ');

  const negocioRef = await db.collection('negocios').add({
    empresaId,
    contatoId: sessaoData.contatoId,
    contato: nomeContato,
    contatoNome: nomeContato,
    telefone: telefoneContato,
    titulo: `${tipoNegocio === 'recompra' ? 'Recompra' : 'Pedido'} Telegram - ${nomeContato}`,
    tipoNegocio,
    status: 'prospeccao',
    origem: 'telegram',
    observacoes: observacoesCompletas,
    pedidos: itensValidos,
    produtos: itensValidos,
    valor: subtotalNovo,
    valorTotal: subtotalNovo,
    dataCriacao: FieldValue.serverTimestamp(),
    atualizadoEm: FieldValue.serverTimestamp(),
  });

  await db.collection('solicitacoes_compra').add({
    empresaId,
    contatoId: sessaoData.contatoId,
    negocioId: negocioRef.id,
    contatoNome: nomeContato,
    clienteNome: nomeContato,
    produto: resumoProdutos,
    observacoes: observacoesCompletas,
    telefone: telefoneContato,
    tipoSolicitacao: tipoNegocio,
    origem: 'telegram',
    telegramChatId: sessaoData.chatId,
    itens: itensValidos,
    valorEstimado: subtotalNovo,
    lida: false,
    criadoEm: FieldValue.serverTimestamp(),
  });

  await sessaoRef.set(
    {
      aguardandoResposta: false,
      itensRascunho: [],
      observacaoPedido: '',
      ultimaAssinaturaFinalizada: assinaturaAtual,
      ultimoNegocioId: negocioRef.id,
      finalizadoEm: FieldValue.serverTimestamp(),
      atualizadoEm: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return { negocioId: negocioRef.id, resumoProdutos };
}

async function processarSessoesOciosas(db, empresaId) {
  if (!empresaId) return 0;
  const agora = Date.now();
  const snap = await db
    .collection('sessoes_telegram')
    .where('empresaId', '==', empresaId)
    .where('aguardandoResposta', '==', true)
    .get();

  const catalogoProdutos = await buscarProdutosEmpresa(db, empresaId);
  let encerradas = 0;

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const ultimaInteracaoMs = Number(data.ultimaInteracaoMs || 0);
    if (!ultimaInteracaoMs || agora - ultimaInteracaoMs < TEMPO_OCIOSIDADE_MS) {
      continue;
    }

    const resultado = await consolidarEFinalizarPedido(
      db,
      docSnap.ref,
      data,
      'ociosidade_1min',
      catalogoProdutos
    );

    if (resultado && data.chatId) {
      try {
        await enviarMensagemTelegram(
          data.chatId,
          `Como ficamos 1 minutinho sem resposta, já fechei e enviei seu pedido (${resultado.resumoProdutos}) para a equipe comercial. Se precisar de mais algum item depois, é só chamar por aqui!`
        );
      } catch (err) {
        console.warn('Falha ao notificar encerramento por ociosidade no Telegram:', err.message);
      }
    } else {
      await docSnap.ref.set(
        { aguardandoResposta: false, atualizadoEm: FieldValue.serverTimestamp() },
        { merge: true }
      );
    }

    encerradas += 1;
  }

  return encerradas;
}

async function interpretarMensagemComIA({
  mensagem,
  historico,
  contatoExistente,
  jaComprouAntes,
  itensAtuais,
}) {
  const inicioMs = Date.now();
  const apiKey = process.env.GEMINI_API_KEY;
  const primeiroNome = String(contatoExistente?.nome || '').trim().split(/\s+/)[0] || '';

  if (!apiKey) {
    return {
      modoResposta: 'fallback',
      latenciaIAMs: Date.now() - inicioMs,
      respostaTelegram: primeiroNome
        ? `Olá, ${primeiroNome}! Como posso ajudar com o seu pedido hoje?`
        : 'Olá! Como posso ajudar com o seu pedido hoje?',
      intencao: 'geral',
      encerrarPedido: false,
      observacaoSolicitacao: '',
      dadosExtraidos: {},
      itensPedido: [],
    };
  }

  const systemPrompt = `Você é um assistente comercial objetivo no Telegram. Responda em português, sem inventar preços ou dados.
Contexto: contato=${contatoExistente?.nome || 'novo'}, jaComprouAntes=${jaComprouAntes}, itensRascunho=${JSON.stringify(
    (itensAtuais || []).map((i) => ({ produto: i.produto || i.nome, quantidade: i.quantidade }))
  )}.
Responda apenas em JSON válido com: respostaTelegram, intencao, encerrarPedido, observacaoSolicitacao, dadosExtraidos, itensPedido.`;

  const contents = [
    ...(historico || []).slice(-8).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.texto }],
    })),
    { role: 'user', parts: [{ text: mensagem }] },
  ];

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_IA_MS),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
        }),
      }
    );

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const json = await resp.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);
    const respostaSegura =
      typeof parsed?.respostaTelegram === 'string' && parsed.respostaTelegram.trim()
        ? parsed.respostaTelegram.trim()
        : 'Como posso ajudar hoje?';

    return {
      modoResposta: 'ia',
      latenciaIAMs: Date.now() - inicioMs,
      respostaTelegram: respostaSegura,
      intencao: typeof parsed?.intencao === 'string' ? parsed.intencao : 'geral',
      encerrarPedido: Boolean(parsed?.encerrarPedido),
      observacaoSolicitacao:
        typeof parsed?.observacaoSolicitacao === 'string' ? parsed.observacaoSolicitacao : '',
      dadosExtraidos:
        parsed?.dadosExtraidos && typeof parsed.dadosExtraidos === 'object'
          ? parsed.dadosExtraidos
          : {},
      itensPedido: Array.isArray(parsed?.itensPedido) ? parsed.itensPedido : [],
    };
  } catch (err) {
    console.warn('Falha/timeout na IA do Telegram:', err?.message || err);
    return {
      modoResposta: 'fallback',
      latenciaIAMs: Date.now() - inicioMs,
      respostaTelegram: primeiroNome
        ? `Entendi, ${primeiroNome}. Pode me dizer quais itens e quantidades você precisa?`
        : 'Entendi. Pode me dizer quais itens e quantidades você precisa?',
      intencao: 'geral',
      encerrarPedido: false,
      observacaoSolicitacao: '',
      dadosExtraidos: {},
      itensPedido: [],
    };
  }
}

/**
 * Handler HTTP serverless do webhook do Telegram.
 *
 * @param {Object} req
 * @param {Object} res
 * @returns {Promise<Object>}
 */
export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }
    const db = getAdminDb();
    const empresaId = resolverEmpresaTelegram();

    if (!empresaId) {
      return res.status(503).json({
        ok: false,
        error: 'Tenant do webhook Telegram não configurado.',
      });
    }


    //  if (req.method === 'GET' || req.query?.action === 'check-idle') {
    //       const encerradas = await processarSessoesOciosas(db, empresaId);
    //       return res.status(200).json({ ok: true, sessoesEncerradas: encerradas });
    //     }


    const secretEsperado = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secretEsperado && process.env.NODE_ENV === 'production') {
      return res.status(503).json({ ok: false, error: 'Webhook secret not configured' });
    }

    if (secretEsperado) {
      const secretRecebido = req.headers?.['x-telegram-bot-api-secret-token'];
      if (!validarSecretTokenTelegram(secretRecebido, secretEsperado)) {
        return res.status(401).json({ ok: false, error: 'Unauthorized webhook' });
      }
    }

    const update = req.body || {};
    const msg = update.message || update.edited_message;
    if (!msg?.chat?.id || !msg?.text) {
      return res.status(200).json({ ok: true, ignored: true });
    }

    const chatId = String(msg.chat.id);
    const updateId = Number(update.update_id || 0);
    const textoUsuario = String(msg.text).trim();
    const nomeTelegram =
      [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') ||
      'Contato Telegram';

    if (updateId) {
      const jaDuplicado = await verificarERegistrarIdempotencia(
        'telegram',
        String(updateId),
        empresaId
      );
      if (jaDuplicado) {
        return res.status(200).json({ ok: true, duplicated: true });
      }
    }

    const sessaoRef = db.collection('sessoes_telegram').doc(`${empresaId}_${chatId}`);
    const sessaoSnap = await sessaoRef.get();
    const sessaoAtual = sessaoSnap.exists ? sessaoSnap.data() : {};

    const catalogoProdutos = await buscarProdutosEmpresa(db, empresaId);

    const contato = await buscarContatoPorIdentificador(db, empresaId, {
      chatId,
      telefone:
        normalizarTelefone(textoUsuario).length >= 8
          ? textoUsuario
          : sessaoAtual.telefoneContato,
      nome: '',
    });

    const jaComprouAntes = contato
      ? await verificarComprasAnteriores(db, empresaId, contato)
      : false;

    const historicoAtual = Array.isArray(sessaoAtual.historico) ? sessaoAtual.historico : [];
    const itensRascunhoAtual = (
      Array.isArray(sessaoAtual.itensRascunho) ? sessaoAtual.itensRascunho : []
    ).filter((i) => !itemPareceTelefoneOuNumeroSolto(i.produto || i.nome, i.quantidade));

    const iaResult = await interpretarMensagemComIA({
      mensagem: textoUsuario,
      historico: historicoAtual,
      contatoExistente: contato,
      jaComprouAntes,
      itensAtuais: itensRascunhoAtual,
    });

    const itensConsolidados = mesclarItensPedido(
      itensRascunhoAtual,
      iaResult.itensPedido || [],
      catalogoProdutos
    );

    const respostaFinal = iaResult.respostaTelegram || 'Como posso ajudar hoje?';
    const dadosSessaoAtualizados = {
      empresaId,
      chatId,
      ultimoUpdateId: updateId || sessaoAtual.ultimoUpdateId || 0,
      nomeTelegram,
      nomeContato: contato?.nome || nomeTelegram,
      telefoneContato: contato?.telefone || sessaoAtual.telefoneContato || '',
      contatoId: contato?.id || sessaoAtual.contatoId || null,
      jaComprouAntes,
      itensRascunho: itensConsolidados,
      observacaoPedido: iaResult.observacaoSolicitacao || sessaoAtual.observacaoPedido || '',
      aguardandoResposta: itensConsolidados.length > 0,
      ultimaInteracaoMs: Date.now(),
      historico: [
        ...historicoAtual,
        { role: 'user', texto: textoUsuario },
        { role: 'assistant', texto: respostaFinal },
      ].slice(-12),
      atualizadoEm: FieldValue.serverTimestamp(),
    };

    await sessaoRef.set(dadosSessaoAtualizados, { merge: true });

    if (iaResult.encerrarPedido && itensConsolidados.length > 0) {
      await consolidarEFinalizarPedido(
        db,
        sessaoRef,
        dadosSessaoAtualizados,
        'cliente_finalizou',
        catalogoProdutos
      );
    }

    await enviarMensagemTelegram(chatId, respostaFinal);

    return res.status(200).json({ ok: true, latenciaIAMs: iaResult.latenciaIAMs || 0 });
  } catch (error) {
    console.error('Erro no webhook do Telegram:', error);
    return res
      .status(500)
      .json({ ok: false, error: 'Erro interno no webhook Telegram.' });
  }
}