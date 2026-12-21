import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Crop, Download, Palette, SlidersHorizontal, Upload } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import {
  isStartupModalVisible,
  loadImageFileToSource,
  useMapartStore,
} from '../../store/useMapartStore';
import { MapCanvasWorkspace } from '../canvas/MapCanvasWorkspace';
import {
  ConfirmReplaceImageModal,
  type PendingImageReplace,
} from '../modals/ConfirmReplaceImageModal';
import { CropperModal } from '../modals/CropperModal';
import { ExportModal } from '../modals/ExportModal';
import { StartupModal } from '../modals/StartupModal';
import { PaletteSidebar } from '../palette/PaletteSidebar';
import { SettingsSidebar } from '../settings/SettingsSidebar';
import { MobileDrawer } from './MobileDrawer';
import { TopBar } from './TopBar';

const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|svg|ico)$/i;

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) {
    return true;
  }
  // On Windows/Electron, formats like .webp/.avif/.jfif may have an empty MIME type
  return file.type === '' && IMAGE_FILE_EXT_RE.test(file.name);
}

export const AppShell: React.FC = () => {
  const { t } = useTranslation();

  const sourceImage = useMapartStore((s) => s.sourceImage);
  const overrides = useMapartStore((s) => s.overrides);
  const overridesSize = overrides.size;
  const projectHydrated = useMapartStore((s) => s.projectHydrated);
  const startupDismissed = useMapartStore((s) => s.startupDismissed);
  const cropperModalOpen = useMapartStore((s) => s.cropperModalOpen);
  const exportModalOpen = useMapartStore((s) => s.exportModalOpen);
  const mobilePanel = useMapartStore((s) => s.mobilePanel);
  const setMobilePanel = useMapartStore((s) => s.setMobilePanel);
  const setSourceImage = useMapartStore((s) => s.setSourceImage);
  const dismissStartupModal = useMapartStore((s) => s.dismissStartupModal);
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const showStartupModal = isStartupModalVisible({
    projectHydrated,
    sourceImage,
    overrides,
    startupDismissed,
    cropperModalOpen,
    exportModalOpen,
  });
  const isAppBlockedByModal = !projectHydrated || showStartupModal || pendingReplace !== null;

  useEffect(() => {
    return () => {
      useMapartStore.getState().setReplaceConfirmModalOpen(false);
    };
  }, []);

  // Reset drag overlay state whenever a drop-blocking modal opens
  useEffect(() => {
    if (pendingReplace !== null || cropperModalOpen || exportModalOpen) {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
    }
  }, [pendingReplace, cropperModalOpen, exportModalOpen]);

  const handleLoadImageFile = useCallback(
    async (file: File) => {
      if (!isImageFile(file)) return;
      try {
        setRenderError(null);
        const source = await loadImageFileToSource(file);
        setSourceImage(source, true);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setRenderError(message);
      }
    },
    [setSourceImage, setRenderError],
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void handleLoadImageFile(file);
    }
  };

  const openImagePickerDirect = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const openImagePicker = useCallback(() => {
    const state = useMapartStore.getState();
    if (!state.projectHydrated) return;
    if (state.sourceImage !== null || state.overrides.size > 0) {
      setMobilePanel('none');
      setPendingReplace({ kind: 'picker' });
      setReplaceConfirmModalOpen(true);
      return;
    }
    fileInputRef.current?.click();
  }, [setMobilePanel, setReplaceConfirmModalOpen]);

  const handleConfirmReplace = useCallback(() => {
    const current = pendingReplace;
    setPendingReplace(null);
    setReplaceConfirmModalOpen(false);
    if (!current) return;
    if (current.kind === 'picker') {
      // Must remain synchronous inside the button click handler to keep user activation
      fileInputRef.current?.click();
    } else {
      void handleLoadImageFile(current.file);
    }
  }, [pendingReplace, setReplaceConfirmModalOpen, handleLoadImageFile]);

  const handleCancelReplace = useCallback(() => {
    setPendingReplace(null);
    setReplaceConfirmModalOpen(false);
  }, [setReplaceConfirmModalOpen]);

  const handleStartBlankCanvas = useCallback(() => {
    dismissStartupModal();
    setActiveTool('pencil');
  }, [dismissStartupModal, setActiveTool]);

  // Global drag-and-drop image loading anywhere in the window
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
        state.exportModalOpen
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
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        const imageFile = Array.from(files).find(isImageFile);
        if (!imageFile) return;
        const state = useMapartStore.getState();
        if (state.sourceImage !== null || state.overrides.size > 0) {
          setMobilePanel('none');
          setPendingReplace({ kind: 'drop', file: imageFile });
          setReplaceConfirmModalOpen(true);
        } else {
          void handleLoadImageFile(imageFile);
        }
      }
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
  }, [handleLoadImageFile, setMobilePanel, setReplaceConfirmModalOpen]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Hidden shared image input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Interactive Studio Shell (made inert when blocking Startup or Confirm Replace modal is active) */}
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
        />

        {/* Subtle Render Error Toast Banner (shown inline inside StartupModal while startup modal is active) */}
        {renderError && !showStartupModal && (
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

          {/* Center Interactive Map Canvas Workspace */}
          <section className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">
            <MapCanvasWorkspace />
          </section>

          {/* Right Collapsible Settings Sidebar (Desktop) */}
          {rightOpen && (
            <aside className="hidden lg:flex w-[384px] shrink-0 border-l border-[var(--border-subtle)] flex-col min-h-0 overflow-hidden">
              <SettingsSidebar />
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
            className={`min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors ${
              mobilePanel === 'settings'
                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <SlidersHorizontal className="h-5 w-5 shrink-0" />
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
          title={t('settings.title')}
          onClose={() => setMobilePanel('none')}
        >
          <SettingsSidebar />
        </MobileDrawer>
      </div>

      {/* Modals (Fullscreen on Mobile, Centered on Desktop) */}
      <StartupModal
        open={showStartupModal}
        isDraggingFile={isDraggingFile}
        error={renderError}
        onDismissError={() => setRenderError(null)}
        onOpenImagePicker={openImagePickerDirect}
        onStartBlankCanvas={handleStartBlankCanvas}
      />
      <ConfirmReplaceImageModal
        pending={pendingReplace}
        hasCurrentImage={sourceImage !== null}
        currentImageName={sourceImage?.name ?? null}
        overridesCount={overridesSize}
        onConfirm={handleConfirmReplace}
        onCancel={handleCancelReplace}
      />
      <CropperModal />
      <ExportModal />

      {/* Full-Window Drag & Drop Image Overlay (renders above startup modal too) */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-3 z-[60] rounded-3xl border-2 border-dashed border-indigo-500 bg-indigo-500/12 backdrop-blur-[3px] flex flex-col items-center justify-center gap-4 text-center p-6">
          <div className="h-16 w-16 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg">
            <Upload className="h-9 w-9 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-semibold text-[var(--text-primary)]">
            {t('canvas.dropOverlay')}
          </div>
        </div>
      )}
    </div>
  );
};
