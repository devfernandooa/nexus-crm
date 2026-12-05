/**
 * @fileoverview Serviço de gerenciamento de Tarefas e Lembretes do Nexus CRM.
 *
 * Responsabilidades:
 * - Criar, atualizar, excluir e escutar em tempo real as tarefas do usuário na coleção `tarefas`
 *   com isolamento por `empresaId` e `usuarioId`.
 * - Calcular alertas e lembretes com base em data, hora de vencimento e antecedência configurada.
 * - Registrar eventos imutáveis na trilha de auditoria (`modulo: 'tarefas'`) com snapshots `antes` / `depois`.
 *
 * @module services/tarefaService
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
} from 'firebase/firestore';
import { registrarAuditoria } from '@/services/auditoriaService';
import {
  exigirContextoTenant,
  resolverEmpresaId,
  verificarPertencimentoTenant,
} from '@/services/serviceContext';

const COLECAO_TAREFAS = 'tarefas';

/**
 * Converte a data e hora de vencimento de uma tarefa em timestamp numérico para ordenação.
 *
 * @param {Object} tarefa - Objeto da tarefa.
 * @returns {number} Timestamp em milissegundos ou `Number.MAX_SAFE_INTEGER` se não houver vencimento.
 */
function obterTimestampVencimento(tarefa) {
  if (!tarefa?.dataVencimento) return Number.MAX_SAFE_INTEGER;
  const [ano, mes, dia] = String(tarefa.dataVencimento).split('-').map(Number);
  if (!ano || !mes || !dia) return Number.MAX_SAFE_INTEGER;

  let horas = 23;
  let minutos = 59;
  if (tarefa.horaVencimento && /^\d{2}:\d{2}$/.test(tarefa.horaVencimento)) {
    const [h, m] = tarefa.horaVencimento.split(':').map(Number);
    horas = h;
    minutos = m;
  }

  const ts = new Date(ano, mes - 1, dia, horas, minutos, 0, 0).getTime();
  return Number.isNaN(ts) ? Number.MAX_SAFE_INTEGER : ts;
}

/**
 * Cria uma nova tarefa para o usuário na empresa e registra o evento na auditoria.
 *
 * @async
 * @param {Object} dados - Dados da tarefa (`titulo`, `descricao`, `dataVencimento`, `horaVencimento`, `prioridade`, `status`, etc.).
 * @param {string} empresaId - ID da empresa proprietária.
 * @param {string} usuarioId - ID do usuário responsável pela tarefa.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @returns {Promise<{sucesso: boolean, id?: string, erro?: string}>}
 */
export async function adicionarTarefa(dados, empresaId, usuarioId, usuario = null) {
  try {
    const tenantId = usuario
      ? exigirContextoTenant(empresaId, usuario)
      : resolverEmpresaId(empresaId);
    const donoId = String(usuarioId || usuario?.uid || '').trim();

    if (!tenantId || !donoId) {
      return { sucesso: false, erro: 'Usuário ou empresa não identificados.' };
    }

    // Impede que identificadores externos sobrescrevam o contexto autenticado de tenant/usuário.
    const camposTarefa = { ...(dados || {}) };
    delete camposTarefa.empresaId;
    delete camposTarefa.usuarioId;
    delete camposTarefa.id;

    const statusInicial =
      camposTarefa?.status || (camposTarefa?.concluida ? 'concluida' : 'pendente');
    const concluidaInicial =
      statusInicial === 'concluida' || Boolean(camposTarefa?.concluida);

    const payloadBase = {
      ...camposTarefa,
      status: statusInicial,
      concluida: concluidaInicial,
      empresaId: tenantId,
      usuarioId: donoId,
      criadoPor: donoId,
    };

    const ref = collection(db, COLECAO_TAREFAS);
    const docRef = await addDoc(ref, {
      ...payloadBase,
      dataCriacao: serverTimestamp(),
      atualizadoEm: serverTimestamp(),
    });

    const tituloTarefa = String(camposTarefa?.titulo || 'Tarefa').trim();
    const autorAuditoria = usuario || { uid: donoId, empresaId: tenantId };

    await registrarAuditoria({
      empresaId: tenantId,
      modulo: 'tarefas',
      acao: 'criar',
      entidadeId: docRef.id,
      entidadeNome: tituloTarefa,
      resumo: `Criou a tarefa "${tituloTarefa}".`,
      usuario: autorAuditoria,
      antes: null,
      depois: { id: docRef.id, ...payloadBase },
    });

    return { sucesso: true, id: docRef.id };
  } catch (error) {
    console.error('Erro ao criar tarefa:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Atualiza uma tarefa existente e registra a alteração (status, conclusão, prazo ou campos) na auditoria.
 *
 * @async
 * @param {string} id - ID do documento em `tarefas`.
 * @param {Object} dados - Campos atualizados da tarefa.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional da tarefa antes da atualização.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function atualizarTarefa(id, dados, usuario = null, snapshotAnterior = null) {
  try {
    if (!id) {
      return { sucesso: false, erro: 'ID da tarefa não informado.' };
    }

    const ref = doc(db, COLECAO_TAREFAS, id);
    let antes = snapshotAnterior;

    if (!antes) {
      const snapAtual = await getDoc(ref);
      if (snapAtual.exists()) {
        antes = { id: snapAtual.id, ...snapAtual.data() };
      }
    }

    const tenantId = resolverEmpresaId(antes?.empresaId || dados?.empresaId, usuario);
    if (usuario && tenantId) {
      exigirContextoTenant(tenantId, usuario);
      if (antes) verificarPertencimentoTenant(antes, tenantId);
    }

    // Impede mutação de identificadores imutáveis e data de criação.
    const camposEditaveis = { ...(dados || {}) };
    delete camposEditaveis.empresaId;
    delete camposEditaveis.usuarioId;
    delete camposEditaveis.id;
    delete camposEditaveis.dataCriacao;

    await updateDoc(ref, {
      ...camposEditaveis,
      atualizadoEm: serverTimestamp(),
    });

    const tituloTarefa = String(camposEditaveis?.titulo || antes?.titulo || 'Tarefa').trim();
    const depois = { ...(antes || {}), ...camposEditaveis, id };

    if (tenantId) {
      let resumo = `Atualizou a tarefa "${tituloTarefa}".`;
      if (
        antes &&
        camposEditaveis?.concluida !== undefined &&
        Boolean(antes.concluida) !== Boolean(camposEditaveis.concluida)
      ) {
        resumo = camposEditaveis.concluida
          ? `Concluiu a tarefa "${tituloTarefa}".`
          : `Reabriu a tarefa "${tituloTarefa}".`;
      } else if (antes && camposEditaveis?.status && antes.status !== camposEditaveis.status) {
        resumo = `Moveu a tarefa "${tituloTarefa}" para "${camposEditaveis.status}".`;
      }

      await registrarAuditoria({
        empresaId: tenantId,
        modulo: 'tarefas',
        acao: 'atualizar',
        entidadeId: id,
        entidadeNome: tituloTarefa,
        resumo,
        usuario,
        antes,
        depois,
      });
    }

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao atualizar tarefa:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Exclui uma tarefa e registra a remoção na trilha de auditoria.
 *
 * @async
 * @param {string} id - ID do documento em `tarefas`.
 * @param {Object|null} [usuario=null] - Dados do usuário autenticado para auditoria.
 * @param {Object|null} [snapshotAnterior=null] - Snapshot opcional da tarefa antes da exclusão.
 * @returns {Promise<{sucesso: boolean, erro?: string}>}
 */
export async function deletarTarefa(id, usuario = null, snapshotAnterior = null) {
  try {
    if (!id) {
      return { sucesso: false, erro: 'ID da tarefa não informado.' };
    }

    const ref = doc(db, COLECAO_TAREFAS, id);
    let antes = snapshotAnterior;

    if (!antes) {
      const snapAtual = await getDoc(ref);
      if (snapAtual.exists()) {
        antes = { id: snapAtual.id, ...snapAtual.data() };
      }
    }

    const tenantId = resolverEmpresaId(antes?.empresaId, usuario);
    if (usuario && tenantId) {
      exigirContextoTenant(tenantId, usuario);
      if (antes) verificarPertencimentoTenant(antes, tenantId);
    }

    await deleteDoc(ref);

    const tituloTarefa = String(antes?.titulo || id).trim();

    if (tenantId) {
      await registrarAuditoria({
        empresaId: tenantId,
        modulo: 'tarefas',
        acao: 'excluir',
        entidadeId: id,
        entidadeNome: tituloTarefa,
        resumo: `Excluiu a tarefa "${tituloTarefa}".`,
        usuario,
        antes,
        depois: null,
      });
    }

    return { sucesso: true };
  } catch (error) {
    console.error('Erro ao deletar tarefa:', error);
    return { sucesso: false, erro: error.message };
  }
}

/**
 * Escuta apenas as tarefas pertencentes ao `usuarioId` dentro da `empresaId`
 * (aplicando a mesma regra inclusive para usuários com role 'admin').
 *
 * @param {string} empresaId - ID da empresa no Firestore.
 * @param {string} usuarioId - ID do usuário proprietário das tarefas.
 * @param {(tarefas: Array<Object>) => void} callback - Função chamada com a lista atualizada.
 * @returns {() => void} Função para encerrar a assinatura em tempo real.
 */
export function escutarTarefas(empresaId, usuarioId, callback) {
  const tenantId = resolverEmpresaId(empresaId);
  const donoId = String(usuarioId || '').trim();
  if (!tenantId || !donoId || typeof callback !== 'function') return () => { };

  const ref = collection(db, COLECAO_TAREFAS);
  const q = query(
    ref,
    where('empresaId', '==', tenantId),
    where('usuarioId', '==', donoId)
  );

  const unsubscribe = onSnapshot(q, (snapshot) => {
    const lista = snapshot.docs.map((d) => ({
      id: d.id,
      ...d.data(),
    }));

    lista.sort((a, b) => obterTimestampVencimento(a) - obterTimestampVencimento(b));
    callback(lista);
  });

  return unsubscribe;
}

/**
 * Constrói a lista de alertas/lembretes com base na data (e hora/antecedência)
 * para alimentar o sininho de notificações e os lembretes em tela.
 *
 * @param {Array<Object>} [tarefas=[]] - Lista de tarefas do usuário.
 * @param {Date} [agoraDate=new Date()] - Data/hora de referência para avaliação.
 * @returns {Array<Object>} Lista de objetos de alerta ordenados conforme avaliação.
 */
export function construirAlertasTarefas(tarefas = [], agoraDate = new Date()) {
  const anoH = agoraDate.getFullYear();
  const mesH = String(agoraDate.getMonth() + 1).padStart(2, '0');
  const diaH = String(agoraDate.getDate()).padStart(2, '0');
  const agoraMs = agoraDate.getTime();

  const alertas = [];

  (tarefas || []).forEach((tarefa) => {
    if (tarefa.concluida || !tarefa.dataVencimento) return;

    const [ano, mes, dia] = String(tarefa.dataVencimento).split('-').map(Number);
    if (!ano || !mes || !dia) return;

    const utcTarefa = Date.UTC(ano, mes - 1, dia);
    const utcHoje = Date.UTC(anoH, mesH - 1, diaH);
    const diffDias = Math.round((utcTarefa - utcHoje) / (1000 * 60 * 60 * 24));

    let horaAlvo = 9;
    let minAlvo = 0;
    let temHoraEspecifica = false;

    if (tarefa.horaVencimento && /^\d{2}:\d{2}$/.test(tarefa.horaVencimento)) {
      const [h, m] = tarefa.horaVencimento.split(':').map(Number);
      horaAlvo = h;
      minAlvo = m;
      temHoraEspecifica = true;
    }

    const vencimentoMs = new Date(ano, mes - 1, dia, horaAlvo, minAlvo, 0, 0).getTime();
    const antecedenciaMin = Number(tarefa.lembreteMinutos ?? 0);
    const dispararLembreteEmMs = vencimentoMs - antecedenciaMin * 60 * 1000;

    if (diffDias < 0 || (temHoraEspecifica && agoraMs > vencimentoMs)) {
      const diasAtraso = Math.max(1, Math.abs(diffDias));
      alertas.push({
        id: `${tarefa.id}__vencida`,
        tarefaId: tarefa.id,
        tipo: 'vencida',
        corNivel: diasAtraso > 3 ? 'critico' : 'atrasado',
        titulo: tarefa.titulo,
        mensagem:
          diasAtraso === 1
            ? 'Tarefa vencida há 1 dia'
            : `Tarefa vencida há ${diasAtraso} dias`,
        horario: tarefa.horaVencimento || null,
        dataVencimento: tarefa.dataVencimento,
      });
      return;
    }

    if (diffDias === 0) {
      const lembreteAtivo = !temHoraEspecifica || agoraMs >= dispararLembreteEmMs;
      alertas.push({
        id: `${tarefa.id}__hoje`,
        tarefaId: tarefa.id,
        tipo: lembreteAtivo ? 'lembrete' : 'hoje',
        corNivel: 'hoje',
        titulo: tarefa.titulo,
        mensagem: tarefa.horaVencimento
          ? `Vence hoje às ${tarefa.horaVencimento}`
          : 'Vence hoje',
        horario: tarefa.horaVencimento || null,
        dataVencimento: tarefa.dataVencimento,
      });
      return;
    }

    if (diffDias <= 2 && agoraMs >= dispararLembreteEmMs) {
      alertas.push({
        id: `${tarefa.id}__proximo`,
        tarefaId: tarefa.id,
        tipo: 'lembrete',
        corNivel: diffDias === 1 ? 'amanha' : 'breve',
        titulo: tarefa.titulo,
        mensagem:
          diffDias === 1
            ? `Lembrete: vence amanhã${tarefa.horaVencimento ? ` às ${tarefa.horaVencimento}` : ''}`
            : `Lembrete: vence em ${diffDias} dias`,
        horario: tarefa.horaVencimento || null,
        dataVencimento: tarefa.dataVencimento,
      });
    }
  });

  return alertas;
}