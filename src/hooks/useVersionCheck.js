/**
 * @fileoverview Hook de verificação periódica de novas versões publicadas da aplicação.
 *
 * Responsabilidades:
 * - Consultar `/version.json` periodicamente e ao voltar o foco para a aba do navegador.
 * - Comparar a versão remota com `__APP_VERSION__` injetada no build.
 * - Limpar caches do navegador (Service Worker / Cache Storage) e recarregar quando o utilizador aplicar a atualização.
 *
 * @module hooks/useVersionCheck
 */

import { useState, useEffect, useCallback } from 'react';

export const VERSAO_ATUAL = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';

/**
 * Verifica periodicamente se há uma versão mais recente publicada em `/version.json`.
 *
 * @param {number} [intervaloMs=300000] - Intervalo de polling em milissegundos (padrão: 5 minutos).
 * @returns {{
 *   versaoAtual: string,
 *   novaVersao: Object|null,
 *   exibirAviso: boolean,
 *   dispensarAviso: () => void,
 *   aplicarAtualizacao: () => Promise<void>
 * }}
 */
export function useVersionCheck(intervaloMs = 5 * 60 * 1000) {
    const [novaVersao, setNovaVersao] = useState(null);
    const [dispensada, setDispensada] = useState(false);

    useEffect(() => {
        let ativo = true;

        async function verificarVersao() {
            try {
                const res = await fetch(`/version.json?t=${Date.now()}`, {
                    cache: 'no-store',
                    headers: { 'Cache-Control': 'no-cache' },
                });
                if (!res.ok || !ativo) return;

                const dados = await res.json();
                if (!ativo) return;

                if (dados?.version && dados.version !== VERSAO_ATUAL) {
                    setNovaVersao(dados);
                    setDispensada(false);
                }
            } catch {
                // Silencioso em caso de oscilação de rede
            }
        }

        void verificarVersao();

        const timer = setInterval(() => {
            void verificarVersao();
        }, intervaloMs);

        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                void verificarVersao();
            }
        };

        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            ativo = false;
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [intervaloMs]);

    const aplicarAtualizacao = useCallback(async () => {
        try {
            if ('caches' in window) {
                const chaves = await caches.keys();
                await Promise.all(chaves.map((c) => caches.delete(c)));
            }
        } finally {
            window.location.reload();
        }
    }, []);

    return {
        versaoAtual: VERSAO_ATUAL,
        novaVersao,
        exibirAviso: Boolean(novaVersao) && (!dispensada || novaVersao?.obrigatoria),
        dispensarAviso: () => setDispensada(true),
        aplicarAtualizacao,
    };
}
