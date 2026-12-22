import React, { useEffect, useRef } from 'react';
import { AppShell } from './components/layout/AppShell';
import { PALETTE_DATA } from './data/paletteLoader';
import { renderWorkerManager } from './engine/workerManager';
import { initializeStorePersistence, useMapartStore } from './store/useMapartStore';
import type { RenderSettings } from './types/mapart';
import type { SourceImageState } from './types/store';

const sourceImageIdentityMap = new WeakMap<SourceImageState, number>();
let nextSourceImageIdentity = 1;

function getSourceImageIdentity(source: SourceImageState): number {
  let id = sourceImageIdentityMap.get(source);
  if (id === undefined) {
    id = nextSourceImageIdentity++;
    sourceImageIdentityMap.set(source, id);
  }
  return id;
}

function buildRenderFingerprint(
  sourceImage: SourceImageState,
  selectedBlocks: Record<number, string | null>,
  settings: RenderSettings,
): string {
  const sourceId = getSourceImageIdentity(sourceImage);
  const bg =
    settings.backgroundFill.kind === 'transparent'
      ? 'transparent'
      : `palette:${settings.backgroundFill.colorGroupId}:${settings.backgroundFill.tone}`;
  const blocksPart = PALETTE_DATA.colorGroups
    .map((group) => `${group.id}=${selectedBlocks[group.id] ?? ''}`)
    .join(',');

  return [
    sourceId,
    sourceImage.width,
    sourceImage.height,
    settings.mapSizeX,
    settings.mapSizeY,
    settings.crop.mode,
    settings.crop.zoom,
    settings.crop.offsetX,
    settings.crop.offsetY,
    bg,
    settings.staircaseMode,
    settings.betterColour ? 1 : 0,
    settings.ditherMethod,
    settings.preprocessingEnabled ? 1 : 0,
    settings.brightness,
    settings.contrast,
    settings.saturation,
    settings.red,
    settings.green,
    settings.blue,
    settings.backgroundBlendMode,
    blocksPart,
  ].join('|');
}

export const App: React.FC = () => {
  const theme = useMapartStore((s) => s.theme);
  const locale = useMapartStore((s) => s.locale);
  const projectHydrated = useMapartStore((s) => s.projectHydrated);
  const tabs = useMapartStore((s) => s.tabs);
  const activeTabId = useMapartStore((s) => s.activeTabId);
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

  // Per-tab completed render fingerprints + buffer identity to avoid redundant re-renders on switch
  const renderedFingerprintsRef = useRef<
    Map<string, { fingerprint: string; buffer: Int16Array }>
  >(new Map());
  const activeJobRef = useRef<{ tabId: string; fingerprint: string; seq: number } | null>(null);
  const renderSeqRef = useRef(0);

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

  // Prune render fingerprints and cancel in-flight worker job for closed tabs
  useEffect(() => {
    const aliveIds = new Set(tabs.map((tab) => tab.id));
    for (const tabId of renderedFingerprintsRef.current.keys()) {
      if (!aliveIds.has(tabId)) {
        renderedFingerprintsRef.current.delete(tabId);
      }
    }
    if (activeJobRef.current && !aliveIds.has(activeJobRef.current.tabId)) {
      activeJobRef.current = null;
      renderWorkerManager.cancelCurrent();
    }
  }, [tabs]);

  // Trigger tab-aware background render worker with instant cancellation on raster input changes
  useEffect(() => {
    if (!projectHydrated) {
      return;
    }

    const state = useMapartStore.getState();
    const tabId = activeTabId;

    if (!sourceImage) {
      renderedFingerprintsRef.current.delete(tabId);
      if (activeJobRef.current?.tabId === tabId) {
        activeJobRef.current = null;
        renderWorkerManager.cancelCurrent();
        state.setRenderError(null, tabId);
      }
      state.recomputeResolved();
      return;
    }

    const expectedW = mapSizeX * 128;
    const expectedH = mapSizeY * 128;
    const fingerprint = buildRenderFingerprint(sourceImage, selectedBlocks, state.settings);
    const cached = renderedFingerprintsRef.current.get(tabId);
    const dimsMatch = state.autoWidth === expectedW && state.autoHeight === expectedH;
    const hasAutoBuffers = state.autoColorGroupIds.length === expectedW * expectedH;

    if (
      cached !== undefined &&
      cached.fingerprint === fingerprint &&
      cached.buffer === state.autoColorGroupIds &&
      dimsMatch &&
      hasAutoBuffers
    ) {
      if (activeJobRef.current?.tabId === tabId) {
        activeJobRef.current = null;
        renderWorkerManager.cancelCurrent();
        state.setRenderError(null, tabId);
      }
      return;
    }

    if (
      activeJobRef.current !== null &&
      activeJobRef.current.tabId === tabId &&
      activeJobRef.current.fingerprint === fingerprint
    ) {
      return;
    }

    // If interrupting a render for a different tab, clear that tab's in-progress flag
    if (activeJobRef.current !== null && activeJobRef.current.tabId !== tabId) {
      const prevTabId = activeJobRef.current.tabId;
      renderedFingerprintsRef.current.delete(prevTabId);
      state.setRenderError(null, prevTabId);
    }

    const seq = ++renderSeqRef.current;
    activeJobRef.current = { tabId, fingerprint, seq };
    state.setRenderStarted(tabId);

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
          if (activeJobRef.current?.seq === seq) {
            useMapartStore.getState().setRenderProgress(progress, tabId);
          }
        },
        onResult: (res) => {
          if (activeJobRef.current?.seq !== seq) {
            return;
          }
          activeJobRef.current = null;
          useMapartStore
            .getState()
            .applyAutoRenderResult(
              res.width,
              res.height,
              res.autoColorGroupIds,
              res.autoTones,
              res.durationMs,
              tabId,
            );
          const updatedTab = useMapartStore.getState().tabs.find((t) => t.id === tabId);
          if (updatedTab?.autoColorGroupIds === res.autoColorGroupIds) {
            renderedFingerprintsRef.current.set(tabId, {
              fingerprint,
              buffer: res.autoColorGroupIds,
            });
          } else if (updatedTab) {
            useMapartStore.getState().setRenderError(null, tabId);
          }
        },
        onCancelled: () => {
          if (activeJobRef.current?.seq === seq) {
            activeJobRef.current = null;
            useMapartStore.getState().setRenderError(null, tabId);
          }
        },
        onError: (err) => {
          if (activeJobRef.current?.seq !== seq) {
            return;
          }
          activeJobRef.current = null;
          renderedFingerprintsRef.current.delete(tabId);
          useMapartStore.getState().setRenderError(err, tabId);
        },
      },
    );
  }, [
    projectHydrated,
    activeTabId,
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
      activeJobRef.current = null;
      renderWorkerManager.cancelCurrent();
    };
  }, []);

  return <AppShell />;
};

export default App;
