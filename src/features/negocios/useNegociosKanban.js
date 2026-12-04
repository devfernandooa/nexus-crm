import { useState, useEffect, useMemo, useRef } from 'react';
import { escutarNegocios, atualizarNegocio, deletarNegocio } from '@/services/negocioService';
import { buscarConfiguracoesEmpresa } from '@/services/empresaService';
import { migrarFunilAntigo } from '@/utils/funilUtils';
import { CORES_FUNIL, obterCorPadraoId } from '@/constants/funilCores';
import toast from 'react-hot-toast';

const obterOrdemNegocio = (negocio) => {
    if (typeof negocio?.ordem === 'number' && !Number.isNaN(negocio.ordem)) {
        return negocio.ordem;
    }
    return negocio?.dataCriacao?.toMillis?.() || 0;
};

const ordenarPorEixoY = (lista = []) =>
    [...lista].sort((a, b) => {
        const diffOrdem = obterOrdemNegocio(a) - obterOrdemNegocio(b);
        if (diffOrdem !== 0) return diffOrdem;
        const dataA = a?.dataCriacao?.toMillis?.() || 0;
        const dataB = b?.dataCriacao?.toMillis?.() || 0;
        if (dataB !== dataA) return dataB - dataA;
        return String(a?.id || '').localeCompare(String(b?.id || ''));
    });

export function useNegociosKanban(empresaId, userRole, userId, usuario = null) {
    const [negocios, setNegocios] = useState([]);
    const [loading, setLoading] = useState(true);
    const [negocioDetalhes, setNegocioDetalhes] = useState(null);
    const [isConfirmOpen, setIsConfirmOpen] = useState(false);
    const [idParaDeletar, setIdParaDeletar] = useState(null);
    const [colunasDinamicas, setColunasDinamicas] = useState([]);
    const [loadingFunil, setLoadingFunil] = useState(true);

    const idsMigradosRef = useRef(new Set());

    // Carregar Funil Dinâmico
    useEffect(() => {
        if (!empresaId) {
            setLoadingFunil(false);
            return;
        }

        let ativo = true;
        setLoadingFunil(true);

        const carregarFunil = async () => {
            try {
                const res = await buscarConfiguracoesEmpresa(empresaId);
                if (!ativo) return;

                const etapasBrutas = res.dados?.etapasFunil || [];
                const etapasFormatadas = migrarFunilAntigo(etapasBrutas);

                const colunas = etapasFormatadas.map((etapa, index) => {
                    const corValida =
                        etapa.cor && CORES_FUNIL[etapa.cor]
                            ? etapa.cor
                            : obterCorPadraoId(etapa, index);

                    return {
                        id: etapa.id,
                        titulo: etapa.nome,
                        tipo: etapa.tipo,
                        cor: corValida,
                    };
                });

                setColunasDinamicas(colunas);
            } catch (error) {
                console.error('Erro ao carregar funil:', error);
            } finally {
                if (ativo) setLoadingFunil(false);
            }
        };

        carregarFunil();
        return () => {
            ativo = false;
        };
    }, [empresaId]);

    // Carregar Negócios em tempo real
    useEffect(() => {
        if (!empresaId || !userRole || !userId) {
            setLoading(false);
            return;
        }

        setLoading(true);
        const unsubscribe = escutarNegocios(empresaId, userRole, userId, (lista) => {
            setNegocios(lista);
            setLoading(false);
        });

        return () => unsubscribe();
    }, [empresaId, userRole, userId]);

    // Migração pontual de status legado (nome da etapa -> id/slug) sem re-disparos repetitivos
    useEffect(() => {
        if (colunasDinamicas.length === 0 || negocios.length === 0) return;

        const mapaMigracao = {};
        colunasDinamicas.forEach((c) => {
            if (c.titulo) mapaMigracao[c.titulo] = c.id;
            if (c.id) mapaMigracao[c.id] = c.id;
        });

        const candidatos = negocios.filter(
            (n) =>
                n?.id &&
                !idsMigradosRef.current.has(n.id) &&
                mapaMigracao[n.status] &&
                mapaMigracao[n.status] !== n.status
        );

        if (candidatos.length === 0) return;

        candidatos.forEach((n) => idsMigradosRef.current.add(n.id));

        const executarMigracao = async () => {
            const resultados = await Promise.all(
                candidatos.map((n) =>
                    atualizarNegocio(n.id, { status: mapaMigracao[n.status] }, usuario)
                )
            );
            const migradosComSucesso = resultados.filter((r) => r?.sucesso).length;
            if (migradosComSucesso > 0) {
                toast.success(`${migradosComSucesso} negócios atualizados para o novo funil!`);
            }
        };

        executarMigracao();
    }, [colunasDinamicas, negocios, usuario]);

    // KPIs baseados no TIPO da coluna
    const kpiData = useMemo(() => {
        if (colunasDinamicas.length === 0) {
            return { totalAberto: 0, totalGanho: 0, totalPerdido: 0 };
        }

        let idGanho = colunasDinamicas.find((c) => c.tipo === 'ganho')?.id;
        let idPerdido = colunasDinamicas.find((c) => c.tipo === 'perdido')?.id;

        if (!idGanho) idGanho = colunasDinamicas[colunasDinamicas.length - 2]?.id;
        if (!idPerdido) idPerdido = colunasDinamicas[colunasDinamicas.length - 1]?.id;

        const idsAberto = colunasDinamicas
            .filter((c) => c.id !== idGanho && c.id !== idPerdido)
            .map((c) => c.id);

        return {
            totalAberto: negocios
                .filter((n) => idsAberto.includes(n.status))
                .reduce((acc, c) => acc + Number(c.valor || 0), 0),
            totalGanho: negocios
                .filter((n) => n.status === idGanho)
                .reduce((acc, c) => acc + Number(c.valor || 0), 0),
            totalPerdido: negocios
                .filter((n) => n.status === idPerdido)
                .reduce((acc, c) => acc + Number(c.valor || 0), 0),
        };
    }, [negocios, colunasDinamicas]);

    // Agrupamento de Colunas ordenado no eixo Y incluindo Negócios Órfãos
    const colunasAgrupadas = useMemo(() => {
        if (colunasDinamicas.length === 0) return [];

        const idsValidos = new Set(colunasDinamicas.map((c) => c.id));

        const colunas = colunasDinamicas.map((coluna) => ({
            ...coluna,
            cards: ordenarPorEixoY(negocios.filter((n) => n.status === coluna.id)),
        }));

        const negociosOrfaos = ordenarPorEixoY(
            negocios.filter((negocio) => !idsValidos.has(negocio.status))
        );

        if (negociosOrfaos.length > 0) {
            colunas.push({
                id: 'sem-etapa',
                titulo: '⚠️ Sem Etapa',
                tipo: 'erro',
                cor: 'rose',
                isVirtual: true,
                cards: negociosOrfaos,
            });
        }

        return colunas;
    }, [negocios, colunasDinamicas]);

    const persistirOrdemColuna = async (cardsOrdenados, novoStatus = null) => {
        if (!Array.isArray(cardsOrdenados) || cardsOrdenados.length === 0) {
            return true;
        }

        const resultados = await Promise.all(
            cardsOrdenados.map((card, idx) => {
                const payload = { ordem: idx };
                if (novoStatus && card.status !== novoStatus) {
                    payload.status = novoStatus;
                }
                return atualizarNegocio(card.id, payload, usuario);
            })
        );

        return resultados.every((r) => r?.sucesso);
    };

    const handleDragEnd = async (result) => {
        const { source, destination, draggableId } = result;
        if (!destination) return;

        if (
            source.droppableId === destination.droppableId &&
            source.index === destination.index
        ) {
            return;
        }

        if (destination.droppableId === 'sem-etapa') {
            toast.error('Escolha uma etapa válida.');
            return;
        }

        const colunaOrigem = colunasAgrupadas.find((c) => c.id === source.droppableId);
        const colunaDestino = colunasAgrupadas.find((c) => c.id === destination.droppableId);
        if (!colunaOrigem || !colunaDestino) return;

        const negociosAnteriores = negocios;

        // Reordenar na mesma coluna (eixo Y)
        if (source.droppableId === destination.droppableId) {
            const cardsColuna = [...(colunaOrigem.cards || [])];
            const [itemMovido] = cardsColuna.splice(source.index, 1);
            if (!itemMovido || itemMovido.id !== draggableId) return;

            cardsColuna.splice(destination.index, 0, itemMovido);
            const cardsComOrdem = cardsColuna.map((card, idx) => ({ ...card, ordem: idx }));
            const mapaOrdem = new Map(cardsComOrdem.map((c) => [c.id, c.ordem]));

            setNegocios((prev) =>
                prev.map((n) => (mapaOrdem.has(n.id) ? { ...n, ordem: mapaOrdem.get(n.id) } : n))
            );

            const ok = await persistirOrdemColuna(cardsComOrdem);
            if (!ok) {
                setNegocios(negociosAnteriores);
                toast.error('Erro ao salvar nova ordem.');
            }
            return;
        }

        // Mover para outra coluna e posicionar no eixo Y
        const cardsOrigem = [...(colunaOrigem.cards || [])];
        const cardsDestino = [...(colunaDestino.cards || [])];
        const [itemMovido] = cardsOrigem.splice(source.index, 1);
        if (!itemMovido || itemMovido.id !== draggableId) return;

        const itemAtualizado = { ...itemMovido, status: destination.droppableId };
        cardsDestino.splice(destination.index, 0, itemAtualizado);

        const origemComOrdem = cardsOrigem.map((card, idx) => ({ ...card, ordem: idx }));
        const destinoComOrdem = cardsDestino.map((card, idx) => ({
            ...card,
            status: destination.droppableId,
            ordem: idx,
        }));

        const mapaAtualizados = new Map();
        origemComOrdem.forEach((c) => mapaAtualizados.set(c.id, { ordem: c.ordem }));
        destinoComOrdem.forEach((c) =>
            mapaAtualizados.set(c.id, { status: destination.droppableId, ordem: c.ordem })
        );

        setNegocios((prev) =>
            prev.map((n) => (mapaAtualizados.has(n.id) ? { ...n, ...mapaAtualizados.get(n.id) } : n))
        );

        // Atualiza primeiro o card movido com o novo status; se ele falhar, reverte tudo
        const resCardMovido = await atualizarNegocio(
            draggableId,
            { status: destination.droppableId, ordem: destination.index },
            usuario
        );

        if (!resCardMovido?.sucesso) {
            setNegocios(negociosAnteriores);
            toast.error(resCardMovido?.erro || 'Erro ao mover negócio.');
            return;
        }

        toast.success(`Movido para ${colunaDestino.titulo}!`);

        // Sincroniza a ordem dos demais cards em segundo plano sem derrubar o movimento já salvo
        const demaisDestino = destinoComOrdem.filter((c) => c.id !== draggableId);
        await Promise.all([
            persistirOrdemColuna(origemComOrdem),
            persistirOrdemColuna(demaisDestino, destination.droppableId),
        ]);
    };

    const handleMoverBotao = async (negocioId, direcao, colunaAtualId) => {
        if (colunaAtualId === 'sem-etapa' && direcao === 'prev') {
            const ultimaEtapaAberta = [...colunasDinamicas]
                .reverse()
                .find((c) => c.tipo === 'aberto');
            if (ultimaEtapaAberta) await moverStatus(negocioId, ultimaEtapaAberta.id);
            return;
        }

        const indexAtual = colunasDinamicas.findIndex((c) => c.id === colunaAtualId);
        if (indexAtual === -1) return;

        const novoIndex = direcao === 'next' ? indexAtual + 1 : indexAtual - 1;
        if (novoIndex >= 0 && novoIndex < colunasDinamicas.length) {
            await moverStatus(negocioId, colunasDinamicas[novoIndex].id);
        }
    };

    const moverStatus = async (id, novoStatus) => {
        const cardsDestino = negocios.filter((n) => n.status === novoStatus && n.id !== id);
        const novaOrdem = cardsDestino.length;
        const negociosAnteriores = negocios;

        setNegocios((prev) =>
            prev.map((n) => (n.id === id ? { ...n, status: novoStatus, ordem: novaOrdem } : n))
        );

        const resultado = await atualizarNegocio(
            id,
            { status: novoStatus, ordem: novaOrdem },
            usuario
        );

        if (resultado?.sucesso) {
            const nomeColuna =
                colunasDinamicas.find((c) => c.id === novoStatus)?.titulo || novoStatus;
            toast.success(`Movido para ${nomeColuna}!`);
        } else {
            setNegocios(negociosAnteriores);
            toast.error(resultado?.erro || 'Erro ao mover.');
        }
    };

    const handleDeletar = (id) => {
        setIdParaDeletar(id);
        setIsConfirmOpen(true);
    };

    const confirmarDelecao = async () => {
        if (!idParaDeletar) return;
        const resultado = await deletarNegocio(idParaDeletar, usuario);
        if (resultado?.sucesso) {
            toast.success('Excluído!');
            setIsConfirmOpen(false);
            if (negocioDetalhes?.id === idParaDeletar) setNegocioDetalhes(null);
            setIdParaDeletar(null);
        } else {
            toast.error(resultado?.erro || 'Erro ao excluir.');
        }
    };

    return {
        negocios,
        loading,
        colunas: colunasAgrupadas,
        loadingFunil,
        kpiData,
        handleDragEnd,
        handleMoverBotao,
        handleDeletar,
        isConfirmOpen,
        setIsConfirmOpen,
        confirmarDelecao,
        negocioDetalhes,
        handleOpenDetails: (n) => setNegocioDetalhes(n),
        handleCloseDetails: () => setNegocioDetalhes(null),
    };
}