export function normalizarStatusTexto(valor) {
    return String(valor || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

export function identificarSituacaoNegocio(status, etapaOuColuna = '') {
    const candidatos = [etapaOuColuna, status]
        .map(normalizarStatusTexto)
        .filter(Boolean);

    for (const s of candidatos) {
        if (
            ['perdido', 'perdidos', 'cancelado', 'cancelados', 'lost'].includes(s) ||
            s.includes('perd') ||
            s.includes('cancel')
        ) {
            return 'perdido';
        }

        if (
            ['ganho', 'ganhos', 'fechado', 'fechados', 'won', 'concluido'].includes(s) ||
            s.includes('ganh') ||
            s.includes('fechad') ||
            s.includes('concluid')
        ) {
            return 'ganho';
        }
    }

    return 'aberto';
}

export function isNegocioGanho(status, etapaOuColuna = '') {
    return identificarSituacaoNegocio(status, etapaOuColuna) === 'ganho';
}

export function isNegocioPerdido(status, etapaOuColuna = '') {
    return identificarSituacaoNegocio(status, etapaOuColuna) === 'perdido';
}

export function isNegocioAberto(status, etapaOuColuna = '') {
    return identificarSituacaoNegocio(status, etapaOuColuna) === 'aberto';
}