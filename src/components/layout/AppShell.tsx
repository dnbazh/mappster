import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Crop,
  Download,
  Palette,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { buildDefaultSelectedBlocks, buildRememberedBlocks } from '../../data/paletteLoader';
import { saveExportedFile } from '../../export/exportManager';
import {
  exportProjectArchive,
  importProjectArchive,
  PROJECT_FILE_EXTENSION,
} from '../../export/projectArchive';
import { useTranslation } from '../../i18n/useTranslation';
import {
  createDefaultSettings,
  decodeBlobToSource,
  getSourceImageBlob,
  loadImageFileToSource,
  useMapartStore,
} from '../../store/useMapartStore';
import type { SourceImageState } from '../../types/store';
import { MapCanvasWorkspace } from '../canvas/MapCanvasWorkspace';
import { NewTabWelcome } from '../canvas/NewTabWelcome';
import { ConfirmCloseTabModal } from '../modals/ConfirmCloseTabModal';
import {
  ConfirmReplaceImageModal,
  type PendingImageReplace,
} from '../modals/ConfirmReplaceImageModal';
import { CropperModal } from '../modals/CropperModal';
import { ExportModal } from '../modals/ExportModal';
import { MaterialsExportModal } from '../modals/MaterialsExportModal';
import { Preview3DModal } from '../modals/Preview3DModal';
import { PaletteSidebar } from '../palette/PaletteSidebar';
import {
  extractImageFilesFromClipboard,
  isEditableTarget,
  isImageFile,
} from './clipboardPaste';
import { MobileDrawer } from './MobileDrawer';
import { RightStudioSidebar } from './RightStudioSidebar';
import { TabBar } from './TabBar';
import { TopBar } from './TopBar';

function isProjectArchiveFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(PROJECT_FILE_EXTENSION);
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

export const AppShell: React.FC = () => {
  const { t } = useTranslation();

  const activeTabMode = useMapartStore((s) => s.activeTabMode);
  const sourceImage = useMapartStore((s) => s.sourceImage);
  const manualEditCount = useMapartStore((s) => s.manualEditCount);
  const layersCount = useMapartStore((s) => s.layers.length);
  const rightSidebarTab = useMapartStore((s) => s.rightSidebarTab);
  const isActiveLayerHidden = useMapartStore((s) => {
    const active = s.layers.find((layer) => layer.id === s.activeLayerId);
    return active !== undefined && !active.visible;
  });
  const projectHydrated = useMapartStore((s) => s.projectHydrated);
  const cropperModalOpen = useMapartStore((s) => s.cropperModalOpen);
  const exportModalOpen = useMapartStore((s) => s.exportModalOpen);
  const materialsModalOpen = useMapartStore((s) => s.materialsModalOpen);
  const preview3dModalOpen = useMapartStore((s) => s.preview3dModalOpen);
  const mobilePanel = useMapartStore((s) => s.mobilePanel);
  const setMobilePanel = useMapartStore((s) => s.setMobilePanel);
  const setSourceImage = useMapartStore((s) => s.setSourceImage);
  const startBlankInActiveTab = useMapartStore((s) => s.startBlankInActiveTab);
  const openSourceInNewTab = useMapartStore((s) => s.openSourceInNewTab);
  const openMultipleSources = useMapartStore((s) => s.openMultipleSources);
  const closeTab = useMapartStore((s) => s.closeTab);
  const importProjectTabs = useMapartStore((s) => s.importProjectTabs);
  const setReplaceConfirmModalOpen = useMapartStore((s) => s.setReplaceConfirmModalOpen);
  const setCropperModalOpen = useMapartStore((s) => s.setCropperModalOpen);
  const setExportModalOpen = useMapartStore((s) => s.setExportModalOpen);
  const setActiveTool = useMapartStore((s) => s.setActiveTool);
  const renderError = useMapartStore((s) => s.renderError);
  const setRenderError = useMapartStore((s) => s.setRenderError);
  const leftOpen = useMapartStore((s) => s.leftSidebarOpen);
  const rightOpen = useMapartStore((s) => s.rightSidebarOpen);
  const setLeftSidebarOpen = useMapartStore((s) => s.setLeftSidebarOpen);
  const setRightSidebarOpen = useMapartStore((s) => s.setRightSidebarOpen);

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [pendingReplace, setPendingReplace] = useState<PendingImageReplace | null>(null);
  const [pendingCloseTab, setPendingCloseTab] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<'active' | 'newTab' | 'replace'>('active');
  const dragDepthRef = useRef(0);
  const pendingCloseTabRef = useRef(pendingCloseTab);
  pendingCloseTabRef.current = pendingCloseTab;

  const isAppBlockedByModal =
    !projectHydrated || pendingReplace !== null || pendingCloseTab !== null;

  useEffect(() => {
    return () => {
      useMapartStore.getState().setReplaceConfirmModalOpen(false);
    };
  }, []);

  // Auto-dismiss non-blocking toast notification after 4 seconds
  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      setToastMessage(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Reset drag overlay state whenever a drop-blocking modal opens
  useEffect(() => {
    if (
      pendingReplace !== null ||
      pendingCloseTab !== null ||
      cropperModalOpen ||
      exportModalOpen ||
      materialsModalOpen ||
      preview3dModalOpen
    ) {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
    }
  }, [
    pendingReplace,
    pendingCloseTab,
    cropperModalOpen,
    exportModalOpen,
    materialsModalOpen,
    preview3dModalOpen,
  ]);

  const loadFilesToSources = useCallback(
    async (files: File[]): Promise<SourceImageState[]> => {
      const results = await Promise.allSettled(files.map((file) => loadImageFileToSource(file)));
      const loaded: SourceImageState[] = [];
      let firstError: string | null = null;
      for (const res of results) {
        if (res.status === 'fulfilled') {
          loaded.push(res.value);
        } else if (firstError === null) {
          firstError = res.reason instanceof Error ? res.reason.message : String(res.reason);
        }
      }
      if (loaded.length === 0 && firstError !== null) {
        setRenderError(firstError);
      }
      return loaded;
    },
    [setRenderError],
  );

  const handleLoadImageFiles = useCallback(
    async (files: File[], target: 'active' | 'newTab' | 'replace') => {
      const imageFiles = files.filter(isImageFile);
      if (imageFiles.length === 0) return;

      setRenderError(null);
      const loaded = await loadFilesToSources(imageFiles);
      if (loaded.length === 0) return;

      if (loaded.length === 1) {
        if (target === 'newTab') {
          openSourceInNewTab(loaded[0], true);
        } else {
          setSourceImage(loaded[0], true);
        }
        return;
      }

      if (target === 'replace') {
        setSourceImage(loaded[0], false);
        for (let i = 1; i < loaded.length; i++) {
          openSourceInNewTab(loaded[i], false);
        }
        return;
      }

      openMultipleSources(loaded);
    },
    [loadFilesToSources, openMultipleSources, openSourceInNewTab, setRenderError, setSourceImage],
  );

  const handleImportProjectFile = useCallback(
    async (file: File) => {
      try {
        setRenderError(null);
        const buffer = await file.arrayBuffer();
        const importedTabs = await importProjectArchive({
          data: new Uint8Array(buffer),
          decodeImageBlob: decodeBlobToSource,
          defaultSettings: createDefaultSettings(),
          defaultSelectedBlocks: buildDefaultSelectedBlocks(),
          defaultRememberedBlocks: buildRememberedBlocks(),
        });
        importProjectTabs(importedTabs, { replaceWorkspace: false });
        setToastMessage(t('project.imported', { count: importedTabs.length }));
      } catch {
        setRenderError(t('project.errorInvalid'));
      }
    },
    [importProjectTabs, setRenderError, t],
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    const target = uploadTargetRef.current;
    uploadTargetRef.current = 'active';
    if (files.length > 0) {
      void handleLoadImageFiles(files, target);
    }
  };

  const handleProjectInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void handleImportProjectFile(file);
    }
  };

  const openImagePickerDirect = useCallback(() => {
    uploadTargetRef.current = 'active';
    fileInputRef.current?.click();
  }, []);

  const openProjectPicker = useCallback(() => {
    const state = useMapartStore.getState();
    if (!state.projectHydrated) return;
    projectInputRef.current?.click();
  }, []);

  const openImagePicker = useCallback(() => {
    const state = useMapartStore.getState();
    if (!state.projectHydrated) return;
    const hasUnsavedWork =
      state.sourceImage !== null || state.manualEditCount > 0 || state.layers.length > 1;
    if (!hasUnsavedWork) {
      uploadTargetRef.current = 'active';
      fileInputRef.current?.click();
      return;
    }
    setMobilePanel('none');
    setPendingReplace({ kind: 'picker' });
    setReplaceConfirmModalOpen(true);
  }, [setMobilePanel, setReplaceConfirmModalOpen]);

  const handleOpenInNewTab = useCallback(() => {
    const current = pendingReplace;
    setPendingReplace(null);
    setReplaceConfirmModalOpen(false);
    if (!current) return;
    if (current.kind === 'picker') {
      uploadTargetRef.current = 'newTab';
      // Synchronous inside click handler to preserve user activation
      fileInputRef.current?.click();
    } else {
      void handleLoadImageFiles([current.file], 'newTab');
    }
  }, [pendingReplace, setReplaceConfirmModalOpen, handleLoadImageFiles]);

  const handleReplaceCurrent = useCallback(() => {
    const current = pendingReplace;
    setPendingReplace(null);
    setReplaceConfirmModalOpen(false);
    if (!current) return;
    if (current.kind === 'picker') {
      uploadTargetRef.current = 'replace';
      // Synchronous inside click handler to preserve user activation
      fileInputRef.current?.click();
    } else {
      void handleLoadImageFiles([current.file], 'replace');
    }
  }, [pendingReplace, setReplaceConfirmModalOpen, handleLoadImageFiles]);

  const handleCancelReplace = useCallback(() => {
    setPendingReplace(null);
    setReplaceConfirmModalOpen(false);
  }, [setReplaceConfirmModalOpen]);

  const handleStartBlankCanvas = useCallback(() => {
    startBlankInActiveTab();
    setActiveTool('pencil');
  }, [startBlankInActiveTab, setActiveTool]);

  const handleRequestCloseTab = useCallback(
    (tabId: string) => {
      const tab = useMapartStore.getState().tabs.find((item) => item.id === tabId);
      if (!tab) return;
      if (tab.sourceImage !== null || tab.manualEditCount > 0 || tab.layers.length > 1) {
        setMobilePanel('none');
        setPendingCloseTab({ id: tab.id, title: tab.title });
      } else {
        closeTab(tab.id);
      }
    },
    [closeTab, setMobilePanel],
  );

  const handleConfirmCloseTab = useCallback(() => {
    const target = pendingCloseTab;
    setPendingCloseTab(null);
    if (target) {
      closeTab(target.id);
    }
  }, [pendingCloseTab, closeTab]);

  const handleCancelCloseTab = useCallback(() => {
    setPendingCloseTab(null);
  }, []);

  const handleSaveActiveProject = useCallback(async () => {
    const state = useMapartStore.getState();
    const activeTab = state.tabs.find((tab) => tab.id === state.activeTabId);
    if (!activeTab) return;
    try {
      setRenderError(null);
      const data = await exportProjectArchive({
        tabs: [activeTab],
        getSourceBlob: getSourceImageBlob,
      });
      const baseName = sanitizeFilename(activeTab.title, 'mappster-project');
      const filename = baseName.toLowerCase().endsWith(PROJECT_FILE_EXTENSION)
        ? baseName
        : `${baseName}${PROJECT_FILE_EXTENSION}`;
      const result = await saveExportedFile(filename, 'application/zip', data);
      if (result.saved) {
        setToastMessage(t('project.saved', { filename }));
      }
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : String(err));
    }
  }, [setRenderError, t]);

  const handleSaveAllProjects = useCallback(async () => {
    const state = useMapartStore.getState();
    if (state.tabs.length === 0) return;
    try {
      setRenderError(null);
      const data = await exportProjectArchive({
        tabs: state.tabs,
        getSourceBlob: getSourceImageBlob,
      });
      const baseName =
        state.tabs.length === 1
          ? sanitizeFilename(state.tabs[0].title, 'mappster-project')
          : `mappster-workspace-${state.tabs.length}tabs`;
      const filename = baseName.toLowerCase().endsWith(PROJECT_FILE_EXTENSION)
        ? baseName
        : `${baseName}${PROJECT_FILE_EXTENSION}`;
      const result = await saveExportedFile(filename, 'application/zip', data);
      if (result.saved) {
        setToastMessage(t('project.saved', { filename }));
      }
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : String(err));
    }
  }, [setRenderError, t]);

  // Global drag-and-drop image & .mappster project loading anywhere in the window
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean => {
      const types = e.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes('Files'));
    };

    const isDropBlocked = (): boolean => {
      const state = useMapartStore.getState();
      return (
        !state.projectHydrated ||
        state.replaceConfirmModalOpen ||
        state.cropperModalOpen ||
        state.exportModalOpen ||
        state.materialsModalOpen ||
        state.preview3dModalOpen ||
        pendingCloseTabRef.current !== null
      );
    };

    const resetDragState = () => {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
    };

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (isDropBlocked()) return;
      dragDepthRef.current += 1;
      setIsDraggingFile(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = isDropBlocked() ? 'none' : 'copy';
      }
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.relatedTarget === null) {
        resetDragState();
        return;
      }
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFile(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      resetDragState();
      if (isDropBlocked()) return;

      const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      if (files.length === 0) return;

      const projectFile = files.find(isProjectArchiveFile);
      if (projectFile) {
        void handleImportProjectFile(projectFile);
        return;
      }

      const imageFiles = files.filter(isImageFile);
      if (imageFiles.length === 0) return;

      void (async () => {
        setRenderError(null);
        const loaded = await loadFilesToSources(imageFiles);
        if (loaded.length > 0) {
          openMultipleSources(loaded);
        }
      })();
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', resetDragState);
    window.addEventListener('blur', resetDragState);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDragState);
      window.removeEventListener('blur', resetDragState);
    };
  }, [handleImportProjectFile, loadFilesToSources, openMultipleSources, setRenderError]);

  // Global Ctrl+V image paste — active ONLY on the welcome/new tab so canvas internal paste is unaffected
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const state = useMapartStore.getState();
      if (
        !state.projectHydrated ||
        state.activeTabMode !== 'new' ||
        state.replaceConfirmModalOpen ||
        state.cropperModalOpen ||
        state.exportModalOpen ||
        state.materialsModalOpen ||
        state.preview3dModalOpen ||
        pendingCloseTabRef.current !== null ||
        isEditableTarget(e.target) ||
        Boolean(document.querySelector('[aria-modal="true"]'))
      ) {
        return;
      }

      const imageFiles = extractImageFilesFromClipboard(e.clipboardData);
      if (imageFiles.length === 0) return;

      e.preventDefault();
      void (async () => {
        setRenderError(null);
        const loaded = await loadFilesToSources(imageFiles);
        if (loaded.length > 0) {
          openMultipleSources(loaded);
        }
      })();
    };

    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [loadFilesToSources, openMultipleSources, setRenderError]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Hidden shared image input (supports multi-file selection) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Hidden shared project archive input (.mappster) */}
      <input
        ref={projectInputRef}
        type="file"
        accept=".mappster,application/zip"
        className="hidden"
        onChange={handleProjectInputChange}
      />

      {/* Interactive Studio Shell (made inert when blocking confirmation modal is active) */}
      <div
        inert={isAppBlockedByModal}
        aria-hidden={isAppBlockedByModal || undefined}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        {/* Top Studio Bar */}
        <TopBar
          leftOpen={leftOpen}
          rightOpen={rightOpen}
          onToggleLeft={() => setLeftSidebarOpen(!leftOpen)}
          onToggleRight={() => setRightSidebarOpen(!rightOpen)}
          onOpenImagePicker={openImagePicker}
          onOpenProject={openProjectPicker}
          onSaveActiveProject={() => void handleSaveActiveProject()}
          onSaveAllProjects={() => void handleSaveAllProjects()}
        />

        {/* Render / Project Error Banner */}
        {renderError && (
          <div className="px-3.5 py-2 bg-rose-500/15 border-b border-rose-500/30 text-rose-600 dark:text-rose-300 text-sm flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">
              {t('common.error')}: {renderError}
            </span>
            <button
              type="button"
              onClick={() => setRenderError(null)}
              className="text-xs font-semibold underline shrink-0"
            >
              {t('common.close')}
            </button>
          </div>
        )}

        {/* Main 3-Column Studio Grid (Desktop lg+) / Fullscreen Workspace (< lg) */}
        <main className="flex-1 min-h-0 flex relative overflow-hidden">
          {/* Left Collapsible Palette Sidebar (Desktop) */}
          {leftOpen && (
            <aside className="hidden lg:flex w-[376px] shrink-0 border-r border-[var(--border-subtle)] flex-col min-h-0 overflow-hidden">
              <PaletteSidebar />
            </aside>
          )}

          {/* Center Multi-Tab Workspace Column */}
          <section className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">
            <TabBar onRequestCloseTab={handleRequestCloseTab} />
            {activeTabMode === 'new' ? (
              <NewTabWelcome
                onOpenImagePicker={openImagePickerDirect}
                onStartBlankCanvas={handleStartBlankCanvas}
                onOpenProjectPicker={openProjectPicker}
              />
            ) : (
              <MapCanvasWorkspace />
            )}
          </section>

          {/* Right Collapsible Settings & Layers Sidebar (Desktop) */}
          {rightOpen && (
            <aside className="hidden lg:flex w-[384px] shrink-0 border-l border-[var(--border-subtle)] flex-col min-h-0 overflow-hidden">
              <RightStudioSidebar />
            </aside>
          )}
        </main>

        {/* Mobile & Tablet Bottom Studio Action Bar (< lg, 44px+ touch targets) */}
        <nav
          aria-label="Studio navigation"
          className="lg:hidden shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)]/95 backdrop-blur-md pb-safe px-2 py-1.5 grid grid-cols-4 gap-1.5 select-none"
        >
          <button
            type="button"
            onClick={() => setMobilePanel(mobilePanel === 'palette' ? 'none' : 'palette')}
            className={`min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors ${
              mobilePanel === 'palette'
                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Palette className="h-5 w-5 shrink-0" />
            <span>{t('mobile.palette')}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobilePanel(mobilePanel === 'settings' ? 'none' : 'settings')}
            className={`relative min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors ${
              mobilePanel === 'settings'
                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <span className="relative inline-flex">
              <SlidersHorizontal className="h-5 w-5 shrink-0" />
              {isActiveLayerHidden && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-[var(--bg-panel)]"
                />
              )}
            </span>
            <span>{t('mobile.settings')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobilePanel('none');
              setCropperModalOpen(true);
            }}
            className="min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Crop className="h-5 w-5 shrink-0" />
            <span>{t('mobile.crop')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobilePanel('none');
              setExportModalOpen(true);
            }}
            className="min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition-colors"
          >
            <Download className="h-5 w-5 shrink-0" />
            <span>{t('mobile.export')}</span>
          </button>
        </nav>

        {/* Mobile Slide-Over Drawers */}
        <MobileDrawer
          open={mobilePanel === 'palette'}
          side="left"
          title={t('palette.title')}
          onClose={() => setMobilePanel('none')}
        >
          <PaletteSidebar />
        </MobileDrawer>

        <MobileDrawer
          open={mobilePanel === 'settings'}
          side="right"
          title={rightSidebarTab === 'layers' ? t('layers.title') : t('settings.title')}
          onClose={() => setMobilePanel('none')}
        >
          <RightStudioSidebar />
        </MobileDrawer>
      </div>

      {/* Non-blocking Project Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[52] max-w-[calc(100vw-32px)] px-4 py-2.5 rounded-2xl bg-[var(--bg-panel)] border border-emerald-500/40 shadow-[var(--shadow-float)] flex items-center gap-2.5 text-sm font-medium text-[var(--text-primary)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          <span className="truncate">{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label={t('common.close')}
            className="h-6 w-6 -mr-1 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0"
          >
            <X className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>
      )}

      {/* Modals (Fullscreen on Mobile, Centered on Desktop) */}
      <ConfirmReplaceImageModal
        pending={pendingReplace}
        hasCurrentImage={sourceImage !== null}
        currentImageName={sourceImage?.name ?? null}
        overridesCount={manualEditCount}
        layersCount={layersCount}
        onOpenInNewTab={handleOpenInNewTab}
        onReplaceCurrent={handleReplaceCurrent}
        onCancel={handleCancelReplace}
      />
      <ConfirmCloseTabModal
        tab={pendingCloseTab}
        onConfirm={handleConfirmCloseTab}
        onCancel={handleCancelCloseTab}
      />
      <CropperModal />
      <ExportModal />
      <MaterialsExportModal />
      <Preview3DModal />

      {/* Full-Window Drag & Drop Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-3 z-[60] rounded-3xl border-2 border-dashed border-indigo-500 bg-indigo-500/12 backdrop-blur-[3px] flex flex-col items-center justify-center gap-4 text-center p-6">
          <div className="h-16 w-16 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg">
            <Upload className="h-9 w-9 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-semibold text-[var(--text-primary)]">
            {t('canvas.dropOverlayMulti')}
          </div>
        </div>
      )}
    </div>
  );
};
