/**
 * @fileoverview Página de Configurações do Nexus Hub.
 *
 * Responsabilidades:
 * - Gerenciar dados da conta do usuário e resumo empresarial.
 * - Conduzir o cadastro e edição progressiva da empresa em 4 etapas (dados, contato/endereço, redes e pagamento simulado).
 * - Permitir alteração de senha e preferências visuais/experimentais da empresa (tema e gadget de cotação do boi gordo).
 *
 * @module pages/Configuracoes
 */

import { useState } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import {
  atualizarEmpresa,
  concluirCadastroEmpresa,
  formatarCNPJ,
  formatarTelefoneBR,
} from '@/services/empresaService';
import { atualizarPerfilUsuario } from '@/services/usuarioService';
import PageHeader from '@/components/ui/PageHeader';
import toast from 'react-hot-toast';
import {
  Building,
  User,
  Save,
  Settings,
  Trash2,
  Shield,
  Sun,
  Moon,
  MapPin,
  Globe,
  CreditCard,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Check,
  UserCheck,
  ArrowUpRight,
} from 'lucide-react';
import { updatePassword } from 'firebase/auth';
import { auth } from '@/firebase-config';
import {
  UFS_COTACAO_BOI,
  salvarConfiguracaoCotacaoBoi,
} from '@/services/cotacaoBoiService';

const ETAPAS_EMPRESA = [
  { id: 1, titulo: 'Dados da Empresa', curto: 'Empresa', icon: Building },
  { id: 2, titulo: 'Contato e Endereço', curto: 'Contato', icon: MapPin },
  { id: 3, titulo: 'Redes Sociais', curto: 'Redes', icon: Globe },
  { id: 4, titulo: 'Pagamento', curto: 'Pagamento', icon: CreditCard },
];

/**
 * Componente principal de Configurações da conta, empresa e preferências.
 *
 * @returns {JSX.Element}
 */
export default function Configuracoes() {
  const { user, dadosUsuario, dadosEmpresa, cadastroEmpresaCompleto } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const location = useLocation();

  const isAdminEmpresa = String(dadosUsuario?.role || '').toLowerCase() === 'admin';

  const [abaAtiva, setAbaAtiva] = useState('conta');
  const [etapaEmpresa, setEtapaEmpresa] = useState(1);

  // Estados da Conta
  const [nomePerfil, setNomePerfil] = useState('');
  const [emailPerfil, setEmailPerfil] = useState('');
  const [salvandoPerfil, setSalvandoPerfil] = useState(false);

  // Estados da Empresa — Etapa 1: Dados da Empresa
  const [nomeEmpresa, setNomeEmpresa] = useState('');
  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [segmento, setSegmento] = useState('');
  const [descricaoEmpresa, setDescricaoEmpresa] = useState('');
  const [quantidadeUsuarios, setQuantidadeUsuarios] = useState('1 a 5');

  // Estados da Empresa — Etapa 2: Contato e Endereço
  const [responsavel, setResponsavel] = useState('');
  const [telefoneContato, setTelefoneContato] = useState('');
  const [whatsappContato, setWhatsappContato] = useState('');
  const [cep, setCep] = useState('');
  const [logradouro, setLogradouro] = useState('');
  const [numeroEndereco, setNumeroEndereco] = useState('');
  const [complemento, setComplemento] = useState('');
  const [bairro, setBairro] = useState('');
  const [cidade, setCidade] = useState('');
  const [estado, setEstado] = useState('');

  // Estados da Empresa — Etapa 3: Redes Sociais e Site
  const [possuiSite, setPossuiSite] = useState(false);
  const [siteUrl, setSiteUrl] = useState('');
  const [possuiInstagram, setPossuiInstagram] = useState(false);
  const [instagramUrl, setInstagramUrl] = useState('');

  // Estados da Empresa — Etapa 4: Forma de Pagamento (Fictício, escolhido na hora)
  const [formaPagamento, setFormaPagamento] = useState('');
  const [titularCartao, setTitularCartao] = useState('');
  const [finalCartao, setFinalCartao] = useState('');
  const [salvandoEmpresa, setSalvandoEmpresa] = useState(false);

  // Estados de Segurança
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [salvandoSenha, setSalvandoSenha] = useState(false);

  // Estados de Preferências / Experimento da Empresa (Cotação do Boi)
  const [gadgetBoiAtivo, setGadgetBoiAtivo] = useState(false);
  const [gadgetBoiUf, setGadgetBoiUf] = useState('BA');
  const [salvandoGadgetBoi, setSalvandoGadgetBoi] = useState(false);

  const abaQuery = searchParams.get('aba') || location.state?.aba;
  const abaSolicitada = ['conta', 'empresa', 'seguranca', 'preferencias'].includes(abaQuery)
    ? abaQuery
    : !cadastroEmpresaCompleto && dadosUsuario?.empresaId ? 'empresa' : null;
  const [origemAba, setOrigemAba] = useState(null);
  if (origemAba?.key !== location.key || origemAba?.aba !== abaSolicitada) {
    setOrigemAba({ key: location.key, aba: abaSolicitada });
    if (abaSolicitada) setAbaAtiva(abaSolicitada);
  }

  const [origemFormulario, setOrigemFormulario] = useState(null);
  if (!origemFormulario || origemFormulario.user !== user ||
      origemFormulario.dadosUsuario !== dadosUsuario || origemFormulario.dadosEmpresa !== dadosEmpresa) {
    setOrigemFormulario({ user, dadosUsuario, dadosEmpresa });
    if (user?.email) {
      setEmailPerfil(user.email);
    }
    if (dadosUsuario) {
      setNomePerfil(dadosUsuario.nome || '');
    }
    if (dadosEmpresa) {
      setNomeEmpresa(dadosEmpresa.nome || '');
      setRazaoSocial(dadosEmpresa.razaoSocial || dadosEmpresa.nome || '');
      setNomeFantasia(dadosEmpresa.nomeFantasia || '');
      setCnpj(formatarCNPJ(dadosEmpresa.cnpj || ''));
      setSegmento(dadosEmpresa.segmento || '');
      setDescricaoEmpresa(dadosEmpresa.descricao || '');
      setQuantidadeUsuarios(dadosEmpresa.quantidadeUsuarios || '1 a 5');

      setResponsavel(dadosEmpresa.responsavel || dadosUsuario?.nome || '');
      setTelefoneContato(formatarTelefoneBR(dadosEmpresa.telefone || ''));
      setWhatsappContato(formatarTelefoneBR(dadosEmpresa.whatsapp || dadosEmpresa.telefone || ''));

      const end = dadosEmpresa.enderecoObj || {};
      setCep(end.cep || '');
      setLogradouro(
        end.logradouro || (typeof dadosEmpresa.endereco === 'string' ? dadosEmpresa.endereco : '')
      );
      setNumeroEndereco(end.numero || '');
      setComplemento(end.complemento || '');
      setBairro(end.bairro || '');
      setCidade(end.cidade || dadosEmpresa.cidade || '');
      setEstado(end.estado || dadosEmpresa.estado || '');

      const temSite = Boolean(dadosEmpresa.possuiSite ?? dadosEmpresa.site);
      const temInsta = Boolean(dadosEmpresa.possuiInstagram ?? dadosEmpresa.instagram);
      setPossuiSite(temSite);
      setSiteUrl(dadosEmpresa.site || '');
      setPossuiInstagram(temInsta);
      setInstagramUrl(dadosEmpresa.instagram || '');

      setFormaPagamento(dadosEmpresa.formaPagamento || '');

      if (dadosEmpresa.pagamentoSimulado?.titularCartao) {
        setTitularCartao(dadosEmpresa.pagamentoSimulado.titularCartao);
      }
      if (dadosEmpresa.pagamentoSimulado?.finalCartao) {
        setFinalCartao(dadosEmpresa.pagamentoSimulado.finalCartao);
      }

      const configBoi = dadosEmpresa.gadgetsConfig?.cotacaoBoi;
      setGadgetBoiAtivo(Boolean(configBoi?.ativo));
      setGadgetBoiUf(String(configBoi?.uf || dadosEmpresa.estado || 'BA').toUpperCase());
    }
  }

  /**
   * Valida os campos obrigatórios de uma etapa do cadastro progressivo da empresa.
   *
   * @param {number} etapa - Número da etapa (1 a 4).
   * @returns {boolean} `true` se válida, `false` caso contrário.
   */
  function validarEtapaAtual(etapa) {
    if (etapa === 1) {
      if (!razaoSocial.trim()) {
        toast.error('Informe a Razão Social da empresa.');
        return false;
      }
      if (!nomeFantasia.trim()) {
        toast.error('Informe o Nome Fantasia.');
        return false;
      }
      if (cnpj.replace(/\D/g, '').length !== 14) {
        toast.error('Informe um CNPJ válido com 14 dígitos.');
        return false;
      }
      if (!segmento) {
        toast.error('Selecione o segmento da empresa.');
        return false;
      }
      if (!descricaoEmpresa.trim()) {
        toast.error('Informe a descrição da empresa conforme o CNPJ.');
        return false;
      }
      return true;
    }

    if (etapa === 2) {
      if (!responsavel.trim()) {
        toast.error('Informe o nome do Responsável Administrador.');
        return false;
      }
      if (telefoneContato.replace(/\D/g, '').length < 10) {
        toast.error('Informe um telefone de contato válido.');
        return false;
      }
      if (whatsappContato.replace(/\D/g, '').length < 10) {
        toast.error('Informe um WhatsApp de contato válido.');
        return false;
      }
      if (
        !cep.trim() ||
        !logradouro.trim() ||
        !numeroEndereco.trim() ||
        !bairro.trim() ||
        !cidade.trim() ||
        !estado.trim()
      ) {
        toast.error('Preencha todos os campos obrigatórios do endereço.');
        return false;
      }
      return true;
    }

    if (etapa === 3) {
      if (possuiSite && !siteUrl.trim()) {
        toast.error('Informe o endereço do site ou desmarque a opção.');
        return false;
      }
      if (possuiInstagram && !instagramUrl.trim()) {
        toast.error('Informe o @ ou link do Instagram ou desmarque a opção.');
        return false;
      }
      return true;
    }

    if (etapa === 4 && !formaPagamento) {
      toast.error('Escolha uma forma de pagamento (PIX, Cartão de Crédito ou Boleto).');
      return false;
    }

    return true;
  }

  /**
   * Avança para a próxima etapa após validar a etapa atual.
   *
   * @returns {void}
   */
  function handleAvancarEtapa() {
    if (!validarEtapaAtual(etapaEmpresa)) return;
    setEtapaEmpresa((prev) => Math.min(ETAPAS_EMPRESA.length, prev + 1));
  }

  /**
   * Retorna para a etapa anterior do cadastro da empresa.
   *
   * @returns {void}
   */
  function handleVoltarEtapa() {
    setEtapaEmpresa((prev) => Math.max(1, prev - 1));
  }

  /**
   * Permite navegar diretamente entre etapas já concluídas, já salvas ou imediatamente seguinte válida.
   *
   * @param {number} idDestino - ID da etapa de destino.
   * @returns {void}
   */
  function handleSelecionarEtapaDireta(idDestino) {
    if (idDestino <= etapaEmpresa || cadastroEmpresaCompleto) {
      setEtapaEmpresa(idDestino);
      return;
    }
    if (validarEtapaAtual(etapaEmpresa) && idDestino === etapaEmpresa + 1) {
      setEtapaEmpresa(idDestino);
    }
  }

  /**
   * Salva alterações do perfil do usuário (e do responsável da empresa quando for admin).
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  async function handleSalvarPerfil(e) {
    e.preventDefault();
    if (!user?.uid) return;
    setSalvandoPerfil(true);

    const resultadoUser = await atualizarPerfilUsuario(user.uid, { nome: nomePerfil.trim() });

    let resultadoEmpresa = { sucesso: true };
    if (dadosUsuario?.role === 'admin' && dadosUsuario?.empresaId) {
      resultadoEmpresa = await atualizarEmpresa(dadosUsuario.empresaId, {
        responsavel: nomePerfil.trim(),
        responsavelAdministradorId: user.uid,
      });
    }

    if (resultadoUser.sucesso && resultadoEmpresa.sucesso) {
      toast.success('Perfil atualizado!');
    } else {
      toast.error('Erro ao atualizar perfil.');
    }
    setSalvandoPerfil(false);
  }

  /**
   * Avança entre etapas ou persiste os dados completos da empresa no Firestore.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  async function handleSalvarEmpresa(e) {
    e.preventDefault();
    if (!dadosUsuario?.empresaId) return;

    if (etapaEmpresa < ETAPAS_EMPRESA.length) {
      handleAvancarEtapa();
      return;
    }

    if (
      !validarEtapaAtual(1) ||
      !validarEtapaAtual(2) ||
      !validarEtapaAtual(3) ||
      !validarEtapaAtual(4)
    ) {
      return;
    }

    const cnpjLimpo = cnpj.replace(/\D/g, '');
    setSalvandoEmpresa(true);

    const enderecoResumo = [
      logradouro.trim(),
      numeroEndereco.trim(),
      complemento.trim(),
      bairro.trim(),
      cidade.trim() && estado.trim()
        ? `${cidade.trim()}/${estado.trim().toUpperCase()}`
        : cidade.trim() || estado.trim(),
      cep.trim() ? `CEP ${cep.trim()}` : '',
    ]
      .filter(Boolean)
      .join(', ');

    const payload = {
      nome: nomeFantasia.trim() || razaoSocial.trim() || nomeEmpresa.trim(),
      razaoSocial: razaoSocial.trim() || nomeEmpresa.trim(),
      nomeFantasia: nomeFantasia.trim() || nomeEmpresa.trim(),
      cnpj: formatarCNPJ(cnpjLimpo),
      segmento,
      descricao: descricaoEmpresa.trim(),
      quantidadeUsuarios,
      responsavel: responsavel.trim(),
      ...(dadosUsuario?.role === 'admin' && user?.uid
        ? { responsavelAdministradorId: user.uid }
        : {}),
      telefone: formatarTelefoneBR(telefoneContato),
      whatsapp: formatarTelefoneBR(whatsappContato),
      endereco: enderecoResumo,
      cidade: cidade.trim(),
      estado: estado.trim().toUpperCase(),
      enderecoObj: {
        cep: cep.trim(),
        logradouro: logradouro.trim(),
        numero: numeroEndereco.trim(),
        complemento: complemento.trim(),
        bairro: bairro.trim(),
        cidade: cidade.trim(),
        estado: estado.trim().toUpperCase(),
      },
      possuiSite,
      site: possuiSite ? siteUrl.trim() : '',
      possuiInstagram,
      instagram: possuiInstagram ? instagramUrl.trim() : '',
      formaPagamento,
      pagamentoSimulado: {
        metodo: formaPagamento,
        ambiente: 'ficticio_teste',
        ...(formaPagamento === 'credito'
          ? {
              titularCartao: titularCartao.trim() || 'Titular Demo',
              finalCartao: finalCartao.replace(/\D/g, '').slice(-4) || '4242',
            }
          : {}),
      },
    };

    const resultado = cadastroEmpresaCompleto
      ? await atualizarEmpresa(dadosUsuario.empresaId, payload)
      : await concluirCadastroEmpresa(dadosUsuario.empresaId, payload);

    if (resultado.sucesso) {
      toast.success(
        cadastroEmpresaCompleto
          ? 'Dados da empresa atualizados!'
          : 'Cadastro concluído e forma de pagamento registrada!'
      );
      setEtapaEmpresa(1);
    } else {
      toast.error('Erro ao salvar dados da empresa.');
    }
    setSalvandoEmpresa(false);
  }

  /**
   * Atualiza a senha do usuário autenticado no Firebase Auth.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  async function handleSalvarSenha(e) {
    e.preventDefault();
    if (novaSenha !== confirmarSenha) {
      return toast.error('As senhas não coincidem.');
    }
    if (novaSenha.length < 6) {
      return toast.error('A senha deve ter pelo menos 6 caracteres.');
    }

    setSalvandoSenha(true);
    try {
      if (auth.currentUser) {
        await updatePassword(auth.currentUser, novaSenha);
        toast.success('Senha atualizada com sucesso!');
        setNovaSenha('');
        setConfirmarSenha('');
      }
    } catch {
      toast.error('Erro ao atualizar senha. Talvez seja necessário fazer login novamente.');
    } finally {
      setSalvandoSenha(false);
    }
  }

  /**
   * Alterna o tema da interface caso difira do tema selecionado.
   *
   * @param {'light'|'dark'} temaDesejado
   * @returns {void}
   */
  function handleSelecionarTema(temaDesejado) {
    if (theme !== temaDesejado) {
      toggleTheme();
    }
  }

  /**
   * Salva na empresa a preferência experimental do gadget de cotação do boi gordo.
   *
   * @async
   * @param {import('react').FormEvent} e
   * @returns {Promise<void>}
   */
  async function handleSalvarGadgetBoi(e) {
    e.preventDefault();
    if (!isAdminEmpresa || !dadosUsuario?.empresaId) return;

    setSalvandoGadgetBoi(true);
    const res = await salvarConfiguracaoCotacaoBoi(dadosUsuario.empresaId, {
      ativo: gadgetBoiAtivo,
      uf: gadgetBoiUf,
    });
    setSalvandoGadgetBoi(false);

    if (res.sucesso) {
      toast.success('Preferência do gadget salva para a empresa!');
    } else {
      toast.error(res.erro || 'Erro ao salvar preferência do gadget.');
    }
  }

  const containerClass =
    'w-full min-h-full overflow-y-auto overflow-x-hidden flex flex-col px-4 sm:px-6 lg:px-7 py-4 sm:py-5 pb-24 md:pb-8 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left space-y-4';

  const inputClass =
    'w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all';

  const labelClass =
    'block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1';

  const btnPrimaryClass =
    'bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 shadow-2xs cursor-pointer';

  const btnSecondaryClass =
    'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer';

  const abas = [
    { id: 'conta', label: 'Conta', icon: <User size={15} /> },
    { id: 'empresa', label: 'Empresa', icon: <Building size={15} /> },
    { id: 'seguranca', label: 'Segurança', icon: <Shield size={15} /> },
    { id: 'preferencias', label: 'Preferências', icon: <Settings size={15} /> },
  ];

  const opcoesPagamento = [
    {
      id: 'pix',
      titulo: 'PIX',
      detalhe: 'Aprovação simulada imediata • Chave/QR Code demonstrativo',
    },
    {
      id: 'credito',
      titulo: 'Cartão de Crédito',
      detalhe: 'Cobrança recorrente fictícia • Dados apenas para teste',
    },
    {
      id: 'boleto',
      titulo: 'Boleto Bancário',
      detalhe: 'Geração de linha digitável fictícia • Vencimento em 3 dias úteis',
    },
  ];

  const nomeEmpresaResumo =
    dadosEmpresa?.nomeFantasia || dadosEmpresa?.nome || dadosEmpresa?.razaoSocial || nomeEmpresa || '-';
  const responsavelResumo =
    dadosEmpresa?.responsavel || responsavel || dadosUsuario?.nome || nomePerfil || '-';
  const cnpjResumo = dadosEmpresa?.cnpj ? formatarCNPJ(dadosEmpresa.cnpj) : cnpj || '-';
  const perfilContaResumo = dadosUsuario?.role || dadosUsuario?.cargo || 'Usuário';
  const ehMesmaPessoaAdmin =
    dadosUsuario?.role === 'admin' ||
    (nomePerfil.trim() &&
      responsavelResumo !== '-' &&
      nomePerfil.trim().toLowerCase() === responsavelResumo.trim().toLowerCase());

  return (
    <div className={containerClass}>
      <PageHeader
        icon={<Settings size={18} />}
        title="Configurações"
        subtitle="Gerencie sua conta, informações da empresa e preferências do sistema."
      />

      {/* Abas */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 bg-slate-100 dark:bg-[#0b192c] border border-slate-200/80 dark:border-slate-800 p-1 rounded-xl w-full md:w-fit shrink-0">
        {abas.map((aba) => {
          const ativa = abaAtiva === aba.id;
          return (
            <button
              key={aba.id}
              type="button"
              onClick={() => setAbaAtiva(aba.id)}
              className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                ativa
                  ? 'bg-white dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shadow-2xs border border-emerald-200/70 dark:border-emerald-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {aba.icon} {aba.label}
            </button>
          );
        })}
      </div>

      {/* Conteúdo da Aba */}
      <div className="bg-white dark:bg-[#0b192c] border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 sm:p-6 shadow-2xs shrink-0">
        {/* ABA: Conta */}
        {abaAtiva === 'conta' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    <UserCheck size={14} className="text-emerald-600 dark:text-emerald-400" />
                    <span>Conta Empresarial e Responsável</span>
                  </div>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 capitalize">
                    {ehMesmaPessoaAdmin ? 'Responsável Admin' : perfilContaResumo}
                  </span>
                </div>

                <div className="text-xs sm:text-sm space-y-1 text-slate-600 dark:text-slate-300">
                  <p>
                    <strong className="font-semibold text-slate-800 dark:text-slate-100">
                      Responsável Administrador:
                    </strong>{' '}
                    {responsavelResumo}
                  </p>
                  {!ehMesmaPessoaAdmin && (
                    <p>
                      <strong className="font-semibold text-slate-800 dark:text-slate-100">
                        Usuário Logado:
                      </strong>{' '}
                      {nomePerfil || '-'} ({emailPerfil || '-'})
                    </p>
                  )}
                  {ehMesmaPessoaAdmin && (
                    <p>
                      <strong className="font-semibold text-slate-800 dark:text-slate-100">
                        E-mail de Acesso:
                      </strong>{' '}
                      {emailPerfil || '-'}
                    </p>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 flex flex-col justify-between gap-2.5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      <Building size={14} className="text-emerald-600 dark:text-emerald-400" />
                      <span>Dados da Empresa</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAbaAtiva('empresa')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300 cursor-pointer"
                    >
                      Gerenciar <ArrowUpRight size={13} />
                    </button>
                  </div>

                  <div className="text-xs sm:text-sm space-y-1 text-slate-600 dark:text-slate-300">
                    <p>
                      <strong className="font-semibold text-slate-800 dark:text-slate-100">
                        Empresa:
                      </strong>{' '}
                      {nomeEmpresaResumo}
                    </p>
                    <p>
                      <strong className="font-semibold text-slate-800 dark:text-slate-100">
                        CNPJ:
                      </strong>{' '}
                      {cnpjResumo}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <form onSubmit={handleSalvarPerfil} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>
                    {ehMesmaPessoaAdmin
                      ? 'Nome Completo (Responsável Administrador)'
                      : 'Nome Completo'}
                  </label>
                  <input
                    type="text"
                    value={nomePerfil}
                    onChange={(e) => setNomePerfil(e.target.value)}
                    className={inputClass}
                    required
                  />
                </div>
                <div>
                  <label className={labelClass}>E-mail da Conta (Não editável)</label>
                  <input
                    type="email"
                    value={emailPerfil}
                    disabled
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-100 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 cursor-not-allowed"
                  />
                </div>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 mt-4">
                <button
                  type="button"
                  onClick={() =>
                    toast('Para excluir a conta definitivamente, entre em contato com o suporte.')
                  }
                  className="text-red-600 hover:text-red-500 dark:text-red-400 text-xs sm:text-sm font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 size={15} /> Excluir Conta
                </button>
                <button type="submit" disabled={salvandoPerfil} className={btnPrimaryClass}>
                  <Save size={15} /> {salvandoPerfil ? 'Salvando...' : 'Salvar Alterações'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ABA: Empresa (Cadastro Progressivo em 4 Etapas) */}
        {abaAtiva === 'empresa' && (
          <form onSubmit={handleSalvarEmpresa} className="space-y-5">
            {!cadastroEmpresaCompleto && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-500/35 bg-amber-50/90 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs sm:text-sm text-amber-950 dark:text-amber-200 flex items-center justify-between gap-2 flex-wrap">
                <span>
                  Conclua as <strong>4 etapas</strong> abaixo para ativar completamente o Nexus.
                </span>
                <span className="text-xs font-bold tabular-nums">
                  Etapa {etapaEmpresa} de {ETAPAS_EMPRESA.length}
                </span>
              </div>
            )}

            {/* Barra de Progresso / Stepper */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              {ETAPAS_EMPRESA.map((etapa) => {
                const Icone = etapa.icon;
                const concluida = etapa.id < etapaEmpresa || cadastroEmpresaCompleto;
                const atual = etapa.id === etapaEmpresa;

                return (
                  <button
                    key={etapa.id}
                    type="button"
                    onClick={() => handleSelecionarEtapaDireta(etapa.id)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      atual
                        ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200 shadow-2xs'
                        : concluida
                        ? 'border-emerald-200/80 dark:border-emerald-500/25 bg-slate-50/70 dark:bg-slate-900/50 text-slate-700 dark:text-slate-200 hover:border-emerald-400'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/30 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                        atual
                          ? 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950'
                          : concluida
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {concluida && !atual ? <Check size={13} /> : etapa.id}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold truncate flex items-center gap-1.5">
                        <Icone size={13} className="shrink-0" />
                        <span className="truncate">{etapa.titulo}</span>
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* ETAPA 1: Dados da Empresa */}
            {etapaEmpresa === 1 && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>Razão Social *</label>
                    <input
                      type="text"
                      value={razaoSocial}
                      onChange={(e) => {
                        setRazaoSocial(e.target.value);
                        if (!nomeFantasia) setNomeEmpresa(e.target.value);
                      }}
                      className={inputClass}
                      placeholder="Ex: Empresa Exemplo LTDA"
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Nome Fantasia *</label>
                    <input
                      type="text"
                      value={nomeFantasia}
                      onChange={(e) => {
                        setNomeFantasia(e.target.value);
                        setNomeEmpresa(e.target.value);
                      }}
                      className={inputClass}
                      placeholder="Ex: Nexus Agro"
                    />
                  </div>

                  <div>
                    <label className={labelClass}>CNPJ (Formatado) *</label>
                    <input
                      type="text"
                      value={cnpj}
                      onChange={(e) => setCnpj(formatarCNPJ(e.target.value))}
                      className={inputClass}
                      placeholder="00.000.000/0000-00"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Segmento *</label>
                      <select
                        value={segmento}
                        onChange={(e) => setSegmento(e.target.value)}
                        className={inputClass}
                      >
                        <option value="">Selecione...</option>
                        <option value="Tecnologia">Tecnologia</option>
                        <option value="Varejo">Varejo</option>
                        <option value="Serviços">Serviços</option>
                        <option value="Saúde">Saúde</option>
                        <option value="Educação">Educação</option>
                        <option value="Agronegócio">Agronegócio</option>
                        <option value="Outros">Outros</option>
                      </select>
                    </div>

                    <div>
                      <label className={labelClass}>Usuários no Nexus *</label>
                      <select
                        value={quantidadeUsuarios}
                        onChange={(e) => setQuantidadeUsuarios(e.target.value)}
                        className={inputClass}
                      >
                        <option value="1">1 usuário</option>
                        <option value="1 a 5">1 a 5 usuários</option>
                        <option value="6 a 15">6 a 15 usuários</option>
                        <option value="16 a 50">16 a 50 usuários</option>
                        <option value="50+">Mais de 50 usuários</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <label className={labelClass}>Descrição da Empresa (conforme CNPJ) *</label>
                  <textarea
                    rows={3}
                    value={descricaoEmpresa}
                    onChange={(e) => setDescricaoEmpresa(e.target.value)}
                    className={inputClass}
                    placeholder="Descreva a atividade principal da empresa conforme o CNPJ..."
                  />
                </div>
              </div>
            )}

            {/* ETAPA 2: Contato e Endereço */}
            {etapaEmpresa === 2 && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className={labelClass}>Responsável Administrador *</label>
                    <input
                      type="text"
                      value={responsavel}
                      onChange={(e) => setResponsavel(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Telefone de Contato *</label>
                    <input
                      type="text"
                      value={telefoneContato}
                      onChange={(e) => setTelefoneContato(formatarTelefoneBR(e.target.value))}
                      className={inputClass}
                      placeholder="(75)3622-4810"
                    />
                  </div>

                  <div>
                    <label className={labelClass}>WhatsApp de Contato *</label>
                    <input
                      type="text"
                      value={whatsappContato}
                      onChange={(e) => setWhatsappContato(formatarTelefoneBR(e.target.value))}
                      className={inputClass}
                      placeholder="(75)99999-9999"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-6 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="sm:col-span-1 md:col-span-1">
                    <label className={labelClass}>CEP *</label>
                    <input
                      type="text"
                      value={cep}
                      onChange={(e) => setCep(e.target.value)}
                      className={inputClass}
                      placeholder="44000-000"
                    />
                  </div>

                  <div className="sm:col-span-2 md:col-span-3">
                    <label className={labelClass}>Logradouro / Rua *</label>
                    <input
                      type="text"
                      value={logradouro}
                      onChange={(e) => setLogradouro(e.target.value)}
                      className={inputClass}
                      placeholder="Av. / Rua..."
                    />
                  </div>

                  <div className="sm:col-span-1 md:col-span-1">
                    <label className={labelClass}>Número *</label>
                    <input
                      type="text"
                      value={numeroEndereco}
                      onChange={(e) => setNumeroEndereco(e.target.value)}
                      className={inputClass}
                      placeholder="100"
                    />
                  </div>

                  <div className="sm:col-span-2 md:col-span-1">
                    <label className={labelClass}>Complemento</label>
                    <input
                      type="text"
                      value={complemento}
                      onChange={(e) => setComplemento(e.target.value)}
                      className={inputClass}
                      placeholder="Sala / Bloco"
                    />
                  </div>

                  <div className="sm:col-span-1 md:col-span-2">
                    <label className={labelClass}>Bairro *</label>
                    <input
                      type="text"
                      value={bairro}
                      onChange={(e) => setBairro(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div className="sm:col-span-1 md:col-span-3">
                    <label className={labelClass}>Cidade *</label>
                    <input
                      type="text"
                      value={cidade}
                      onChange={(e) => setCidade(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div className="sm:col-span-1 md:col-span-1">
                    <label className={labelClass}>UF *</label>
                    <input
                      type="text"
                      maxLength={2}
                      value={estado}
                      onChange={(e) => setEstado(e.target.value.toUpperCase())}
                      className={inputClass}
                      placeholder="BA"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* ETAPA 3: Redes Sociais */}
            {etapaEmpresa === 3 && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <label className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={possuiSite}
                        onChange={(e) => setPossuiSite(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>A empresa possui site?</span>
                    </label>

                    {possuiSite && (
                      <div>
                        <label className={labelClass}>Endereço do Site (URL)</label>
                        <input
                          type="text"
                          value={siteUrl}
                          onChange={(e) => setSiteUrl(e.target.value)}
                          className={inputClass}
                          placeholder="https://www.suaempresa.com.br"
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <label className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={possuiInstagram}
                        onChange={(e) => setPossuiInstagram(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <span>A empresa possui Instagram?</span>
                    </label>

                    {possuiInstagram && (
                      <div>
                        <label className={labelClass}>Endereço / @ do Instagram</label>
                        <input
                          type="text"
                          value={instagramUrl}
                          onChange={(e) => setInstagramUrl(e.target.value)}
                          className={inputClass}
                          placeholder="@suaempresa ou https://instagram.com/suaempresa"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ETAPA 4: Forma de Pagamento (Simulação Fictícia — Escolhida na Hora) */}
            {etapaEmpresa === 4 && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Escolha a forma de pagamento para ativação do plano
                  </p>
                  <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    Ambiente fictício de teste
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {opcoesPagamento.map((opcao) => {
                    const selecionada = formaPagamento === opcao.id;
                    return (
                      <button
                        key={opcao.id}
                        type="button"
                        aria-pressed={selecionada}
                        onClick={() => setFormaPagamento(opcao.id)}
                        className={`text-left p-3.5 rounded-xl border-2 transition-all flex flex-col justify-between gap-1.5 cursor-pointer ${
                          selecionada
                            ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-500/10 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-emerald-300'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="text-sm font-bold">{opcao.titulo}</span>
                          {selecionada && (
                            <CheckCircle2
                              size={16}
                              className="text-emerald-600 dark:text-emerald-400"
                            />
                          )}
                        </div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {opcao.detalhe}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {formaPagamento === 'credito' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className={labelClass}>Nome no Cartão (Fictício)</label>
                      <input
                        type="text"
                        value={titularCartao}
                        onChange={(e) => setTitularCartao(e.target.value)}
                        className={inputClass}
                        placeholder="Ex: JOAO SILVA"
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Últimos 4 Dígitos (Fictício)</label>
                      <input
                        type="text"
                        maxLength={4}
                        value={finalCartao}
                        onChange={(e) => setFinalCartao(e.target.value.replace(/\D/g, ''))}
                        className={inputClass}
                        placeholder="4242"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Rodapé de Navegação do Stepper */}
            <div className="flex flex-wrap justify-between items-center gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                {etapaEmpresa > 1 ? (
                  <button type="button" onClick={handleVoltarEtapa} className={btnSecondaryClass}>
                    <ChevronLeft size={15} /> Anterior
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      toast('A exclusão da empresa deve ser confirmada pelo administrador principal.')
                    }
                    className="text-red-600 hover:text-red-500 dark:text-red-400 text-xs sm:text-sm font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Trash2 size={15} /> Excluir Empresa
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {etapaEmpresa < ETAPAS_EMPRESA.length ? (
                  <button
                    type="button"
                    onClick={handleAvancarEtapa}
                    className={btnPrimaryClass}
                  >
                    Próximo <ChevronRight size={15} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={salvandoEmpresa || !formaPagamento}
                    className={btnPrimaryClass}
                  >
                    <Save size={15} />{' '}
                    {salvandoEmpresa
                      ? 'Salvando...'
                      : cadastroEmpresaCompleto
                      ? 'Salvar Alterações'
                      : 'Concluir Cadastro e Ativar'}
                  </button>
                )}
              </div>
            </div>
          </form>
        )}

        {/* ABA: Segurança */}
        {abaAtiva === 'seguranca' && (
          <form onSubmit={handleSalvarSenha} className="space-y-4 max-w-md">
            <div>
              <label className={labelClass}>Nova Senha</label>
              <input
                type="password"
                value={novaSenha}
                onChange={(e) => setNovaSenha(e.target.value)}
                className={inputClass}
                required
                minLength={6}
                placeholder="Mínimo de 6 caracteres"
              />
            </div>
            <div>
              <label className={labelClass}>Confirmar Nova Senha</label>
              <input
                type="password"
                value={confirmarSenha}
                onChange={(e) => setConfirmarSenha(e.target.value)}
                className={inputClass}
                required
                minLength={6}
                placeholder="Repita a nova senha"
              />
            </div>
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 mt-4">
              <button type="submit" disabled={salvandoSenha} className={btnPrimaryClass}>
                <Save size={15} /> {salvandoSenha ? 'Salvando...' : 'Atualizar Senha'}
              </button>
            </div>
          </form>
        )}

        {/* ABA: Preferências */}
        {abaAtiva === 'preferencias' && (
          <div className="space-y-6">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                Aparência
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                Escolha o tema do sistema.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-w-lg">
                <button
                  type="button"
                  onClick={() => handleSelecionarTema('light')}
                  className={`py-3.5 px-4 rounded-xl border-2 transition-all flex flex-col items-center gap-2 cursor-pointer ${
                    theme === 'light'
                      ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 hover:border-emerald-300 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Sun
                    size={22}
                    className={
                      theme === 'light'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400'
                    }
                  />
                  <span className="text-xs sm:text-sm font-semibold">Claro</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelecionarTema('dark')}
                  className={`py-3.5 px-4 rounded-xl border-2 transition-all flex flex-col items-center gap-2 cursor-pointer ${
                    theme === 'dark'
                      ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 hover:border-emerald-300 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Moon
                    size={22}
                    className={
                      theme === 'dark'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400'
                    }
                  />
                  <span className="text-xs sm:text-sm font-semibold">Escuro</span>
                </button>
              </div>
            </div>

            {/* Experimento da Empresa: Gadget Cotação do Boi Gordo */}
            <form
              onSubmit={handleSalvarGadgetBoi}
              className="pt-5 border-t border-slate-100 dark:border-slate-800 max-w-xl space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Experimentos da Empresa: Cotação do Boi Gordo
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Exibe no Dashboard um cartão experimental com referência da arroba por UF.
                  </p>
                </div>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                  Experimental
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <label className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gadgetBoiAtivo}
                    disabled={!isAdminEmpresa}
                    onChange={(e) => setGadgetBoiAtivo(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Exibir no Dashboard</span>
                </label>

                <div>
                  <label className={labelClass}>Praça / UF de referência</label>
                  <select
                    value={gadgetBoiUf}
                    disabled={!isAdminEmpresa}
                    onChange={(e) => setGadgetBoiUf(e.target.value)}
                    className={`${inputClass} h-9 py-1`}
                  >
                    {UFS_COTACAO_BOI.map((item) => (
                      <option key={item.uf} value={item.uf}>
                        {item.uf} — {item.nome}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {!isAdminEmpresa ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Apenas o administrador da empresa pode alterar esta preferência.
                </p>
              ) : (
                <div className="pt-1">
                  <button
                    type="submit"
                    disabled={salvandoGadgetBoi}
                    className={btnPrimaryClass}
                  >
                    <Save size={15} />{' '}
                    {salvandoGadgetBoi ? 'Salvando...' : 'Salvar Preferência do Gadget'}
                  </button>
                </div>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
