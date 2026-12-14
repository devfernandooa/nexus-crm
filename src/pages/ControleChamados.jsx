import { useListaPorEscopo } from '@/hooks/useListaPorEscopo';
import { useEffect, useMemo, useState } from 'react';
import {
    collection,
    doc,
    onSnapshot,
    query,
    serverTimestamp,
    updateDoc,
    where,
} from 'firebase/firestore';
import { db } from '@/firebase-config';
import { useAuth } from '@/hooks/useAuth';
import PageHeader from '@/components/ui/PageHeader';
import ModalAbrirChamado from '@/components/ajuda/ModalAbrirChamado';
import {
    LifeBuoy,
    Plus,
    Search,
    Clock,
    CheckCircle2,
    MessageSquarePlus,
    Filter,
} from 'lucide-react';
import toast from 'react-hot-toast';

const STATUS_CONFIG = {
    aberto: {
        label: 'Aberto',
        badgeClass:
            'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    },
    em_andamento: {
        label: 'Em andamento',
        badgeClass:
            'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    },
    resolvido: {
        label: 'Resolvido',
        badgeClass:
            'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    },
    fechado: {
        label: 'Fechado',
        badgeClass:
            'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    },
};

function formatarData(valor) {
    if (!valor) return 'Agora mesmo';
    const date = typeof valor.toDate === 'function' ? valor.toDate() : new Date(valor);
    if (Number.isNaN(date.getTime())) return 'Agora mesmo';
    return date.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export default function ControleChamados() {
    const { dadosUsuario } = useAuth();
    const isAdmin = String(dadosUsuario?.role || '').toLowerCase() === 'admin';
    const usuarioAtualId = dadosUsuario?.uid || dadosUsuario?.id || '';
    const [chamados, setChamados, loading] = useListaPorEscopo(
        dadosUsuario?.empresaId && usuarioAtualId &&
        JSON.stringify([dadosUsuario.empresaId, usuarioAtualId, isAdmin])
    );
    const [busca, setBusca] = useState('');
    const [filtroStatus, setFiltroStatus] = useState('todos');
    const [modalAberto, setModalAberto] = useState(false);
    const [respostasRascunho, setRespostasRascunho] = useState({});
    const [atualizandoId, setAtualizandoId] = useState(null);

    useEffect(() => {
        if (!dadosUsuario?.empresaId || !usuarioAtualId) return;

        const qChamados = isAdmin
            ? query(
                collection(db, 'chamados'),
                where('empresaId', '==', dadosUsuario.empresaId)
            )
            : query(
                collection(db, 'chamados'),
                where('empresaId', '==', dadosUsuario.empresaId),
                where('usuarioId', '==', usuarioAtualId)
            );

        const unsub = onSnapshot(
            qChamados,
            (snap) => {
                const lista = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
                lista.sort((a, b) => {
                    const msA = a.dataCriacao?.toMillis?.() || 0;
                    const msB = b.dataCriacao?.toMillis?.() || 0;
                    return msB - msA;
                });
                setChamados(lista);
            },
            (err) => {
                console.error('Erro ao escutar chamados:', err);
                toast.error('Não foi possível carregar os chamados.');
                setChamados([]);
            }
        );

        return () => unsub();
    }, [dadosUsuario?.empresaId, usuarioAtualId, isAdmin, setChamados]);

    const chamadosFiltrados = useMemo(() => {
        const termo = busca.trim().toLowerCase();
        return chamados.filter((item) => {
            const statusItem = String(item.status || 'aberto').toLowerCase();
            const bateStatus = filtroStatus === 'todos' || statusItem === filtroStatus;
            const bateBusca =
                !termo ||
                String(item.assunto || '').toLowerCase().includes(termo) ||
                String(item.descricao || '').toLowerCase().includes(termo) ||
                String(item.usuarioNome || '').toLowerCase().includes(termo) ||
                String(item.modulo || '').toLowerCase().includes(termo);
            return bateStatus && bateBusca;
        });
    }, [chamados, busca, filtroStatus]);

    async function handleAtualizarChamado(chamado, novoStatus) {
        if (!chamado?.id) return;
        setAtualizandoId(chamado.id);
        try {
            const textoResposta =
                respostasRascunho[chamado.id] !== undefined
                    ? respostasRascunho[chamado.id]
                    : chamado.respostaSuporte || '';

            await updateDoc(doc(db, 'chamados', chamado.id), {
                status: novoStatus,
                respostaSuporte: String(textoResposta).trim(),
                atualizadoEm: serverTimestamp(),
            });
            toast.success('Chamado atualizado!');
        } catch (err) {
            console.error('Erro ao atualizar chamado:', err);
            toast.error(err.message || 'Erro ao atualizar chamado.');
        } finally {
            setAtualizandoId(null);
        }
    }

    return (
        <div className="w-full min-h-full flex flex-col px-4 sm:px-6 lg:px-7 py-3.5 sm:py-4 pb-32 md:pb-12 bg-slate-50/60 dark:bg-slate-950 transition-colors text-left space-y-4 overflow-x-hidden">
            <PageHeader
                icon={<LifeBuoy size={18} />}
                title="Controle de Chamados"
                subtitle={
                    isAdmin
                        ? 'Triagem, resposta e acompanhamento dos chamados da equipe.'
                        : 'Acompanhe o status e as respostas dos seus chamados de suporte.'
                }
                action={
                    <button
                        type="button"
                        onClick={() => setModalAberto(true)}
                        className="bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors w-full md:w-auto justify-center"
                    >
                        <Plus size={15} /> Novo Chamado
                    </button>
                }
            />

            <div className="bg-white dark:bg-[#0b192c] p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
                <div className="relative flex-1">
                    <Search
                        size={15}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                        type="text"
                        value={busca}
                        onChange={(e) => setBusca(e.target.value)}
                        placeholder="Buscar por assunto, descrição, módulo ou solicitante..."
                        className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                </div>

                <div className="flex items-center gap-2">
                    <Filter size={14} className="text-slate-400 shrink-0" />
                    <select
                        value={filtroStatus}
                        onChange={(e) => setFiltroStatus(e.target.value)}
                        aria-label="Filtrar por status do chamado"
                        className="px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                        <option value="todos">Todos os status</option>
                        <option value="aberto">Aberto</option>
                        <option value="em_andamento">Em andamento</option>
                        <option value="resolvido">Resolvido</option>
                        <option value="fechado">Fechado</option>
                    </select>
                </div>
            </div>

            {loading ? (
                <div className="space-y-3 animate-pulse">
                    {[1, 2, 3].map((i) => (
                        <div key={i} className="h-28 bg-slate-200 dark:bg-slate-800 rounded-xl" />
                    ))}
                </div>
            ) : chamadosFiltrados.length > 0 ? (
                <div className="space-y-3">
                    {chamadosFiltrados.map((item) => {
                        const stKey = String(item.status || 'aberto').toLowerCase();
                        const stCfg = STATUS_CONFIG[stKey] || STATUS_CONFIG.aberto;
                        const respostaAtual =
                            respostasRascunho[item.id] !== undefined
                                ? respostasRascunho[item.id]
                                : item.respostaSuporte || '';

                        return (
                            <div
                                key={item.id}
                                className="bg-white dark:bg-[#0b192c] p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-3"
                            >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="space-y-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                                {item.assunto}
                                            </h2>
                                            <span
                                                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${stCfg.badgeClass}`}
                                            >
                                                {stCfg.label}
                                            </span>
                                            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                                {item.modulo || 'geral'}
                                            </span>
                                        </div>

                                        <p className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                                            <span>Solicitante: {item.usuarioNome || 'Usuário'}</span>
                                            <span>•</span>
                                            <span className="inline-flex items-center gap-1">
                                                <Clock size={11} /> {formatarData(item.dataCriacao)}
                                            </span>
                                            <span>•</span>
                                            <span>Prioridade: {item.prioridade || 'média'}</span>
                                        </p>
                                    </div>

                                    {isAdmin && (
                                        <select
                                            value={stKey}
                                            disabled={atualizandoId === item.id}
                                            onChange={(e) => handleAtualizarChamado(item, e.target.value)}
                                            aria-label="Alterar status do chamado"
                                            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
                                        >
                                            <option value="aberto">Aberto</option>
                                            <option value="em_andamento">Em andamento</option>
                                            <option value="resolvido">Resolvido</option>
                                            <option value="fechado">Fechado</option>
                                        </select>
                                    )}
                                </div>

                                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                                    {item.descricao}
                                </p>

                                {isAdmin ? (
                                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
                                        <input
                                            type="text"
                                            value={respostaAtual}
                                            onChange={(e) =>
                                                setRespostasRascunho((prev) => ({
                                                    ...prev,
                                                    [item.id]: e.target.value,
                                                }))
                                            }
                                            placeholder="Escreva uma resposta ou orientação para o solicitante..."
                                            className="flex-1 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                        />
                                        <button
                                            type="button"
                                            disabled={atualizandoId === item.id}
                                            onClick={() => handleAtualizarChamado(item, stKey)}
                                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                                        >
                                            <MessageSquarePlus size={13} />
                                            {atualizandoId === item.id ? 'Salvando...' : 'Salvar Resposta'}
                                        </button>
                                    </div>
                                ) : (
                                    item.respostaSuporte && (
                                        <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/20 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2">
                                            <CheckCircle2
                                                size={15}
                                                className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                                            />
                                            <div>
                                                <span className="font-bold">Resposta do suporte: </span>
                                                <span>{item.respostaSuporte}</span>
                                            </div>
                                        </div>
                                    )
                                )}
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="bg-white dark:bg-[#0b192c] p-8 rounded-xl border border-slate-200/90 dark:border-slate-800 text-center space-y-2">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Nenhum chamado encontrado.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        Clique em &ldquo;Novo Chamado&rdquo; para abrir uma solicitação de suporte.
                    </p>
                </div>
            )}

            <ModalAbrirChamado
                aberto={modalAberto}
                onClose={() => setModalAberto(false)}
                dadosUsuario={dadosUsuario}
            />
        </div>
    );
}
