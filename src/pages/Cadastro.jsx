/**
 * @fileoverview Cadastro público com verificação de e-mail, provisionamento backend
 * e vinculação por convite.
 *
 * @module pages/Cadastro
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    criarContaComEmpresa,
    concluirProvisionamentoPublico,
    obterCadastroPendente,
    obterEsperaReenvioVerificacao,
    obterEsperaVerificacaoRetomada,
    solicitarVerificacaoRetomada,
    atualizarVerificacaoRetomada,
    retomarCadastroEmpresarial,
    reenviarEmailVerificacao,
    retomarAceiteConvite,
} from '../services/authService';
import { useAuth } from '@/hooks/useAuth';
import { auth } from '../firebase-config';
import AuthLayout from '../components/layouts/AuthLayout';
import {
    Mail,
    Lock,
    Eye,
    EyeOff,
    Building,
    User,
    CheckCircle2,
    AlertCircle,
    Ticket,
} from 'lucide-react';

/**
 * Componente de formulário para criação de conta de utilizador e empresa,
 * com suporte a token de convite via query string (`?token=` ou `?convite=`).
 *
 * @returns {JSX.Element}
 */
export default function Cadastro() {
    const {
        user: usuarioSessao,
        loading: authCarregando,
        onboardingStatus,
        onboardingLoading,
        onboardingError,
        refreshOnboardingStatus,
    } = useAuth();
    const [searchParams] = useSearchParams();
    const tokenConviteUrl = (
        searchParams.get('token') ||
        searchParams.get('convite') ||
        ''
    ).trim();
    const cadastroRetomadaInicial = !tokenConviteUrl && usuarioSessao?.uid
        ? obterCadastroPendente(usuarioSessao.uid)
        : null;

    const [nome, setNome] = useState('');
    const [nomeEmpresa, setNomeEmpresa] = useState('');
    const [email, setEmail] = useState('');
    const [senha, setSenha] = useState('');
    const [confirmarSenha, setConfirmarSenha] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [erro, setErro] = useState('');
    const [loading, setLoading] = useState(false);
    const [etapaVerificacaoAtiva, setEtapaVerificacaoAtiva] = useState(false);
    const [etapaConviteAtiva, setEtapaConviteAtiva] = useState(false);
    const [mensagemVerificacao, setMensagemVerificacao] = useState('');
    const [usuarioPendente, setUsuarioPendente] = useState(null);
    const [nomeRetomada, setNomeRetomada] = useState(() => cadastroRetomadaInicial?.nome || usuarioSessao?.displayName || '');
    const [empresaRetomada, setEmpresaRetomada] = useState(() => cadastroRetomadaInicial?.nomeEmpresa || '');
    const [segmentoRetomada, setSegmentoRetomada] = useState(() => cadastroRetomadaInicial?.segmento || 'Outros');
    const [erroRetomada, setErroRetomada] = useState('');
    const [feedbackRetomada, setFeedbackRetomada] = useState(null);
    const [, atualizarContagemRetomada] = useState(0);
    const operacaoVerificacao = useRef(null);
    const [esperaReenvioMs, setEsperaReenvioMs] = useState(
        () => auth.currentUser?.uid ? obterEsperaReenvioVerificacao(auth.currentUser.uid) : 0
    );
    const navigate = useNavigate();
    const cadastroPendenteSalvo = cadastroRetomadaInicial;
    const etapaVerificacao = etapaVerificacaoAtiva || Boolean(cadastroPendenteSalvo) ||
        (Boolean(tokenConviteUrl) && Boolean(usuarioSessao?.uid)) || etapaConviteAtiva;
    const usuarioVerificacao = usuarioPendente || usuarioSessao || auth.currentUser;
    const solicitouRetomada = searchParams.get('retomar') === '1';
    // Uma conta recém-criada permanece na etapa de verificação, mesmo com a
    // sessão Auth restaurada. A retomada só assume o controle sem pendência.
    const fluxoRetomada = !tokenConviteUrl && Boolean(usuarioSessao?.uid) && !etapaVerificacao;
    const emVerificacaoRetomada = fluxoRetomada && onboardingStatus === 'email_verification_required';
    const esperaRetomada = emVerificacaoRetomada ? obterEsperaVerificacaoRetomada(usuarioSessao.uid) : 0;
    const contandoEsperaRetomada = esperaRetomada > 0;
    const feedbackAtual = feedbackRetomada?.usuario === usuarioSessao ? feedbackRetomada : null;

    useEffect(() => {
        if (!contandoEsperaRetomada) return undefined;
        const timer = window.setInterval(() => atualizarContagemRetomada((valor) => valor + 1), 1000);
        return () => window.clearInterval(timer);
    }, [contandoEsperaRetomada]);

    useEffect(() => {
        if (!etapaVerificacao) return undefined;
        const timer = window.setInterval(() => {
            setEsperaReenvioMs(usuarioVerificacao?.uid ? obterEsperaReenvioVerificacao(usuarioVerificacao.uid) : 0);
        }, 1000);
        return () => window.clearInterval(timer);
    }, [etapaVerificacao, usuarioVerificacao?.uid]);

    const senhasDiferentes = confirmarSenha.length > 0 && senha !== confirmarSenha;
    const senhasIguais = confirmarSenha.length > 0 && senha === confirmarSenha;

    /**
     * Valida os campos e inicia o cadastro ou o fluxo independente de convite.
     *
     * @async
     * @param {import('react').FormEvent} e - Evento de submissão do formulário.
     * @returns {Promise<void>}
     */
    async function handleSubmit(e) {
        e.preventDefault();
        setErro('');

        if (authCarregando) {
            setErro('Aguarde a restauração da sessão antes de continuar.');
            return;
        }

        if (senha.length < 6) {
            return setErro('A senha deve ter no mínimo 6 caracteres.');
        }
        if (senha !== confirmarSenha) {
            return setErro('As senhas não coincidem.');
        }

        setLoading(true);
        try {
            const resultado = await criarContaComEmpresa(
                nomeEmpresa.trim(),
                nome.trim(),
                'Outros',
                email.trim(),
                senha,
                tokenConviteUrl
            );
            if (resultado?.etapa === 'verificacao') {
                setUsuarioPendente(usuarioSessao || auth.currentUser);
                setEtapaVerificacaoAtiva(true);
                setEsperaReenvioMs(obterEsperaReenvioVerificacao((usuarioSessao || auth.currentUser)?.uid));
                setMensagemVerificacao(resultado.mensagem || (resultado.emailVerificado
                    ? 'Seu e-mail já está confirmado. Continue para concluir o cadastro.'
                    : 'Enviamos um link de confirmação para o seu e-mail.'));
                return;
            }
            if (resultado?.etapa === 'verificacao_convite') {
                setUsuarioPendente(auth.currentUser);
                setEtapaConviteAtiva(true);
                setEtapaVerificacaoAtiva(true);
                setMensagemVerificacao(resultado.emailVerificado
                    ? 'Seu e-mail está confirmado. Continue para concluir o aceite do convite.'
                    : 'Enviamos um link de verificação. Depois de confirmar, volte a este link para concluir o aceite.');
                return;
            }
            if (resultado?.sucesso) {
                navigate('/app');
            } else {
                setErro(
                    resultado?.mensagem ||
                    resultado?.erro ||
                    'Erro ao criar conta. Verifique os dados.'
                );
            }
        } catch {
            setErro('Erro ao criar conta. Verifique os dados e tente novamente.');
        } finally {
            setLoading(false);
        }
    }

    async function handleRetomarCadastro(e) {
        e.preventDefault();
        setErroRetomada('');
        if (!usuarioSessao?.uid) {
            setErroRetomada('Sua sessão não está disponível. Entre novamente para continuar.');
            return;
        }
        if (onboardingStatus !== 'owner_ready') {
            setErroRetomada('Esta identidade ainda não está elegível para concluir o cadastro.');
            return;
        }
        setLoading(true);
        try {
            const resultado = await retomarCadastroEmpresarial(usuarioSessao, {
                nome: nomeRetomada,
                nomeEmpresa: empresaRetomada,
                segmento: segmentoRetomada,
            });
            if (auth.currentUser !== usuarioSessao) return;
            if (resultado.sucesso) {
                refreshOnboardingStatus();
                navigate('/app');
                return;
            }
            if (resultado.status === 401) {
                setErroRetomada('Sua sessão expirou ou mudou. Entre novamente para retomar com segurança.');
            } else if (resultado.status === 403 || resultado.estado === 'email_verification_required') {
                setErroRetomada('Confirme o e-mail e atualize o estado antes de concluir o cadastro.');
                refreshOnboardingStatus();
            } else if (resultado.estado) {
                setErroRetomada(resultado.mensagem || 'Esta identidade não pode concluir o cadastro neste momento.');
            } else {
                setErroRetomada(resultado.mensagem || 'Não foi possível concluir o cadastro. Os dados foram preservados.');
            }
        } finally {
            setLoading(false);
        }
    }

    async function handleVerificacaoRetomada(acao) {
        const usuario = usuarioSessao;
        if (!emVerificacaoRetomada || auth.currentUser !== usuario || onboardingLoading ||
            operacaoVerificacao.current?.usuario === usuario) return;

        const operacao = { usuario, acao };
        operacaoVerificacao.current = operacao;
        setFeedbackRetomada(operacao);
        try {
            const resultado = acao === 'enviar'
                ? await solicitarVerificacaoRetomada(usuario)
                : await atualizarVerificacaoRetomada(usuario);
            if (auth.currentUser !== usuario || operacaoVerificacao.current !== operacao) return;

            let mensagem;
            if (!resultado.sucesso) {
                mensagem = resultado.erro === 'aguarde_reenvio'
                    ? 'Aguarde antes de solicitar outro e-mail.'
                    : resultado.mensagem || 'Aguarde a solicitação em andamento.';
            } else if (acao === 'confirmar') {
                mensagem = resultado.emailVerificado
                    ? 'E-mail confirmado. Validando o cadastro...'
                    : 'O e-mail ainda não está confirmado. Abra o link recebido e tente novamente.';
            } else {
                mensagem = resultado.jaVerificado
                    ? 'A confirmação foi detectada. Selecione “Já confirmei o e-mail” para continuar.'
                    : 'Solicitação de verificação enviada. Confira sua caixa de entrada e a pasta de spam.';
            }
            setFeedbackRetomada({ usuario, mensagem, erro: !resultado.sucesso });
            if ((acao === 'confirmar' && resultado.sucesso) || resultado.estado) refreshOnboardingStatus();
        } finally {
            if (operacaoVerificacao.current === operacao) operacaoVerificacao.current = null;
        }
    }

    function renderRetomada() {
        if (authCarregando || (onboardingLoading && !emVerificacaoRetomada)) {
            return <p role="status" className="text-sm text-slate-600 dark:text-slate-300">Validando sua sessão e a elegibilidade do cadastro...</p>;
        }
        if (onboardingError) {
            return (
                <div className="space-y-4 text-left">
                    <p className="text-sm text-slate-600 dark:text-slate-300">Não foi possível validar o estado do cadastro. Nenhuma autorização foi concedida.</p>
                    <button type="button" onClick={refreshOnboardingStatus} className="min-h-[44px] w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white">Tentar novamente</button>
                </div>
            );
        }
        if (onboardingStatus === 'email_verification_required') {
            const verificando = onboardingLoading || Boolean(feedbackAtual?.acao);
            return (
                <div className="space-y-4 text-left">
                    <p className="text-sm text-slate-600 dark:text-slate-300">Confirme o e-mail de <strong>{usuarioSessao.email}</strong> para continuar.</p>
                    <button type="button" onClick={() => handleVerificacaoRetomada('enviar')} disabled={verificando || esperaRetomada > 0} className="min-h-[44px] w-full rounded-lg border border-emerald-600 px-4 py-2.5 text-sm font-semibold text-emerald-700 disabled:opacity-60 dark:text-emerald-400">
                        {feedbackAtual?.acao === 'enviar' ? 'Enviando confirmação...' : esperaRetomada ? `Enviar novamente em ${Math.ceil(esperaRetomada / 1000)} s` : 'Enviar ou reenviar e-mail de confirmação'}
                    </button>
                    <button type="button" onClick={() => handleVerificacaoRetomada('confirmar')} disabled={verificando} className="min-h-[44px] w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                        {feedbackAtual?.acao === 'confirmar' || onboardingLoading ? 'Verificando...' : 'JÁ CONFIRMEI O E-MAIL'}
                    </button>
                    {feedbackAtual?.mensagem && <p role={feedbackAtual.erro ? 'alert' : 'status'} className="text-sm text-slate-600 dark:text-slate-300">{feedbackAtual.mensagem}</p>}
                </div>
            );
        }
        if (onboardingStatus !== 'owner_ready') {
            const mensagens = {
                invite_required: 'Esta identidade deve entrar por um convite empresarial.',
                pending_authorization: 'O cadastro aguarda autorização administrativa.',
                already_provisioned: 'O vínculo empresarial já foi concluído e será reconciliado antes do acesso.',
                blocked: 'Esta identidade está bloqueada para cadastro empresarial.',
                review_required: 'O estado da identidade requer revisão antes de continuar.',
            };
            return <p role="alert" className="text-sm text-slate-600 dark:text-slate-300">{mensagens[onboardingStatus] || 'O cadastro empresarial não está disponível para esta identidade.'}</p>;
        }
        return (
            <form onSubmit={handleRetomarCadastro} className="space-y-3.5 text-left">
                <div>
                    <label className={labelClass}>Nome Completo</label>
                    <div className="relative">
                        <User className={iconClass} size={16} />
                        <input type="text" autoComplete="name" value={nomeRetomada} onChange={(e) => setNomeRetomada(e.target.value)} maxLength={160} className={inputNormal} required />
                    </div>
                </div>
                <div>
                    <label className={labelClass}>Nome da Empresa</label>
                    <div className="relative">
                        <Building className={iconClass} size={16} />
                        <input type="text" autoComplete="organization" value={empresaRetomada} onChange={(e) => setEmpresaRetomada(e.target.value)} maxLength={160} className={inputNormal} required />
                    </div>
                </div>
                <div>
                    <label className={labelClass}>E-mail da sessão</label>
                    <div className="relative">
                        <Mail className={iconClass} size={16} />
                        <input type="email" value={usuarioSessao.email || ''} readOnly aria-readonly="true" className={`${inputNormal} cursor-not-allowed opacity-70`} />
                    </div>
                </div>
                <div>
                    <label className={labelClass}>Segmento</label>
                    <select value={segmentoRetomada} onChange={(e) => setSegmentoRetomada(e.target.value)} className={`${inputNormal} pl-3`}>
                        <option value="Outros">Outros</option>
                    </select>
                </div>
                {erroRetomada && <p role="alert" className="text-xs font-medium text-red-500">{erroRetomada}</p>}
                <button type="submit" disabled={loading} className="min-h-[44px] w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{loading ? 'Concluindo...' : 'CONCLUIR CADASTRO'}</button>
            </form>
        );
    }

    async function handleContinuarAposVerificacao() {
        const usuario = usuarioVerificacao;
        if (!usuario) {
            setMensagemVerificacao('Sua sessão expirou. Entre com a conta criada para retomar o cadastro.');
            return;
        }

        setLoading(true);
        setMensagemVerificacao(tokenConviteUrl ? 'Verificando a sessão e concluindo o aceite...' : 'Verificando o e-mail e concluindo o cadastro...');
        try {
            if (tokenConviteUrl) {
                const resultadoConvite = await retomarAceiteConvite(usuario, nome || usuario.displayName || '', tokenConviteUrl);
                if (resultadoConvite.sucesso && resultadoConvite.convite) {
                    navigate('/app');
                    return;
                }
                setMensagemVerificacao(resultadoConvite.etapa === 'verificacao'
                    ? 'O e-mail ainda não aparece como confirmado. Abra o link recebido e tente novamente.'
                    : resultadoConvite.mensagem || 'Não foi possível concluir o aceite. O convite e a conta foram preservados para nova tentativa.');
                return;
            }
            const resultado = await concluirProvisionamentoPublico(usuario);
            if (resultado.sucesso) {
                navigate('/app');
                return;
            }
            if (resultado.status === 401) {
                setMensagemVerificacao('Sua sessão expirou ou não é válida. Entre pelo login para retomar; seus dados pendentes foram preservados.');
            } else if (resultado.status === 403 && resultado.erro === 'email_nao_verificado') {
                setMensagemVerificacao('O e-mail ainda não aparece como confirmado. Abra o link recebido e tente novamente.');
            } else if (resultado.status === 403) {
                setMensagemVerificacao(resultado.mensagem || 'Esta conta não pode iniciar um cadastro público.');
            } else if (resultado.status === 409) {
                setMensagemVerificacao('O servidor encontrou um cadastro ou provisionamento existente. Nenhuma nova empresa foi criada; entre novamente ou procure suporte para verificar o estado.');
            } else if (resultado.status === 503) {
                setMensagemVerificacao('O serviço está temporariamente indisponível. Seus dados foram preservados; tente novamente em instantes.');
            } else if (resultado.status === 500) {
                setMensagemVerificacao('O servidor não confirmou o provisionamento. Seus dados foram preservados para nova tentativa.');
            } else {
                setMensagemVerificacao(resultado.mensagem || 'Não foi possível confirmar o provisionamento. Tente novamente.');
            }
        } catch {
            setMensagemVerificacao('Não foi possível confirmar o provisionamento. Seus dados foram preservados para nova tentativa.');
        } finally {
            setLoading(false);
        }
    }

    async function handleReenviarVerificacao() {
        const usuario = usuarioVerificacao;
        if (!usuario) {
            setMensagemVerificacao('Entre com a conta criada para reenviar a verificação.');
            return;
        }

        setLoading(true);
        try {
            if (tokenConviteUrl) {
                const resultadoConvite = await retomarAceiteConvite(usuario, nome || usuario.displayName || '', tokenConviteUrl);
                if (resultadoConvite.sucesso && resultadoConvite.convite) {
                    navigate('/app');
                    return;
                }
                setMensagemVerificacao(resultadoConvite.etapa === 'verificacao'
                    ? 'Solicitação de verificação enviada. Confira sua caixa de entrada.'
                    : resultadoConvite.mensagem || 'Não foi possível reenviar a verificação agora.');
                return;
            }
            const resultado = await reenviarEmailVerificacao(usuario);
            setMensagemVerificacao(resultado.jaVerificado
                ? 'A confirmação foi detectada. Selecione “Já confirmei o e-mail” para continuar.'
                : resultado.sucesso
                    ? 'Enviamos outro link de confirmação. Confira sua caixa de entrada.'
                    : resultado.esperaMs
                        ? 'Aguarde antes de solicitar outro e-mail.'
                        : resultado.mensagem || 'Não foi possível reenviar o e-mail agora.');
            setEsperaReenvioMs(obterEsperaReenvioVerificacao(usuario.uid));
        } finally {
            setLoading(false);
        }
    }

    const inputBase =
        'min-h-[44px] w-full bg-slate-50/70 dark:bg-slate-900/65 border rounded-lg py-2.5 pl-10 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 transition-all';
    const inputNormal = `${inputBase} pr-4 border-slate-300 dark:border-slate-700/90 focus:ring-emerald-500 focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900`;
    const labelClass =
        'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1';
    const iconClass =
        'absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none';

    const confirmInputClass = senhasDiferentes
        ? `${inputBase} pr-10 border-red-400 dark:border-red-500/80 focus:ring-red-500/40 focus:border-red-500 focus:bg-white dark:focus:bg-slate-900`
        : senhasIguais
            ? `${inputBase} pr-10 border-emerald-400 dark:border-emerald-500/80 focus:ring-emerald-500/40 focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900`
            : `${inputBase} pr-10 border-slate-300 dark:border-slate-700/90 focus:ring-emerald-500 focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900`;

    return (
        <AuthLayout
            leftTitle="Crie sua Conta"
            leftDescription="Já tem uma conta? Faça login para acessar todos os seus recursos e continuar de onde parou."
            linkText="Fazer Login"
            linkTo={tokenConviteUrl ? `/login?token=${encodeURIComponent(tokenConviteUrl)}` : '/login'}
        >
            {authCarregando ? (
                <p role="status" className="text-sm text-slate-600 dark:text-slate-300">Carregando sessão...</p>
            ) : solicitouRetomada && !usuarioSessao && !tokenConviteUrl ? (
                <p role="alert" className="text-sm text-slate-600 dark:text-slate-300">Entre com a identidade autorizada para retomar o cadastro empresarial.</p>
            ) : fluxoRetomada ? (
                <>
                    <div className="mb-6 text-left min-w-0">
                        <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mb-1">Retomar cadastro empresarial</h3>
                        <p className="text-slate-500 dark:text-slate-400 text-xs">A identidade autenticada será reutilizada. Nenhuma senha ou nova conta será solicitada.</p>
                    </div>
                    {renderRetomada()}
                </>
            ) : etapaVerificacao ? (
                <div className="space-y-4 text-left">
                    <div>
                        <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mb-1">
                            Confirme seu e-mail
                        </h3>
                        <p className="text-slate-600 dark:text-slate-300 text-sm">
                            Enviamos um link para <strong>{usuarioPendente?.email || usuarioSessao?.email || email}</strong>. Abra o link e volte aqui para concluir {tokenConviteUrl ? 'o aceite do convite' : 'o cadastro'}.
                        </p>
                    </div>
                    {tokenConviteUrl && !usuarioVerificacao?.displayName && (
                        <div>
                            <label className={labelClass}>Nome para o perfil</label>
                            <div className="relative">
                                <User className={iconClass} size={16} />
                                <input
                                    type="text"
                                    autoComplete="name"
                                    value={nome}
                                    onChange={(event) => setNome(event.target.value)}
                                    maxLength={160}
                                    className={inputNormal}
                                    placeholder="Seu nome completo"
                                    required
                                />
                            </div>
                        </div>
                    )}
                    {mensagemVerificacao && (
                        <p role="status" className="text-slate-600 dark:text-slate-300 text-xs break-words">
                            {mensagemVerificacao}
                        </p>
                    )}
                    <button
                        type="button"
                        onClick={handleContinuarAposVerificacao}
                        disabled={loading}
                        className="min-h-[44px] w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                    >
                        {loading ? 'Verificando...' : tokenConviteUrl ? 'CONTINUAR COM O CONVITE' : 'JÁ CONFIRMEI O E-MAIL'}
                    </button>
                    <button
                        type="button"
                        onClick={handleReenviarVerificacao}
                        disabled={loading || esperaReenvioMs > 0}
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200"
                    >
                        {esperaReenvioMs > 0
                            ? `Reenviar em ${Math.ceil(esperaReenvioMs / 1000)} s`
                            : 'REENVIAR E-MAIL DE VERIFICAÇÃO'}
                    </button>
                    <button
                        type="button"
                        onClick={() => navigate(tokenConviteUrl ? `/login?token=${encodeURIComponent(tokenConviteUrl)}` : '/login')}
                        className="w-full py-2 text-xs font-medium text-emerald-700 hover:text-emerald-600 dark:text-emerald-400"
                    >
                        Continuar depois pelo login
                    </button>
                </div>
            ) : (
                <>
            <div className="mb-4 sm:mb-5 text-left min-w-0">
                <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mb-1">
                    Preencha os dados abaixo
                </h3>
                <p className="text-slate-500 dark:text-slate-400 text-xs">
                    Cadastre-se para começar a usar o Nexus Hub.
                </p>
            </div>

            {tokenConviteUrl && (
                <div className="mb-3.5 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2">
                    <Ticket size={15} className="shrink-0" />
                    <span>
                        Convite detectado: use o mesmo e-mail convidado para vincular-se à empresa.
                    </span>
                </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3 sm:space-y-3.5 text-left">
                <div>
                    <label className={labelClass}>Nome Completo</label>
                    <div className="relative">
                        <User className={iconClass} size={16} />
                        <input
                            type="text"
                            autoComplete="name"
                            value={nome}
                            onChange={(e) => setNome(e.target.value)}
                            className={inputNormal}
                            placeholder="Seu nome completo"
                            required
                        />
                    </div>
                </div>

                <div>
                    <label className={labelClass}>
                        Nome da Empresa {tokenConviteUrl ? '(opcional via convite)' : ''}
                    </label>
                    <div className="relative">
                        <Building className={iconClass} size={16} />
                        <input
                            type="text"
                            autoComplete="organization"
                            value={nomeEmpresa}
                            onChange={(e) => setNomeEmpresa(e.target.value)}
                            className={inputNormal}
                            placeholder="Nome da sua empresa"
                            required={!tokenConviteUrl}
                        />
                    </div>
                </div>

                <div>
                    <label className={labelClass}>E-mail</label>
                    <div className="relative">
                        <Mail className={iconClass} size={16} />
                        <input
                            type="email"
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className={inputNormal}
                            placeholder="seu@email.com"
                            required
                        />
                    </div>
                </div>

                <div>
                    <label className={labelClass}>Senha</label>
                    <div className="relative">
                        <Lock className={iconClass} size={16} />
                        <input
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={senha}
                            onChange={(e) => setSenha(e.target.value)}
                            className={`${inputBase} pr-11 border-slate-300 dark:border-slate-700/90 focus:ring-emerald-500 focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-900`}
                            placeholder="Mínimo 6 caracteres"
                            required
                            minLength={6}
                        />
                        <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                            className="min-w-[36px] min-h-[36px] flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-emerald-600 dark:text-slate-500 dark:hover:text-emerald-400 transition-colors rounded-md"
                        >
                            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                    </div>
                </div>

                <div>
                    <label className={labelClass}>Confirmar Senha</label>
                    <div className="relative">
                        <Lock className={iconClass} size={16} />
                        <input
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={confirmarSenha}
                            onChange={(e) => setConfirmarSenha(e.target.value)}
                            className={confirmInputClass}
                            placeholder="Repita a senha"
                            required
                            minLength={6}
                        />
                        {senhasDiferentes && (
                            <AlertCircle
                                size={15}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-red-500 dark:text-red-400 pointer-events-none"
                            />
                        )}
                        {senhasIguais && (
                            <CheckCircle2
                                size={15}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-600 dark:text-emerald-400 pointer-events-none"
                            />
                        )}
                    </div>
                    {senhasDiferentes && (
                        <p className="text-red-500 dark:text-red-400 text-[11px] font-medium mt-1">
                            As senhas não coincidem.
                        </p>
                    )}
                    {senhasIguais && (
                        <p className="text-emerald-600 dark:text-emerald-400 text-[11px] font-medium mt-1">
                            As senhas coincidem.
                        </p>
                    )}
                </div>

                {erro && (
                    <p className="text-red-500 dark:text-red-400 text-xs font-medium break-words">
                        {erro}
                    </p>
                )}

                <button
                    type="submit"
                    disabled={loading || senhasDiferentes}
                    className="min-h-[44px] w-full bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 text-sm font-semibold py-2.5 rounded-lg transition-all duration-200 shadow-2xs mt-2 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                    {loading ? 'Criando conta...' : 'CRIAR CONTA'}
                </button>
            </form>
                </>
            )}
        </AuthLayout>
    );
}
