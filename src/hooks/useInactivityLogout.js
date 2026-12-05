/**
 * @fileoverview Hook personalizado para monitorizar inatividade do utilizador e disparar aviso/logout.
 *
 * @module hooks/useInactivityLogout
 */

import { useEffect, useRef, useCallback } from 'react';

/**
 * Monitoriza eventos de interação do utilizador e executa callbacks de aviso e encerramento por inatividade.
 *
 * @param {Function} onLogout - Callback invocado quando o tempo limite de inatividade expira.
 * @param {number} [timeoutMs=1800000] - Tempo total de inatividade em milissegundos (padrão: 30 min).
 * @param {Object} [options={}] - Configurações adicionais de aviso.
 * @param {number} [options.warningMs=60000] - Antecedência do aviso antes do logout em milissegundos (padrão: 1 min).
 * @param {Function} [options.onWarning] - Callback invocado com os segundos restantes durante a janela de aviso.
 * @returns {{resetTimer: Function}} Função para reiniciar manualmente o temporizador de inatividade.
 */
export function useInactivityLogout(
    onLogout,
    timeoutMs = 30 * 60 * 1000,
    options = {}
) {
    const {
        warningMs = 60 * 1000,
        onWarning,
    } = options;

    const onLogoutRef = useRef(onLogout);
    const onWarningRef = useRef(onWarning);
    // Inicializado em 0 para manter o render puro; definido dentro do efeito de montagem.
    const lastActivityRef = useRef(0);
    const lastResetCallRef = useRef(0);
    const expiredRef = useRef(false);

    useEffect(() => {
        onLogoutRef.current = onLogout;
    }, [onLogout]);

    useEffect(() => {
        onWarningRef.current = onWarning;
    }, [onWarning]);

    const resetTimer = useCallback(() => {
        if (expiredRef.current) return;

        const now = Date.now();
        // Evita resetar mais de uma vez por segundo em rajadas de eventos.
        if (now - lastResetCallRef.current < 1000) return;

        lastResetCallRef.current = now;
        lastActivityRef.current = now;
    }, []);

    useEffect(() => {
        expiredRef.current = false;
        lastActivityRef.current = Date.now();

        const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
        events.forEach((event) =>
            window.addEventListener(event, resetTimer, { passive: true })
        );

        const interval = setInterval(() => {
            if (expiredRef.current) return;

            const elapsed = Date.now() - lastActivityRef.current;
            const remainingMs = timeoutMs - elapsed;

            if (remainingMs <= 0) {
                expiredRef.current = true;
                clearInterval(interval);
                onLogoutRef.current?.();
                return;
            }

            if (warningMs > 0 && remainingMs <= warningMs && onWarningRef.current) {
                onWarningRef.current(Math.max(1, Math.ceil(remainingMs / 1000)));
            }
        }, 1000);

        return () => {
            events.forEach((event) => window.removeEventListener(event, resetTimer));
            clearInterval(interval);
        };
    }, [timeoutMs, warningMs, resetTimer]);

    return { resetTimer };
}