/**
 * @fileoverview Utilitário de extração, normalização e pré-visualização de contatos a partir de PDF.
 *
 * Responsabilidades:
 * - Ler páginas de ficheiros PDF com `pdfjs-dist` e reagrupar fragmentos de texto por linha visual.
 * - Extrair campos estruturados (e-mail, CPF/CNPJ, CEP, telefone, nome, empresa e observações).
 * - Cruzar com contatos existentes e montar linhas de pré-visualização prontas para importação.
 *
 * @module utils/importadorContatosPdf
 */

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { normalizarTelefoneSemDDI } from '@/services/contatoService';
import {
  formatarCpfCsv,
  formatarCnpjCsv,
  formatarCepCsv,
  formatarTelefoneCsv,
  detectarEtiquetaCanalCsv,
} from '@/utils/importadorContatosCsv';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Remove caracteres não numéricos de um valor.
 *
 * @param {string} [valor=''] - Texto bruto.
 * @returns {string} Apenas dígitos.
 */
function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * Normaliza o status padrão de importação para os valores aceitos pelo CRM.
 *
 * @param {string} statusPadrao - Status selecionado na configuração da importação.
 * @returns {'Cliente'|'Em Atendimento'|'Novo'} Status normalizado.
 */
function normalizarStatusPdf(statusPadrao) {
  if (statusPadrao === 'Cliente') return 'Cliente';
  if (statusPadrao === 'Em Atendimento') return 'Em Atendimento';
  return 'Novo';
}

/**
 * Agrupa itens de texto extraídos de uma página PDF em linhas ordenadas de cima para baixo
 * e da esquerda para a direita.
 *
 * @param {Array<Object>} [items=[]] - Itens retornados por `page.getTextContent()`.
 * @returns {Array<string>} Linhas de texto reconstruídas.
 */
function agruparItensEmLinhas(items = []) {
  const linhasPorY = [];
  const toleranciaY = 4;

  for (const item of items) {
    const str = String(item?.str || '').trim();
    if (!str) continue;

    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;

    let grupo = linhasPorY.find((g) => Math.abs(g.y - y) <= toleranciaY);
    if (!grupo) {
      grupo = { y, partes: [] };
      linhasPorY.push(grupo);
    }
    grupo.partes.push({ x, texto: str });
  }

  linhasPorY.sort((a, b) => b.y - a.y);

  return linhasPorY
    .map((g) => {
      g.partes.sort((a, b) => a.x - b.x);
      return g.partes
        .map((p) => p.texto)
        .join(' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
    })
    .filter(Boolean);
}

/**
 * Extrai todas as linhas de texto de um ficheiro PDF acompanhadas do número da página.
 *
 * @async
 * @param {File} arquivo - Ficheiro PDF selecionado pelo utilizador.
 * @returns {Promise<Array<{pagina: number, texto: string}>>} Lista de linhas extraídas.
 */
export async function extrairLinhasTextoPdf(arquivo) {
  const arrayBuffer = await arquivo.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const linhasExtraidas = [];

  for (let numPagina = 1; numPagina <= pdf.numPages; numPagina += 1) {
    const pagina = await pdf.getPage(numPagina);
    const conteudoTexto = await pagina.getTextContent();
    const linhasPagina = agruparItensEmLinhas(conteudoTexto.items || []);

    for (const linha of linhasPagina) {
      linhasExtraidas.push({
        pagina: numPagina,
        texto: linha,
      });
    }
  }

  return linhasExtraidas;
}

/**
 * Identifica e separa campos de contato a partir de uma linha de texto extraída do PDF.
 *
 * @param {string} [texto=''] - Linha textual reconstruída.
 * @returns {Object} Campos extraídos e normalizados da linha.
 */
function extrairCamposDaLinha(texto = '') {
  let restante = ` ${String(texto || '').trim()} `;

  // 1. E-mail
  const emailMatch = restante.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const email = emailMatch ? emailMatch[0].trim() : '';
  if (emailMatch) {
    restante = restante.replace(emailMatch[0], ' ');
  }

  // 2. CNPJ ou CPF
  const cnpjMatch = restante.match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/);
  const cpfMatch = restante.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/);
  const docBruto = cnpjMatch ? cnpjMatch[0] : cpfMatch ? cpfMatch[0] : '';
  const docDigitos = somenteDigitos(docBruto);
  if (docBruto) {
    restante = restante.replace(docBruto, ' ');
  }

  // 3. CEP
  const cepMatch = restante.match(/\b\d{5}-?\d{3}\b/);
  const cepFormatado = cepMatch ? formatarCepCsv(cepMatch[0]) : '';
  if (cepMatch && somenteDigitos(cepMatch[0]).length === 8) {
    restante = restante.replace(cepMatch[0], ' ');
  }

  // 4. Telefone BR (com ou sem DDD / +55)
  const telMatch = restante.match(
    /(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}\b/
  );
  const telefoneBruto = telMatch ? telMatch[0].trim() : '';
  const telefoneNormalizado = normalizarTelefoneSemDDI(telefoneBruto);
  const telefoneFormatado = formatarTelefoneCsv(telefoneBruto);
  if (telMatch) {
    restante = restante.replace(telMatch[0], ' ');
  }

  // 5. Limpeza de separadores residuais e divisão por pipes / múltiplos espaços
  const segmentos = restante
    .replace(/\s*[|•·]\s*/g, ' | ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .split(/\s+\|\s+/)
    .map((s) => s.replace(/^[-–—:,;]+|[-–—:,;]+$/g, '').trim())
    .filter(Boolean);

  const nome = segmentos[0] || '';
  const empresa = segmentos[1] || '';
  const observacoes = segmentos.slice(2).join(' • ');

  return {
    nome,
    email,
    telefone: telefoneNormalizado,
    telefoneFormatado,
    empresa,
    documentoDigitos: docDigitos,
    cep: cepFormatado,
    observacoes,
    textoOriginal: texto.trim(),
  };
}

/**
 * Normaliza um nome removendo acentos, caixa alta e espaços duplicados para comparação.
 *
 * @param {string} [texto=''] - Nome bruto.
 * @returns {string} Chave normalizada para correspondência.
 */
function normalizarChaveNome(texto = '') {
  return String(texto || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Constrói a estrutura de pré-visualização das linhas extraídas do PDF, sinalizando
 * duplicidades com contatos já cadastrados e pré-selecionando registos válidos.
 *
 * @param {Object} params - Parâmetros de construção da pré-visualização.
 * @param {Array<{pagina: number, texto: string}>} [params.linhasExtraidas=[]] - Linhas do PDF.
 * @param {Array<Object>} [params.contatosExistentes=[]] - Contatos já existentes na empresa.
 * @param {Object} [params.config={}] - Configurações padrão da importação.
 * @returns {Array<Object>} Linhas formatadas para revisão na interface.
 */
export function construirLinhasPreviewPdf({
  linhasExtraidas = [],
  contatosExistentes = [],
  config = {},
}) {
  const statusResolvido = normalizarStatusPdf(config.statusPadrao);
  const meioContatoPadrao = config.meioContatoPadrao || '';
  const vendedorId = config.vendedorId || '';
  const vendedorNome = config.vendedorNome || '';

  const mapaPorTelefone = new Map();
  const mapaPorEmail = new Map();
  const mapaPorDoc = new Map();
  const mapaPorNome = new Map();

  for (const c of contatosExistentes) {
    const tel = normalizarTelefoneSemDDI(c.telefone);
    const mail = String(c.email || '').trim().toLowerCase();
    const doc = somenteDigitos(c.documento || c.cpf || c.cnpj || '');
    const nomeChave = normalizarChaveNome(c.nome);

    if (tel && !mapaPorTelefone.has(tel)) mapaPorTelefone.set(tel, c);
    if (mail && !mapaPorEmail.has(mail)) mapaPorEmail.set(mail, c);
    if (doc && !mapaPorDoc.has(doc)) mapaPorDoc.set(doc, c);
    if (nomeChave && nomeChave.length >= 3 && !mapaPorNome.has(nomeChave)) {
      mapaPorNome.set(nomeChave, c);
    }
  }

  return linhasExtraidas.map((entry, idx) => {
    const extraido = extrairCamposDaLinha(entry.texto);
    const emailLimpo = extraido.email.trim().toLowerCase();

    const ehPj =
      extraido.documentoDigitos.length === 14 ||
      /\b(ltda|s\.?a\.?|me|epp|eireli|industria|indústria|comercio|comércio|agro|fazenda)\b/i.test(
        `${extraido.nome} ${extraido.empresa}`
      );

    const tipoPessoa = ehPj ? 'PJ' : 'PF';
    const documentoFormatado = ehPj
      ? formatarCnpjCsv(extraido.documentoDigitos)
      : formatarCpfCsv(extraido.documentoDigitos);

    const nomeResolvido =
      extraido.nome ||
      (emailLimpo ? emailLimpo.split('@')[0] : '') ||
      (extraido.telefoneFormatado ? `Contato ${extraido.telefoneFormatado}` : '');

    const nomeChave = normalizarChaveNome(nomeResolvido);

    const contatoExistente =
      (extraido.telefone && mapaPorTelefone.get(extraido.telefone)) ||
      (emailLimpo && mapaPorEmail.get(emailLimpo)) ||
      (extraido.documentoDigitos && mapaPorDoc.get(extraido.documentoDigitos)) ||
      (nomeChave && nomeChave.length >= 3 && mapaPorNome.get(nomeChave)) ||
      null;

    const temDadoContatoDireto = Boolean(
      extraido.telefone.length >= 8 ||
      emailLimpo ||
      extraido.documentoDigitos.length >= 11
    );

    const temIdentificador = Boolean(
      (extraido.nome && extraido.nome.length >= 2) || temDadoContatoDireto
    );

    const obsFinal =
      extraido.observacoes ||
      (!extraido.telefone && !emailLimpo && extraido.textoOriginal
        ? `Linha PDF (pág. ${entry.pagina}): ${extraido.textoOriginal}`
        : '');

    const etiquetaMeioContato = detectarEtiquetaCanalCsv({
      meioContato: meioContatoPadrao,
      observacoes: `${obsFinal} ${entry.texto}`,
    });

    const motivoExistente = contatoExistente
      ? extraido.telefone &&
        normalizarTelefoneSemDDI(contatoExistente.telefone) === extraido.telefone
        ? 'Telefone já cadastrado'
        : emailLimpo &&
          String(contatoExistente.email || '').trim().toLowerCase() === emailLimpo
          ? 'E-mail já cadastrado'
          : extraido.documentoDigitos &&
            somenteDigitos(
              contatoExistente.documento ||
              contatoExistente.cpf ||
              contatoExistente.cnpj ||
              ''
            ) === extraido.documentoDigitos
            ? 'CPF/CNPJ já cadastrado'
            : 'Nome já cadastrado'
      : '';

    const payload = {
      nome: nomeResolvido,
      email: extraido.email,
      telefone: extraido.telefone,
      telefoneFormatado: extraido.telefoneFormatado,
      status: statusResolvido,
      ...(statusResolvido === 'Cliente' ? { tipo: 'cliente' } : { tipo: 'lead' }),
      tipoPessoa,
      cpf: tipoPessoa === 'PF' ? documentoFormatado : '',
      cnpj: tipoPessoa === 'PJ' ? documentoFormatado : '',
      documento: documentoFormatado,
      documentoDigitos: extraido.documentoDigitos,
      razaoSocial: tipoPessoa === 'PJ' ? extraido.empresa : '',
      nomeFantasia: tipoPessoa === 'PJ' ? extraido.empresa : '',
      cargo: '',
      empresa: extraido.empresa,
      vendedorResponsavelId: vendedorId,
      vendedorResponsavelNome: vendedorNome,
      meioContato: meioContatoPadrao.trim() || etiquetaMeioContato,
      etiquetaMeioContato,
      endereco: extraido.cep ? `CEP ${extraido.cep}` : '',
      enderecoDetalhado: {
        cep: extraido.cep,
        logradouro: '',
        numero: '',
        complemento: '',
        bairro: '',
        cidade: '',
        estado: '',
        pontoReferencia: '',
        localizacao: '',
      },
      observacoes: obsFinal,
    };

    return {
      idLinha: `pdf-linha-${idx + 1}`,
      pagina: entry.pagina,
      valido: temIdentificador,
      motivoInvalido: temIdentificador
        ? ''
        : 'Sem nome, telefone, e-mail ou documento identificado',
      contatoExistente,
      motivoExistente,
      selecionado: temIdentificador && temDadoContatoDireto && !contatoExistente,
      payload,
    };
  });
}