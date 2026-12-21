import React, { useEffect } from 'react';
import { AppShell } from './components/layout/AppShell';
import { PALETTE_DATA } from './data/paletteLoader';
import { renderWorkerManager } from './engine/workerManager';
import { initializeStorePersistence, useMapartStore } from './store/useMapartStore';

export const App: React.FC = () => {
  const theme = useMapartStore((s) => s.theme);
  const locale = useMapartStore((s) => s.locale);
  const sourceImage = useMapartStore((s) => s.sourceImage);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);

  // Only subscribe to raster-affecting render settings so toggling grids/version never flickers!
  const mapSizeX = useMapartStore((s) => s.settings.mapSizeX);
  const mapSizeY = useMapartStore((s) => s.settings.mapSizeY);
  const crop = useMapartStore((s) => s.settings.crop);
  const backgroundFill = useMapartStore((s) => s.settings.backgroundFill);
  const staircaseMode = useMapartStore((s) => s.settings.staircaseMode);
  const betterColour = useMapartStore((s) => s.settings.betterColour);
  const ditherMethod = useMapartStore((s) => s.settings.ditherMethod);
  const preprocessingEnabled = useMapartStore((s) => s.settings.preprocessingEnabled);
  const brightness = useMapartStore((s) => s.settings.brightness);
  const contrast = useMapartStore((s) => s.settings.contrast);
  const saturation = useMapartStore((s) => s.settings.saturation);
  const red = useMapartStore((s) => s.settings.red);
  const green = useMapartStore((s) => s.settings.green);
  const blue = useMapartStore((s) => s.settings.blue);
  const backgroundBlendMode = useMapartStore((s) => s.settings.backgroundBlendMode);

  // Hydrate persisted state & IndexedDB project once on mount
  useEffect(() => {
    void initializeStorePersistence();
  }, []);

  // Sync dark/light theme class + browser/PWA theme-color meta tag
  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = isDark ? '#0f1117' : '#f8f9fc';
    }
  }, [theme]);

  // Sync HTML lang attribute
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  // Trigger background render worker with instant cancellation on raster input changes
  useEffect(() => {
    const state = useMapartStore.getState();

    if (!sourceImage) {
      renderWorkerManager.cancelCurrent();
      state.recomputeResolved();
      return;
    }

    state.setRenderStarted();

    renderWorkerManager.requestRender(
      {
        sourceRgba: sourceImage.rgba,
        sourceWidth: sourceImage.width,
        sourceHeight: sourceImage.height,
        settings: state.settings,
        selectedBlocks,
        colorGroups: PALETTE_DATA.colorGroups,
      },
      {
        onProgress: (progress) => {
          useMapartStore.getState().setRenderProgress(progress);
        },
        onResult: (res) => {
          useMapartStore
            .getState()
            .applyAutoRenderResult(
              res.width,
              res.height,
              res.autoColorGroupIds,
              res.autoTones,
              res.durationMs,
            );
        },
        onError: (err) => {
          useMapartStore.getState().setRenderError(err);
        },
      },
    );
  }, [
    sourceImage,
    selectedBlocks,
    mapSizeX,
    mapSizeY,
    crop,
    backgroundFill,
    staircaseMode,
    betterColour,
    ditherMethod,
    preprocessingEnabled,
    brightness,
    contrast,
    saturation,
    red,
    green,
    blue,
    backgroundBlendMode,
  ]);

  // Cancel any in-flight worker job on unmount
  useEffect(() => {
    return () => {
      renderWorkerManager.cancelCurrent();
    };
  }, []);

  return <AppShell />;
};

export default App;
