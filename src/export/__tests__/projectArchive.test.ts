import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VERSION,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../../data/paletteLoader';
import type { MapartLayer, PixelOverride, RenderSettings } from '../../types/mapart';
import type { MapartTab, SourceImageState } from '../../types/store';
import {
  PROJECT_ARCHIVE_VERSION,
  PROJECT_FILE_EXTENSION,
  exportProjectArchive,
  importProjectArchive,
} from '../projectArchive';

function makeDefaultSettings(overrides: Partial<RenderSettings> = {}): RenderSettings {
  return {
    versionId: DEFAULT_VERSION.id,
    mapSizeX: 1,
    mapSizeY: 1,
    crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
    backgroundFill: { kind: 'transparent' },
    showGridOverlay: true,
    showChunkGrid: false,
    staircaseMode: 'VALLEY',
    moreStaircaseOptions: false,
    whereSupportBlocks: 'IMPORTANT',
    supportBlockId: 'cobblestone',
    includeNoobline: true,
    betterColour: true,
    ditherMethod: 'FloydSteinberg',
    preprocessingEnabled: false,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    red: 100,
    green: 100,
    blue: 100,
    backgroundBlendMode: 'DITHERED',
    ...overrides,
  };
}

function makeTab(partial: Partial<MapartTab> = {}): MapartTab {
  const settings = partial.settings ?? makeDefaultSettings();
  const width = settings.mapSizeX * 128;
  const height = settings.mapSizeY * 128;
  const sourceImage = partial.sourceImage ?? null;
  const initialOverrides = partial.overrides ?? new Map<number, PixelOverride>();
  const defaultLayer: MapartLayer = {
    id: 'layer_1',
    name: sourceImage !== null ? 'Source' : 'Layer 1',
    customName: false,
    ...(sourceImage !== null ? {} : { defaultNameIndex: 1 }),
    kind: sourceImage !== null ? 'auto' : 'paint',
    visible: true,
    pixels: initialOverrides,
  };
  const layers = partial.layers ?? [defaultLayer];
  const activeLayerId = partial.activeLayerId ?? layers[layers.length - 1].id;
  const activeLayer = layers.find((l) => l.id === activeLayerId) ?? layers[layers.length - 1];
  const manualEditCount =
    partial.manualEditCount ?? layers.reduce((acc, layer) => acc + layer.pixels.size, 0);
  return {
    id: partial.id ?? 'tab_1',
    title: partial.title ?? 'Mapart 1',
    customTitle: partial.customTitle ?? false,
    mode: partial.mode ?? 'canvas',
    sourceImage,
    settings,
    selectedBlocks: partial.selectedBlocks ?? buildDefaultSelectedBlocks(),
    rememberedBlocks: partial.rememberedBlocks ?? buildRememberedBlocks(),
    autoWidth: width,
    autoHeight: height,
    autoColorGroupIds: new Int16Array(width * height).fill(-1),
    autoTones: new Uint8Array(width * height).fill(1),
    renderProgress: 1,
    isRendering: false,
    lastRenderMs: 0,
    renderError: null,
    layers,
    activeLayerId,
    manualEditCount,
    overrides: activeLayer.pixels,
    undoStack: [],
    redoStack: [],
    resolvedColorGroupIds: new Int16Array(width * height).fill(-1),
    resolvedTones: new Uint8Array(width * height).fill(1),
    resolvedRgba: new Uint8ClampedArray(width * height * 4),
    materialCounts: {
      byColorGroup: {},
      supportBlocks: 0,
      totalBlocks: 0,
      emptyPixels: width * height,
    },
    activeColor: { colorGroupId: 1, tone: 'normal' },
    selection: null,
    floatingPaste: null,
    highlightedColorGroupId: null,
    exportDescription: partial.exportDescription ?? '',
    viewport: null,
    floatingToolbarLayout: partial.floatingToolbarLayout ?? { main: null, context: null },
  };
}

function makeSampleSourceImage(name = 'hero.png', w = 4, h = 3): SourceImageState {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < rgba.length; i++) {
    rgba[i] = (i * 17 + 31) & 0xff;
  }
  return {
    name,
    width: w,
    height: h,
    previewUrl: '',
    rgba,
  };
}

describe('projectArchive', () => {
  const defaultSettings = makeDefaultSettings();
  const defaultSelected = buildDefaultSelectedBlocks();
  const defaultRemembered = buildRememberedBlocks();

  it('exports constants correctly', () => {
    expect(PROJECT_FILE_EXTENSION).toBe('.mappster');
    expect(PROJECT_ARCHIVE_VERSION).toBe(1);
  });

  it('round-trips a single tab with RGBA image, overrides, settings, customTitle, and exportDescription', async () => {
    const sourceImage = makeSampleSourceImage('landscape.png', 4, 2);
    const customSettings = makeDefaultSettings({
      mapSizeX: 2,
      mapSizeY: 1,
      staircaseMode: 'CLASSIC',
      whereSupportBlocks: 'ALL_OPTIMIZED',
      supportBlockId: 'netherrack',
      ditherMethod: 'Atkinson',
      brightness: 115,
      backgroundFill: { kind: 'palette', colorGroupId: 2, tone: 'dark' },
    });
    const customSelected: Record<number, string | null> = {
      ...defaultSelected,
      1: null,
      2: 'birch_planks',
    };
    const overrides = new Map<number, PixelOverride>([
      [0, { kind: 'paint', colorGroupId: 1, tone: 'light' }],
      [127, { kind: 'empty' }],
      [256 * 128 - 1, { kind: 'paint', colorGroupId: 4, tone: 'dark' }],
    ]);

    const tab = makeTab({
      title: 'My Custom Art',
      customTitle: true,
      mode: 'canvas',
      sourceImage,
      settings: customSettings,
      selectedBlocks: customSelected,
      exportDescription: 'Built in survival',
      overrides,
    });

    const archiveBytes = await exportProjectArchive({ tabs: [tab] });
    expect(archiveBytes).toBeInstanceOf(Uint8Array);
    expect(archiveBytes.byteLength).toBeGreaterThan(0);

    const imported = await importProjectArchive({
      data: archiveBytes,
      defaultSettings,
      defaultSelectedBlocks: defaultSelected,
      defaultRememberedBlocks: defaultRemembered,
    });

    expect(imported).toHaveLength(1);
    const restored = imported[0];
    expect(restored.title).toBe('My Custom Art');
    expect(restored.customTitle).toBe(true);
    expect(restored.mode).toBe('canvas');
    expect(restored.exportDescription).toBe('Built in survival');
    expect(restored.settings).toEqual(customSettings);
    expect(restored.selectedBlocks[1]).toBeNull();
    expect(restored.selectedBlocks[2]).toBe('birch_planks');
    expect(restored.overrides).toEqual([
      [0, { kind: 'paint', colorGroupId: 1, tone: 'light' }],
      [127, { kind: 'empty' }],
      [256 * 128 - 1, { kind: 'paint', colorGroupId: 4, tone: 'dark' }],
    ]);

    expect(restored.sourceImage).not.toBeNull();
    expect(restored.sourceImage!.name).toBe('landscape.png');
    expect(restored.sourceImage!.width).toBe(4);
    expect(restored.sourceImage!.height).toBe(2);
    expect(Array.from(restored.sourceImage!.rgba)).toEqual(Array.from(sourceImage.rgba));
  });

  it('round-trips multiple tabs including Blob-encoded image, blank canvas, and new tab', async () => {
    const srcA = makeSampleSourceImage('photo.webp', 3, 3);
    const fakeWebpPayload = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03, 0x04]);
    const fakeBlob = new Blob([fakeWebpPayload], { type: 'image/webp' });

    const tab1 = makeTab({
      id: 'tab_a',
      title: 'Photo Tab',
      customTitle: true,
      mode: 'canvas',
      sourceImage: srcA,
    });
    const tab2 = makeTab({
      id: 'tab_b',
      title: 'Pixel Art',
      customTitle: false,
      mode: 'canvas',
      sourceImage: null,
      overrides: new Map([[42, { kind: 'paint', colorGroupId: 3, tone: 'normal' }]]),
    });
    const tab3 = makeTab({
      id: 'tab_c',
      title: 'Mapart 3',
      customTitle: false,
      mode: 'new',
      sourceImage: null,
    });

    const archiveBytes = await exportProjectArchive({
      tabs: [tab1, tab2, tab3],
      getSourceBlob: (src) => (src === srcA ? fakeBlob : undefined),
    });

    // Verify ZIP wrote images/tab_0.webp
    const inspectedZip = await JSZip.loadAsync(archiveBytes);
    expect(inspectedZip.file('images/tab_0.webp')).not.toBeNull();

    let decodedMime = '';
    let decodedBytes: number[] = [];

    const imported = await importProjectArchive({
      data: archiveBytes,
      defaultSettings,
      defaultSelectedBlocks: defaultSelected,
      defaultRememberedBlocks: defaultRemembered,
      decodeImageBlob: async (blob, name) => {
        decodedMime = blob.type;
        decodedBytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
        return {
          name,
          width: 3,
          height: 3,
          previewUrl: 'blob:mock',
          rgba: new Uint8ClampedArray(srcA.rgba),
        };
      },
    });

    expect(imported).toHaveLength(3);
    expect(decodedMime).toBe('image/webp');
    expect(decodedBytes).toEqual(Array.from(fakeWebpPayload));
    expect(imported[0].sourceImage?.name).toBe('photo.webp');
    expect(imported[0].sourceImage?.previewUrl).toBe('blob:mock');
    expect(imported[1].sourceImage).toBeNull();
    expect(imported[1].overrides).toEqual([
      [42, { kind: 'paint', colorGroupId: 3, tone: 'normal' }],
    ]);
    expect(imported[2].mode).toBe('new');
    expect(imported[2].sourceImage).toBeNull();
  });

  it('rejects corrupted ZIP bytes, missing manifest, and unsupported version', async () => {
    // 1. Corrupted non-ZIP bytes
    await expect(
      importProjectArchive({
        data: new Uint8Array([0x00, 0x11, 0x22, 0x33, 0x44]),
        defaultSettings,
        defaultSelectedBlocks: defaultSelected,
        defaultRememberedBlocks: defaultRemembered,
      }),
    ).rejects.toThrow(/corrupted ZIP|Invalid project archive/i);

    // 2. Valid ZIP without manifest.json
    const noManifestZip = new JSZip();
    noManifestZip.file('hello.txt', 'world');
    const noManifestBytes = await noManifestZip.generateAsync({ type: 'uint8array' });
    await expect(
      importProjectArchive({
        data: noManifestBytes,
        defaultSettings,
        defaultSelectedBlocks: defaultSelected,
        defaultRememberedBlocks: defaultRemembered,
      }),
    ).rejects.toThrow(/missing manifest\.json/i);

    // 3. Unsupported version
    const badVerZip = new JSZip();
    badVerZip.file(
      'manifest.json',
      JSON.stringify({ version: 99, app: 'Mappster', tabs: [{}] }),
    );
    const badVerBytes = await badVerZip.generateAsync({ type: 'uint8array' });
    await expect(
      importProjectArchive({
        data: badVerBytes,
        defaultSettings,
        defaultSelectedBlocks: defaultSelected,
        defaultRememberedBlocks: defaultRemembered,
      }),
    ).rejects.toThrow(/Unsupported project archive version/i);

    // 4. Empty tabs array
    const emptyTabsZip = new JSZip();
    emptyTabsZip.file(
      'manifest.json',
      JSON.stringify({ version: 1, app: 'Mappster', tabs: [] }),
    );
    const emptyTabsBytes = await emptyTabsZip.generateAsync({ type: 'uint8array' });
    await expect(
      importProjectArchive({
        data: emptyTabsBytes,
        defaultSettings,
        defaultSelectedBlocks: defaultSelected,
        defaultRememberedBlocks: defaultRemembered,
      }),
    ).rejects.toThrow(/1\.\.50 tabs/i);
  });

  it('rejects path traversal in imageFile and corrupted RGBA dimensions', async () => {
    const traversalPaths = [
      '../secret.png',
      'images/../secret.png',
      'images\\tab_0.png',
      'images/tab_0\0.png',
      'other/tab_0.png',
    ];

    for (const badPath of traversalPaths) {
      const zip = new JSZip();
      zip.file(badPath, new Uint8Array([1, 2, 3, 4]));
      zip.file(
        'manifest.json',
        JSON.stringify({
          version: 1,
          app: 'Mappster',
          tabs: [
            {
              title: 'Evil',
              customTitle: false,
              mode: 'canvas',
              settings: defaultSettings,
              selectedBlocks: defaultSelected,
              rememberedBlocks: defaultRemembered,
              overrides: [],
              imageFile: badPath,
              imageName: 'evil.png',
              imageEncoding: 'rgba',
              imageWidth: 1,
              imageHeight: 1,
            },
          ],
        }),
      );
      const bytes = await zip.generateAsync({ type: 'uint8array' });
      await expect(
        importProjectArchive({
          data: bytes,
          defaultSettings,
          defaultSelectedBlocks: defaultSelected,
          defaultRememberedBlocks: defaultRemembered,
        }),
      ).rejects.toThrow(/unsafe imageFile path/i);
    }

    // Corrupted RGBA byte length mismatch
    const badRgbaZip = new JSZip();
    badRgbaZip.file('images/tab_0.rgba', new Uint8Array([1, 2, 3])); // expected 4*4*4 = 64
    badRgbaZip.file(
      'manifest.json',
      JSON.stringify({
        version: 1,
        app: 'Mappster',
        tabs: [
          {
            title: 'Corrupt RGBA',
            customTitle: false,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [],
            imageFile: 'images/tab_0.rgba',
            imageName: 'corrupt.rgba',
            imageEncoding: 'rgba',
            imageWidth: 4,
            imageHeight: 4,
          },
        ],
      }),
    );
    const badRgbaBytes = await badRgbaZip.generateAsync({ type: 'uint8array' });
    await expect(
      importProjectArchive({
        data: badRgbaBytes,
        defaultSettings,
        defaultSelectedBlocks: defaultSelected,
        defaultRememberedBlocks: defaultRemembered,
      }),
    ).rejects.toThrow(/corrupted RGBA payload/i);
  });

  it('sanitizes out-of-bounds overrides and invalid entries during import', async () => {
    const zip = new JSZip();
    const max1x1 = 128 * 128; // 16384
    zip.file(
      'manifest.json',
      JSON.stringify({
        version: 1,
        app: 'Mappster',
        tabs: [
          {
            title: 'Sanitize Me',
            customTitle: false,
            mode: 'canvas',
            settings: {
              ...defaultSettings,
              mapSizeX: 1,
              mapSizeY: 1,
              brightness: 9999, // should clamp to 200
            },
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [
              [0, { kind: 'paint', colorGroupId: 1, tone: 'normal' }], // valid
              [max1x1 - 1, { kind: 'empty' }], // valid last pixel
              [max1x1, { kind: 'paint', colorGroupId: 1, tone: 'normal' }], // out of bounds!
              [999999, { kind: 'empty' }], // out of bounds!
              [-5, { kind: 'empty' }], // negative!
              [10, { kind: 'paint', colorGroupId: 9999, tone: 'normal' }], // invalid colorGroupId!
              [11, { kind: 'bogus' }], // invalid kind!
            ],
            imageFile: null,
            imageName: null,
            imageEncoding: null,
          },
        ],
      }),
    );

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const [restored] = await importProjectArchive({
      data: bytes,
      defaultSettings,
      defaultSelectedBlocks: defaultSelected,
      defaultRememberedBlocks: defaultRemembered,
    });

    expect(restored.settings.brightness).toBe(200);
    expect(restored.overrides).toEqual([
      [0, { kind: 'paint', colorGroupId: 1, tone: 'normal' }],
      [max1x1 - 1, { kind: 'empty' }],
    ]);
  });

  it('rejects non-allowlisted imageMimeType (e.g. image/svg+xml) on import and avoids embedding SVG blobs on export', async () => {
    // 1. Crafted manifest with image/svg+xml must be rejected on import
    const svgZip = new JSZip();
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    svgZip.file('images/tab_0.svg', svgBytes);
    svgZip.file(
      'manifest.json',
      JSON.stringify({
        version: 1,
        app: 'Mappster',
        tabs: [
          {
            title: 'SVG Attack',
            customTitle: false,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [],
            imageFile: 'images/tab_0.svg',
            imageName: 'evil.svg',
            imageEncoding: 'blob',
            imageMimeType: 'image/svg+xml',
          },
        ],
      }),
    );

    const svgArchive = await svgZip.generateAsync({ type: 'uint8array' });
    await expect(
      importProjectArchive({
        data: svgArchive,
        defaultSettings,
        defaultSelectedBlocks: defaultSelected,
        defaultRememberedBlocks: defaultRemembered,
        decodeImageBlob: async (_blob, name) => makeSampleSourceImage(name, 2, 2),
      }),
    ).rejects.toThrow(/unsupported imageMimeType/i);

    // 2. On export, if getSourceBlob returns an image/svg+xml Blob, it must NOT embed raw SVG bytes
    const src = makeSampleSourceImage('vector.svg', 2, 2);
    const svgBlob = new Blob([svgBytes], { type: 'image/svg+xml' });
    const tab = makeTab({ title: 'Vector', sourceImage: src });
    const exported = await exportProjectArchive({
      tabs: [tab],
      getSourceBlob: () => svgBlob,
    });

    const inspected = await JSZip.loadAsync(exported);
    const manifestJson = JSON.parse(await inspected.file('manifest.json')!.async('string')) as {
      tabs: Array<{ imageFile: string; imageEncoding: string; imageMimeType?: string }>;
    };
    expect(manifestJson.tabs[0].imageMimeType).not.toBe('image/svg+xml');
    expect(manifestJson.tabs[0].imageFile).toBe('images/tab_0.rgba');
    expect(manifestJson.tabs[0].imageEncoding).toBe('rgba');
  });

  it('revokes already-created blob previewUrls via URL.revokeObjectURL when a later tab fails during import', async () => {
    const zip = new JSZip();
    zip.file('images/tab_0.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    zip.file(
      'manifest.json',
      JSON.stringify({
        version: 1,
        app: 'Mappster',
        tabs: [
          {
            title: 'Tab 1 Valid',
            customTitle: false,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [],
            imageFile: 'images/tab_0.png',
            imageName: 'ok.png',
            imageEncoding: 'blob',
            imageMimeType: 'image/png',
          },
          {
            title: 'Tab 2 Broken',
            customTitle: false,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [],
            imageFile: 'images/missing_tab_1.png',
            imageName: 'broken.png',
            imageEncoding: 'blob',
            imageMimeType: 'image/png',
          },
        ],
      }),
    );

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    try {
      await expect(
        importProjectArchive({
          data: bytes,
          defaultSettings,
          defaultSelectedBlocks: defaultSelected,
          defaultRememberedBlocks: defaultRemembered,
          decodeImageBlob: async (_blob, name) => ({
            name,
            width: 2,
            height: 2,
            previewUrl: 'blob:mappster-test-tab-1',
            rgba: new Uint8ClampedArray(16),
          }),
        }),
      ).rejects.toThrow(/missing image file/i);

      expect(revokeSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith('blob:mappster-test-tab-1');
    } finally {
      revokeSpy.mockRestore();
    }
  });

  it('round-trips multi-layer stack metadata, visibility, order, pixels, and activeLayerId', async () => {
    const sourceImage = makeSampleSourceImage('layered.png', 2, 2);
    const layers: MapartLayer[] = [
      {
        id: 'layer_auto',
        name: 'Исходник',
        customName: false,
        kind: 'auto',
        visible: true,
        pixels: new Map<number, PixelOverride>([
          [1, { kind: 'empty' }],
          [2, { kind: 'paint', colorGroupId: 1, tone: 'dark' }],
        ]),
      },
      {
        id: 'layer_sketch',
        name: 'Sketch',
        customName: true,
        kind: 'paint',
        visible: false,
        pixels: new Map<number, PixelOverride>([
          [10, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
        ]),
      },
      {
        id: 'layer_top',
        name: 'Слой 2',
        customName: false,
        defaultNameIndex: 2,
        kind: 'paint',
        visible: true,
        pixels: new Map<number, PixelOverride>([
          [20, { kind: 'paint', colorGroupId: 2, tone: 'normal' }],
        ]),
      },
    ];

    const tab = makeTab({
      title: 'Layered Project',
      customTitle: true,
      mode: 'canvas',
      sourceImage,
      layers,
      activeLayerId: 'layer_sketch',
    });

    const bytes = await exportProjectArchive({ tabs: [tab] });
    const [restored] = await importProjectArchive({
      data: bytes,
      defaultSettings,
      defaultSelectedBlocks: defaultSelected,
      defaultRememberedBlocks: defaultRemembered,
    });

    expect(restored.activeLayerId).toBe('layer_sketch');
    expect(restored.layers).toEqual([
      {
        id: 'layer_auto',
        name: 'Исходник',
        customName: false,
        kind: 'auto',
        visible: true,
        pixels: [
          [1, { kind: 'empty' }],
          [2, { kind: 'paint', colorGroupId: 1, tone: 'dark' }],
        ],
      },
      {
        id: 'layer_sketch',
        name: 'Sketch',
        customName: true,
        kind: 'paint',
        visible: false,
        pixels: [[10, { kind: 'paint', colorGroupId: 4, tone: 'light' }]],
      },
      {
        id: 'layer_top',
        name: 'Слой 2',
        customName: false,
        defaultNameIndex: 2,
        kind: 'paint',
        visible: true,
        pixels: [[20, { kind: 'paint', colorGroupId: 2, tone: 'normal' }]],
      },
    ]);
  });

  it('migrates legacy archives without layers field into 1 base auto or paint layer', async () => {
    const zip = new JSZip();
    const imgRgba = new Uint8Array(2 * 2 * 4).fill(200);
    zip.file('images/tab_0.rgba', imgRgba);
    zip.file(
      'manifest.json',
      JSON.stringify({
        version: 1,
        app: 'Mappster',
        tabs: [
          {
            title: 'Legacy Image Tab',
            customTitle: true,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [
              [0, { kind: 'paint', colorGroupId: 1, tone: 'normal' }],
              [5, { kind: 'empty' }],
            ],
            imageFile: 'images/tab_0.rgba',
            imageName: 'old.rgba',
            imageEncoding: 'rgba',
            imageWidth: 2,
            imageHeight: 2,
          },
          {
            title: 'Legacy Blank Tab',
            customTitle: true,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            overrides: [
              [3, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
              [4, { kind: 'empty' }],
            ],
            imageFile: null,
            imageName: null,
            imageEncoding: null,
          },
        ],
      }),
    );

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const [imageTab, blankTab] = await importProjectArchive({
      data: bytes,
      defaultSettings,
      defaultSelectedBlocks: defaultSelected,
      defaultRememberedBlocks: defaultRemembered,
    });

    // Legacy tab with image -> 1 'auto' layer keeping both paint and empty overrides
    expect(imageTab.layers).toHaveLength(1);
    expect(imageTab.layers![0].kind).toBe('auto');
    expect(imageTab.layers![0].visible).toBe(true);
    expect(imageTab.layers![0].customName).toBe(false);
    expect(imageTab.layers![0].pixels).toEqual([
      [0, { kind: 'paint', colorGroupId: 1, tone: 'normal' }],
      [5, { kind: 'empty' }],
    ]);
    expect(imageTab.activeLayerId).toBe(imageTab.layers![0].id);

    // Legacy tab without image -> 1 'paint' layer stripping { kind: 'empty' } tombstones
    expect(blankTab.layers).toHaveLength(1);
    expect(blankTab.layers![0].kind).toBe('paint');
    expect(blankTab.layers![0].defaultNameIndex).toBe(1);
    expect(blankTab.layers![0].visible).toBe(true);
    expect(blankTab.layers![0].pixels).toEqual([
      [3, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
    ]);
    expect(blankTab.activeLayerId).toBe(blankTab.layers![0].id);
  });

  it('sanitizes malformed layers, duplicate IDs, extra auto layers, and out-of-bounds pixels on import', async () => {
    const zip = new JSZip();
    const max1x1 = 128 * 128;
    zip.file(
      'manifest.json',
      JSON.stringify({
        version: 1,
        app: 'Mappster',
        tabs: [
          {
            title: 'Dirty Layers',
            customTitle: true,
            mode: 'canvas',
            settings: defaultSettings,
            selectedBlocks: defaultSelected,
            rememberedBlocks: defaultRemembered,
            layers: [
              {
                id: 'a1',
                name: 'Auto 1',
                kind: 'auto',
                visible: true,
                pixels: [
                  [0, { kind: 'empty' }],
                  [max1x1 + 5, { kind: 'paint', colorGroupId: 1, tone: 'normal' }],
                ],
              },
              {
                id: 'a1', // duplicate ID -> skipped
                name: 'Dup',
                kind: 'paint',
                visible: true,
                pixels: [],
              },
              {
                id: 'a2', // second auto -> demoted to paint, empty tombstone stripped
                name: 'Auto 2',
                kind: 'auto',
                visible: 'yes',
                pixels: [
                  [2, { kind: 'empty' }],
                  [3, { kind: 'paint', colorGroupId: 2, tone: 'dark' }],
                ],
              },
            ],
            activeLayerId: 'missing_layer',
            imageFile: null,
            imageName: null,
            imageEncoding: null,
          },
        ],
      }),
    );

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const [restored] = await importProjectArchive({
      data: bytes,
      defaultSettings,
      defaultSelectedBlocks: defaultSelected,
      defaultRememberedBlocks: defaultRemembered,
    });

    expect(restored.layers).toHaveLength(2);
    expect(restored.layers![0].id).toBe('a1');
    expect(restored.layers![0].kind).toBe('auto');
    expect(restored.layers![0].pixels).toEqual([[0, { kind: 'empty' }]]);
    expect(restored.layers![1].id).toBe('a2');
    expect(restored.layers![1].kind).toBe('paint');
    expect(restored.layers![1].visible).toBe(true);
    expect(restored.layers![1].pixels).toEqual([
      [3, { kind: 'paint', colorGroupId: 2, tone: 'dark' }],
    ]);
    // Missing activeLayerId falls back to top layer
    expect(restored.activeLayerId).toBe('a2');
  });
});
