import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Paintbrush, Plus, X } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';

interface TabBarProps {
  onRequestCloseTab: (tabId: string) => void;
}

export const TabBar: React.FC<TabBarProps> = ({ onRequestCloseTab }) => {
  const { t } = useTranslation();

  const tabs = useMapartStore((s) => s.tabs);
  const activeTabId = useMapartStore((s) => s.activeTabId);
  const switchTab = useMapartStore((s) => s.switchTab);
  const createTab = useMapartStore((s) => s.createTab);
  const renameTab = useMapartStore((s) => s.renameTab);

  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeTabElRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const editCommittedRef = useRef(false);

  // Keep active tab visible in horizontal scroll strip
  useEffect(() => {
    activeTabElRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeTabId, tabs.length]);

  // Focus & select text when entering inline rename mode
  useEffect(() => {
    if (!editingTabId) return;
    const input = renameInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [editingTabId]);

  const beginRename = (tabId: string, currentTitle: string) => {
    editCommittedRef.current = false;
    setEditingTabId(tabId);
    setDraftTitle(currentTitle);
  };

  const commitRename = (tabId: string) => {
    if (editCommittedRef.current) return;
    editCommittedRef.current = true;
    const nextTitle = draftTitle.trim();
    setEditingTabId(null);
    if (nextTitle.length > 0) {
      renameTab(tabId, nextTitle);
    }
  };

  const cancelRename = () => {
    editCommittedRef.current = true;
    setEditingTabId(null);
  };

  const handleStripWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className="shrink-0 min-h-10 bg-[var(--bg-panel)] border-b border-[var(--border-subtle)] flex items-center select-none z-20">
      <div
        ref={scrollRef}
        onWheel={handleStripWheel}
        className="flex-1 min-w-0 min-h-[39px] flex items-center pl-2 overflow-x-auto overflow-y-hidden scroll-pr-10 studio-scroll"
      >
        <div
          role="tablist"
          aria-label="Mapart tabs"
          className="flex items-center gap-1 py-[3px] shrink-0"
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingTabId === tab.id;

            return (
              <div
                key={tab.id}
                ref={isActive ? activeTabElRef : null}
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                onClick={() => {
                  if (!isEditing && !isActive) {
                    switchTab(tab.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (isEditing) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    switchTab(tab.id);
                  }
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    onRequestCloseTab(tab.id);
                  }
                }}
                className={`group h-8 px-2.5 rounded-lg inline-flex items-center gap-2 text-xs font-medium transition-colors shrink-0 cursor-pointer border ${
                  isActive
                    ? 'bg-indigo-500/15 dark:bg-indigo-500/20 text-[var(--text-primary)] border-indigo-500/35 dark:border-indigo-400/35'
                    : 'bg-transparent hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-transparent'
                }`}
              >
                {/* Preview Thumbnail / Tab Mode Icon */}
                {tab.sourceImage ? (
                  <img
                    src={tab.sourceImage.previewUrl}
                    alt=""
                    draggable={false}
                    className="h-4 w-4 rounded-[3px] object-cover border border-black/20 dark:border-white/15 shrink-0"
                  />
                ) : tab.mode === 'new' ? (
                  <ImagePlus className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
                ) : (
                  <Paintbrush className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
                )}

                {/* Title or Inline Rename Input */}
                {isEditing ? (
                  <input
                    ref={renameInputRef}
                    type="text"
                    value={draftTitle}
                    maxLength={80}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onBlur={() => commitRename(tab.id)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename(tab.id);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelRename();
                      }
                    }}
                    className="w-[132px] h-5 px-1.5 rounded bg-[var(--bg-subtle)] border border-indigo-500/60 text-xs text-[var(--text-primary)] focus:outline-none"
                  />
                ) : (
                  <span
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      beginRename(tab.id, tab.title);
                    }}
                    title={`${tab.title} — ${t('tabs.renameHint')}`}
                    className="max-w-[160px] truncate leading-none"
                  >
                    {tab.title}
                  </span>
                )}

                {/* Subtle Rendering Indicator */}
                {tab.isRendering && (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 text-cyan-500 animate-spin"
                    aria-hidden="true"
                  />
                )}

                {/* Close Tab Button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestCloseTab(tab.id);
                  }}
                  title={t('tabs.close')}
                  aria-label={t('tabs.close')}
                  className={`h-5 w-5 -mr-1 inline-flex items-center justify-center rounded-md transition-colors shrink-0 ${
                    isActive
                      ? 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-indigo-500/15 dark:hover:bg-indigo-400/20'
                      : 'text-[var(--text-muted)] opacity-60 group-hover:opacity-100 hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <X className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Create New Tab Button (next to last tab, sticky right on overflow) */}
        <div className="sticky right-0 z-10 shrink-0 self-stretch flex items-center pl-1 pr-2 bg-[var(--bg-panel)]">
          <button
            type="button"
            onClick={() => createTab({ mode: 'new', activate: true })}
            title={t('tabs.newTab')}
            aria-label={t('tabs.newTab')}
            className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
};
