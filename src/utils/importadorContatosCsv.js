import { normalizarTelefoneSemDDI } from '@/services/contatoService';

export const CAMPOS_IMPORTACAO_CONTATO = [
  { key: 'ignorar', label: 'Ignorar coluna' },
  { key: 'nome', label: 'Nome Completo' },
  { key: 'email', label: 'E-mail' },
  { key: 'telefone', label: 'Telefone / WhatsApp' },
  { key: 'cargo', label: 'Cargo' },
  { key: 'empresa', label: 'Empresa' },
  { key: 'documento', label: 'CPF / CNPJ' },
  { key: 'tipoPessoa', label: 'Tipo de Pessoa (PF/PJ)' },
  { key: 'razaoSocial', label: 'Razão Social' },
  { key: 'nomeFantasia', label: 'Nome Fantasia' },
  { key: 'meioContato', label: 'Meio de Contato / Canal' },
  { key: 'status', label: 'Status' },
  { key: 'cep', label: 'CEP' },
  { key: 'logradouro', label: 'Logradouro / Rua' },
  { key: 'numero', label: 'Número' },
  { key: 'complemento', label: 'Complemento' },
  { key: 'bairro', label: 'Bairro' },
  { key: 'cidade', label: 'Cidade' },
  { key: 'estado', label: 'UF' },
  { key: 'pontoReferencia', label: 'Ponto de Referência' },
  { key: 'localizacao', label: 'Localização / Maps' },
  { key: 'observacoes', label: 'Observações / Anotações' },
];

const SINONIMOS_CAMPOS = {
  nome: ['nome', 'nome completo', 'contato', 'cliente', 'lead', 'full name', 'name'],
  email: ['email', 'e-mail', 'correio eletronico', 'correio eletrônico', 'mail'],
  telefone: [
    'telefone',
    'fone',
    'celular',
    'whatsapp',
    'wpp',
    'zap',
    'tel',
    'telefone (ddd + numero)',
    'telefone (ddd + número)',
    'phone',
  ],
  cargo: ['cargo', 'funcao', 'função', 'role', 'titulo', 'título'],
  empresa: ['empresa', 'organizacao', 'organização', 'company', 'estabelecimento'],
  documento: ['documento', 'cpf/cnpj', 'cpf cnpj', 'cpf', 'cnpj', 'doc'],
  tipoPessoa: ['tipo pessoa', 'tipo de pessoa', 'pessoa', 'tipo_pessoa', 'pf/pj'],
  razaoSocial: ['razao social', 'razão social', 'razao_social'],
  nomeFantasia: ['nome fantasia', 'fantasia', 'nome_fantasia'],
  meioContato: [
    'meio de contato',
    'meio contato',
    'canal',
    'origem',
    'fonte',
    'etiqueta',
    'midia',
    'mídia',
  ],
  status: ['status', 'situacao', 'situação', 'etapa', 'estagio', 'estágio', 'tipo'],
  cep: ['cep', 'codigo postal', 'código postal', 'zip'],
  logradouro: ['logradouro', 'rua', 'endereco', 'endereço', 'avenida', 'av', 'street'],
  numero: ['numero', 'número', 'num', 'nro', 'nº'],
  complemento: ['complemento', 'apto', 'apartamento', 'sala', 'bloco'],
  bairro: ['bairro', 'distrito', 'neighborhood'],
  cidade: ['cidade', 'municipio', 'município', 'localidade', 'city'],
  estado: ['estado', 'uf', 'sigla uf', 'state'],
  pontoReferencia: ['ponto de referencia', 'ponto de referência', 'referencia', 'referência'],
  localizacao: ['localizacao', 'localização', 'maps', 'google maps', 'coordenadas', 'gps'],
  observacoes: [
    'observacoes',
    'observações',
    'obs',
    'anotacoes',
    'anotações',
    'notas',
    'comentario',
    'comentário',
    'interesse',
  ],
};

function normalizarCabecalho(texto = '') {
  return String(texto || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

export function formatarCpfCsv(valor = '') {
  const d = somenteDigitos(valor).slice(0, 11);
  return d
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

export function formatarCnpjCsv(valor = '') {
  const d = somenteDigitos(valor).slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

export function formatarCepCsv(valor = '') {
  const d = somenteDigitos(valor).slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

export function formatarTelefoneCsv(telefone = '') {
  let limpo = somenteDigitos(telefone);
  if ((limpo.length === 12 || limpo.length === 13) && limpo.startsWith('55')) {
    limpo = limpo.slice(2);
  }
  limpo = limpo.slice(0, 11);
  if (!limpo) return '';

  if (limpo.length >= 11) {
    return `(${limpo.slice(0, 2)}) ${limpo.slice(2, 7)}-${limpo.slice(7, 11)}`;
  }
  if (limpo.length === 10) {
    return `(${limpo.slice(0, 2)}) ${limpo.slice(2, 6)}-${limpo.slice(6, 10)}`;
  }
  if (limpo.length > 6) {
    return `(${limpo.slice(0, 2)}) ${limpo.slice(2, 6)}-${limpo.slice(6)}`;
  }
  if (limpo.length > 2) {
    return `(${limpo.slice(0, 2)}) ${limpo.slice(2)}`;
  }
  return `(${limpo})`;
}

export function detectarEtiquetaCanalCsv(dados = {}) {
  const explicito = String(dados.meioContato || dados.canal || dados.origem || '')
    .trim()
    .toLowerCase();

  if (explicito === 'whatsapp' || explicito === 'wpp' || explicito === 'zap') return 'WhatsApp';
  if (explicito === 'instagram' || explicito === 'ig') return 'Instagram';
  if (explicito === 'telegram' || explicito === 'tg') return 'Telegram';

  const texto = [dados.meioContato, dados.canal, dados.origem, dados.observacoes]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(whatsapp|wpp|whats|zap)\b/.test(texto)) return 'WhatsApp';
  if (/\b(instagram|insta|ig)\b/.test(texto)) return 'Instagram';
  if (/\b(telegram|tg|t\.me)\b/.test(texto)) return 'Telegram';

  return 'Outro';
}

function montarEnderecoResumoCsv(end = {}) {
  const rua = [
    end.logradouro?.trim(),
    end.numero?.trim() ? `nº ${end.numero.trim()}` : '',
    end.complemento?.trim(),
  ]
    .filter(Boolean)
    .join(', ');

  const cidadeUf = [end.cidade?.trim(), end.estado?.trim().toUpperCase()]
    .filter(Boolean)
    .join('/');

  return [
    rua,
    end.bairro?.trim(),
    cidadeUf,
    end.cep?.trim() ? `CEP ${formatarCepCsv(end.cep)}` : '',
    end.pontoReferencia?.trim() ? `Ref.: ${end.pontoReferencia.trim()}` : '',
    end.localizacao?.trim() ? `Loc.: ${end.localizacao.trim()}` : '',
  ]
    .filter(Boolean)
    .join(' • ');
}

function detectarDelimitador(conteudo = '') {
  const primeiraLinha =
    conteudo
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .find((linha) => linha.trim().length > 0) || '';

  let virgulas = 0;
  let pontoEVirgula = 0;
  let dentroAspas = false;

  for (let i = 0; i < primeiraLinha.length; i += 1) {
    const ch = primeiraLinha[i];
    if (ch === '"') {
      if (dentroAspas && primeiraLinha[i + 1] === '"') {
        i += 1;
      } else {
        dentroAspas = !dentroAspas;
      }
    } else if (!dentroAspas) {
      if (ch === ',') virgulas += 1;
      if (ch === ';') pontoEVirgula += 1;
    }
  }

  return pontoEVirgula > virgulas ? ';' : ',';
}

export function parsearConteudoCsv(conteudo = '') {
  const textoLimpo = String(conteudo || '').replace(/^\uFEFF/, '');
  const delimitador = detectarDelimitador(textoLimpo);

  const linhas = [];
  let linhaAtual = [];
  let valorAtual = '';
  let dentroAspas = false;

  for (let i = 0; i < textoLimpo.length; i += 1) {
    const ch = textoLimpo[i];
    const proximo = textoLimpo[i + 1];

    if (ch === '"') {
      if (dentroAspas && proximo === '"') {
        valorAtual += '"';
        i += 1;
      } else {
        dentroAspas = !dentroAspas;
      }
    } else if (ch === delimitador && !dentroAspas) {
      linhaAtual.push(valorAtual.trim());
      valorAtual = '';
    } else if ((ch === '\n' || (ch === '\r' && proximo === '\n')) && !dentroAspas) {
      if (ch === '\r') i += 1;
      linhaAtual.push(valorAtual.trim());
      if (linhaAtual.some((c) => c !== '')) {
        linhas.push(linhaAtual);
      }
      linhaAtual = [];
      valorAtual = '';
    } else if (ch === '\r' && !dentroAspas) {
      linhaAtual.push(valorAtual.trim());
      if (linhaAtual.some((c) => c !== '')) {
        linhas.push(linhaAtual);
      }
      linhaAtual = [];
      valorAtual = '';
    } else {
      valorAtual += ch;
    }
  }

  if (valorAtual.length > 0 || linhaAtual.length > 0) {
    linhaAtual.push(valorAtual.trim());
    if (linhaAtual.some((c) => c !== '')) {
      linhas.push(linhaAtual);
    }
  }

  if (linhas.length === 0) {
    return { cabecalhos: [], linhasBrutas: [], delimitador };
  }

  const cabecalhosBrutos = linhas[0];
  const maxColunas = linhas.reduce((acc, l) => Math.max(acc, l.length), cabecalhosBrutos.length);

  const cabecalhos = Array.from({ length: maxColunas }, (_, idx) => {
    const titulo = cabecalhosBrutos[idx]?.trim();
    return titulo || `Coluna ${idx + 1}`;
  });

  const linhasBrutas = linhas.slice(1).map((celulas) =>
    Array.from({ length: maxColunas }, (_, idx) => (celulas[idx] ?? '').trim())
  );

  return { cabecalhos, linhasBrutas, delimitador };
}

export function sugerirMapeamentoColunas(cabecalhos = []) {
  const usados = new Set();

  return cabecalhos.map((cabecalho) => {
    const normalizado = normalizarCabecalho(cabecalho);

    for (const [campoKey, sinonimos] of Object.entries(SINONIMOS_CAMPOS)) {
      if (usados.has(campoKey)) continue;
      if (sinonimos.includes(normalizado)) {
        usados.add(campoKey);
        return campoKey;
      }
    }

    for (const [campoKey, sinonimos] of Object.entries(SINONIMOS_CAMPOS)) {
      if (usados.has(campoKey)) continue;
      if (sinonimos.some((s) => s.length >= 3 && normalizado.includes(s))) {
        usados.add(campoKey);
        return campoKey;
      }
    }

    return 'ignorar';
  });
}

function normalizarStatusImportado(statusBruto, statusPadrao) {
  const val = String(statusBruto || '').trim().toLowerCase();
  if (!val) return statusPadrao || 'Novo';
  if (val.includes('cliente')) return 'Cliente';
  if (val.includes('atend')) return 'Em Atendimento';
  if (val.includes('novo') || val.includes('lead')) return 'Novo';
  return statusPadrao || 'Novo';
}

export function construirLinhasPreviewCsv({
  cabecalhos = [],
  linhasBrutas = [],
  mapeamento = [],
  contatosExistentes = [],
  config = {},
}) {
  const statusPadrao = config.statusPadrao || 'Novo';
  const meioContatoPadrao = config.meioContatoPadrao || '';
  const vendedorId = config.vendedorId || '';
  const vendedorNome = config.vendedorNome || '';

  const mapaPorTelefone = new Map();
  const mapaPorEmail = new Map();
  const mapaPorDoc = new Map();

  for (const c of contatosExistentes) {
    const tel = normalizarTelefoneSemDDI(c.telefone);
    const mail = String(c.email || '').trim().toLowerCase();
    const doc = somenteDigitos(c.documento || c.cpf || c.cnpj || '');
    if (tel && !mapaPorTelefone.has(tel)) mapaPorTelefone.set(tel, c);
    if (mail && !mapaPorEmail.has(mail)) mapaPorEmail.set(mail, c);
    if (doc && !mapaPorDoc.has(doc)) mapaPorDoc.set(doc, c);
  }

  return linhasBrutas.map((celulas, indice) => {
    const extraNotes = [];
    const raw = {
      nome: '',
      email: '',
      telefone: '',
      cargo: '',
      empresa: '',
      documento: '',
      tipoPessoa: '',
      razaoSocial: '',
      nomeFantasia: '',
      meioContato: '',
      status: '',
      cep: '',
      logradouro: '',
      numero: '',
      complemento: '',
      bairro: '',
      cidade: '',
      estado: '',
      pontoReferencia: '',
      localizacao: '',
      observacoes: '',
    };

    cabecalhos.forEach((cab, colIdx) => {
      const valor = String(celulas[colIdx] || '').trim();
      if (!valor) return;

      const destino = mapeamento[colIdx] || 'ignorar';
      if (destino === 'ignorar') {
        extraNotes.push(`${cab}: ${valor}`);
      } else if (Object.prototype.hasOwnProperty.call(raw, destino)) {
        raw[destino] = raw[destino] ? `${raw[destino]} | ${valor}` : valor;
      }
    });

    const docDigitos = somenteDigitos(raw.documento);
    let tipoPessoa = 'PF';
    const tipoExplicito = String(raw.tipoPessoa || '').trim().toUpperCase();
    if (
      tipoExplicito === 'PJ' ||
      docDigitos.length === 14 ||
      Boolean(raw.razaoSocial || raw.nomeFantasia)
    ) {
      tipoPessoa = 'PJ';
    } else if (tipoExplicito === 'PF' || docDigitos.length === 11) {
      tipoPessoa = 'PF';
    }

    const documentoFormatado =
      tipoPessoa === 'PJ' ? formatarCnpjCsv(docDigitos) : formatarCpfCsv(docDigitos);

    const telefoneNormalizado = normalizarTelefoneSemDDI(raw.telefone);
    const telefoneFormatado = formatarTelefoneCsv(raw.telefone);
    const emailLimpo = raw.email.trim().toLowerCase();

    const contatoExistente =
      (telefoneNormalizado && mapaPorTelefone.get(telefoneNormalizado)) ||
      (emailLimpo && mapaPorEmail.get(emailLimpo)) ||
      (docDigitos && mapaPorDoc.get(docDigitos)) ||
      null;

    const meioEfetivo = meioContatoPadrao || raw.meioContato;
    const obsCombinadas = [raw.observacoes, ...extraNotes].filter(Boolean).join(' • ');
    const etiquetaMeioContato = detectarEtiquetaCanalCsv({
      meioContato: meioEfetivo,
      observacoes: obsCombinadas,
    });

    const statusResolvido = normalizarStatusImportado(raw.status, statusPadrao);

    const nomeResolvido =
      raw.nome.trim() ||
      raw.nomeFantasia.trim() ||
      raw.razaoSocial.trim() ||
      raw.empresa.trim() ||
      (emailLimpo ? emailLimpo.split('@')[0] : '') ||
      (telefoneFormatado ? `Contato ${telefoneFormatado}` : '');

    const temIdentificadorMinimo = Boolean(
      nomeResolvido || telefoneNormalizado || emailLimpo || docDigitos
    );

    const enderecoDetalhado = {
      cep: formatarCepCsv(raw.cep),
      logradouro: raw.logradouro.trim(),
      numero: raw.numero.trim(),
      complemento: raw.complemento.trim(),
      bairro: raw.bairro.trim(),
      cidade: raw.cidade.trim(),
      estado: raw.estado.trim().toUpperCase().slice(0, 2),
      pontoReferencia: raw.pontoReferencia.trim(),
      localizacao: raw.localizacao.trim(),
    };

    const empresaFinal =
      tipoPessoa === 'PJ'
        ? raw.nomeFantasia.trim() || raw.empresa.trim() || raw.razaoSocial.trim()
        : raw.empresa.trim();

    const payload = {
      nome: nomeResolvido,
      email: raw.email.trim(),
      telefone: telefoneNormalizado,
      telefoneFormatado,
      status: statusResolvido,
      ...(statusResolvido === 'Cliente' ? { tipo: 'cliente' } : { tipo: 'lead' }),
      tipoPessoa,
      cpf: tipoPessoa === 'PF' ? documentoFormatado : '',
      cnpj: tipoPessoa === 'PJ' ? documentoFormatado : '',
      documento: documentoFormatado,
      documentoDigitos: docDigitos,
      razaoSocial: tipoPessoa === 'PJ' ? raw.razaoSocial.trim() : '',
      nomeFantasia: tipoPessoa === 'PJ' ? raw.nomeFantasia.trim() : '',
      cargo: raw.cargo.trim(),
      empresa: empresaFinal,
      vendedorResponsavelId: vendedorId,
      vendedorResponsavelNome: vendedorNome,
      meioContato: meioEfetivo.trim() || etiquetaMeioContato,
      etiquetaMeioContato,
      endereco: montarEnderecoResumoCsv(enderecoDetalhado),
      enderecoDetalhado,
      observacoes: obsCombinadas,
    };

    const motivoExistente = contatoExistente
      ? telefoneNormalizado && normalizarTelefoneSemDDI(contatoExistente.telefone) === telefoneNormalizado
        ? 'Telefone já cadastrado'
        : emailLimpo && String(contatoExistente.email || '').trim().toLowerCase() === emailLimpo
          ? 'E-mail já cadastrado'
          : 'CPF/CNPJ já cadastrado'
      : '';

    return {
      idLinha: `linha-${indice + 1}`,
      numeroLinha: indice + 2,
      valido: temIdentificadorMinimo,
      motivoInvalido: temIdentificadorMinimo
        ? ''
        : 'Sem nome, telefone, e-mail ou documento',
      contatoExistente,
      motivoExistente,
      selecionado: temIdentificadorMinimo && !contatoExistente,
      payload,
    };
  });
}

export function baixarModeloCsvContatos() {
  const cabecalho = [
    'Nome',
    'E-mail',
    'Telefone',
    'Cargo',
    'Empresa',
    'CPF/CNPJ',
    'Meio de Contato',
    'Status',
    'CEP',
    'Cidade',
    'UF',
    'Observações',
  ].join(';');

  const exemplo1 = [
    'Maria Oliveira',
    'maria@agroexemplo.com.br',
    '(75) 99999-1111',
    'Compradora',
    'Fazenda Boa Vista',
    '123.456.789-00',
    'WhatsApp',
    'Novo',
    '44001-000',
    'Feira de Santana',
    'BA',
    'Interesse em consultoria',
  ].join(';');

  const exemplo2 = [
    'Carlos Mendes',
    'carlos@empresa.com.br',
    '(71) 98888-2222',
    'Diretor',
    'Comércio Mendes Ltda',
    '12.345.678/0001-99',
    'Instagram',
    'Cliente',
    '40020-000',
    'Salvador',
    'BA',
    'Cliente recorrente',
  ].join(';');

  const csvConteudo = `\uFEFF${cabecalho}\n${exemplo1}\n${exemplo2}\n`;
  const blob = new Blob([csvConteudo], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'modelo-importacao-contatos.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}