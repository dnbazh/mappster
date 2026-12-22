import React, { useId } from 'react';
import { Layers, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import { LayersPanel } from '../layers/LayersPanel';
import { SettingsSidebar } from '../settings/SettingsSidebar';

export const RightStudioSidebar: React.FC = () => {
  const { t } = useTranslation();
  const idPrefix = useId();

  const rightSidebarTab = useMapartStore((s) => s.rightSidebarTab);
  const setRightSidebarTab = useMapartStore((s) => s.setRightSidebarTab);
  const layersCount = useMapartStore((s) => s.layers.length);
  const isActiveLayerHidden = useMapartStore((s) => {
    const active = s.layers.find((layer) => layer.id === s.activeLayerId);
    return active !== undefined && !active.visible;
  });

  const showLayerDot = isActiveLayerHidden || layersCount > 1;
  const settingsTabId = `${idPrefix}-tab-settings`;
  const layersTabId = `${idPrefix}-tab-layers`;
  const panelId = `${idPrefix}-tabpanel`;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-panel)] text-[var(--text-primary)] select-none">
      {/* Sticky 2-Tab Segmented Header */}
      <div className="shrink-0 px-3 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]">
        <div
          role="tablist"
          aria-label={t('settings.title')}
          className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]"
        >
          <button
            id={settingsTabId}
            type="button"
            role="tab"
            aria-selected={rightSidebarTab === 'settings'}
            aria-controls={panelId}
            onClick={() => setRightSidebarTab('settings')}
            className={`h-9 px-2.5 rounded-lg inline-flex items-center justify-center gap-2 text-[13px] font-semibold leading-none transition-all border ${
              rightSidebarTab === 'settings'
                ? 'bg-indigo-500/15 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-500/35 shadow-2xs'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('sidebar.tabSettings')}</span>
          </button>

          <button
            id={layersTabId}
            type="button"
            role="tab"
            aria-selected={rightSidebarTab === 'layers'}
            aria-controls={panelId}
            onClick={() => setRightSidebarTab('layers')}
            className={`relative h-9 px-2.5 rounded-lg inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold leading-none transition-all border ${
              rightSidebarTab === 'layers'
                ? 'bg-indigo-500/15 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-500/35 shadow-2xs'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70'
            }`}
          >
            <Layers className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('sidebar.tabLayers')}</span>
            <span
              className={`inline-flex items-center justify-center text-[11px] font-mono tabular-nums leading-none px-1.5 py-0.5 rounded-md ${
                rightSidebarTab === 'layers'
                  ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-200'
                  : 'bg-[var(--bg-elevated)]/80 text-[var(--text-muted)]'
              }`}
            >
              {layersCount}
            </span>
            {showLayerDot && (
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full shrink-0 ${
                  isActiveLayerHidden ? 'bg-amber-500' : 'bg-indigo-500 dark:bg-indigo-400'
                }`}
              />
            )}
          </button>
        </div>
      </div>

      {/* Active Studio Panel Body */}
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={rightSidebarTab === 'settings' ? settingsTabId : layersTabId}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        {rightSidebarTab === 'settings' ? <SettingsSidebar /> : <LayersPanel />}
      </div>
    </div>
  );
};
