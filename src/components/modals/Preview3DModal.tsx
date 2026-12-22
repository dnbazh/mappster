import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Compass,
  Navigation,
  RotateCcw,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { BLOCK_BY_ID, PALETTE_DATA } from '../../data/paletteLoader';
import {
  buildChunkMeshData,
  buildVoxelWorldFromRegion,
  intersectVoxelRay,
  type VoxelWorldIndex,
} from '../../engine/voxel3dBuilder';
import { buildMapartRegions } from '../../export/staircasing';
import { useTranslation } from '../../i18n/useTranslation';
import { buildEffectiveBlocks, useMapartStore } from '../../store/useMapartStore';
import { BlockSprite } from '../common/BlockSprite';

type CameraMode = 'orbit' | 'fly';

interface SelectedVoxelInfo {
  x: number;
  y: number;
  z: number;
  blockId: string;
  paletteId?: string;
  isSupport: boolean;
}

const WORLD_HEIGHT_LIMIT = 384;
const ORBIT_FOV = 60;
const FLY_FOV = 75;
const FLY_ZOOM_FOV = 25;
const FLY_BOOST_MULTIPLIER = 2.5;
const MAX_PITCH = Math.PI / 2 - 0.01;
const MIN_POLAR = 0.04;
const MAX_POLAR = Math.PI - 0.04;
const CLICK_DRAG_THRESHOLD_PX = 5;
const SKY_COLOR_LIGHT = 0x9fd3ff;
const SKY_COLOR_DARK = 0x0f172a;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isSupportOrNooblineBlock(
  world: VoxelWorldIndex,
  x: number,
  y: number,
  z: number,
  includeNoobline: boolean,
): boolean {
  if (includeNoobline && z === 0) {
    return true;
  }
  return world.getBlock(x, y + 1, z) !== null || world.getBlock(x, y + 2, z) !== null;
}

export const Preview3DModal: React.FC = () => {
  const open = useMapartStore((s) => s.preview3dModalOpen);
  if (!open) {
    return null;
  }
  return <Preview3DModalContent />;
};

const Preview3DModalContent: React.FC = () => {
  const { locale, t } = useTranslation();

  const setPreview3dModalOpen = useMapartStore((s) => s.setPreview3dModalOpen);
  const settings = useMapartStore((s) => s.settings);
  const resolvedColorGroupIds = useMapartStore((s) => s.resolvedColorGroupIds);
  const resolvedTones = useMapartStore((s) => s.resolvedTones);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const theme = useMapartStore((s) => s.theme);

  const [cameraMode, setCameraMode] = useState<CameraMode>('orbit');
  const [selectedBlock, setSelectedBlock] = useState<SelectedVoxelInfo | null>(null);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [webglError, setWebglError] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraModeRef = useRef<CameraMode>('orbit');
  const resetCameraFnRef = useRef<(() => void) | null>(null);
  const applyModeSwitchFnRef = useRef<((nextMode: CameraMode) => void) | null>(null);
  const lastPointerUnlockTimeRef = useRef<number>(0);

  const { region, world } = useMemo(() => {
    const width = settings.mapSizeX * 128;
    const height = settings.mapSizeY * 128;
    const effectiveBlocks = buildEffectiveBlocks(selectedBlocks, rememberedBlocks);
    const regions = buildMapartRegions({
      width,
      height,
      colorGroupIds: resolvedColorGroupIds,
      tones: resolvedTones,
      selectedBlocks: effectiveBlocks,
      colorGroups: PALETTE_DATA.colorGroups,
      settings,
      mode: 'unified_single',
    });
    const builtRegion = regions[0] ?? null;
    const builtWorld = builtRegion ? buildVoxelWorldFromRegion(builtRegion) : null;
    return { region: builtRegion, world: builtWorld };
  }, [settings, resolvedColorGroupIds, resolvedTones, selectedBlocks, rememberedBlocks]);

  const isEmpty = !region || !world || world.blockCount === 0;
  const exceedsWorldHeight = region !== null && region.sizeY > WORLD_HEIGHT_LIMIT;

  const handleClose = useCallback(() => {
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    setPreview3dModalOpen(false);
  }, [setPreview3dModalOpen]);

  const switchCameraMode = useCallback((nextMode: CameraMode) => {
    if (cameraModeRef.current === nextMode) return;
    cameraModeRef.current = nextMode;
    setCameraMode(nextMode);
    applyModeSwitchFnRef.current?.(nextMode);
  }, []);

  const handleResetCamera = useCallback(() => {
    resetCameraFnRef.current?.();
  }, []);

  // Keep sky color synced with theme changes while modal is open
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.background = new THREE.Color(theme === 'dark' ? SKY_COLOR_DARK : SKY_COLOR_LIGHT);
  }, [theme]);

  // Keyboard shortcuts for empty / error fallback states (Esc to close)
  useEffect(() => {
    if (!isEmpty && !webglError) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isEmpty, webglError, handleClose]);

  // Main Three.js scene, voxel mesh builder, orbit + Rebane fly controls, and raycast lifecycle
  useEffect(() => {
    if (isEmpty || !region || !world) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    setWebglError(false);
    setSelectedBlock(null);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    const initialWidth = Math.max(1, canvas.clientWidth || window.innerWidth);
    const initialHeight = Math.max(1, canvas.clientHeight || window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initialWidth, initialHeight, false);

    const scene = new THREE.Scene();
    const initialTheme = useMapartStore.getState().theme;
    scene.background = new THREE.Color(initialTheme === 'dark' ? SKY_COLOR_DARK : SKY_COLOR_LIGHT);
    sceneRef.current = scene;

    const maxDim = Math.max(region.sizeX, region.sizeY, region.sizeZ, 16);
    const farPlane = Math.max(600, maxDim * 4);
    const maxRayDistance = Math.max(600, maxDim * 3.5);

    const camera = new THREE.PerspectiveCamera(
      ORBIT_FOV,
      initialWidth / initialHeight,
      0.1,
      farPlane,
    );
    camera.rotation.order = 'YXZ';

    const textureLoader = new THREE.TextureLoader();
    const atlasTexture = textureLoader.load(`./${PALETTE_DATA.atlas.path}`);
    atlasTexture.magFilter = THREE.NearestFilter;
    atlasTexture.minFilter = THREE.NearestFilter;
    atlasTexture.colorSpace = THREE.SRGBColorSpace;
    atlasTexture.generateMipmaps = false;

    const blockMaterial = new THREE.MeshBasicMaterial({
      map: atlasTexture,
      vertexColors: true,
      side: THREE.FrontSide,
    });

    const chunkGeometries: THREE.BufferGeometry[] = [];
    const chunkCoords = world.getChunkCoords();
    for (let i = 0; i < chunkCoords.length; i++) {
      const { cx, cy, cz } = chunkCoords[i];
      const meshData = buildChunkMeshData(world, cx, cy, cz, PALETTE_DATA.atlas);
      if (meshData.faceCount === 0) {
        continue;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
      geometry.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
      geometry.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
      geometry.computeBoundingSphere();

      const mesh = new THREE.Mesh(geometry, blockMaterial);
      scene.add(mesh);
      chunkGeometries.push(geometry);
    }

    // Wireframe selection highlight box for WAILA-inspected block
    const boxGeom = new THREE.BoxGeometry(1.014, 1.014, 1.014);
    const highlightGeom = new THREE.EdgesGeometry(boxGeom);
    boxGeom.dispose();
    const highlightMat = new THREE.LineBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.95,
    });
    const highlightBox = new THREE.LineSegments(highlightGeom, highlightMat);
    highlightBox.visible = false;
    highlightBox.renderOrder = 2;
    scene.add(highlightBox);

    // Compute default framing target & orbit distance
    const centerX = (world.minX + world.maxX + 1) * 0.5;
    const centerY = (world.minY + world.maxY + 1) * 0.5;
    const centerZ = (world.minZ + world.maxZ + 1) * 0.5;
    const spanX = world.maxX - world.minX + 1;
    const spanY = world.maxY - world.minY + 1;
    const spanZ = world.maxZ - world.minZ + 1;
    const boundingRadius = Math.hypot(spanX, spanY, spanZ) * 0.5;
    const defaultDistance = Math.max(
      18,
      (boundingRadius / Math.sin(THREE.MathUtils.degToRad(ORBIT_FOV * 0.5))) * 0.88,
    );
    const minOrbitDistance = 3;
    const maxOrbitDistance = Math.max(300, maxDim * 4.5);
    const defaultFlySpeed = clamp(maxDim * 0.14, 14, 48);

    // Camera controller mutable state
    const orbit = {
      target: new THREE.Vector3(centerX, centerY, centerZ),
      azimuth: 0.24,
      polar: 0.94,
      distance: defaultDistance,
      dragMode: 'none' as 'none' | 'rotate' | 'pan',
      pointerId: null as number | null,
      lastX: 0,
      lastY: 0,
      totalMove: 0,
    };

    const fly = {
      yaw: 0,
      pitch: 0,
      speed: defaultFlySpeed,
      zoomHeld: false,
      pressedKeys: new Set<string>(),
    };

    let lastSelectedKey: string | null = null;
    const tempVecA = new THREE.Vector3();
    const tempVecB = new THREE.Vector3();
    const tempVecC = new THREE.Vector3();
    const tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

    const updateOrbitCameraTransform = () => {
      const sinPolar = Math.sin(orbit.polar);
      const offsetX = orbit.distance * sinPolar * Math.sin(orbit.azimuth);
      const offsetY = orbit.distance * Math.cos(orbit.polar);
      const offsetZ = orbit.distance * sinPolar * Math.cos(orbit.azimuth);
      camera.position.set(
        orbit.target.x + offsetX,
        orbit.target.y + offsetY,
        orbit.target.z + offsetZ,
      );
      camera.lookAt(orbit.target);
    };

    const syncFlyAnglesFromCamera = () => {
      tempEuler.setFromQuaternion(camera.quaternion, 'YXZ');
      fly.yaw = tempEuler.y;
      fly.pitch = clamp(tempEuler.x, -MAX_PITCH, MAX_PITCH);
      camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ');
    };

    const syncOrbitFromCamera = () => {
      camera.getWorldDirection(tempVecA);
      const dist = clamp(orbit.distance, minOrbitDistance, maxOrbitDistance);
      orbit.target.copy(camera.position).addScaledVector(tempVecA, dist);
      tempVecB.copy(camera.position).sub(orbit.target);
      const r = Math.max(0.001, tempVecB.length());
      orbit.distance = clamp(r, minOrbitDistance, maxOrbitDistance);
      orbit.polar = clamp(Math.acos(clamp(tempVecB.y / r, -1, 1)), MIN_POLAR, MAX_POLAR);
      orbit.azimuth = Math.atan2(tempVecB.x, tempVecB.z);
      updateOrbitCameraTransform();
    };

    const resetCamera = () => {
      orbit.target.set(centerX, centerY, centerZ);
      orbit.azimuth = 0.24;
      orbit.polar = 0.94;
      orbit.distance = defaultDistance;
      updateOrbitCameraTransform();

      if (cameraModeRef.current === 'fly') {
        syncFlyAnglesFromCamera();
        fly.speed = defaultFlySpeed;
        fly.zoomHeld = false;
        if (camera.fov !== FLY_FOV) {
          camera.fov = FLY_FOV;
          camera.updateProjectionMatrix();
        }
      } else {
        if (camera.fov !== ORBIT_FOV) {
          camera.fov = ORBIT_FOV;
          camera.updateProjectionMatrix();
        }
      }
    };

    const applyModeSwitch = (nextMode: CameraMode) => {
      fly.pressedKeys.clear();
      fly.zoomHeld = false;
      orbit.dragMode = 'none';
      orbit.pointerId = null;

      if (nextMode === 'fly') {
        syncFlyAnglesFromCamera();
        camera.fov = FLY_FOV;
        camera.updateProjectionMatrix();
      } else {
        if (document.pointerLockElement === canvas) {
          document.exitPointerLock?.();
        }
        syncOrbitFromCamera();
        camera.fov = ORBIT_FOV;
        camera.updateProjectionMatrix();
      }
    };

    resetCameraFnRef.current = resetCamera;
    applyModeSwitchFnRef.current = applyModeSwitch;

    // Initial camera pose
    resetCamera();

    const applySelectedHit = (
      hit: ReturnType<typeof intersectVoxelRay>,
      clearOnMiss: boolean,
    ) => {
      if (!hit) {
        if (clearOnMiss && lastSelectedKey !== null) {
          lastSelectedKey = null;
          highlightBox.visible = false;
          setSelectedBlock(null);
        }
        return;
      }

      const key = `${hit.x},${hit.y},${hit.z}`;
      highlightBox.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      highlightBox.visible = true;

      if (key !== lastSelectedKey) {
        lastSelectedKey = key;
        setSelectedBlock({
          x: hit.x,
          y: hit.y,
          z: hit.z,
          blockId: hit.blockId,
          paletteId: hit.paletteId,
          isSupport: isSupportOrNooblineBlock(
            world,
            hit.x,
            hit.y,
            hit.z,
            settings.includeNoobline ?? true,
          ),
        });
      }
    };

    const raycastFromNdc = (ndcX: number, ndcY: number, clearOnMiss: boolean) => {
      camera.updateMatrixWorld();
      tempVecA.set(ndcX, ndcY, 0.5).unproject(camera).sub(camera.position).normalize();
      const hit = intersectVoxelRay(
        world,
        [camera.position.x, camera.position.y, camera.position.z],
        [tempVecA.x, tempVecA.y, tempVecA.z],
        maxRayDistance,
      );
      applySelectedHit(hit, clearOnMiss);
    };

    const raycastFromCenter = (clearOnMiss: boolean) => {
      camera.updateMatrixWorld();
      camera.getWorldDirection(tempVecA);
      const hit = intersectVoxelRay(
        world,
        [camera.position.x, camera.position.y, camera.position.z],
        [tempVecA.x, tempVecA.y, tempVecA.z],
        maxRayDistance,
      );
      applySelectedHit(hit, clearOnMiss);
    };

    // Resize handling
    const handleResize = () => {
      const w = Math.max(1, canvas.clientWidth || window.innerWidth);
      const h = Math.max(1, canvas.clientHeight || window.innerHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(canvas);
    window.addEventListener('resize', handleResize);

    // PointerLock tracking
    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      if (!locked) {
        lastPointerUnlockTimeRef.current = performance.now();
        fly.pressedKeys.clear();
        if (fly.zoomHeld) {
          fly.zoomHeld = false;
          if (cameraModeRef.current === 'fly') {
            camera.fov = FLY_FOV;
            camera.updateProjectionMatrix();
          }
        }
      }
      setIsPointerLocked(locked);
    };
    document.addEventListener('pointerlockchange', handlePointerLockChange);

    // Pointer & Mouse events on canvas
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (cameraModeRef.current === 'fly') {
        e.preventDefault();
        if (document.pointerLockElement !== canvas) {
          try {
            const lockPromise = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
            if (lockPromise && typeof lockPromise.catch === 'function') {
              lockPromise.catch(() => {
                // Ignore browser PointerLock rejection
              });
            }
          } catch {
            // Ignore browser PointerLock error
          }
        } else if (e.button === 0) {
          raycastFromCenter(true);
        }
        return;
      }

      // Orbit mode
      e.preventDefault();
      orbit.pointerId = e.pointerId;
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      orbit.totalMove = 0;

      if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
        orbit.dragMode = 'pan';
      } else if (e.button === 0) {
        orbit.dragMode = 'rotate';
      } else {
        orbit.dragMode = 'none';
      }

      if (orbit.dragMode !== 'none') {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if pointer capture is unsupported
        }
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (cameraModeRef.current === 'fly') {
        if (document.pointerLockElement !== canvas) return;
        fly.yaw -= e.movementX * 0.0022;
        fly.pitch = clamp(fly.pitch - e.movementY * 0.0022, -MAX_PITCH, MAX_PITCH);
        camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ');
        raycastFromCenter(false);
        return;
      }

      if (orbit.dragMode === 'none' || orbit.pointerId !== e.pointerId) {
        return;
      }

      const dx = e.clientX - orbit.lastX;
      const dy = e.clientY - orbit.lastY;
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      orbit.totalMove += Math.hypot(dx, dy);

      if (orbit.dragMode === 'rotate') {
        orbit.azimuth -= dx * 0.0065;
        orbit.polar = clamp(orbit.polar - dy * 0.0065, MIN_POLAR, MAX_POLAR);
        updateOrbitCameraTransform();
      } else if (orbit.dragMode === 'pan') {
        const panScale = orbit.distance * 0.00145;
        camera.updateMatrixWorld();
        // Extract camera right (column 0) and up (column 1)
        tempVecA.setFromMatrixColumn(camera.matrixWorld, 0);
        tempVecB.setFromMatrixColumn(camera.matrixWorld, 1);
        orbit.target.addScaledVector(tempVecA, -dx * panScale);
        orbit.target.addScaledVector(tempVecB, dy * panScale);
        updateOrbitCameraTransform();
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (cameraModeRef.current !== 'orbit') return;
      if (orbit.pointerId !== e.pointerId) return;

      const wasRotateClick = orbit.dragMode === 'rotate' && orbit.totalMove < CLICK_DRAG_THRESHOLD_PX;
      orbit.dragMode = 'none';
      orbit.pointerId = null;

      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (wasRotateClick) {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ndcY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
          raycastFromNdc(ndcX, ndcY, true);
        }
      }
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (cameraModeRef.current === 'fly') {
        const factor = Math.pow(0.9985, e.deltaY);
        fly.speed = clamp(fly.speed * factor, 4, 240);
        return;
      }

      const zoomFactor = Math.pow(1.0012, e.deltaY);
      orbit.distance = clamp(orbit.distance * zoomFactor, minOrbitDistance, maxOrbitDistance);
      updateOrbitCameraTransform();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.pointerLockElement === canvas) {
          // Browser handles unlocking PointerLock on Escape without closing the modal
          return;
        }
        // Guard against browsers that emit Escape keydown right after pointerlockchange unlock
        if (performance.now() - lastPointerUnlockTimeRef.current < 200) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      if (e.code === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        const nextMode: CameraMode = cameraModeRef.current === 'orbit' ? 'fly' : 'orbit';
        cameraModeRef.current = nextMode;
        setCameraMode(nextMode);
        applyModeSwitch(nextMode);
        return;
      }

      if (cameraModeRef.current === 'fly') {
        if (
          e.code === 'KeyW' ||
          e.code === 'KeyS' ||
          e.code === 'KeyA' ||
          e.code === 'KeyD' ||
          e.code === 'Space' ||
          e.code === 'ShiftLeft' ||
          e.code === 'ShiftRight' ||
          e.code === 'KeyE' ||
          e.code === 'ControlLeft' ||
          e.code === 'ControlRight'
        ) {
          e.preventDefault();
          fly.pressedKeys.add(e.code);
        } else if (e.code === 'KeyC') {
          e.preventDefault();
          if (!fly.zoomHeld) {
            fly.zoomHeld = true;
            camera.fov = FLY_ZOOM_FOV;
            camera.updateProjectionMatrix();
          }
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      fly.pressedKeys.delete(e.code);
      if (e.code === 'KeyC' && fly.zoomHeld) {
        fly.zoomHeld = false;
        if (cameraModeRef.current === 'fly') {
          camera.fov = FLY_FOV;
          camera.updateProjectionMatrix();
        }
      }
    };

    const handleWindowBlur = () => {
      fly.pressedKeys.clear();
      if (fly.zoomHeld) {
        fly.zoomHeld = false;
        if (cameraModeRef.current === 'fly') {
          camera.fov = FLY_FOV;
          camera.updateProjectionMatrix();
        }
      }
    };

    canvas.addEventListener('contextmenu', handleContextMenu);
    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.addEventListener('blur', handleWindowBlur);

    // Animation loop with dt-based smooth fly movement
    let rafId = 0;
    let lastTime = performance.now();

    const animate = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      if (cameraModeRef.current === 'fly' && fly.pressedKeys.size > 0) {
        let forwardInput = 0;
        let rightInput = 0;
        let upInput = 0;

        if (fly.pressedKeys.has('KeyW')) forwardInput += 1;
        if (fly.pressedKeys.has('KeyS')) forwardInput -= 1;
        if (fly.pressedKeys.has('KeyD')) rightInput += 1;
        if (fly.pressedKeys.has('KeyA')) rightInput -= 1;
        if (fly.pressedKeys.has('Space')) upInput += 1;
        if (
          fly.pressedKeys.has('ShiftLeft') ||
          fly.pressedKeys.has('ShiftRight') ||
          fly.pressedKeys.has('KeyE')
        ) {
          upInput -= 1;
        }

        if (forwardInput !== 0 || rightInput !== 0 || upInput !== 0) {
          const isBoosted =
            fly.pressedKeys.has('ControlLeft') || fly.pressedKeys.has('ControlRight');
          const moveSpeed = fly.speed * (isBoosted ? FLY_BOOST_MULTIPLIER : 1) * dt;

          // Minecraft-style horizontal forward/right + vertical up/down
          const sinYaw = Math.sin(fly.yaw);
          const cosYaw = Math.cos(fly.yaw);
          tempVecC.set(
            -sinYaw * forwardInput + cosYaw * rightInput,
            upInput,
            -cosYaw * forwardInput - sinYaw * rightInput,
          );
          if (tempVecC.lengthSq() > 0) {
            tempVecC.normalize().multiplyScalar(moveSpeed);
            camera.position.add(tempVecC);
            if (document.pointerLockElement === canvas) {
              raycastFromCenter(false);
            }
          }
        }
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      resetCameraFnRef.current = null;
      applyModeSwitchFnRef.current = null;
      sceneRef.current = null;

      if (document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
      }

      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerUp);
      canvas.removeEventListener('wheel', handleWheel);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      window.removeEventListener('blur', handleWindowBlur);

      for (let i = 0; i < chunkGeometries.length; i++) {
        chunkGeometries[i].dispose();
      }
      highlightGeom.dispose();
      highlightMat.dispose();
      blockMaterial.dispose();
      atlasTexture.dispose();
      renderer.dispose();
    };
  }, [isEmpty, region, world, handleClose]);

  const selectedPaletteBlock = selectedBlock
    ? BLOCK_BY_ID.get(selectedBlock.paletteId ?? selectedBlock.blockId)?.block ?? null
    : null;
  const selectedBlockDisplayName = selectedPaletteBlock
    ? locale === 'ru'
      ? selectedPaletteBlock.nameRu
      : selectedPaletteBlock.nameEn
    : selectedBlock?.blockId ?? '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('preview3d.title')}
      className="fixed inset-0 z-[55] overflow-hidden select-none bg-[#9fd3ff] dark:bg-[#0f172a]"
    >
      {/* Fullscreen WebGL Canvas */}
      {!isEmpty && !webglError && (
        <canvas
          ref={canvasRef}
          className={`block h-full w-full touch-none-canvas ${
            cameraMode === 'fly'
              ? isPointerLocked
                ? 'cursor-none'
                : 'cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
          }`}
        />
      )}

      {/* Empty Canvas State */}
      {isEmpty && (
        <div className="flex h-full w-full items-center justify-center p-6">
          <div className="studio-glass max-w-md rounded-2xl px-6 py-5 text-center text-[var(--text-primary)]">
            <Box className="mx-auto mb-3 h-9 w-9 text-[var(--text-muted)]" />
            <p className="text-sm font-medium">{t('preview3d.empty')}</p>
          </div>
        </div>
      )}

      {/* WebGL Error State */}
      {!isEmpty && webglError && (
        <div className="flex h-full w-full items-center justify-center p-6">
          <div className="studio-glass max-w-md rounded-2xl px-6 py-5 text-center text-[var(--text-primary)]">
            <AlertTriangle className="mx-auto mb-3 h-9 w-9 text-amber-500" />
            <p className="text-sm font-medium">{t('preview3d.webglError')}</p>
          </div>
        </div>
      )}

      {/* Center Crosshair (Fly mode only) */}
      {!isEmpty && !webglError && cameraMode === 'fly' && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 z-[56] -translate-x-1/2 -translate-y-1/2"
        >
          <span className="block text-xl font-bold leading-none text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
            +
          </span>
        </div>
      )}

      {/* Top-Left HUD: Title, Dimensions, Camera Mode & Reset */}
      <div className="pointer-events-none fixed left-3 top-3 z-[57] flex max-w-[calc(100vw-88px)] flex-col gap-2 pt-safe pl-safe sm:left-4 sm:top-4">
        <div className="studio-glass pointer-events-auto flex flex-col gap-2.5 rounded-2xl px-3.5 py-3 text-[var(--text-primary)]">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Box className="h-4 w-4 shrink-0 text-indigo-500" />
              <span>{t('preview3d.title')}</span>
            </div>

            {region && !isEmpty && (
              <span
                className={`rounded-lg px-2 py-0.5 text-xs font-mono ${
                  exceedsWorldHeight
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold border border-amber-500/35'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {t('preview3d.dimensions', {
                  x: region.sizeX,
                  y: region.sizeY,
                  z: region.sizeZ,
                })}
              </span>
            )}
          </div>

          {exceedsWorldHeight && !isEmpty && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{t('preview3d.heightWarning')}</span>
            </div>
          )}

          {!isEmpty && !webglError && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-0.5 border border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => switchCameraMode('orbit')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    cameraMode === 'orbit'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('preview3d.modeOrbit')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchCameraMode('fly')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    cameraMode === 'fly'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Navigation className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('preview3d.modeFly')}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleResetCamera}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>{t('preview3d.resetCamera')}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Top-Right HUD: Close Button + WAILA Block Inspector Card */}
      <div className="pointer-events-none fixed right-3 top-3 z-[57] flex flex-col items-end gap-2.5 pt-safe pr-safe sm:right-4 sm:top-4">
        <button
          type="button"
          onClick={handleClose}
          aria-label={t('common.close')}
          title={t('common.close')}
          className="studio-glass pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <X className="h-5 w-5 shrink-0" />
        </button>

        {selectedBlock !== null && !isEmpty && !webglError && (
          <div className="studio-glass pointer-events-auto flex max-w-[290px] items-start gap-3 rounded-2xl px-3.5 py-3 text-[var(--text-primary)]">
            <BlockSprite
              block={selectedPaletteBlock}
              blockId={selectedBlock.paletteId ?? selectedBlock.blockId}
              size={32}
              className="mt-0.5 rounded-md border border-[var(--border-subtle)]"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold leading-tight">
                {selectedBlockDisplayName}
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                minecraft:{selectedBlock.blockId}
                {selectedPaletteBlock?.nbtProps?.axis
                  ? ` [axis=${selectedPaletteBlock.nbtProps.axis}]`
                  : ''}
              </div>
              <div className="mt-1.5 font-mono text-xs text-[var(--text-secondary)]">
                {t('preview3d.wailaCoords', {
                  x: selectedBlock.x,
                  y: selectedBlock.y,
                  z: selectedBlock.z,
                })}
              </div>
              {selectedBlock.isSupport && (
                <span className="mt-1.5 inline-flex items-center rounded-md border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  {t('preview3d.wailaSupport')}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Left HUD: Click-to-fly Hint & Controls Bar */}
      {!isEmpty && !webglError && (
        <div className="pointer-events-none fixed bottom-3 left-3 right-3 z-[57] flex flex-col items-start gap-2 pb-safe pl-safe sm:bottom-4 sm:left-4 sm:right-auto">
          {cameraMode === 'fly' && !isPointerLocked && (
            <div className="studio-glass rounded-xl px-3 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-300">
              {t('preview3d.clickToFly')}
            </div>
          )}
          <div className="studio-glass max-w-full rounded-xl px-3 py-1.5 text-[11px] sm:text-xs text-[var(--text-secondary)]">
            {cameraMode === 'orbit' ? t('preview3d.controlsOrbit') : t('preview3d.controlsFly')}
          </div>
        </div>
      )}
    </div>
  );
};
