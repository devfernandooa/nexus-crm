/**
 * @fileoverview Componentes padronizados de Input, SearchInput, Select e Button
 * para garantir consistência visual em todo o Nexus Hub.
 *
 * @module components/ui/FormControls
 */

import { Search, X } from 'lucide-react';
import {
  INPUT_STYLES,
  SELECT_STYLES,
  BUTTON_STYLES,
  LARGURAS_CAMPO,
} from '@/styles/uiTokens';

/**
 * Input padrão do sistema com suporte a larguras semânticas (`xs`, `sm`, `md`, `full`).
 *
 * @param {Object} props
 * @param {'xs'|'sm'|'md'|'full'} [props.tamanho='full'] - Largura proporcional ao dado.
 * @param {string} [props.label] - Rótulo opcional acima do campo.
 * @param {string} [props.sufixo] - Texto curto exibido dentro do campo à direita (ex.: '%', 'un.').
 * @param {string} [props.className='']
 */
export function InputPadrao({
  tamanho = 'full',
  label,
  sufixo,
  className = '',
  ...rest
}) {
  const larguraClass = LARGURAS_CAMPO[tamanho] || LARGURAS_CAMPO.full;

  const campo = (
    <div className={`relative inline-flex items-center ${larguraClass}`}>
      <input
        {...rest}
        className={`${INPUT_STYLES.base} ${sufixo ? 'pr-7' : ''} ${className}`}
      />
      {sufixo && (
        <span className="absolute right-2.5 text-xs font-semibold text-slate-400 pointer-events-none select-none">
          {sufixo}
        </span>
      )}
    </div>
  );

  if (!label) return campo;

  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
        {label}
      </label>
      {campo}
    </div>
  );
}

/**
 * Campo de busca idêntico ao padrão da barra superior de Negócios.
 *
 * @param {Object} props
 * @param {string} props.value
 * @param {function(string): void} props.onChange
 * @param {string} [props.placeholder='Buscar...']
 * @param {string} [props.className='']
 */
export function SearchInputPadrao({
  value,
  onChange,
  placeholder = 'Buscar...',
  className = '',
}) {
  return (
    <div className={`relative ${LARGURAS_CAMPO.busca} ${className}`}>
      <Search
        size={14}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${INPUT_STYLES.base} pl-8 pr-7`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Limpar busca"
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}

/**
 * Select padrão do sistema com variantes para formulário (`base`), filtro (`filtro`) ou curto (`curto`).
 *
 * @param {Object} props
 * @param {'base'|'filtro'|'curto'} [props.variante='base']
 * @param {string} [props.label]
 * @param {string} [props.className='']
 */
export function SelectPadrao({
  variante = 'base',
  label,
  className = '',
  children,
  ...rest
}) {
  const estilo = SELECT_STYLES[variante] || SELECT_STYLES.base;

  const selectEl = (
    <select {...rest} className={`${estilo} ${className}`}>
      {children}
    </select>
  );

  if (!label) return selectEl;

  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
        {label}
      </label>
      {selectEl}
    </div>
  );
}

/**
 * Botão padrão do sistema com variantes semânticas e altura alinhada aos inputs (h-9).
 *
 * @param {Object} props
 * @param {'primary'|'secondary'|'outlineEmerald'|'danger'|'dangerOutline'|'icon'} [props.variante='primary']
 * @param {string} [props.className='']
 */
export function ButtonPadrao({
  variante = 'primary',
  className = '',
  children,
  ...rest
}) {
  const estilo = BUTTON_STYLES[variante] || BUTTON_STYLES.primary;
  return (
    <button {...rest} className={`${estilo} ${className}`}>
      {children}
    </button>
  );
}