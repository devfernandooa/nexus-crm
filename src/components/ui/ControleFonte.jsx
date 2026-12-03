/**
 * @fileoverview Botões compactos de acessibilidade para diminuir, resetar ou aumentar a fonte.
 *
 * @module components/ui/ControleFonte
 */

import { Minus, Plus, RotateCcw } from 'lucide-react';

/**
 * Barra de ajuste de tamanho da fonte para acessibilidade visual.
 *
 * @param {Object} props
 * @param {number} props.escalaPct - Escala atual em porcentagem.
 * @param {() => void} props.onDiminuir - Callback para reduzir o tamanho da fonte.
 * @param {() => void} props.onAumentar - Callback para aumentar o tamanho da fonte.
 * @param {() => void} props.onResetar - Callback para voltar ao tamanho padrão.
 * @param {boolean} props.podeDiminuir - Indica se ainda é possível diminuir.
 * @param {boolean} props.podeAumentar - Indica se ainda é possível aumentar.
 * @returns {JSX.Element}
 */
export default function ControleFonte({
  escalaPct,
  onDiminuir,
  onAumentar,
  onResetar,
  podeDiminuir,
  podeAumentar,
}) {
  return (
    <div
      role="group"
      aria-label="Tamanho da fonte (acessibilidade visual)"
      className="inline-flex items-center h-9 rounded-lg bg-white dark:bg-[#0b192c] border border-slate-200 dark:border-slate-700 px-1.5 gap-1 shadow-2xs shrink-0"
    >
      <button
        type="button"
        onClick={onDiminuir}
        disabled={!podeDiminuir}
        title="Diminuir tamanho da fonte"
        aria-label="Diminuir tamanho da fonte"
        className="h-7 px-1.5 rounded-md text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-0.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
      >
        <span>A</span>
        <Minus size={12} />
      </button>

      <button
        type="button"
        onClick={onResetar}
        title="Restaurar escala padrão da fonte"
        aria-label={`Escala atual da fonte: ${escalaPct}%. Clique para restaurar`}
        className="h-7 px-1.5 rounded-md text-[11px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 inline-flex items-center gap-1 cursor-pointer transition-colors"
      >
        <span>{escalaPct}%</span>
      </button>

      <button
        type="button"
        onClick={onAumentar}
        disabled={!podeAumentar}
        title="Aumentar tamanho da fonte (acessibilidade)"
        aria-label="Aumentar tamanho da fonte"
        className="h-7 px-1.5 rounded-md text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-0.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
      >
        <span>A</span>
        <Plus size={12} />
      </button>

      <button
        type="button"
        onClick={onResetar}
        title="Resetar tamanho da fonte"
        aria-label="Resetar tamanho da fonte"
        className="h-7 w-7 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer transition-colors"
      >
        <RotateCcw size={12} />
      </button>
    </div>
  );
}