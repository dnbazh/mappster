import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';
import { useMapartStore } from '../../store/useMapartStore';

interface InfoTooltipProps {
  content: React.ReactNode;
  title?: string;
  label?: string;
  className?: string;
  size?: number;
}

interface Coords {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  content,
  title,
  label = 'Info',
  className = '',
  size = 16,
}) => {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<Coords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const blockedByShellModal = useMapartStore(
    (s) => !s.projectHydrated || s.replaceConfirmModalOpen,
  );
  const overlayModalOpen = useMapartStore(
    (s) => s.cropperModalOpen || s.exportModalOpen || s.materialsModalOpen,
  );

  useEffect(() => {
    if (!open) return;
    const isInert = Boolean(triggerRef.current?.closest('[inert]'));
    const insideDialog = Boolean(triggerRef.current?.closest('[role="dialog"]'));
    if (blockedByShellModal || isInert || (overlayModalOpen && !insideDialog)) {
      setOpen(false);
      setPinned(false);
    }
  }, [blockedByShellModal, overlayModalOpen, open]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const tipWidth = tooltipRef.current?.offsetWidth ?? 288;
    const tipHeight = tooltipRef.current?.offsetHeight ?? 90;
    const margin = 10;

    const spaceAbove = rect.top;
    const placement: 'top' | 'bottom' = spaceAbove > tipHeight + 16 ? 'top' : 'bottom';

    const rawLeft = rect.left + rect.width / 2 - tipWidth / 2;
    const left = Math.max(margin, Math.min(window.innerWidth - tipWidth - margin, rawLeft));
    const top = placement === 'top' ? rect.top - tipHeight - 8 : rect.bottom + 8;

    setCoords({ top, left, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        tooltipRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setPinned(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    const handleScrollOrResize = () => updatePosition();

    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((prev) => {
            const next = !prev;
            setOpen(next);
            return next;
          });
        }}
        onMouseEnter={() => {
          if (!pinned) setOpen(true);
        }}
        onMouseLeave={() => {
          if (!pinned) setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (!pinned) setOpen(false);
        }}
        className={`inline-flex items-center justify-center rounded-full p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${className}`}
      >
        <HelpCircle className="shrink-0" style={{ width: size, height: size }} />
      </button>

      {open &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              visibility: coords ? 'visible' : 'hidden',
              zIndex: 54,
            }}
            className="w-[288px] max-w-[calc(100vw-20px)] rounded-xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] px-3.5 py-3 text-[13px] leading-relaxed text-[var(--text-primary)] pointer-events-auto"
          >
            {title && (
              <div className="mb-1.5 font-semibold text-xs uppercase tracking-wider text-indigo-500 dark:text-indigo-400">
                {title}
              </div>
            )}
            <div className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {content}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
