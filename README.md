# Mappster

Modern adaptive **PWA & Desktop (Electron)** studio for creating Minecraft **26.3–26.4.1** map arts with native **Litematica v7** (`.litematic`) and **Structure NBT** (`.nbt`) export.

---

## Features

- **Image-to-Mapart Conversion** — Upload, drag-and-drop, or paste images directly from the clipboard; crop, resize across multi-map grids (`128×128` per tile), and configure background fill.
- **Interactive Pixel Editor** — Paint directly on the canvas with brush, flood fill, selection tools, undo/redo history, multi-tab workspace, and layer management.
- **Palette & Material Planning** — Searchable color groups and block picker, tone controls (dark/normal/light for 3D staircasing), flammable/support block indicators, reusable JSON presets, and material counts in pieces, stacks (`×64`), or shulkers (`×1,728`).
- **3D Voxel Preview** — Real-time Three.js preview of your map art layout before building in-game.
- **Flexible Export**
  - Litematica schematic (`.litematic`, v7)
  - Vanilla Structure NBT (`.nbt`)
  - ZIP archive for multi-map projects
  - Material list export
  - Preview image export
- **Desktop & PWA Ready** — Runs in the browser as an installable Progressive Web App or as a standalone desktop app via Electron (`Windows portable`, `Linux AppImage`, `macOS dmg`).
- **Localization & Themes** — English and Russian UI, light and dark themes.
- **Local Persistence** — Workspace state is saved locally in your browser/app.

---

## Supported Minecraft Versions

- `26.4.1` (DataVersion `5141`, Litematica v7.1)
- `26.3` (DataVersion `5023`, Litematica v7.1)

---

## Tech Stack

- **UI:** React 19, TypeScript, Tailwind CSS v4, Zustand, Lucide Icons
- **3D & Workers:** Three.js, Web Workers for rendering and export
- **Formats & Compression:** Custom NBT/Litematica writers, `pako`, `jszip`
- **Build & Desktop:** Vite, `vite-plugin-pwa`, Electron, `electron-builder`, esbuild
- **Testing:** Vitest, jsdom

---

## Getting Started

### Prerequisites

- **Node.js** 20+ and **npm**

### Install Dependencies

```bash
npm install
```

### Development

Run the web/PWA dev server:

```bash
npm run dev
```

Run the Electron desktop app in development mode:

```bash
npm run dev:electron
```

### Testing & Type Checking

```bash
npm run typecheck
npm test
```

### Production Builds

Build the web/PWA bundle:

```bash
npm run build
```

Preview the production web build locally:

```bash
npm run preview
```

Build the unpacked Electron directory:

```bash
npm run build:electron
```

Package distributable Electron artifacts (into `release/`):

```bash
npm run dist:electron
```

---

## Project Structure

```text
electron/        Electron main and preload scripts
public/          PWA icons and block texture atlas
scripts/         Electron dev runner and Minecraft data extraction scripts
src/
  components/    Canvas, layers, layout, modals, palette, and settings UI
  data/          Generated Minecraft palette data and version definitions
  engine/        Color space, dithering, flood fill, selection, render pipeline, 3D builder
  export/        NBT, Litematica v7, Structure NBT, ZIP, materials, and preview exporters
  i18n/          English and Russian translations
  store/         Zustand store and local persistence
  workers/       Background Web Workers for rendering and export
```

---

## License

This project is licensed under the **GNU General Public License v3.0** (`GPL-3.0-only`). See [LICENSE](./LICENSE) for details.

> **Note on Minecraft Assets:** Minecraft textures, block names, and related assets (such as `public/textures/blocks-atlas.png`) are the property of **Mojang Studios / Microsoft** and are **not** covered by this repository's GPL-3.0 license.
