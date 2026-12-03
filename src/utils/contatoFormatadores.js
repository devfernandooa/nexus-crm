export function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

// Formata CPF (11 dígitos) ou CNPJ (14 dígitos) dinamicamente
export function formatarCpfCnpj(valor = '') {
  const digitos = somenteDigitos(valor).slice(0, 14);

  if (digitos.length <= 11) {
    return digitos
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }

  return digitos
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

// Padroniza telefone (DDD + número, removendo DDI 55 inicial se vier com 12/13 dígitos)
export function formatarTelefoneBR(valor = '') {
  let digitos = somenteDigitos(valor);

  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55')) {
    digitos = digitos.slice(2);
  }

  digitos = digitos.slice(0, 11);

  if (digitos.length <= 2) return digitos ? `(${digitos}` : '';
  if (digitos.length <= 6) return `(${digitos.slice(0, 2)}) ${digitos.slice(2)}`;
  if (digitos.length <= 10) {
    return `(${digitos.slice(0, 2)}) ${digitos.slice(2, 6)}-${digitos.slice(6)}`;
  }
  return `(${digitos.slice(0, 2)}) ${digitos.slice(2, 7)}-${digitos.slice(7)}`;
}

export function formatarCep(valor = '') {
  const digitos = somenteDigitos(valor).slice(0, 8);
  if (digitos.length <= 5) return digitos;
  return `${digitos.slice(0, 5)}-${digitos.slice(5)}`;
}

export async function buscarEnderecoPorCep(cep = '') {
  const cepLimpo = somenteDigitos(cep);
  if (cepLimpo.length !== 8) {
    return { sucesso: false, erro: 'Informe um CEP válido com 8 dígitos.' };
  }

  try {
    const resp = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
    if (!resp.ok) {
      return { sucesso: false, erro: 'Falha ao consultar o ViaCEP.' };
    }

    const data = await resp.json();
    if (data?.erro) {
      return { sucesso: false, erro: 'CEP não encontrado.' };
    }

    return {
      sucesso: true,
      endereco: {
        cep: formatarCep(cepLimpo),
        logradouro: data.logradouro || '',
        bairro: data.bairro || '',
        cidade: data.localidade || '',
        estado: data.uf || '',
        complemento: data.complemento || '',
      },
    };
  } catch {
    return { sucesso: false, erro: 'Erro de rede ao buscar o CEP.' };
  }
}

// Detecta automaticamente: 'WhatsApp' | 'Instagram' | 'Telegram' | 'Outro'
export function detectarEtiquetaMeioContato(dados = {}) {
  const fontes = [
    dados.meioContato,
    dados.canal,
    dados.origem,
    dados.redeSocial,
    dados.anotacoes,
    dados.observacoes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(whatsapp|wpp|whats|zap)\b/.test(fontes)) {
    return 'WhatsApp';
  }
  if (/\b(instagram|insta|ig)\b/.test(fontes)) {
    return 'Instagram';
  }
  if (/\b(telegram|tg|t\.me)\b/.test(fontes)) {
    return 'Telegram';
  }

  return 'Outro';
}

export function montarEnderecoResumo(addr = {}) {
  const partes = [
    addr.logradouro,
    addr.numero ? `nº ${addr.numero}` : '',
    addr.complemento,
    addr.bairro,
    addr.cidade && addr.estado ? `${addr.cidade}/${addr.estado}` : addr.cidade || addr.estado,
    addr.cep ? `CEP ${addr.cep}` : '',
  ].filter(Boolean);

  return partes.join(' • ');
}