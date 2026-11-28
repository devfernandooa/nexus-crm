import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

function initFirebaseAdmin() {
  if (!getApps().length) {
    const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!rawJson) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON não configurado.');
    }

    const limpo = rawJson.trim().replace(/^['"]|['"]$/g, '');
    const serviceAccount = JSON.parse(limpo);

    if (typeof serviceAccount.private_key === 'string') {
      serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
    }

    initializeApp({
      credential: cert(serviceAccount),
    });
  }

  return getFirestore();
}

const EMPRESA_PADRAO =
  process.env.DEFAULT_EMPRESA_ID || 'agrotec-produtos-servicos-agropecuarios';

const TEMPO_OCIOSIDADE_MS = 60 * 1000; // 1 minuto de ociosidade
const TIMEOUT_IA_MS = 6000; // 6s máx. aguardando resposta da IA

const normalizarTelefone = (tel = '') => String(tel).replace(/\D/g, '');
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    console.warn('⚠️ Não foi possível listar produtos no Telegram:', err.message);
    return [];
  }
}

function extrairTelefoneDoTexto(texto = '') {
  const match = String(texto).match(/(?:\+?55\s*)?\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/);
  if (match) return normalizarTelefone(match[0]);
  const digitos = normalizarTelefone(texto);
  return digitos.length >= 10 && digitos.length <= 13 ? digitos : '';
}

function itemPareceTelefoneOuNumeroSolto(produto = '', quantidade = 1) {
  const limpo = String(produto).replace(/\D/g, '');
  if (limpo.length >= 8) return true;
  if (/^\d{2}$/.test(String(quantidade)) && limpo.length >= 6) return true;
  return false;
}

// ============================================================================
// FUNÇÕES DE TELEGRAM HUMANIZADO (DIGITANDO + BALÕES SEPARADOS)
// ============================================================================

async function enviarStatusDigitando(chatId) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return;

  await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      action: 'typing',
    }),
  }).catch(() => { });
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

async function enviarMensagemHumanizada(chatId, textoCompleto) {
  const partes = String(textoCompleto)
    .split(/\n\n|\|\|/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (let i = 0; i < partes.length; i++) {
    const parte = partes[i];

    if (i > 0) {
      await enviarStatusDigitando(chatId);
      const delayMs = Math.min(Math.max(parte.length * 22, 700), 1800);
      await esperar(delayMs);
    }

    await enviarMensagemTelegram(chatId, parte);
  }
}

// ============================================================================
// BUSCA E PERSISTÊNCIA DE CONTATOS / NEGÓCIOS NO FIRESTORE
// ============================================================================

async function buscarContatoPorIdentificador(db, empresaId, { chatId, telefone, nome }) {
  const chatIdStr = String(chatId || '');

  if (chatIdStr) {
    const snapChat = await db
      .collection('contatos')
      .where('empresaId', '==', empresaId)
      .where('telegramChatId', '==', chatIdStr)
      .limit(1)
      .get();

    if (!snapChat.empty) {
      const doc = snapChat.docs[0];
      return { id: doc.id, ...doc.data() };
    }
  }

  const telLimpo = normalizarTelefone(telefone);
  const nomeLimpo = String(nome || '').trim().toLowerCase();
  if (telLimpo.length < 8 && nomeLimpo.length < 3) return null;

  const snap = await db
    .collection('contatos')
    .where('empresaId', '==', empresaId)
    .get();

  const contatos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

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

async function garantirContatoLead(db, empresaId, { contatoExistente, chatId, nome, telefone, interesse }) {
  const agora = FieldValue.serverTimestamp();
  const chatIdStr = String(chatId || '');
  const telNormalizado = normalizarTelefone(telefone);

  if (contatoExistente?.id) {
    const updates = {
      telegramChatId: chatIdStr,
      atualizadoEm: agora,
    };
    if (!contatoExistente.telefone && telNormalizado) {
      updates.telefone = telNormalizado;
    }
    if (interesse) {
      updates.observacoes = contatoExistente.observacoes
        ? `${contatoExistente.observacoes} | Telegram: ${interesse}`
        : `Interesse via Telegram: ${interesse}`;
    }
    await db.collection('contatos').doc(contatoExistente.id).set(updates, { merge: true });
    return { ...contatoExistente, ...updates };
  }

  const novoContato = {
    empresaId,
    nome: nome || `Lead Telegram ${chatIdStr}`,
    cargo: '',
    empresa: '',
    email: '',
    telefone: telNormalizado,
    endereco: '',
    status: 'Novo',
    tipo: 'lead',
    origem: 'telegram',
    telegramChatId: chatIdStr,
    observacoes: interesse ? `Interesse via Telegram: ${interesse}` : 'Contato iniciado via Telegram',
    dataCriacao: agora,
    atualizadoEm: agora,
  };

  const ref = await db.collection('contatos').add(novoContato);
  return { id: ref.id, ...novoContato };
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
      const subtotalFinal = toNumeroSeguro(qtdFinal * valFinal, 0);
      mapa.set(chave, {
        ...anterior,
        nome: normNovo.nome,
        produto: normNovo.produto,
        quantidade: qtdFinal,
        valorUnitario: valFinal,
        precoUnitario: valFinal,
        preco: valFinal,
        subtotal: subtotalFinal,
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
  const itensValidos = (Array.isArray(sessaoData.itensRascunho) ? sessaoData.itensRascunho : [])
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

  const valorTotal = itensValidos.reduce((acc, i) => acc + toNumeroSeguro(i.subtotal, 0), 0);
  const agora = FieldValue.serverTimestamp();

  const novoNegocio = await db.collection('negocios').add({
    empresaId: sessaoData.empresaId || EMPRESA_PADRAO,
    contatoId: sessaoData.contatoId,
    titulo: `Pedido Telegram (${itensValidos.length} ${itensValidos.length === 1 ? 'item' : 'itens'})`,
    pedidos: itensValidos,
    valor: valorTotal,
    valorTotal,
    observacao: observacaoSolicitacao,
    status: 'prospeccao',
    etapaId: 'prospeccao',
    origem: 'telegram',
    motivoFechamento: motivo,
    dataCriacao: agora,
    atualizadoEm: agora,
  });

  await sessaoRef.set(
    {
      aguardandoResposta: false,
      itensRascunho: [],
      observacaoPedido: '',
      atualizadoEm: agora,
    },
    { merge: true }
  );

  return novoNegocio.id;
}

// ============================================================================
// CHAMADA DA IA (SUPORTA GEMINI, GROQ E OPENAI COM TIMEOUT CONTROLADO)
// ============================================================================

function extrairJsonSeguro(texto = '') {
  const limpo = String(texto).replace(/```json|```/gi, '').trim();
  const inicio = limpo.indexOf('{');
  const fim = limpo.lastIndexOf('}');
  if (inicio === -1 || fim === -1 || fim <= inicio) return null;
  try {
    return JSON.parse(limpo.slice(inicio, fim + 1));
  } catch {
    return null;
  }
}

async function gerarRespostaIA({ mensagemUsuario, historico = [], catalogo = [], contato, itensAtuais = [] }) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  if (!geminiKey && !groqKey && !openaiKey) {
    return {
      resposta: 'Oi! Tudo bem? || Me conta seu nome, telefone e qual produto ou serviço você procura.',
      itensExtraidos: [],
      finalizarPedido: false,
    };
  }

  const listaProdutosTexto = catalogo.length
    ? catalogo.map((p) => `- ${p.nome}: R$ ${p.preco.toFixed(2)}`).join('\n')
    : 'Catálogo sob consulta.';

  const systemPrompt = `Você é um atendente humano da Agrotec (produtos e serviços agropecuários) conversando pelo Telegram.
REGRAS DE COMPORTAMENTO:
1. Fale como um humano real: simpático, direto, natural e frases curtas.
2. NUNCA use bullet points, asteriscos ou negrito.
3. Separe ideias diferentes usando "||" para enviar em balões curtos (máximo 2 ou 3 balões).
4. Não invente preços. Baseie-se apenas no catálogo abaixo.
5. Se o cliente ainda não informou telefone ou interesse, peça naturalmente na conversa.

Catálogo disponível:
${listaProdutosTexto}

Cliente: ${contato?.nome || 'Não identificado'} | Telefone: ${contato?.telefone || 'Não informado'}
Itens já no carrinho: ${JSON.stringify(itensAtuais)}

Responda ESTRITAMENTE em JSON válido no formato:
{
  "resposta": "texto para enviar ao cliente usando || para separar balões",
  "telefone": "somente dígitos se o cliente informou agora, ou vazio",
  "interesse": "resumo curto do interesse se identificado, ou vazio",
  "itens": [{ "produto": "nome do item", "quantidade": 1 }],
  "finalizarPedido": false
}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_IA_MS);

  try {
    let conteudoBruto = '';

    if (geminiKey) {
      const historicoTexto = historico
        .slice(-6)
        .map((m) => `${m.role === 'user' ? 'Cliente' : 'Atendente'}: ${m.content}`)
        .join('\n');

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `${systemPrompt}\n\nHistórico recente:\n${historicoTexto}\n\nMensagem atual do cliente: ${mensagemUsuario}`,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.5,
              maxOutputTokens: 450,
              responseMimeType: 'application/json',
            },
          }),
          signal: controller.signal,
        }
      );

      if (!resp.ok) {
        const erroBody = await resp.text();
        throw new Error(`Gemini HTTP ${resp.status}: ${erroBody}`);
      }

      const data = await resp.json();
      conteudoBruto = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else {
      const isGroq = Boolean(groqKey);
      const url = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';
      const key = isGroq ? groqKey : openaiKey;
      const model = isGroq ? 'openai/gpt-oss-20b' : 'gpt-4o-mini';

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.5,
          max_tokens: 350,
          messages: [
            { role: 'system', content: systemPrompt },
            ...historico.slice(-6),
            { role: 'user', content: mensagemUsuario },
          ],
        }),
        signal: controller.signal,
      });
      const data = await resp.json();
      conteudoBruto = data?.choices?.[0]?.message?.content || '';
    }

    clearTimeout(timeoutId);

    const parsed = extrairJsonSeguro(conteudoBruto);
    if (parsed && typeof parsed.resposta === 'string' && parsed.resposta.trim()) {
      return {
        resposta: parsed.resposta.trim(),
        telefone: normalizarTelefone(parsed.telefone || ''),
        interesse: String(parsed.interesse || '').trim(),
        itensExtraidos: Array.isArray(parsed.itens) ? parsed.itens : [],
        finalizarPedido: Boolean(parsed.finalizarPedido),
      };
    }

    return {
      resposta: conteudoBruto.trim() || 'Certo! Me fala o que você precisa que eu já vejo pra você.',
      telefone: '',
      interesse: '',
      itensExtraidos: [],
      finalizarPedido: false,
    };
  } catch (err) {
    clearTimeout(timeoutId);
    console.error('Erro ou timeout na IA:', err.message);
    return {
      resposta: 'Opa, deu uma pequena instabilidade aqui no meu sistema. || Pode repetir o que você precisa, por favor?',
      telefone: '',
      interesse: '',
      itensExtraidos: [],
      finalizarPedido: false,
    };
  }
}

// ============================================================================
// HANDLER PRINCIPAL DO WEBHOOK (VERCEL)
// ============================================================================

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true });
  }

  const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
  if (process.env.TELEGRAM_WEBHOOK_SECRET && secretHeader !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const update = req.body;
  const message = update?.message;

  if (!message || !message.text || !message.chat?.id) {
    return res.status(200).json({ ok: true });
  }

  const chatId = message.chat.id;
  const updateId = update?.update_id;
  const textoUsuario = String(message.text).trim();
  const nomeTelegram = [message.from?.first_name, message.from?.last_name]
    .filter(Boolean)
    .join(' ');
  const telefoneDetectadoTexto = extrairTelefoneDoTexto(textoUsuario);

  await enviarStatusDigitando(chatId);

  try {
    const db = initFirebaseAdmin();
    const empresaId = EMPRESA_PADRAO;
    const sessaoRef = db.collection('sessoes_telegram').doc(`${empresaId}_${chatId}`);

    const [contatoExistente, catalogoProdutos, sessaoSnap] = await Promise.all([
      buscarContatoPorIdentificador(db, empresaId, {
        chatId,
        telefone: telefoneDetectadoTexto,
        nome: nomeTelegram,
      }),
      buscarProdutosEmpresa(db, empresaId),
      sessaoRef.get(),
    ]);

    const sessaoData = sessaoSnap.exists ? sessaoSnap.data() : {};

    // Deduplicação de update_id do Telegram
    if (updateId && sessaoData.ultimoUpdateId === updateId) {
      return res.status(200).json({ ok: true, duplicado: true });
    }

    const historico = Array.isArray(sessaoData.historico) ? sessaoData.historico : [];

    // Verifica ociosidade com itens pendentes
    const ultimaInteracao = sessaoData.atualizadoEm?.toMillis?.() || 0;
    let itensRascunhoAtuais = Array.isArray(sessaoData.itensRascunho) ? sessaoData.itensRascunho : [];

    if (
      ultimaInteracao > 0 &&
      Date.now() - ultimaInteracao > TEMPO_OCIOSIDADE_MS &&
      itensRascunhoAtuais.length > 0
    ) {
      await consolidarEFinalizarPedido(db, sessaoRef, sessaoData, 'ociosidade', catalogoProdutos);
      itensRascunhoAtuais = [];
    }

    const resultadoIA = await gerarRespostaIA({
      mensagemUsuario: textoUsuario,
      historico,
      catalogo: catalogoProdutos,
      contato: contatoExistente,
      itensAtuais: itensRascunhoAtuais,
    });

    // Envia resposta humanizada antes de finalizar gravações pesadas
    await enviarMensagemHumanizada(chatId, resultadoIA.resposta);

    // Garante cadastro/atualização do lead em contatos
    const contatoAtualizado = await garantirContatoLead(db, empresaId, {
      contatoExistente,
      chatId,
      nome: nomeTelegram,
      telefone: resultadoIA.telefone || telefoneDetectadoTexto,
      interesse: resultadoIA.interesse || (contatoExistente ? '' : textoUsuario.slice(0, 120)),
    });

    const novosItens = mesclarItensPedido(
      itensRascunhoAtuais,
      resultadoIA.itensExtraidos,
      catalogoProdutos
    );

    const novoHistorico = [
      ...historico.slice(-8),
      { role: 'user', content: textoUsuario },
      { role: 'assistant', content: resultadoIA.resposta.replace(/\|\|/g, '\n') },
    ];

    const dadosSessaoAtualizados = {
      empresaId,
      chatId: String(chatId),
      ultimoUpdateId: updateId || null,
      contatoId: contatoAtualizado.id,
      itensRascunho: novosItens,
      historico: novoHistorico,
      aguardandoResposta: true,
      atualizadoEm: FieldValue.serverTimestamp(),
    };

    await sessaoRef.set(dadosSessaoAtualizados, { merge: true });

    if (resultadoIA.finalizarPedido && novosItens.length > 0) {
      await consolidarEFinalizarPedido(
        db,
        sessaoRef,
        dadosSessaoAtualizados,
        'cliente_finalizou',
        catalogoProdutos
      );
    }

    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Erro no webhook Telegram:', error);
    return res.status(200).json({ ok: false });
  }
}
