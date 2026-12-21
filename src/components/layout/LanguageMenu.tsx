import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import type { Locale } from '../../types/mapart';

interface FlagProps {
  className?: string;
}

const RuFlag: React.FC<FlagProps> = ({ className = 'w-5 h-3.5 rounded-[3px] shrink-0' }) => {
  const rawId = useId();
  const clipId = `ru-flag-${rawId.replace(/:/g, '')}`;

  return (
    <svg viewBox="0 0 24 16" aria-hidden="true" className={className}>
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="24" height="16" rx="2" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x="0" y="0" width="24" height="5.34" fill="#ffffff" />
        <rect x="0" y="5.33" width="24" height="5.34" fill="#0039a6" />
        <rect x="0" y="10.66" width="24" height="5.34" fill="#d52b1e" />
      </g>
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="15"
        rx="1.75"
        fill="none"
        stroke="rgba(0,0,0,0.16)"
        strokeWidth="1"
      />
    </svg>
  );
};

const UkFlag: React.FC<FlagProps> = ({ className = 'w-5 h-3.5 rounded-[3px] shrink-0' }) => {
  const rawId = useId();
  const safeId = rawId.replace(/:/g, '');
  const outerClipId = `uk-flag-outer-${safeId}`;
  const diagClipId = `uk-flag-diag-${safeId}`;

  return (
    <svg viewBox="0 0 24 16" aria-hidden="true" className={className}>
      <defs>
        <clipPath id={outerClipId}>
          <rect x="0" y="0" width="24" height="16" rx="2" />
        </clipPath>
        <clipPath id={diagClipId}>
          <path d="M12 8h12v8zM12 8v8H0zM12 8H0V0zM12 8V0h12z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${outerClipId})`}>
        <rect x="0" y="0" width="24" height="16" fill="#012169" />
        <path d="M0 0L24 16M24 0L0 16" stroke="#ffffff" strokeWidth="3.2" />
        <path
          d="M0 0L24 16M24 0L0 16"
          stroke="#c8102e"
          strokeWidth="2"
          clipPath={`url(#${diagClipId})`}
        />
        <path d="M12 0V16M0 8H24" stroke="#ffffff" strokeWidth="5.2" />
        <path d="M12 0V16M0 8H24" stroke="#c8102e" strokeWidth="3" />
      </g>
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="15"
        rx="1.75"
        fill="none"
        stroke="rgba(0,0,0,0.16)"
        strokeWidth="1"
      />
    </svg>
  );
};

export const LanguageMenu: React.FC = () => {
  const { locale, setLocale, t } = useTranslation();
  const [open, setOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const options: ReadonlyArray<{ code: Locale; label: string; Flag: React.FC<FlagProps> }> = [
    { code: 'ru', label: t('topBar.langRu'), Flag: RuFlag },
    { code: 'en', label: t('topBar.langEn'), Flag: UkFlag },
  ];

  const handleSelect = (nextLocale: Locale) => {
    setLocale(nextLocale);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('topBar.languageMenu')}
        title={t('topBar.languageMenu')}
        className={`h-10 px-3 inline-flex items-center justify-center gap-2 rounded-xl border transition-colors shrink-0 ${
          open
            ? 'bg-[var(--bg-hover)] border-indigo-500/50 text-[var(--text-primary)]'
            : 'bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        {locale === 'ru' ? (
          <RuFlag className="w-5 h-3.5 rounded-[3px] shrink-0" />
        ) : (
          <UkFlag className="w-5 h-3.5 rounded-[3px] shrink-0" />
        )}
        <span className="text-xs font-mono font-bold tracking-wider leading-none">
          {locale.toUpperCase()}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('topBar.languageMenu')}
          className="absolute right-0 top-full mt-1.5 z-50 min-w-[172px] p-1.5 rounded-xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] flex flex-col gap-0.5"
        >
          {options.map(({ code, label, Flag }) => {
            const active = locale === code;
            return (
              <button
                key={code}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => handleSelect(code)}
                className={`w-full h-10 px-3 rounded-lg inline-flex items-center justify-between gap-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-300'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Flag className="w-5 h-3.5 rounded-[3px] shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
                {active && <Check className="h-4 w-4 text-indigo-500 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
