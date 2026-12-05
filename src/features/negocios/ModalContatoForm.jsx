/**
 * @fileoverview Modal de criação e edição de Contatos (Leads e Clientes) do Nexus Hub.
 *
 * Responsabilidades:
 * - Carregar vendedores ativos da empresa em tempo real para atribuição de responsável.
 * - Suportar alternância entre Pessoa Física (CPF) e Pessoa Jurídica (CNPJ), máscaras de
 *   documento/telefone/CEP, consulta automática ao ViaCEP e detecção de canal/etiqueta.
 * - Exibir atalho de ícone para a trilha de auditoria filtrada do contato em edição
 *   (quando acessado por administrador).
 *
 * @module features/negocios/ModalContatoForm
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/firebase-config';
import { normalizarTelefoneSemDDI } from '@/services/contatoService';
import { useAuth } from '@/hooks/useAuth';
import Modal from '@/components/ui/Modal';
import toast from 'react-hot-toast';
import { Pencil, Plus, Tag, MapPin, Loader2, ShieldCheck } from 'lucide-react';

/**
 * Remove caracteres não numéricos de uma string.
 *
 * @param {string} [valor=''] - Valor bruto com possível máscara.
 * @returns {string} Sequência contendo apenas dígitos.
 */
function somenteDigitos(valor = '') {
  return String(valor || '').replace(/\D/g, '');
}

/**
 * Formata uma sequência numérica no padrão CPF (`000.000.000-00`).
 *
 * @param {string} [valor=''] - CPF bruto ou formatado.
 * @returns {string} CPF formatado.
 */
function formatarCpf(valor = '') {
  const d = somenteDigitos(valor).slice(0, 11);
  return d
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

/**
 * Formata uma sequência numérica no padrão CNPJ (`00.000.000/0000-00`).
 *
 * @param {string} [valor=''] - CNPJ bruto ou formatado.
 * @returns {string} CNPJ formatado.
 */
function formatarCnpj(valor = '') {
  const d = somenteDigitos(valor).slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

/**
 * Formata um CEP brasileiro (`00000-000`).
 *
 * @param {string} [valor=''] - CEP bruto ou formatado.
 * @returns {string} CEP formatado.
 */
function formatarCep(valor = '') {
  const d = somenteDigitos(valor).slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

/**
 * Formata telefone brasileiro (10 ou 11 dígitos) removendo eventual DDI `55` durante a digitação.
 *
 * @param {string} telefone - Número bruto ou formatado.
 * @returns {string} Telefone formatado para exibição/edição.
 */
function formatarTelefonePadrao(telefone) {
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
  return `(${limpo}`;
}

/**
 * Detecta automaticamente a etiqueta de canal (`WhatsApp`, `Instagram`, `Telegram` ou `Outro`)
 * a partir dos campos explícitos ou do contexto textual.
 *
 * @param {Object} [dados={}] - Dados do contato ou formulário.
 * @returns {'WhatsApp'|'Instagram'|'Telegram'|'Outro'}
 */
function detectarEtiquetaMeioContato(dados = {}) {
  const meioExplicito = String(dados.meioContato || dados.canal || dados.origem || '')
    .trim()
    .toLowerCase();

  if (meioExplicito === 'whatsapp' || meioExplicito === 'wpp' || meioExplicito === 'zap') {
    return 'WhatsApp';
  }
  if (meioExplicito === 'instagram' || meioExplicito === 'ig') {
    return 'Instagram';
  }
  if (meioExplicito === 'telegram' || meioExplicito === 'tg') {
    return 'Telegram';
  }

  const textoContexto = [
    dados.meioContato,
    dados.canal,
    dados.origem,
    dados.observacoes,
    dados.anotacoes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(whatsapp|wpp|whats|zap)\b/.test(textoContexto)) return 'WhatsApp';
  if (/\b(instagram|insta|ig)\b/.test(textoContexto)) return 'Instagram';
  if (/\b(telegram|tg|t\.me)\b/.test(textoContexto)) return 'Telegram';

  return 'Outro';
}

/**
 * Monta uma string resumida legível de endereço a partir dos campos estruturados.
 *
 * @param {Object} [endereco={}] - Campos de endereço detalhado.
 * @returns {string} Endereço resumido separado por ` • `.
 */
function montarEnderecoResumo({
  cep = '',
  logradouro = '',
  numero = '',
  complemento = '',
  bairro = '',
  cidade = '',
  estado = '',
  pontoReferencia = '',
  localizacao = '',
} = {}) {
  const linhaRua = [
    logradouro?.trim(),
    numero?.trim() ? `nº ${numero.trim()}` : '',
    complemento?.trim(),
  ]
    .filter(Boolean)
    .join(', ');

  const linhaCidadeUf = [cidade?.trim(), estado?.trim().toUpperCase()]
    .filter(Boolean)
    .join('/');

  const partes = [
    linhaRua,
    bairro?.trim(),
    linhaCidadeUf,
    cep?.trim() ? `CEP ${formatarCep(cep)}` : '',
    pontoReferencia?.trim() ? `Ref.: ${pontoReferencia.trim()}` : '',
    localizacao?.trim() ? `Loc.: ${localizacao.trim()}` : '',
  ].filter(Boolean);

  return partes.join(' • ');
}

/**
 * Retorna as classes Tailwind da badge correspondente ao canal de contato.
 *
 * @param {string} etiqueta - Nome do canal (`WhatsApp`, `Instagram`, `Telegram`, `Outro`).
 * @returns {string}
 */
function classeEtiquetaCanal(etiqueta) {
  switch (etiqueta) {
    case 'WhatsApp':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'Instagram':
      return 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-500/15 dark:text-pink-300 dark:border-pink-500/30';
    case 'Telegram':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

/**
 * Modal de formulário para criação ou edição de um contato (Lead ou Cliente).
 *
 * @param {Object} props - Propriedades do modal.
 * @param {boolean} props.isOpen - Controla a visibilidade do modal.
 * @param {() => void} props.onClose - Callback para fechar o modal.
 * @param {(dados: Object, ehEdicao: boolean) => Promise<void>|void} props.onSalvar - Callback de persistência do contato.
 * @param {Object|null} [props.contatoInicial=null] - Dados do contato em modo de edição.
 * @param {string} props.empresaId - ID da empresa para consulta de vendedores.
 * @param {string} [props.uidAtual=''] - UID padrão caso nenhum vendedor seja selecionado.
 * @returns {JSX.Element}
 */
export default function ModalContatoForm({
  isOpen,
  onClose,
  onSalvar,
  contatoInicial = null,
  empresaId,
  uidAtual = '',
}) {
  const navigate = useNavigate();
  const { dadosUsuario } = useAuth();

  const ehAdmin = ['admin', 'administrador'].includes(
    String(dadosUsuario?.role || dadosUsuario?.cargo || dadosUsuario?.perfil || '')
      .trim()
      .toLowerCase()
  );

  const [vendedores, setVendedores] = useState([]);
  const [tipoPessoa, setTipoPessoa] = useState('PF');
  const [cpf, setCpf] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');

  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState('');
  const [cargo, setCargo] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [vendedorId, setVendedorId] = useState('');
  const [meioContato, setMeioContato] = useState('');
  const [status, setStatus] = useState('Novo');

  const [cep, setCep] = useState('');
  const [logradouro, setLogradouro] = useState('');
  const [numero, setNumero] = useState('');
  const [complemento, setComplemento] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [estado, setEstado] = useState('');
  const [pontoReferencia, setPontoReferencia] = useState('');
  const [localizacao, setLocalizacao] = useState('');
  const [enderecoLegado, setEnderecoLegado] = useState('');
  const [buscandoCep, setBuscandoCep] = useState(false);
  const ultimoCepConsultadoRef = useRef('');

  const [observacoes, setObservacoes] = useState('');
  const [salvando, setSalvando] = useState(false);

  /**
   * Redireciona o administrador para a página de Auditoria filtrada pelo contato em edição.
   *
   * @returns {void}
   */
  function handleVerAuditoriaContato() {
    if (!contatoInicial?.id) return;
    if (onClose) onClose();
    navigate(
      `/app/auditoria?modulo=contatos&entidadeId=${encodeURIComponent(contatoInicial.id)}`
    );
  }

  const sincronizarCamposFormulario = useCallback(() => {
    if (contatoInicial) {
      const ehPj =
        contatoInicial.tipoPessoa === 'PJ' || somenteDigitos(contatoInicial.cnpj).length > 0;
      const tipo = ehPj ? 'PJ' : 'PF';

      setTipoPessoa(tipo);
      setCpf(
        formatarCpf(
          contatoInicial.cpf || (tipo === 'PF' ? contatoInicial.documento : '')
        )
      );
      setCnpj(
        formatarCnpj(
          contatoInicial.cnpj || (tipo === 'PJ' ? contatoInicial.documento : '')
        )
      );
      setRazaoSocial(contatoInicial.razaoSocial || '');
      setNomeFantasia(contatoInicial.nomeFantasia || '');

      setNome(contatoInicial.nome || '');
      setEmail(contatoInicial.email || '');
      setTelefone(formatarTelefonePadrao(contatoInicial.telefone || ''));
      setCargo(contatoInicial.cargo || '');
      setEmpresa(contatoInicial.empresa || contatoInicial.nomeFantasia || '');
      setVendedorId(
        contatoInicial.vendedorResponsavelId || contatoInicial.responsavelId || uidAtual || ''
      );
      setMeioContato(
        contatoInicial.meioContato ||
        (contatoInicial.etiquetaMeioContato && contatoInicial.etiquetaMeioContato !== 'Outro'
          ? contatoInicial.etiquetaMeioContato
          : '')
      );
      setStatus(
        String(contatoInicial.tipo || '').toLowerCase() === 'cliente' ||
          String(contatoInicial.status || '').toLowerCase() === 'cliente'
          ? 'Cliente'
          : contatoInicial.status || 'Novo'
      );

      const addrObj = contatoInicial.enderecoDetalhado || {};
      const cepFormatado = formatarCep(addrObj.cep || contatoInicial.cep || '');
      ultimoCepConsultadoRef.current =
        somenteDigitos(cepFormatado).length === 8 ? somenteDigitos(cepFormatado) : '';

      setCep(cepFormatado);
      setLogradouro(addrObj.logradouro || contatoInicial.logradouro || '');
      setNumero(addrObj.numero || contatoInicial.numero || '');
      setComplemento(addrObj.complemento || contatoInicial.complemento || '');
      setBairro(addrObj.bairro || contatoInicial.bairro || '');
      setCidade(addrObj.cidade || contatoInicial.cidade || '');
      setEstado((addrObj.estado || contatoInicial.estado || '').toUpperCase());
      setPontoReferencia(addrObj.pontoReferencia || contatoInicial.pontoReferencia || '');
      setLocalizacao(addrObj.localizacao || contatoInicial.localizacao || '');
      setEnderecoLegado(contatoInicial.endereco || '');
      setObservacoes(contatoInicial.observacoes || '');
    } else {
      ultimoCepConsultadoRef.current = '';
      setTipoPessoa('PF');
      setCpf('');
      setCnpj('');
      setRazaoSocial('');
      setNomeFantasia('');
      setNome('');
      setEmail('');
      setTelefone('');
      setCargo('');
      setEmpresa('');
      setVendedorId(uidAtual || '');
      setMeioContato('');
      setStatus('Novo');
      setCep('');
      setLogradouro('');
      setNumero('');
      setComplemento('');
      setBairro('');
      setCidade('');
      setEstado('');
      setPontoReferencia('');
      setLocalizacao('');
      setEnderecoLegado('');
      setObservacoes('');
    }
  }, [contatoInicial, uidAtual]);

  // Escuta membros ativos da empresa elegíveis para assumir/responsabilizar contatos
  useEffect(() => {
    if (!empresaId) return;
    const q = query(collection(db, 'usuarios'), where('empresaId', '==', empresaId));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs
          .map((doc) => ({ id: doc.id, ...doc.data() }))
          .filter(
            (u) =>
              u.ativo !== false &&
              ['vendedor', 'admin', 'administrador'].includes(
                String(u.role || u.cargo || u.perfil || '').trim().toLowerCase()
              )
          );
        setVendedores(lista);
      },
      (err) => {
        console.error('Erro ao carregar vendedores no modal de contato:', err);
      }
    );
    return () => unsub();
  }, [empresaId]);

  // Agenda o preenchimento/reset em microtask ao abrir para evitar setState síncrono em efeito
  useEffect(() => {
    if (!isOpen) return;
    let ativo = true;

    queueMicrotask(() => {
      if (ativo) sincronizarCamposFormulario();
    });

    return () => {
      ativo = false;
    };
  }, [isOpen, sincronizarCamposFormulario]);

  const etiquetaAutomatica = useMemo(
    () => detectarEtiquetaMeioContato({ meioContato, observacoes }),
    [meioContato, observacoes]
  );

  /**
   * Consulta o serviço público ViaCEP para preencher logradouro, bairro, cidade e UF.
   *
   * @async
   * @param {string} cepEntrada - CEP digitado pelo usuário.
   * @param {boolean} [exibirAvisoErro=true] - Exibe toast caso o CEP seja inválido ou não encontrado.
   * @returns {Promise<void>}
   */
  async function consultarViaCep(cepEntrada, exibirAvisoErro = true) {
    const digitos = somenteDigitos(cepEntrada);
    if (digitos.length !== 8) {
      if (exibirAvisoErro && digitos.length > 0) {
        toast.error('Informe um CEP válido com 8 dígitos.');
      }
      return;
    }

    if (ultimoCepConsultadoRef.current === digitos) return;
    ultimoCepConsultadoRef.current = digitos;

    setBuscandoCep(true);
    try {
      const resp = await fetch(`https://viacep.com.br/ws/${digitos}/json/`);
      if (!resp.ok) {
        if (exibirAvisoErro) toast.error('Falha ao consultar o ViaCEP.');
        return;
      }

      const data = await resp.json();
      if (data?.erro) {
        if (exibirAvisoErro) toast.error('CEP não encontrado no ViaCEP.');
        return;
      }

      const novaCidade = data.localidade || '';
      const novaUf = (data.uf || '').toUpperCase();

      if (data.logradouro) setLogradouro(data.logradouro);
      if (data.bairro) setBairro(data.bairro);
      if (novaCidade) setCidade(novaCidade);
      if (novaUf) setEstado(novaUf);
      if (data.complemento) {
        setComplemento((prev) => prev || data.complemento);
      }

      if (!data.logradouro && !data.bairro && novaCidade) {
        toast.success(`CEP geral de ${novaCidade}/${novaUf} localizado. Complete a rua/bairro.`);
      } else {
        toast.success('Endereço preenchido pelo ViaCEP!');
      }
    } catch {
      if (exibirAvisoErro) toast.error('Erro de rede ao consultar o ViaCEP.');
    } finally {
      setBuscandoCep(false);
    }
  }

  /**
   * Atualiza o estado do CEP e dispara a consulta automática ao atingir 8 dígitos.
   *
   * @param {string} valor - Novo valor do campo CEP.
   * @returns {void}
   */
  function handleCepChange(valor) {
    const formatado = formatarCep(valor);
    setCep(formatado);
    const digitos = somenteDigitos(formatado);
    if (digitos.length < 8) {
      ultimoCepConsultadoRef.current = '';
    } else if (digitos.length === 8) {
      consultarViaCep(formatado, true);
    }
  }

  /**
   * Normaliza e envia o payload do contato para criação ou edição.
   *
   * @async
   * @param {import('react').FormEvent<HTMLFormElement>} e - Evento de submissão do formulário.
   * @returns {Promise<void>}
   */
  async function handleSubmit(e) {
    e.preventDefault();
    setSalvando(true);

    try {
      const telefoneNormalizado = normalizarTelefoneSemDDI(telefone);
      const telefoneFormatado = formatarTelefonePadrao(telefone);
      const documentoFormatado = tipoPessoa === 'PJ' ? formatarCnpj(cnpj) : formatarCpf(cpf);
      const documentoDigitos = somenteDigitos(documentoFormatado);

      const enderecoDetalhado = {
        cep: formatarCep(cep),
        logradouro: logradouro.trim(),
        numero: numero.trim(),
        complemento: complemento.trim(),
        bairro: bairro.trim(),
        cidade: cidade.trim(),
        estado: estado.trim().toUpperCase(),
        pontoReferencia: pontoReferencia.trim(),
        localizacao: localizacao.trim(),
      };

      const enderecoFinal = montarEnderecoResumo(enderecoDetalhado) || enderecoLegado.trim();

      const vendedorSelecionado = vendedores.find(
        (v) => v.id === vendedorId || v.uid === vendedorId
      );
      const vendedorResponsavelId = vendedorSelecionado
        ? vendedorSelecionado.uid || vendedorSelecionado.id
        : vendedorId || uidAtual || '';
      const vendedorResponsavelNome =
        vendedorSelecionado?.nome ||
        vendedorSelecionado?.displayName ||
        vendedorSelecionado?.email ||
        '';

      const etiquetaMeioContato = detectarEtiquetaMeioContato({
        meioContato,
        observacoes,
      });

      const empresaFinal =
        tipoPessoa === 'PJ'
          ? nomeFantasia.trim() || empresa.trim() || razaoSocial.trim()
          : empresa.trim();

      const payload = {
        nome: nome.trim(),
        email: email.trim(),
        telefone: telefoneNormalizado,
        telefoneFormatado,
        status,
        ...(status === 'Cliente' ? { tipo: 'cliente' } : { tipo: 'lead' }),
        tipoPessoa,
        cpf: tipoPessoa === 'PF' ? documentoFormatado : '',
        cnpj: tipoPessoa === 'PJ' ? documentoFormatado : '',
        documento: documentoFormatado,
        documentoDigitos,
        razaoSocial: tipoPessoa === 'PJ' ? razaoSocial.trim() : '',
        nomeFantasia: tipoPessoa === 'PJ' ? nomeFantasia.trim() : '',
        cargo: cargo.trim(),
        empresa: empresaFinal,
        vendedorResponsavelId,
        vendedorResponsavelNome,
        meioContato: meioContato.trim() || etiquetaMeioContato,
        etiquetaMeioContato,
        endereco: enderecoFinal,
        enderecoDetalhado,
        observacoes: observacoes.trim(),
      };

      await onSalvar(payload, Boolean(contatoInicial?.id));
    } finally {
      setSalvando(false);
    }
  }

  const inputClass =
    'w-full h-9 px-2.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900/80 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all';
  const labelClass =
    'block text-[11px] font-semibold !text-slate-600 dark:!text-slate-300 mb-1';
  const sectionTitleClass =
    'text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={contatoInicial?.id ? 'Editar Contato' : 'Novo Contato'}
      icon={contatoInicial?.id ? <Pencil size={15} /> : <Plus size={15} />}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800">
            <h3 className="text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 m-0">
              Tipo de Pessoa e Documento
            </h3>

            <div className="flex items-center gap-2">
              {ehAdmin && contatoInicial?.id && (
                <button
                  type="button"
                  onClick={handleVerAuditoriaContato}
                  title="Ver auditoria deste contato"
                  aria-label="Ver auditoria deste contato"
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:text-emerald-600 hover:border-emerald-200 hover:bg-emerald-50 dark:text-slate-400 dark:hover:text-emerald-300 dark:hover:border-emerald-500/30 dark:hover:bg-emerald-500/15 transition-colors"
                >
                  <ShieldCheck size={15} />
                </button>
              )}

              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setTipoPessoa('PF')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${tipoPessoa === 'PF'
                      ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-300'
                    }`}
                >
                  Pessoa Física (CPF)
                </button>
                <button
                  type="button"
                  onClick={() => setTipoPessoa('PJ')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${tipoPessoa === 'PJ'
                      ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-300'
                    }`}
                >
                  Pessoa Jurídica (CNPJ)
                </button>
              </div>
            </div>
          </div>

          {tipoPessoa === 'PF' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>CPF</label>
                <input
                  type="text"
                  value={cpf}
                  onChange={(e) => setCpf(formatarCpf(e.target.value))}
                  className={inputClass}
                  placeholder="000.000.000-00"
                  inputMode="numeric"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <div>
                <label className={labelClass}>CNPJ</label>
                <input
                  type="text"
                  value={cnpj}
                  onChange={(e) => setCnpj(formatarCnpj(e.target.value))}
                  className={inputClass}
                  placeholder="00.000.000/0000-00"
                  inputMode="numeric"
                />
              </div>
              <div>
                <label className={labelClass}>Razão Social</label>
                <input
                  type="text"
                  value={razaoSocial}
                  onChange={(e) => setRazaoSocial(e.target.value)}
                  className={inputClass}
                  placeholder="Ex: Agropecuária Monte Alegre Ltda"
                />
              </div>
              <div>
                <label className={labelClass}>Nome Fantasia</label>
                <input
                  type="text"
                  value={nomeFantasia}
                  onChange={(e) => {
                    setNomeFantasia(e.target.value);
                    if (!empresa) setEmpresa(e.target.value);
                  }}
                  className={inputClass}
                  placeholder="Ex: Sítio Monte Alegre"
                />
              </div>
            </div>
          )}
        </div>

        <div>
          <h3 className={sectionTitleClass}>Dados Pessoais</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div>
              <label className={labelClass}>Nome Completo *</label>
              <input
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                className={inputClass}
                placeholder="Ex: João Silva"
                required
              />
            </div>
            <div>
              <label className={labelClass}>E-mail *</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
                placeholder="joao@empresa.com"
                required
              />
            </div>
            <div>
              <label className={labelClass}>Telefone (DDD + Número)</label>
              <input
                type="text"
                value={telefone}
                onChange={(e) => setTelefone(formatarTelefonePadrao(e.target.value))}
                className={inputClass}
                placeholder="(75) 99999-9999"
                inputMode="tel"
              />
            </div>
            <div>
              <label className={labelClass}>Cargo</label>
              <input
                type="text"
                value={cargo}
                onChange={(e) => setCargo(e.target.value)}
                className={inputClass}
                placeholder="Ex: Gerente Comercial"
              />
            </div>
          </div>
        </div>

        <div>
          <h3 className={sectionTitleClass}>Dados Profissionais e Atendimento</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div>
              <label className={labelClass}>Empresa</label>
              <input
                type="text"
                value={empresa}
                onChange={(e) => setEmpresa(e.target.value)}
                className={inputClass}
                placeholder="Ex: Agro Plus"
              />
            </div>

            <div>
              <label className={labelClass}>Vendedor Responsável</label>
              <select
                value={vendedorId}
                onChange={(e) => setVendedorId(e.target.value)}
                className={inputClass}
              >
                <option value="">Selecione o vendedor...</option>
                {vendedores.map((v) => {
                  const valorOpcao = v.uid || v.id;
                  return (
                    <option key={v.id} value={valorOpcao}>
                      {v.nome || v.email} ({v.role || 'vendedor'})
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className={labelClass}>Meio de Contato</label>
              <select
                value={meioContato}
                onChange={(e) => setMeioContato(e.target.value)}
                className={inputClass}
              >
                <option value="">Detectar automático</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Instagram">Instagram</option>
                <option value="Telegram">Telegram</option>
                <option value="Outro">Outro</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className={inputClass}
              >
                <option value="Novo">Novo</option>
                <option value="Em Atendimento">Em Atendimento</option>
                <option value="Cliente">Cliente</option>
              </select>
            </div>
          </div>

          <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Etiqueta aplicada automaticamente:</span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${classeEtiquetaCanal(
                etiquetaAutomatica
              )}`}
            >
              <Tag size={10} />
              {etiquetaAutomatica}
            </span>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800">
            <h3 className="text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 flex items-center gap-1.5 m-0">
              <MapPin size={12} /> Endereço Completo (ViaCEP)
            </h3>
            {buscandoCep && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <Loader2 size={12} className="animate-spin" /> Buscando CEP...
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div>
              <label className={labelClass}>CEP</label>
              <input
                type="text"
                value={cep}
                onChange={(e) => handleCepChange(e.target.value)}
                onBlur={() => consultarViaCep(cep, false)}
                className={inputClass}
                placeholder="00000-000"
                inputMode="numeric"
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>Logradouro / Rua</label>
              <input
                type="text"
                value={logradouro}
                onChange={(e) => setLogradouro(e.target.value)}
                className={inputClass}
                placeholder="Ex: Av. Getúlio Vargas"
              />
            </div>

            <div>
              <label className={labelClass}>Número</label>
              <input
                type="text"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                className={inputClass}
                placeholder="Ex: 1200"
              />
            </div>

            <div>
              <label className={labelClass}>Complemento</label>
              <input
                type="text"
                value={complemento}
                onChange={(e) => setComplemento(e.target.value)}
                className={inputClass}
                placeholder="Ex: Galpão B"
              />
            </div>

            <div>
              <label className={labelClass}>Bairro</label>
              <input
                type="text"
                value={bairro}
                onChange={(e) => setBairro(e.target.value)}
                className={inputClass}
                placeholder="Ex: Centro"
              />
            </div>

            <div>
              <label className={labelClass}>Cidade</label>
              <input
                type="text"
                value={cidade}
                onChange={(e) => setCidade(e.target.value)}
                className={inputClass}
                placeholder="Ex: Feira de Santana"
              />
            </div>

            <div>
              <label className={labelClass}>UF</label>
              <input
                type="text"
                value={estado}
                onChange={(e) => setEstado(e.target.value.toUpperCase().slice(0, 2))}
                className={inputClass}
                placeholder="BA"
                maxLength={2}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 mt-2.5">
            <div>
              <label className={labelClass}>Ponto de Referência (opcional)</label>
              <input
                type="text"
                value={pontoReferencia}
                onChange={(e) => setPontoReferencia(e.target.value)}
                className={inputClass}
                placeholder="Ex: Próximo ao posto / entrada da fazenda"
              />
            </div>
            <div>
              <label className={labelClass}>Localização (opcional)</label>
              <input
                type="text"
                value={localizacao}
                onChange={(e) => setLocalizacao(e.target.value)}
                className={inputClass}
                placeholder="Link do Google Maps ou coordenadas (ex: -12.266, -38.966)"
              />
            </div>
          </div>
        </div>

        <div>
          <h3 className={sectionTitleClass}>Anotações</h3>
          <textarea
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            rows={2}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900/80 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all"
            placeholder="Anotações relevantes sobre este contato..."
          />
        </div>

        <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80 dark:border-slate-800 mt-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={salvando}
            className="h-9 px-4 text-xs bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 rounded-lg font-semibold transition-colors disabled:opacity-60"
          >
            {salvando
              ? 'Salvando...'
              : contatoInicial?.id
                ? 'Salvar Alterações'
                : 'Criar Contato'}
          </button>
        </div>
      </form>
    </Modal>
  );
}