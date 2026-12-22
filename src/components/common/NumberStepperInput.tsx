import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';

export interface NumberStepperInputProps {
  value: number;
  /** Optional controlled raw string (e.g. when user clears/edits field before blur) */
  rawValue?: string;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  suffix?: string;
  ariaLabel?: string;
  className?: string;
  inputClassName?: string;
  onChange: (nextValue: number) => void;
  onRawChange?: (raw: string) => void;
  onBlur?: () => void;
}

const HOLD_DELAY_MS = 350;
const HOLD_INTERVAL_MS = 60;

const SIZE_STYLES = {
  sm: {
    container: 'rounded-lg',
    height: 'h-8',
    button: 'h-8 w-8',
    icon: 'h-3.5 w-3.5',
    inputText: 'text-xs',
    suffixText: 'text-[11px] pr-1.5',
    fieldMinWidth: 'min-w-[2.75rem]',
    fieldMinWidthSuffix: 'min-w-[3.5rem]',
  },
  md: {
    container: 'rounded-xl',
    height: 'h-10',
    button: 'h-10 w-10',
    icon: 'h-4 w-4',
    inputText: 'text-sm',
    suffixText: 'text-xs pr-2',
    fieldMinWidth: 'min-w-[4.5rem]',
    fieldMinWidthSuffix: 'min-w-[5.25rem]',
  },
  lg: {
    container: 'rounded-xl',
    height: 'h-11',
    button: 'h-11 w-10',
    icon: 'h-4 w-4',
    inputText: 'text-sm',
    suffixText: 'text-xs pr-2',
    fieldMinWidth: 'min-w-[3rem]',
    fieldMinWidthSuffix: 'min-w-[3.75rem]',
  },
} as const;

function clampStepValue(val: number, min: number, max: number, step: number): number {
  const clamped = Math.max(min, Math.min(max, val));
  if (Number.isInteger(step) && Number.isInteger(min) && Number.isInteger(max)) {
    return Math.round(clamped);
  }
  return Number(clamped.toFixed(6));
}

export const NumberStepperInput: React.FC<NumberStepperInputProps> = ({
  value,
  rawValue,
  min,
  max,
  step = 1,
  disabled = false,
  size = 'md',
  suffix,
  ariaLabel,
  className = '',
  inputClassName = '',
  onChange,
  onRawChange,
  onBlur,
}) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);

  const delayTimerRef = useRef<number | null>(null);
  const intervalTimerRef = useRef<number | null>(null);
  const resetFlagTimerRef = useRef<number | null>(null);
  const pointerHandledRef = useRef(false);

  const latestRef = useRef({ value, min, max, step, disabled, onChange });
  latestRef.current = { value, min, max, step, disabled, onChange };

  const stopRepeat = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (intervalTimerRef.current !== null) {
      window.clearInterval(intervalTimerRef.current);
      intervalTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (disabled) {
      stopRepeat();
      setDraft(null);
    }
  }, [disabled, stopRepeat]);

  useEffect(() => {
    return () => {
      stopRepeat();
      if (resetFlagTimerRef.current !== null) {
        window.clearTimeout(resetFlagTimerRef.current);
        resetFlagTimerRef.current = null;
      }
    };
  }, [stopRepeat]);

  const applyStep = useCallback(
    (deltaSign: -1 | 1) => {
      const cur = latestRef.current;
      if (cur.disabled) {
        stopRepeat();
        return;
      }
      const next = clampStepValue(cur.value + deltaSign * cur.step, cur.min, cur.max, cur.step);
      setDraft(null);
      if (next !== cur.value) {
        latestRef.current.value = next;
        cur.onChange(next);
      }
      if ((deltaSign < 0 && next <= cur.min) || (deltaSign > 0 && next >= cur.max)) {
        stopRepeat();
      }
    },
    [stopRepeat],
  );

  const handleStepPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    deltaSign: -1 | 1,
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (disabled) return;
    if ((deltaSign < 0 && value <= min) || (deltaSign > 0 && value >= max)) return;

    e.preventDefault();
    if (resetFlagTimerRef.current !== null) {
      window.clearTimeout(resetFlagTimerRef.current);
      resetFlagTimerRef.current = null;
    }
    pointerHandledRef.current = true;
    applyStep(deltaSign);

    stopRepeat();
    delayTimerRef.current = window.setTimeout(() => {
      delayTimerRef.current = null;
      intervalTimerRef.current = window.setInterval(() => {
        applyStep(deltaSign);
      }, HOLD_INTERVAL_MS);
    }, HOLD_DELAY_MS);
  };

  const handleStepPointerUp = () => {
    stopRepeat();
    if (resetFlagTimerRef.current !== null) {
      window.clearTimeout(resetFlagTimerRef.current);
    }
    resetFlagTimerRef.current = window.setTimeout(() => {
      pointerHandledRef.current = false;
      resetFlagTimerRef.current = null;
    }, 0);
  };

  const handleStepPointerLeaveOrCancel = () => {
    stopRepeat();
    pointerHandledRef.current = false;
  };

  const handleStepKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      pointerHandledRef.current = false;
    }
  };

  const handleStepClick = (deltaSign: -1 | 1) => {
    if (pointerHandledRef.current) {
      pointerHandledRef.current = false;
      return;
    }
    applyStep(deltaSign);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (onRawChange) {
      onRawChange(raw);
      return;
    }
    setDraft(raw);
    if (raw.trim() === '' || raw === '-') return;
    const parsed = Number.parseFloat(raw);
    if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
      const next = clampStepValue(parsed, min, max, step);
      if (next !== value) {
        onChange(next);
      }
    }
  };

  const handleInputBlur = () => {
    if (!onRawChange && draft !== null) {
      const parsed = Number.parseFloat(draft);
      if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
        const next = clampStepValue(parsed, min, max, step);
        if (next !== value) {
          onChange(next);
        }
      }
      setDraft(null);
    }
    onBlur?.();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyStep(1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyStep(-1);
    }
  };

  const styles = SIZE_STYLES[size];
  const atMin = disabled || value <= min;
  const atMax = disabled || value >= max;
  const displayValue = rawValue !== undefined ? rawValue : draft !== null ? draft : String(value);

  const buttonBaseClass = `${styles.button} shrink-0 inline-flex items-center justify-center bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-indigo-500/15 active:text-indigo-600 dark:active:text-indigo-300 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[var(--bg-subtle)] disabled:hover:text-[var(--text-secondary)] transition-colors select-none touch-manipulation`;

  return (
    <div
      className={`inline-flex items-stretch overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-subtle)] transition-colors focus-within:border-indigo-500/70 focus-within:ring-1 focus-within:ring-indigo-500/25 ${styles.container} ${
        disabled ? 'opacity-55' : ''
      } ${className}`}
    >
      <button
        type="button"
        disabled={atMin}
        aria-label={t('common.decrement')}
        onPointerDown={(e) => handleStepPointerDown(e, -1)}
        onPointerUp={handleStepPointerUp}
        onPointerLeave={handleStepPointerLeaveOrCancel}
        onPointerCancel={handleStepPointerLeaveOrCancel}
        onKeyDown={handleStepKeyDown}
        onClick={() => handleStepClick(-1)}
        className={`${buttonBaseClass} border-r border-[var(--border-subtle)]`}
      >
        <Minus className={`${styles.icon} shrink-0`} />
      </button>

      <div
        className={`flex-1 flex items-center justify-center bg-[var(--bg-elevated)]/65 ${styles.height} ${
          suffix ? styles.fieldMinWidthSuffix : styles.fieldMinWidth
        }`}
      >
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={displayValue}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={handleInputChange}
          onBlur={handleInputBlur}
          onKeyDown={handleInputKeyDown}
          className={`w-full min-w-0 h-full bg-transparent text-center font-mono font-semibold tabular-nums text-[var(--text-primary)] focus:outline-none disabled:cursor-not-allowed ${styles.inputText} ${
            suffix ? 'pl-1.5 pr-0.5' : 'px-1.5'
          } ${inputClassName}`}
        />
        {suffix && (
          <span
            aria-hidden="true"
            className={`pointer-events-none select-none shrink-0 font-mono text-[var(--text-muted)] ${styles.suffixText}`}
          >
            {suffix}
          </span>
        )}
      </div>

      <button
        type="button"
        disabled={atMax}
        aria-label={t('common.increment')}
        onPointerDown={(e) => handleStepPointerDown(e, 1)}
        onPointerUp={handleStepPointerUp}
        onPointerLeave={handleStepPointerLeaveOrCancel}
        onPointerCancel={handleStepPointerLeaveOrCancel}
        onKeyDown={handleStepKeyDown}
        onClick={() => handleStepClick(1)}
        className={`${buttonBaseClass} border-l border-[var(--border-subtle)]`}
      >
        <Plus className={`${styles.icon} shrink-0`} />
      </button>
    </div>
  );
};
