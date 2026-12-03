/**
 * @fileoverview Hook para controle global de escala tipográfica (acessibilidade visual).
 *
 * Responsabilidades:
 * - Aplicar a escala percentual em `document.documentElement.style.fontSize` para escalar o layout em `rem`.
 * - Persistir a preferência do usuário no `localStorage`.
 * - Disponibilizar ações para diminuir (`A-`), resetar e aumentar (`A+`) dentro de limites seguros.
 *
 * @module hooks/useEscalaFonte
 */

import { useState, useEffect, useCallback } from 'react';

const CHAVE_STORAGE_ESCALA = 'nexus_escala_fonte_pct';
const ESCALA_PADRAO = 90; // ~80% com leitura mais confortável nos textos pequenos
const ESCALA_MINIMA = 80;
const ESCALA_MAXIMA = 130;
const PASSO_ESCALA = 5;

/**
 * Lê a escala salva no `localStorage` ou retorna a escala padrão.
 *
 * @returns {number} Percentual da escala de fonte.
 */
function lerEscalaInicial() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return ESCALA_PADRAO;
    }
    const salvo = Number(window.localStorage.getItem(CHAVE_STORAGE_ESCALA));
    if (!Number.isFinite(salvo) || salvo < ESCALA_MINIMA || salvo > ESCALA_MAXIMA) {
      return ESCALA_PADRAO;
    }
    return salvo;
  } catch {
    return ESCALA_PADRAO;
  }
}

/**
 * Gerencia a escala de fonte global da aplicação (`<html>` font-size em %).
 *
 * @returns {{
 *   escalaPct: number,
 *   aumentarFonte: () => void,
 *   diminuirFonte: () => void,
 *   resetarFonte: () => void,
 *   podeAumentar: boolean,
 *   podeDiminuir: boolean
 * }}
 */
export function useEscalaFonte() {
  const [escalaPct, setEscalaPct] = useState(lerEscalaInicial);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.fontSize = `${escalaPct}%`;

    try {
      window.localStorage?.setItem(CHAVE_STORAGE_ESCALA, String(escalaPct));
    } catch {
      // Ignora erros de armazenamento privado
    }
  }, [escalaPct]);

  /**
   * Aumenta a escala de fonte em um passo percentual.
   *
   * @returns {void}
   */
  const aumentarFonte = useCallback(() => {
    setEscalaPct((atual) => Math.min(ESCALA_MAXIMA, atual + PASSO_ESCALA));
  }, []);

  /**
   * Diminui a escala de fonte em um passo percentual.
   *
   * @returns {void}
   */
  const diminuirFonte = useCallback(() => {
    setEscalaPct((atual) => Math.max(ESCALA_MINIMA, atual - PASSO_ESCALA));
  }, []);

  /**
   * Restaura a escala de fonte para o padrão recomendado (`90%`).
   *
   * @returns {void}
   */
  const resetarFonte = useCallback(() => {
    setEscalaPct(ESCALA_PADRAO);
  }, []);

  return {
    escalaPct,
    aumentarFonte,
    diminuirFonte,
    resetarFonte,
    podeAumentar: escalaPct < ESCALA_MAXIMA,
    podeDiminuir: escalaPct > ESCALA_MINIMA,
  };
}