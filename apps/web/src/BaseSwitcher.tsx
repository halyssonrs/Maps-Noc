import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { BASE_STYLES, baseById, satelliteAvailable, satelliteOption, type BaseId, type SelectableBaseId } from './basemap';

interface BaseSwitcherProps {
  value: BaseId;
  onChange: (base: SelectableBaseId) => void;
  disabled?: boolean;
}

const options = satelliteAvailable ? [...BASE_STYLES, satelliteOption] : BASE_STYLES;

const SCHEMATIC_PREVIEW = 'repeating-linear-gradient(45deg, #263746 0 4px, #1a2733 4px 8px)';

export function BaseSwitcher({ value, onChange, disabled }: BaseSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, options.findIndex((style) => style.id === value)));
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const current = value === 'satellite' ? satelliteOption :
    value === 'schematic' || value === 'custom' ? null : baseById.get(value);
  const fallbackLabel = value === 'schematic' ? 'Esquemática' : value === 'custom' ? 'Personalizada' : 'Base';

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (containerRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) optionRefs.current[activeIndex]?.focus();
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) setActiveIndex(Math.max(0, options.findIndex((style) => style.id === value)));
  }, [open, value]);

  function openMenu(index?: number) {
    setOpen(true);
    setActiveIndex(index ?? Math.max(0, options.findIndex((style) => style.id === value)));
  }

  function closeMenu(returnFocus = true) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function select(base: SelectableBaseId) {
    onChange(base);
    closeMenu();
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openMenu();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(options.length - 1);
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = options.length - 1;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index === last ? 0 : index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index === 0 ? last : index - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(last);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const style = options[activeIndex];
      if (style) select(style.id);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      closeMenu();
    }
  }

  return (
    <div className="base-switcher" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="base-switcher-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="base-style-listbox"
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
      >
        <span
          className="base-switcher-preview"
          aria-hidden="true"
          style={{
            background: current
              ? `linear-gradient(140deg, ${current.preview[0]} 0 48%, ${current.preview[1]} 48% 100%)`
              : value === 'custom'
                ? 'linear-gradient(140deg, #24364a 0 48%, #334b63 48% 100%)'
                : SCHEMATIC_PREVIEW,
          }}
        />
        <span className="base-switcher-copy">
          <span className="base-switcher-label">Base</span>
          <span className="base-switcher-value">{current?.label ?? fallbackLabel}</span>
        </span>
        <ChevronDown size={14} className="base-switcher-chevron" aria-hidden="true" />
      </button>

      <div
        id="base-style-listbox"
        className="base-switcher-panel"
        role="listbox"
        aria-label="Base cartográfica"
        hidden={!open}
        onKeyDown={onListKeyDown}
      >
        {options.map((style, index) => {
          const selected = style.id === value;
          return (
            <div
              key={style.id}
              role="option"
              aria-selected={selected}
              tabIndex={index === activeIndex ? 0 : -1}
              ref={(element) => { optionRefs.current[index] = element; }}
              className={`base-option${selected ? ' is-selected' : ''}${index === activeIndex ? ' is-active' : ''}`}
              onClick={() => select(style.id)}
              onFocus={() => setActiveIndex(index)}
            >
              <span
                className="base-option-preview"
                aria-hidden="true"
                style={{
                  background: `linear-gradient(140deg, ${style.preview[0]} 0 48%, ${style.preview[1]} 48% 100%)`,
                }}
              />
              <span className="base-option-copy">
                <strong>{style.label}</strong>
                <small>{style.description}</small>
              </span>
              {selected && <Check size={15} className="base-option-check" aria-hidden="true" />}
            </div>
          );
        })}
        {!satelliteAvailable && <div role="option" aria-selected={false} aria-disabled="true" className="base-option">
          <span className="base-option-preview" aria-hidden="true" style={{ background: SCHEMATIC_PREVIEW }} />
          <span className="base-option-copy"><strong>Satélite (indisponível)</strong>
            <small>Configure uma fonte de imagens autorizada com atribuição.</small>
          </span>
        </div>}
      </div>
    </div>
  );
}