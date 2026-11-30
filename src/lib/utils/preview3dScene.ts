import * as THREE from 'three';
import type { Column, Door, Floor, FurnitureItem, Room, Stair, Wall, Window as Win } from '$lib/models/types';
import { pathOpening, wallPathProfile, wallProfileSpans } from '$lib/utils/wallProfiles';
import { createSlopedBoxGeometry } from '$lib/utils/slopedWallGeometry';
import { createRoomSlabGeometry } from '$lib/utils/roomSlabGeometry';
import { resolveRoomGeometry } from '$lib/utils/roomDetection';
import { getCatalogItem, getFurnitureSize } from '$lib/utils/furnitureCatalog';
import { placedFurnitureY } from '$lib/utils/furnitureElevation';
import { columnGeometry } from '$lib/utils/columnGeometry';

/** Thinnest wall body the preview draws, matching the main viewer. */
const WALL_MIN_THICKNESS = 15;
/** Highlight volumes stand this far outside the element they mark (cm). */
const HIGHLIGHT_PADDING = 6;
/** Schematic stair steps are drawn at this riser height (cm). */
const STAIR_RISER = 18;

export interface PreviewSelection {
  /** Every selected element: wall, door, window, furniture, stair or column id. */
  ids: ReadonlySet<string>;
  /** The wall open in the elevation editor, highlighted as the place being edited. */
  wallId: string | null;
  /** The room whose floor is selected in the plan. */
  roomId: string | null;
}

interface PreviewItem {
  signature: string;
  object: THREE.Object3D;
}

interface WallEntry extends PreviewItem {
  wall: Wall;
  panels: Map<string, THREE.Object3D>;
}

interface FittedWall {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/** Builds and updates the small 3D scene shown beside the plan and elevation views.
 *
 *  The scene is deliberately schematic — flat-coloured walls, panels for openings and
 *  boxes for furniture — so it can be refreshed while the user drags. Elements are
 *  cached by id and rebuilt only when their own signature changes, so moving a chair
 *  never rebuilds the walls. */
export class Preview3DScene {
  readonly scene = new THREE.Scene();

  private readonly root = new THREE.Group();
  private readonly walls = new Map<string, WallEntry>();
  private readonly furniture = new Map<string, PreviewItem>();
  private readonly stairs = new Map<string, PreviewItem>();
  private readonly columns = new Map<string, PreviewItem>();
  private floorSlabs: PreviewItem | null = null;
  private readonly rooms = new Map<string, THREE.Object3D>();
  /** Element id → the object that draws it, rebuilt on every sync. */
  private readonly objectsById = new Map<string, THREE.Object3D>();

  private readonly highlightFill: THREE.Mesh;
  private readonly highlightEdges: THREE.LineSegments;

  // Shared materials: the preview marks elements with the highlight volume instead of
  // tinting them, so one material per role keeps memory and rebuilds flat.
  private readonly wallMaterial = new THREE.MeshStandardMaterial({
    color: 0xa9b3bf, roughness: 0.92, transparent: true, opacity: 0.5,
    depthWrite: false, side: THREE.DoubleSide,
  });
  /** Wall outlines: with translucent bodies, edges are what make the room readable. */
  private readonly wallEdgeMaterial = new THREE.LineBasicMaterial({
    color: 0x74808d, transparent: true, opacity: 0.55,
  });
  private readonly doorMaterial = new THREE.MeshStandardMaterial({ color: 0xb1855f, roughness: 0.7 });
  private readonly windowMaterial = new THREE.MeshStandardMaterial({
    color: 0x9fcbe8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.5,
  });
  private readonly slabMaterial = new THREE.MeshStandardMaterial({ color: 0xe6dbc9, roughness: 0.95 });
  private readonly structureMaterial = new THREE.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.9 });
  private readonly furnitureDefaultMaterial = new THREE.MeshStandardMaterial({ color: 0xb9c2cc, roughness: 0.8 });
  private readonly colourMaterials = new Map<string, THREE.MeshStandardMaterial>();

  constructor() {
    this.scene.add(this.root);

    this.highlightFill = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: 0x2f7cf6, transparent: true, opacity: 0.16,
        depthTest: false, depthWrite: false,
      }),
    );
    this.highlightEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0x1d4ed8, transparent: true, depthTest: false }),
    );
    // Drawn through the walls: the marked spot must stay visible from any orbit angle.
    for (const highlight of [this.highlightFill, this.highlightEdges]) {
      highlight.visible = false;
      highlight.renderOrder = 20;
      this.scene.add(highlight);
    }
  }

  /** Add, update and remove the floor's elements. Safe to call on every edit.
   *  `rooms` are the detected rooms the plan already shows, so the slab of the room
   *  selected in the plan is the same room here. */
  sync(floor: Floor | null, selection: PreviewSelection, rooms: Room[] = []) {
    if (!floor) {
      this.clearFloor();
      return;
    }

    const wallIds = new Set<string>();
    for (const wall of floor.walls) {
      wallIds.add(wall.id);
      const doors = floor.doors.filter(door => door.wallId === wall.id);
      const windows = floor.windows.filter(window => window.wallId === wall.id);
      const signature = JSON.stringify([wall, doors, windows]);
      const entry = this.walls.get(wall.id);
      if (entry?.signature === signature) { entry.wall = wall; continue; }
      if (entry) this.remove(entry.object);
      const built = this.buildWall(wall, doors, windows, signature);
      this.walls.set(wall.id, built);
      this.root.add(built.object);
    }
    for (const [id, entry] of [...this.walls]) {
      if (wallIds.has(id)) continue;
      this.remove(entry.object);
      this.walls.delete(id);
    }

    this.syncItems(floor.furniture, this.furniture, item => item.id, furnitureSignature,
      item => this.buildFurniture(item));
    this.syncItems(floor.stairs, this.stairs, stair => stair.id, stairSignature,
      stair => this.buildStair(stair));
    this.syncItems(floor.columns, this.columns, column => column.id, columnSignature,
      column => this.buildColumn(column));

    this.syncFloorSlabs(floor, rooms);
    this.indexObjects();
    this.applyHighlight(selection);
  }

  /** Bounds of everything drawn, for framing the camera. */
  bounds(): THREE.Box3 {
    return new THREE.Box3().setFromObject(this.root);
  }

  /** Bounds the highlight currently marks, without its padding; null when nothing is selected. */
  highlightBounds(): THREE.Box3 | null {
    if (!this.highlightFill.visible) return null;
    const box = new THREE.Box3().setFromObject(this.highlightFill);
    box.expandByScalar(-HIGHLIGHT_PADDING);
    return box.isEmpty() ? null : box;
  }

  /** A camera pose looking straight at one wall from outside the plan, so the elevation
   *  editor and the 3D view show the same face. */
  wallFocus(wallId: string): FittedWall | null {
    const entry = this.walls.get(wallId);
    if (!entry) return null;
    const box = new THREE.Box3().setFromObject(entry.object);
    if (box.isEmpty()) return null;
    const target = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const angle = Math.atan2(entry.wall.end.y - entry.wall.start.y, entry.wall.end.x - entry.wall.start.x);
    let nx = -Math.sin(angle), nz = Math.cos(angle);
    const planCentre = this.bounds().getCenter(new THREE.Vector3());
    // Look from the outside of the building: the side facing away from the plan centre.
    if ((target.x - planCentre.x) * nx + (target.z - planCentre.z) * nz < 0) { nx = -nx; nz = -nz; }
    const span = Math.max(size.x, size.y, size.z, 100);
    const distance = span * 1.1 + 120;
    return {
      target,
      position: new THREE.Vector3(
        target.x + nx * distance,
        target.y + span * 0.55,
        target.z + nz * distance,
      ),
    };
  }

  dispose() {
    this.clearFloor();
    this.root.clear();
    for (const material of [this.wallMaterial, this.wallEdgeMaterial, this.doorMaterial, this.windowMaterial,
      this.slabMaterial, this.structureMaterial, this.furnitureDefaultMaterial, ...this.colourMaterials.values()]) {
      material.dispose();
    }
    this.colourMaterials.clear();
    this.highlightFill.geometry.dispose();
    (this.highlightFill.material as THREE.Material).dispose();
    this.highlightEdges.geometry.dispose();
    (this.highlightEdges.material as THREE.Material).dispose();
  }

  // ── Builders ──────────────────────────────────────────────────────
  private buildWall(wall: Wall, doors: Door[], windows: Win[], signature: string): WallEntry {
    const object = new THREE.Group();
    const thickness = Math.max(wall.thickness || 0, WALL_MIN_THICKNESS);
    for (const span of wallProfileSpans(wall, doors, windows)) {
      const angle = Math.atan2(span.end.y - span.start.y, span.end.x - span.start.x);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (const segment of span.segments) {
        if (segment.width <= 0.05) continue;
        const geometry = createSlopedBoxGeometry(segment.width, thickness, segment.bottomY, segment.topYLeft, segment.topYRight);
        const x = span.start.x + segment.offsetX * cos;
        const z = span.start.y + segment.offsetX * sin;
        const mesh = new THREE.Mesh(geometry, this.wallMaterial);
        mesh.position.set(x, 0, z);
        mesh.rotation.y = -angle;
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), this.wallEdgeMaterial);
        edges.position.copy(mesh.position);
        edges.rotation.copy(mesh.rotation);
        object.add(mesh, edges);
      }
    }

    const panels = new Map<string, THREE.Object3D>();
    const path = wallPathProfile(wall);
    const addPanel = (id: string, position: number, width: number, bottom: number, height: number, material: THREE.Material) => {
      const opening = pathOpening(path, path.distanceAt(position), width, bottom, height);
      if (!opening) return;
      const left = path.sample(opening.left).point, right = path.sample(opening.right).point;
      const panelWidth = Math.hypot(right.x - left.x, right.y - left.y);
      if (panelWidth <= 0.5) return;
      const angle = Math.atan2(right.y - left.y, right.x - left.x);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(panelWidth, opening.top - opening.bottom, 6), material);
      panel.position.set((left.x + right.x) / 2, (opening.top + opening.bottom) / 2, (left.y + right.y) / 2);
      panel.rotation.y = -angle;
      panels.set(id, panel);
      object.add(panel);
    };
    for (const door of doors) {
      // A cased opening has no leaf to draw; the wall cut already reads as a doorway.
      if (door.type === 'opening') continue;
      addPanel(door.id, door.position, door.width, 0, door.height ?? 210, this.doorMaterial);
    }
    for (const window of windows) {
      addPanel(window.id, window.position, window.width, window.sillHeight ?? 90, window.height, this.windowMaterial);
    }

    return { signature, object, wall, panels };
  }

  private buildFurniture(item: FurnitureItem) {
    const { width, depth, height } = getFurnitureSize(item);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(width, 2), Math.max(height, 1), Math.max(depth, 2)),
      this.colourMaterial(getCatalogItem(item.catalogId)?.color, this.furnitureDefaultMaterial),
    );
    mesh.position.set(item.position.x, placedFurnitureY(item) + Math.max(height, 1) / 2, item.position.y);
    mesh.rotation.y = -(item.rotation || 0) * Math.PI / 180;
    return mesh;
  }

  private buildStair(stair: Stair) {
    const group = new THREE.Group();
    const steps = Math.max(1, Math.min(stair.riserCount || 14, 24));
    const stepDepth = Math.max(stair.depth || 300, 40) / steps;
    const width = Math.max(stair.width || 100, 20);
    for (let i = 0; i < steps; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(width, STAIR_RISER, stepDepth), this.structureMaterial);
      step.position.set(0, STAIR_RISER / 2 + i * STAIR_RISER, (i - (steps - 1) / 2) * stepDepth);
      group.add(step);
    }
    group.position.set(stair.position.x, 0, stair.position.y);
    group.rotation.y = -(stair.rotation || 0) * Math.PI / 180;
    return group;
  }

  private buildColumn(column: Column) {
    const mesh = new THREE.Mesh(columnGeometry(column), this.structureMaterial);
    mesh.position.set(column.position.x, (column.height || 280) / 2, column.position.y);
    mesh.rotation.y = -(column.rotation || 0) * Math.PI / 180;
    return mesh;
  }

  private syncFloorSlabs(floor: Floor, detectedRooms: Room[]) {
    const signature = JSON.stringify([
      floor.walls, floor.slabThickness ?? 5,
      detectedRooms.map(room => [room.id, room.color, room.floorOpening]),
    ]);
    if (this.floorSlabs?.signature === signature) return;
    if (this.floorSlabs) this.remove(this.floorSlabs.object);
    const group = new THREE.Group();
    this.rooms.clear();
    for (const face of resolveRoomGeometry(floor, detectedRooms)) {
      if (face.room.floorOpening) continue;
      const geometry = createRoomSlabGeometry(face.polygon, floor.slabThickness ?? 5);
      if (!geometry) continue;
      const slab = new THREE.Mesh(geometry, this.colourMaterial(face.room.color, this.slabMaterial));
      group.add(slab);
      this.rooms.set(face.room.id, slab);
    }
    this.floorSlabs = { signature, object: group };
    this.root.add(group);
  }

  /** Add, update and drop cached items for one element kind. */
  private syncItems<T>(
    items: T[],
    cache: Map<string, PreviewItem>,
    idOf: (item: T) => string,
    signatureOf: (item: T) => string,
    build: (item: T) => THREE.Object3D,
  ) {
    const seen = new Set<string>();
    for (const item of items) {
      const id = idOf(item);
      seen.add(id);
      const signature = signatureOf(item);
      if (cache.get(id)?.signature === signature) continue;
      const previous = cache.get(id);
      if (previous) this.remove(previous.object);
      const object = build(item);
      cache.set(id, { signature, object });
      this.root.add(object);
    }
    for (const [id, entry] of [...cache]) {
      if (seen.has(id)) continue;
      this.remove(entry.object);
      cache.delete(id);
    }
  }

  private indexObjects() {
    this.objectsById.clear();
    for (const [id, entry] of this.walls) {
      this.objectsById.set(id, entry.object);
      for (const [openingId, panel] of entry.panels) this.objectsById.set(openingId, panel);
    }
    for (const [id, entry] of this.furniture) this.objectsById.set(id, entry.object);
    for (const [id, entry] of this.stairs) this.objectsById.set(id, entry.object);
    for (const [id, entry] of this.columns) this.objectsById.set(id, entry.object);
  }

  // ── Highlight ─────────────────────────────────────────────────────
  private applyHighlight(selection: PreviewSelection) {
    const targets: THREE.Object3D[] = [];
    if (selection.wallId) {
      const wall = this.walls.get(selection.wallId);
      if (wall) targets.push(wall.object);
    }
    for (const id of selection.ids) {
      if (id === selection.wallId) continue;
      const object = this.objectsById.get(id);
      if (object) targets.push(object);
    }
    if (selection.roomId) {
      const room = this.rooms.get(selection.roomId);
      if (room) targets.push(room);
    }

    const box = new THREE.Box3();
    for (const target of targets) box.expandByObject(target);
    if (box.isEmpty()) {
      this.highlightFill.visible = false;
      this.highlightEdges.visible = false;
      return;
    }
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).addScalar(HIGHLIGHT_PADDING * 2);
    for (const highlight of [this.highlightFill, this.highlightEdges]) {
      highlight.visible = true;
      highlight.position.copy(centre);
      highlight.scale.copy(size);
    }
  }

  // ── Lifecycle helpers ─────────────────────────────────────────────
  /** Shared material for one element colour, so repeated colours allocate once. */
  private colourMaterial(color: string | undefined, fallback: THREE.Material) {
    if (!color) return fallback;
    let material = this.colourMaterials.get(color);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.8 });
      this.colourMaterials.set(color, material);
    }
    return material;
  }

  private remove(object: THREE.Object3D) {
    this.root.remove(object);
    disposeObject(object);
  }

  private clearFloor() {
    for (const entry of this.walls.values()) this.remove(entry.object);
    this.walls.clear();
    for (const entry of this.furniture.values()) this.remove(entry.object);
    this.furniture.clear();
    for (const entry of this.stairs.values()) this.remove(entry.object);
    this.stairs.clear();
    for (const entry of this.columns.values()) this.remove(entry.object);
    this.columns.clear();
    if (this.floorSlabs) this.remove(this.floorSlabs.object);
    this.floorSlabs = null;
    this.rooms.clear();
    this.objectsById.clear();
    this.highlightFill.visible = false;
    this.highlightEdges.visible = false;
  }
}

const furnitureSignature = (item: FurnitureItem) => JSON.stringify([
  item.catalogId, item.position, item.rotation, item.scale,
  item.width, item.depth, item.height, item.elevation, item.color,
]);
const stairSignature = (stair: Stair) => JSON.stringify(stair);
const columnSignature = (column: Column) => JSON.stringify(column);

/** Geometry belongs to one object; materials are shared by the scene. */
function disposeObject(object: THREE.Object3D) {
  object.traverse(child => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) child.geometry.dispose();
  });
}
