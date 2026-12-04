/**
 * @fileoverview Serviço de domínio e persistência para a coleção `negocios` no Cloud Firestore.
 * Responsável pelo ciclo de vida comercial (criação, atualização, exclusão, escuta em tempo real),
 * normalização de itens/pedidos, cálculo financeiro seguro (incluindo descontos PIX),
 * classificação automática entre primeiro pedido e recompra, promoção de leads para clientes
 * e registro de trilha de auditoria em `audit_logs`[cite: 11].
 *
 * @module services/negocioService
 */

import { db } from '@/firebase-config';
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  getDocs,
  arrayUnion,
} from 'firebase/firestore';
import { registrarAuditoria } from '@/services/auditoriaService';

const COLECAO_NEGOCIOS = 'negocios';

/**
 * Representa um item normalizado dentro de um pedido/negócio.
 * @typedef {Object} ItemPedidoNormalizado
 * @property {string} id - Identificador único do item no pedido.
 * @property {string} produto - Nome do produto ou serviço.
 * @property {number} quantidade - Quantidade solicitada (mínimo 1).
 * @property {number} valorUnitario - Preço unitário em reais (BRL).
 * @property {number} subtotal - Valor total da linha (`quantidade * valorUnitario`).
 * @property {string} origem - Canal de origem do item (ex.: `'crm'`, `'whatsapp'`, `'telegram'`).
 * @property {string} dataSolicitacao - Timestamp ISO-8601 da inclusão do item.
 */

/**
 * Resultado do diagnóstico de histórico comercial de um contato.
 * @typedef {Object} DiagnosticoPrimeiroPedido
 * @property {boolean} ehPrimeiroPedido - `true` se o contato nunca teve negócios nem histórico de compra.
 * @property {number} quantidadeNegocios - Total de negócios existentes vinculados ao `contatoId` na empresa.
 * @property {boolean} jaEhCliente - `true` se o contato já está marcado como cliente ou possui `ultimaCompraEm`.
 * @property {'primeiro_negocio'|'recompra'} tipoNegocio - Classificação comercial derivada do histórico.
 */

/**
 * Verifica se o status informado representa uma etapa de venda concluída/ganha.
 *
 * @param {string} [status=''] - Status ou nome da etapa do funil.
 * @returns {boolean} `true` quando o negócio foi ganho/fechado com sucesso.
 */
function ehEtapaGanha(status = '') {
  const s = String(status || '').trim().toLowerCase();
  return (
    s === 'ganho' ||
    s === 'ganhos' ||
    s === 'fechado ganho' ||
    s === 'fechado_ganho' ||
    s === 'venda_finalizada' ||
    s === 'concluido' ||
    s.includes('ganh')
  );
}

/**
 * Formata valor numérico em moeda BRL para compor resumos legíveis de auditoria.
 *
 * @param {number|string} [valor=0] - Valor monetário.
 * @returns {string} Valor formatado em `pt-BR` (`R$ ...`).
 */
function formatarMoedaResumo(valor = 0) {
  const numero = Number(valor) || 0;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(numero);
}

/**
 * Consulta o histórico de negócios e o perfil do contato no Firestore para determinar
 * se uma nova oportunidade corresponde ao primeiro pedido ou a uma recompra.
 *
 * @async
 * @param {string} empresaId - Identificador do tenant (empresa) no Firestore.
 * @param {string} contatoId - ID do documento do contato na coleção `contatos`.
 * @returns {Promise<DiagnosticoPrimeiroPedido>} Diagnóstico comercial do contato.
 */
export async function verificarPrimeiroPedido(empresaId, contatoId) {
  if (!empresaId || !contatoId) {
    return {
      ehPrimeiroPedido: true,
      quantidadeNegocios: 0,
      jaEhCliente: false,
      tipoNegocio: 'primeiro_negocio',
    };
  }

  const [negociosSnap, contatoSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, COLECAO_NEGOCIOS),
        where('empresaId', '==', empresaId),
        where('contatoId', '==', contatoId)
      )
    ),
    getDoc(doc(db, 'contatos', contatoId)),
  ]);

  const quantidadeNegocios = negociosSnap.size;
  const contatoData = contatoSnap.exists() ? contatoSnap.data() : {};
  const statusOuTipo = String(contatoData?.tipo || contatoData?.status || '')
    .trim()
    .toLowerCase();
  const jaEhCliente =
    statusOuTipo === 'cliente' ||
    statusOuTipo === 'clientes' ||
    Boolean(contatoData?.ultimaCompraEm);

  const ehPrimeiroPedido = quantidadeNegocios === 0 && !jaEhCliente;

  return {
    ehPrimeiroPedido,
    quantidadeNegocios,
    jaEhCliente,
    tipoNegocio: ehPrimeiroPedido ? 'primeiro_negocio' : 'recompra',
  };
}

/**
 * Normaliza a lista de produtos/serviços selecionados na UI ou de pedidos pré-existentes
 * para um formato uniforme de itens financeiros, evitando valores `NaN`.
 *
 * @param {Array<Object>} [produtos=[]] - Lista de produtos vindos do seletor do formulário/drawer.
 * @param {Array<Object>} [pedidosExistentes=[]] - Lista de pedidos já persistidos no documento.
 * @returns {ItemPedidoNormalizado[]} Lista sanitizada de itens do pedido.
 */
export function normalizarPedidos(produtos = [], pedidosExistentes = []) {
  if (
    Array.isArray(pedidosExistentes) &&
    pedidosExistentes.length > 0 &&
    (!produtos || produtos.length === 0)
  ) {
    return pedidosExistentes.map((item, idx) => {
      const quantidade = Number(item.quantidade) || 1;
      const valorUnitario = Number(item.valorUnitario ?? item.preco ?? 0);
      return {
        id: item.id || `ped_${Date.now()}_${idx}`,
        produto: item.produto || item.nome || 'Item',
        quantidade,
        valorUnitario,
        subtotal: Number(item.subtotal ?? quantidade * valorUnitario),
        origem: item.origem || 'crm',
        dataSolicitacao: item.dataSolicitacao || new Date().toISOString(),
      };
    });
  }

  return (produtos || []).map((p, idx) => {
    const quantidade = Number(p.quantidade) || 1;
    const valorUnitario = Number(p.preco ?? p.valorUnitario ?? 0);
    return {
      id: p.pedidoId || p.id || `ped_${Date.now()}_${idx}`,
      produto: p.nome || p.produto || 'Produto/Serviço',
      quantidade,
      valorUnitario,
      subtotal: Number(p.subtotal ?? quantidade * valorUnitario),
      origem: p.origem || 'crm',
      dataSolicitacao: p.dataSolicitacao || new Date().toISOString(),
    };
  });
}

/**
 * Promove automaticamente um contato (lead) para `Cliente` ao ganhar um negócio,
 * registrando o histórico de produtos adquiridos e o valor da última compra.
 *
 * @async
 * @private
 * @param {string} contatoId - ID do documento em `contatos`.
 * @param {ItemPedidoNormalizado[]} [pedidos=[]] - Itens adquiridos no negócio ganho.
 * @param {number} [valorNegocio=0] - Valor final fechado no negócio.
 * @returns {Promise<void>}
 */
async function promoverContatoParaCliente(contatoId, pedidos = [], valorNegocio = 0) {
  if (!contatoId) return;

  const nomesProdutos = (pedidos || [])
    .map((item) => item.produto)
    .filter(Boolean);

  const payloadCliente = {
    tipo: 'cliente',
    status: 'Cliente',
    ultimaCompraEm: serverTimestamp(),
    atualizadoEm: serverTimestamp(),
  };

  if (nomesProdutos.length > 0) {
    payloadCliente.produtosAdquiridos = arrayUnion(...nomesProdutos);
  }

  if (Number(valorNegocio) > 0) {
    payloadCliente.ultimoValorCompra = Number(valorNegocio);
  }

  await updateDoc(doc(db, 'contatos', contatoId), payloadCliente);
}

/**
 * Cria um novo negócio na coleção `negocios` vinculado ao tenant (`empresaId`),
 * calculando valores brutos, descontos PIX, ordenação inicial no Kanban,
 * classificação automática entre primeiro pedido e recompra e registrando auditoria.
 *
 * @async
 * @param {Object} dados - Dados do negócio a ser criado.
 * @param {string} dados.titulo - Título do negócio.
 * @param {string} [dados.contatoId] - ID do contato vinculado em `contatos`.
 * @param {string} [dados.status] - Etapa inicial do funil Kanban.
 * @param {number|string} [dados.valor] - Valor final negociado.
 * @param {number|string} [dados.valorBruto] - Valor antes de descontos.
 * @param {string} [dados.formaPagamento='cartao'] - Meio de pagamento (`'pix'`, `'cartao'`, `'boleto'`, etc.).
 * @param {number} [dados.descontoPixPercentual=0] - Percentual de desconto aplicado quando `formaPagamento === 'pix'`.
 * @param {Array<Object>} [dados.produtos] - Produtos/serviços selecionados.
 * @param {Array<Object>} [dados.pedidos] - Pedidos pré-formatados.
 * @param {string} [dados.responsavelId] - UID do vendedor responsável.
 * @param {number} [dados.ordem] - Posição inicial no eixo Y do Kanban.
 * @param {string} empresaId - ID da empresa proprietária do registro.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a criação.
 * @returns {Promise<{sucesso: boolean, id?: string, tipoNegocio?: string, ehPrimeiroPedido?: boolean, erro?: string}>}
 */
export async function adicionarNegocio(dados, empresaId, usuario = null) {
  try {
    const pedidosFormatados = normalizarPedidos(dados.produtos, dados.pedidos);
    const totalPedidos = pedidosFormatados.reduce(
      (acc, item) => acc + Number(item.subtotal || 0),
      0
    );

    const formaPagamento = String(dados.formaPagamento || 'cartao').toLowerCase();
    const valorBruto =
      Number(dados.valorBruto) > 0
        ? Number(dados.valorBruto)
        : Number(dados.valor) || totalPedidos;
    const descontoPixPercentual =
      formaPagamento === 'pix' ? Math.max(0, Number(dados.descontoPixPercentual) || 0) : 0;
    const valorDesconto =
      formaPagamento === 'pix'
        ? Number((dados.valorDesconto ?? valorBruto * (descontoPixPercentual / 100)).toFixed(2))
        : 0;
    const valorFinal =
      Number(dados.valor) >= 0 && dados.valor !== '' && dados.valor !== undefined
        ? Number(dados.valor)
        : Math.max(0, Number((valorBruto - valorDesconto).toFixed(2)));

    const diagnosticoPedido =
      dados.contatoId && !dados.tipoNegocio
        ? await verificarPrimeiroPedido(empresaId, dados.contatoId)
        : null;

    const tipoNegocio =
      dados.tipoNegocio ||
      diagnosticoPedido?.tipoNegocio ||
      (dados.contatoExistente ? 'recompra' : 'primeiro_negocio');

    const ehPrimeiroPedido =
      typeof dados.ehPrimeiroPedido === 'boolean'
        ? dados.ehPrimeiroPedido
        : diagnosticoPedido
          ? diagnosticoPedido.ehPrimeiroPedido
          : tipoNegocio === 'primeiro_negocio';

    const ordemInicial =
      typeof dados.ordem === 'number' && !Number.isNaN(dados.ordem)
        ? dados.ordem
        : Date.now();

    const payloadNegocio = {
      ...dados,
      empresaId,
      tipoNegocio,
      ehPrimeiroPedido,
      ordem: ordemInicial,
      pedidos: pedidosFormatados,
      formaPagamento,
      valorBruto,
      descontoPixPercentual,
      valorDesconto,
      valor: valorFinal,
      valorTotal: totalPedidos || valorBruto,
      dataCriacao: serverTimestamp(),
      atualizadoEm: serverTimestamp(),
    };

    const ref = collection(db, COLECAO_NEGOCIOS);
    const docRef = await addDoc(ref, payloadNegocio);

    if (ehEtapaGanha(dados.status) && dados.contatoId) {
      await promoverContatoParaCliente(dados.contatoId, pedidosFormatados, valorFinal);
    }

    // Registra criação do negócio na trilha de auditoria
    if (empresaId) {
      const tituloNegocio = dados.titulo || dados.nome || docRef.id;
      await registrarAuditoria({
        empresaId,
        modulo: 'negocios',
        acao: 'criar',
        entidadeId: docRef.id,
        entidadeNome: tituloNegocio,
        resumo: `Criou negócio "${tituloNegocio}" (${formatarMoedaResumo(valorFinal)})`,
        usuario,
        depois: { id: docRef.id, ...payloadNegocio },
      });
    }

    return {
      sucesso: true,
      id: docRef.id,
      tipoNegocio,
      ehPrimeiroPedido,
    };
  } catch (error) {
    console.error('Erro ao criar negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atalho semântico para criar um negócio realizando previamente o diagnóstico
 * de primeiro pedido vs. recompra do contato vinculado e registrando auditoria.
 *
 * @async
 * @param {Object} dados - Dados do negócio (deve conter `contatoId` quando vinculado a um contato).
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a ação.
 * @returns {Promise<{sucesso: boolean, id?: string, tipoNegocio?: string, ehPrimeiroPedido?: boolean, erro?: string}>}
 */
export async function criarNegocioComTipo(dados, empresaId, usuario = null) {
  const { ehPrimeiroPedido, quantidadeNegocios, jaEhCliente, tipoNegocio } =
    await verificarPrimeiroPedido(empresaId, dados.contatoId);

  return adicionarNegocio(
    {
      ...dados,
      tipoNegocio: dados.tipoNegocio || tipoNegocio,
      ehPrimeiroPedido,
      jaEhCliente,
      numeroPedidoEstimado: quantidadeNegocios + 1,
    },
    empresaId,
    usuario
  );
}

/**
 * Atualiza um negócio existente no Firestore, recalculando pedidos quando enviados,
 * promovendo o contato vinculado para `Cliente` caso a etapa passe a ser ganha
 * e registrando o diff (`antes` vs. `depois`) na trilha de auditoria.
 *
 * @async
 * @param {string} id - ID do documento na coleção `negocios`.
 * @param {Object} dados - Campos parciais ou completos a atualizar.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a atualização.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarNegocio(id, dados, usuario = null) {
  try {
    if (!id) {
      return { sucesso: false, erro: 'ID do negócio não informado.' };
    }

    const ref = doc(db, COLECAO_NEGOCIOS, id);
    const snapAntes = await getDoc(ref);
    const dadosAntes = snapAntes.exists()
      ? { id: snapAntes.id, ...snapAntes.data() }
      : null;

    const pedidosFormatados =
      dados.produtos || dados.pedidos
        ? normalizarPedidos(dados.produtos, dados.pedidos)
        : undefined;

    const totalPedidos = pedidosFormatados
      ? pedidosFormatados.reduce((acc, item) => acc + Number(item.subtotal || 0), 0)
      : undefined;

    const formaPagamento = dados.formaPagamento
      ? String(dados.formaPagamento).toLowerCase()
      : undefined;

    const payload = {
      ...dados,
      ...(formaPagamento ? { formaPagamento } : {}),
      ...(pedidosFormatados ? { pedidos: pedidosFormatados } : {}),
      ...(totalPedidos !== undefined ? { valorTotal: totalPedidos } : {}),
      atualizadoEm: serverTimestamp(),
    };

    await updateDoc(ref, payload);

    const contatoIdAlvo = dados.contatoId || dadosAntes?.contatoId || '';
    if (ehEtapaGanha(dados.status) && contatoIdAlvo) {
      await promoverContatoParaCliente(
        contatoIdAlvo,
        pedidosFormatados || dados.pedidos || dadosAntes?.pedidos || [],
        dados.valor ?? totalPedidos ?? dadosAntes?.valor ?? 0
      );
    }

    // Registra edição com destaque caso haja mudança de etapa/status
    const empresaId = dadosAntes?.empresaId || dados?.empresaId || '';
    if (empresaId) {
      const tituloNegocio =
        dados.titulo || dados.nome || dadosAntes?.titulo || dadosAntes?.nome || id;
      const etapaAnterior = dadosAntes?.status || dadosAntes?.etapa || '';
      const etapaNova = dados.status || dados.etapa || '';
      const mudouEtapa =
        Boolean(etapaAnterior && etapaNova) && etapaAnterior !== etapaNova;

      const resumo = mudouEtapa
        ? `Moveu negócio "${tituloNegocio}" de "${etapaAnterior}" para "${etapaNova}"`
        : `Atualizou negócio "${tituloNegocio}"`;

      await registrarAuditoria({
        empresaId,
        modulo: 'negocios',
        acao: 'atualizar',
        entidadeId: id,
        entidadeNome: tituloNegocio,
        resumo,
        usuario,
        antes: dadosAntes,
        depois: { ...(dadosAntes || {}), ...payload },
      });
    }

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Remove permanentemente um negócio do Firestore preservando o snapshot em `audit_logs`.
 *
 * @async
 * @param {string} id - ID do documento na coleção `negocios`.
 * @param {Object|null} [usuario=null] - Usuário autenticado que executou a exclusão.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarNegocio(id, usuario = null) {
  try {
    if (!id) {
      return { sucesso: false, erro: 'ID do negócio não informado.' };
    }

    const ref = doc(db, COLECAO_NEGOCIOS, id);
    const snapAntes = await getDoc(ref);
    const dadosAntes = snapAntes.exists()
      ? { id: snapAntes.id, ...snapAntes.data() }
      : null;

    await deleteDoc(ref);

    // Registra exclusão preservando os dados anteriores do negócio
    const empresaId = dadosAntes?.empresaId || '';
    if (empresaId) {
      const tituloNegocio = dadosAntes?.titulo || dadosAntes?.nome || id;
      await registrarAuditoria({
        empresaId,
        modulo: 'negocios',
        acao: 'excluir',
        entidadeId: id,
        entidadeNome: tituloNegocio,
        resumo: `Excluiu negócio "${tituloNegocio}" (${formatarMoedaResumo(
          dadosAntes?.valor
        )})`,
        usuario,
        antes: dadosAntes,
      });
    }

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao deletar negócio:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta em tempo real (`onSnapshot`) os negócios de uma empresa, respeitando o perfil
 * do usuário (`admin` e `leitor` veem toda a empresa; `vendedor` vê apenas os próprios negócios).
 *
 * @param {string} empresaId - ID da empresa (tenant).
 * @param {string} userRole - Papel do usuário autenticado (`'admin'`, `'vendedor'`, `'leitor'`).
 * @param {string} userId - UID do usuário autenticado.
 * @param {function(Array<Object>): void} callback - Função invocada a cada atualização da lista ordenada.
 * @returns {function(): void} Função `unsubscribe` para encerrar o listener.
 */
export function escutarNegocios(empresaId, userRole, userId, callback) {
  if (!empresaId) {
    callback([]);
    return () => {};
  }

  const roleNormalizada = String(userRole || '').trim().toLowerCase();

  if (roleNormalizada === 'vendedor' && !userId) {
    callback([]);
    return () => {};
  }

  const ref = collection(db, COLECAO_NEGOCIOS);
  const constraints = [where('empresaId', '==', empresaId)];

  if (roleNormalizada === 'vendedor') {
    constraints.push(where('responsavelId', '==', userId));
  }

  const q = query(ref, ...constraints);

  return onSnapshot(
    q,
    (snapshot) => {
      const lista = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
      lista.sort(
        (a, b) => (b.dataCriacao?.toMillis() || 0) - (a.dataCriacao?.toMillis() || 0)
      );
      callback(lista);
    },
    (error) => {
      console.error('Erro de permissão no listener de negócios:', error);
      callback([]);
    }
  );
}

/**
 * Conta quantos negócios ativos existem em cada etapa do funil da empresa.
 * Utilizado pelo `ModalConfigurarFunil` para impedir exclusão ou renomeação
 * de etapas que contenham cards ativos.
 *
 * @async
 * @param {string} empresaId - ID da empresa (tenant).
 * @param {string} [userRole=''] - Papel do usuário autenticado.
 * @param {string} [userId=''] - UID do usuário (obrigatório quando `userRole === 'vendedor'`).
 * @returns {Promise<{sucesso: boolean, dados: Object<string, number>, erro?: string}>}
 */
export async function buscarContagemNegociosPorEtapa(empresaId, userRole = '', userId = '') {
  try {
    if (!empresaId) return { sucesso: true, dados: {} };

    const roleNormalizada = String(userRole || '').trim().toLowerCase();
    const ref = collection(db, COLECAO_NEGOCIOS);
    const constraints = [where('empresaId', '==', empresaId)];

    if (roleNormalizada === 'vendedor' && userId) {
      constraints.push(where('responsavelId', '==', userId));
    }

    const q = query(ref, ...constraints);
    const snapshot = await getDocs(q);

    const contagem = {};
    snapshot.forEach((docSnap) => {
      const status = docSnap.data().status;
      if (status) {
        contagem[status] = (contagem[status] || 0) + 1;
      }
    });

    return { sucesso: true, dados: contagem };
  } catch (error) {
    console.error('Erro ao buscar contagem de negócios por etapa:', error);
    return { sucesso: false, erro: error.message, dados: {} };
  }
}