import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  ChevronDown,
  Download,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { BUILTIN_PRESETS } from '../../data/paletteLoader';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import type { PalettePreset } from '../../types/mapart';

function countEnabledInPreset(preset: PalettePreset): number {
  let count = 0;
  for (const val of Object.values(preset.blocks)) {
    if (val) count++;
  }
  return count;
}

export const PresetManager: React.FC = () => {
  const { locale, t } = useTranslation();
  const customPresets = useMapartStore((s) => s.customPresets);
  const applyPreset = useMapartStore((s) => s.applyPreset);
  const saveCustomPreset = useMapartStore((s) => s.saveCustomPreset);
  const deleteCustomPreset = useMapartStore((s) => s.deleteCustomPreset);
  const importCustomPresetJson = useMapartStore((s) => s.importCustomPresetJson);
  const exportCurrentPresetJson = useMapartStore((s) => s.exportCurrentPresetJson);
  const modalOpen = useMapartStore(
    (s) => s.replaceConfirmModalOpen || s.cropperModalOpen || s.exportModalOpen,
  );

  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (modalOpen) {
      setOpen(false);
    }
  }, [modalOpen]);
  const [newName, setNewName] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number } | null>(
    null,
  );

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const width = Math.min(350, vw - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
      const top = Math.min(rect.bottom + 6, vh - 280);
      const maxHeight = Math.max(240, vh - top - margin);
      setCoords({ top, left, maxHeight });
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setFeedback({ kind: 'err', text: t('palette.presetEmptyName') });
      return;
    }
    saveCustomPreset(trimmed);
    setNewName('');
    setFeedback({ kind: 'ok', text: `${trimmed} ✓` });
  };

  const handleExportJson = () => {
    const presetName = newName.trim() || 'Mappster Preset';
    const json = exportCurrentPresetJson(presetName);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = presetName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_') || 'preset';
    a.href = url;
    a.download = `${safeName}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setFeedback({ kind: 'ok', text: t('palette.presetExportCopied') });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = importCustomPresetJson(text);
      if (res.ok) {
        setFeedback({ kind: 'ok', text: t('palette.presetImportSuccess') });
      } else {
        setFeedback({ kind: 'err', text: res.error || t('palette.presetInvalidJson') });
      }
    } catch {
      setFeedback({ kind: 'err', text: t('palette.presetInvalidJson') });
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`h-10 px-3 inline-flex items-center gap-1.5 rounded-xl text-sm font-medium border transition-colors shrink-0 ${
          open
            ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-600 dark:text-indigo-300'
            : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
        }`}
      >
        <Bookmark className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
        <span className="truncate">{t('palette.presets')}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportFile}
      />

      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={t('palette.presets')}
            style={{
              position: 'fixed',
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              maxHeight: coords ? `${coords.maxHeight}px` : '440px',
              visibility: coords ? 'visible' : 'hidden',
              zIndex: 52,
            }}
            className="w-[min(350px,calc(100vw-24px))] rounded-2xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] flex flex-col overflow-hidden text-[var(--text-primary)]"
          >
            <div className="flex-1 min-h-0 overflow-y-auto studio-scroll p-3 space-y-3">
              {/* Built-in Presets */}
              <div>
                <div className="px-2 pb-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {t('palette.presetsBuiltIn')}
                </div>
                <div className="space-y-1">
                  {BUILTIN_PRESETS.map((preset) => {
                    const label =
                      locale === 'ru' && preset.nameRu ? preset.nameRu : preset.name;
                    const count = countEnabledInPreset(preset);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          applyPreset(preset);
                          setOpen(false);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-sm hover:bg-[var(--bg-hover)] transition-colors min-h-[44px]"
                      >
                        <span className="font-medium truncate">{label}</span>
                        <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Presets */}
              {customPresets.length > 0 && (
                <div>
                  <div className="px-2 pb-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {t('palette.presetsCustom')}
                  </div>
                  <div className="space-y-1">
                    {customPresets.map((preset) => {
                      const count = countEnabledInPreset(preset);
                      return (
                        <div
                          key={preset.id}
                          className="flex items-center gap-1 rounded-xl hover:bg-[var(--bg-hover)] transition-colors pr-1"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              applyPreset(preset);
                              setOpen(false);
                            }}
                            className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2 text-left text-sm min-h-[44px]"
                          >
                            <span className="font-medium truncate">{preset.name}</span>
                            <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                              {count}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCustomPreset(preset.id)}
                            title={t('palette.presetDelete')}
                            aria-label={t('palette.presetDelete')}
                            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
                          >
                            <Trash2 className="h-4 w-4 shrink-0" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Save & JSON Import/Export Footer */}
            <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 space-y-2.5 shrink-0">
              <form onSubmit={handleSave} className="flex items-center gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={t('palette.presetNamePlaceholder')}
                  className="flex-1 min-w-0 h-10 px-3 rounded-xl text-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500/70"
                />
                <button
                  type="submit"
                  title={t('palette.presetSave')}
                  className="h-10 px-3 inline-flex items-center gap-1.5 rounded-xl text-sm font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition-colors shrink-0"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>{t('common.save')}</span>
                </button>
              </form>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <Upload className="h-4 w-4 shrink-0" />
                  <span className="truncate">{t('palette.presetImport')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="h-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span className="truncate">{t('palette.presetExport')}</span>
                </button>
              </div>

              {feedback && (
                <div
                  className={`text-xs font-medium px-2.5 py-1.5 rounded-lg text-center ${
                    feedback.kind === 'ok'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {feedback.text}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
