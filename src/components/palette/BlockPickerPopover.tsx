import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Flame, Layers, Search, X } from 'lucide-react';
import { useMapartStore } from '../../store/useMapartStore';
import type { ColorGroup, Locale } from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { rgbToCss } from './formatCounts';

export interface BlockPickerLabels {
  searchPlaceholder: string;
  needsSupport: string;
  flammable: string;
  noResults: string;
  blocksCount: string;
  close: string;
}

interface BlockPickerPopoverProps {
  group: ColorGroup;
  selectedBlockId: string | null;
  anchorEl: HTMLElement | null;
  locale: Locale;
  labels: BlockPickerLabels;
  onSelectBlock: (blockId: string) => void;
  onClose: () => void;
}

interface PopoverPosition {
  top: number;
  left: number;
  maxHeight: number;
}

export const BlockPickerPopover: React.FC<BlockPickerPopoverProps> = ({
  group,
  selectedBlockId,
  anchorEl,
  locale,
  labels,
  onSelectBlock,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<PopoverPosition | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const modalOpen = useMapartStore(
    (s) => s.replaceConfirmModalOpen || s.cropperModalOpen || s.exportModalOpen,
  );

  useEffect(() => {
    if (modalOpen) {
      onClose();
    }
  }, [modalOpen, onClose]);

  const filteredBlocks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return group.blocks;
    return group.blocks.filter(
      (b) =>
        b.nameEn.toLowerCase().includes(q) ||
        b.nameRu.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q) ||
        (b.mcId ? b.mcId.toLowerCase().includes(q) : false),
    );
  }, [group.blocks, query]);

  useLayoutEffect(() => {
    const updatePosition = () => {
      if (!anchorEl) return;
      const rect = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const popW = Math.min(390, vw - margin * 2);

      // Prefer opening to the right of the anchor on desktop, or centered below/above on narrow screens
      let left = rect.right + 10;
      if (left + popW > vw - margin) {
        left = Math.max(margin, Math.min(rect.left, vw - popW - margin));
      }

      const maxAllowedH = Math.min(480, vh - margin * 2);
      let top = rect.top - 12;
      if (top + maxAllowedH > vh - margin) {
        top = Math.max(margin, vh - maxAllowedH - margin);
      }
      if (top < margin) top = margin;

      const maxHeight = Math.min(maxAllowedH, Math.max(220, vh - top - margin));
      setPos({ top, left, maxHeight });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [anchorEl]);

  useEffect(() => {
    // Focus search when there are plenty of blocks on desktop
    if (group.blocks.length > 6 && window.innerWidth >= 1024) {
      searchInputRef.current?.focus();
    }
  }, [group.blocks.length]);

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current?.contains(target) || anchorEl?.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [anchorEl, onClose]);

  const groupName = locale === 'ru' ? group.nameRu : group.nameEn;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={groupName}
      style={{
        position: 'fixed',
        top: pos ? `${pos.top}px` : '-9999px',
        left: pos ? `${pos.left}px` : '-9999px',
        maxHeight: pos ? `${pos.maxHeight}px` : '380px',
        visibility: pos ? 'visible' : 'hidden',
        zIndex: 52,
      }}
      className="w-[min(390px,calc(100vw-24px))] rounded-2xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] flex flex-col overflow-hidden text-[var(--text-primary)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-subtle)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center -space-x-1 shrink-0">
            <span
              className="h-5 w-5 rounded-sm border border-black/20"
              style={{ backgroundColor: rgbToCss(group.tones.dark) }}
            />
            <span
              className="h-5 w-5 rounded-sm border border-black/20"
              style={{ backgroundColor: rgbToCss(group.tones.normal) }}
            />
            <span
              className="h-5 w-5 rounded-sm border border-black/20"
              style={{ backgroundColor: rgbToCss(group.tones.light) }}
            />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">{groupName}</div>
            <div className="text-xs text-[var(--text-muted)]">
              {group.blocks.length} {labels.blocksCount}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={labels.close}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0"
        >
          <X className="h-5 w-5 shrink-0" />
        </button>
      </div>

      {/* Search filter (only shown when > 4 blocks) */}
      {group.blocks.length > 4 && (
        <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={labels.searchPlaceholder}
              className="w-full h-10 pl-9 pr-3 rounded-xl text-sm bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500/70"
            />
          </div>
        </div>
      )}

      {/* Block List / Grid */}
      <div
        style={{
          maxHeight: pos ? `${Math.max(120, pos.maxHeight - (group.blocks.length > 4 ? 132 : 72))}px` : '320px',
        }}
        className="flex-1 min-h-0 overflow-y-auto studio-scroll p-2 space-y-1"
      >
        {filteredBlocks.length === 0 ? (
          <div className="py-6 text-center text-sm text-[var(--text-muted)]">
            {labels.noResults}
          </div>
        ) : (
          filteredBlocks.map((block) => {
            const isSelected = block.id === selectedBlockId;
            const blockName = locale === 'ru' ? block.nameRu : block.nameEn;
            return (
              <button
                key={block.id}
                type="button"
                onClick={() => {
                  onSelectBlock(block.id);
                  onClose();
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors min-h-[52px] ${
                  isSelected
                    ? 'bg-indigo-500/15 ring-1 ring-indigo-500/60 text-[var(--text-primary)]'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                }`}
              >
                <span className="h-9 w-9 rounded-lg overflow-hidden ring-1 ring-black/20 dark:ring-white/15 shrink-0 bg-[var(--bg-elevated)]">
                  <BlockSprite block={block} size={36} className="block rounded-none" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{blockName}</div>
                  <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                    <span className="text-xs font-mono text-[var(--text-muted)] truncate">
                      {block.mcId
                        ? `${block.mcId}${block.nbtProps?.axis ? ` [axis=${block.nbtProps.axis}]` : ''}`
                        : block.id}
                    </span>
                    {block.supportBlockMandatory && (
                      <span
                        title={labels.needsSupport}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 leading-none rounded-md text-xs font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      >
                        <Layers className="h-3.5 w-3.5 shrink-0" />
                        {labels.needsSupport}
                      </span>
                    )}
                    {block.flammable && (
                      <span
                        title={labels.flammable}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 leading-none rounded-md text-xs font-medium bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      >
                        <Flame className="h-3.5 w-3.5 shrink-0" />
                        {labels.flammable}
                      </span>
                    )}
                  </div>
                </div>
                {isSelected && (
                  <Check className="h-5 w-5 text-indigo-500 dark:text-indigo-400 shrink-0" />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>,
    document.body,
  );
};
