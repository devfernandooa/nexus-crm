/**
 * @fileoverview Padrão de validação de contexto multi-tenant e tratamento de erros
 * para serviços do Nexus CRM.
 *
 * @module services/serviceContext
 */

/**
 * Resolve o `empresaId` prioritário a partir de um ID explícito ou do perfil do ator.
 *
 * @param {string|null} [empresaIdExplicito=''] - ID informado diretamente na chamada.
 * @param {Object|null} [ator=null] - Dados do usuário autenticado.
 * @returns {string} `empresaId` limpo ou string vazia.
 */
export function resolverEmpresaId(empresaIdExplicito = '', ator = null) {
  return String(empresaIdExplicito || ator?.empresaId || '').trim();
}

/**
 * Garante que `empresaId` e `ator` estão presentes e autorizados antes de executar
 * operações no Firestore.
 *
 * @param {string} empresaId - Identificador do tenant ativo.
 * @param {Object|null} [ator=null] - Dados do utilizador autenticado para auditoria/contexto.
 * @returns {string} `empresaId` validado.
 * @throws {Error} Quando o contexto obrigatório do tenant ou autenticação está ausente.
 */
export function exigirContextoTenant(empresaId, ator = null) {
  const idLimpo = resolverEmpresaId(empresaId, ator);
  if (!idLimpo) {
    throw new Error('Contexto de empresa (empresaId) inválido ou ausente.');
  }

  if (!ator || (!ator.uid && !ator.id && !ator.email)) {
    throw new Error('Utilizador não autenticado para executar a operação.');
  }

  const ehSuperAdmin = Boolean(ator.superAdmin);
  const empresaAtor = String(ator.empresaId || '').trim();

  if (!ehSuperAdmin && (!empresaAtor || empresaAtor !== idLimpo)) {
    throw new Error('Acesso negado: operação fora da empresa vinculada ao utilizador.');
  }

  return idLimpo;
}

/**
 * Verifica se um documento existente pertence ao mesmo tenant do utilizador/contexto.
 *
 * @param {Object|null} documento - Dados atuais do documento no Firestore.
 * @param {string} empresaIdEsperado - ID da empresa autorizada.
 * @param {{permitirSemEmpresaId?: boolean}} [opcoes={}] - Opções de validação.
 * @throws {Error} Quando o documento pertence a outro tenant ou não possui `empresaId`.
 */
export function verificarPertencimentoTenant(
  documento,
  empresaIdEsperado,
  { permitirSemEmpresaId = false } = {}
) {
  const docEmpresaId = String(documento?.empresaId || '').trim();
  const esperado = String(empresaIdEsperado || '').trim();

  if (!esperado) {
    throw new Error('Contexto de empresa esperado não informado.');
  }

  if (!docEmpresaId) {
    if (!permitirSemEmpresaId) {
      throw new Error('Acesso negado: registro sem vínculo de empresa (empresaId).');
    }
    return;
  }

  if (docEmpresaId !== esperado) {
    throw new Error('Acesso negado: o registro pertence a outra empresa.');
  }
}

/**
 * Padroniza o retorno de operações de serviço.
 *
 * @template T
 * @param {boolean} sucesso
 * @param {T|null} [dados=null]
 * @param {string|null} [erro=null]
 * @returns {{sucesso: boolean, dados: T|null, erro: string|null}}
 */
export function resultadoServico(sucesso, dados = null, erro = null) {
  return { sucesso, dados, erro };
}