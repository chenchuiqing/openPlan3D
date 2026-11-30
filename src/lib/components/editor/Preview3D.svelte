<script lang="ts">
  import { onMount } from 'svelte';
  import * as THREE from 'three';
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
  import { t } from '$lib/i18n';
  import { activeFloor, currentProject, detectedRoomsStore, elevationWallId, selectedElementId, selectedElementIds, selectedRoomId } from '$lib/stores/project';
  import { setPreview3dOpen } from '$lib/stores/preview3d';
  import { Preview3DScene, type PreviewSelection } from '$lib/utils/preview3dScene';
  import { frameScene } from '$lib/utils/frameScene';
  import type { Floor, Room } from '$lib/models/types';

  /**
   * Floating 3D preview for the plan and elevation views: the same floor in 3D, with the
   * element being edited marked by a highlight volume that draws through walls. The
   * elevation editor turns the camera onto the wall it shows, so the two views match.
   */

  let host = $state<HTMLDivElement | null>(null);
  let canvas = $state<HTMLCanvasElement | null>(null);
  let failed = $state(false);
  let ready = $state(false);

  let renderer: THREE.WebGLRenderer | null = null;
  let camera: THREE.PerspectiveCamera;
  let controls: OrbitControls;
  let preview: Preview3DScene;
  let observer: ResizeObserver | null = null;

  let frameId = 0;
  let syncId = 0;
  let framedFloorId: string | null = null;
  let showedElevation = false;
  let pendingWallFocus: string | null = null;
  let pending: { floor: Floor | null; rooms: Room[]; selection: PreviewSelection } | null = null;

  type Tween = { fromPosition: THREE.Vector3; toPosition: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number; duration: number };
  let tween: Tween | null = null;

  function invalidate() {
    if (!frameId && renderer) frameId = requestAnimationFrame(render);
  }

  function render() {
    frameId = 0;
    if (!renderer) return;
    let moving = false;
    if (tween) {
      const progress = Math.min(1, (performance.now() - tween.start) / tween.duration);
      const eased = 1 - (1 - progress) ** 3;
      camera.position.lerpVectors(tween.fromPosition, tween.toPosition, eased);
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, eased);
      camera.lookAt(controls.target);
      if (progress >= 1) tween = null; else moving = true;
    }
    // Damping keeps returning true while the orbit settles, so the loop stops on its own.
    if (controls.update()) moving = true;
    renderer.render(preview.scene, camera);
    if (moving) invalidate();
  }

  function scheduleSync() {
    if (!syncId) syncId = requestAnimationFrame(flushSync);
  }

  function flushSync() {
    syncId = 0;
    if (!preview || !pending) return;
    preview.sync(pending.floor, pending.selection, pending.rooms);
    const floorId = pending.floor?.id ?? null;
    if (floorId && floorId !== framedFloorId) {
      framedFloorId = floorId;
      frameOverview();
    }
    // A wall shown before its geometry existed (preview opened during elevation) is
    // framed now, after the first sync has drawn it.
    if (pendingWallFocus) {
      const focus = preview.wallFocus(pendingWallFocus);
      if (focus) {
        tweenTo(focus.position, focus.target);
        pendingWallFocus = null;
      }
    }
    invalidate();
  }

  function frameOverview() {
    frameScene(camera, preview.bounds(), controls.target, { view: 'perspective', verticalInset: 0.02 });
    // Look down more steeply than the full viewer: in a small panel the walls would
    // otherwise hide most of the floor.
    const offset = camera.position.clone().sub(controls.target);
    const horizontal = new THREE.Vector3(offset.x, 0, offset.z);
    if (horizontal.lengthSq() < 1e-6) horizontal.set(1, 0, 1);
    const distance = offset.length() * 1.08;
    const elevation = 0.86; // radians, about 49° above the horizon
    camera.position.copy(controls.target)
      .addScaledVector(horizontal.normalize(), Math.cos(elevation) * distance)
      .addScaledVector(camera.up, Math.sin(elevation) * distance);
    camera.lookAt(controls.target);
    controls.update();
    invalidate();
  }

  function tweenTo(position: THREE.Vector3, target: THREE.Vector3, duration = 460) {
    tween = {
      fromPosition: camera.position.clone(), toPosition: position,
      fromTarget: controls.target.clone(), toTarget: target,
      start: performance.now(), duration,
    };
    invalidate();
  }

  onMount(() => {
    if (!canvas || !host) return;
    try {
      preview = new Preview3DScene();
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false);

      camera = new THREE.PerspectiveCamera(42, width / height, 1, 20000);
      camera.position.set(700, 800, 700);

      controls = new OrbitControls(camera, canvas);
      controls.enableDamping = true;
      controls.dampingFactor = 0.12;
      controls.enablePan = false;
      controls.minDistance = 60;
      controls.maxDistance = 12000;
      controls.minPolarAngle = 0.12;
      controls.maxPolarAngle = Math.PI / 2 - 0.08;
      controls.addEventListener('change', invalidate);

      const hemisphere = new THREE.HemisphereLight(0xffffff, 0x9aa3ad, 2.4);
      const sun = new THREE.DirectionalLight(0xffffff, 2.1);
      sun.position.set(600, 900, 450);
      const fill = new THREE.DirectionalLight(0xffffff, 0.7);
      fill.position.set(-500, 420, -600);
      preview.scene.add(hemisphere, sun, fill);

      observer = new ResizeObserver(() => {
        if (!renderer) return;
        const nextWidth = Math.max(1, host!.clientWidth), nextHeight = Math.max(1, host!.clientHeight);
        renderer.setSize(nextWidth, nextHeight, false);
        camera.aspect = nextWidth / nextHeight;
        camera.updateProjectionMatrix();
        invalidate();
      });
      observer.observe(host);
      ready = true;
      invalidate();
    } catch {
      failed = true;
    }

    return () => {
      observer?.disconnect();
      observer = null;
      if (frameId) cancelAnimationFrame(frameId);
      if (syncId) cancelAnimationFrame(syncId);
      frameId = 0;
      syncId = 0;
      controls?.dispose();
      renderer?.dispose();
      renderer = null;
      preview?.dispose();
      ready = false;
    };
  });

  // Scene data: floors, elements and the current selection.
  $effect(() => {
    if (!ready) return;
    const floor = $activeFloor;
    // Reading the project makes in-place edits to the active floor re-run this effect.
    $currentProject;
    const ids = new Set($selectedElementIds);
    const primary = $selectedElementId;
    if (primary) ids.add(primary);
    pending = { floor, rooms: $detectedRoomsStore, selection: { ids, wallId: $elevationWallId, roomId: $selectedRoomId } };
    scheduleSync();
  });

  // Camera: turn to the wall the elevation editor shows, and frame the plan again on return.
  $effect(() => {
    if (!ready) return;
    const wallId = $elevationWallId;
    if (wallId) {
      showedElevation = true;
      const focus = preview.wallFocus(wallId);
      if (focus) tweenTo(focus.position, focus.target);
      else pendingWallFocus = wallId;
    } else if (showedElevation) {
      showedElevation = false;
      pendingWallFocus = null;
      tween = null;
      frameOverview();
    }
  });
</script>

<div
  role="region"
  aria-label={$t('preview3d.title')}
  class="absolute right-3 z-40 w-64 max-md:w-40 rounded-lg border border-gray-300 bg-white shadow-lg overflow-hidden {$elevationWallId ? 'top-12' : 'top-3'}"
>
  <div class="flex items-center justify-between gap-2 h-7 px-2 bg-slate-50 border-b border-gray-200">
    <span class="truncate text-[11px] font-medium text-slate-500">{$t('preview3d.title')}</span>
    <button
      class="shrink-0 text-sm leading-none text-slate-400 hover:text-slate-700"
      onclick={() => setPreview3dOpen(false)}
      title={$t('preview3d.close')}
      aria-label={$t('preview3d.close')}
    >✕</button>
  </div>
  <div class="relative h-40 max-md:h-28 bg-slate-100" bind:this={host}>
    <canvas
      bind:this={canvas}
      class="block w-full h-full touch-none select-none cursor-grab"
      aria-label={$t('preview3d.canvas')}
      ondblclick={frameOverview}
    ></canvas>
    {#if failed}
      <p class="absolute inset-0 flex items-center justify-center px-3 text-center text-xs text-slate-500">
        {$t('preview3d.unavailable')}
      </p>
    {/if}
  </div>
</div>
