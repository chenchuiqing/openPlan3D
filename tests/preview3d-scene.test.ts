import { expect, it } from 'vitest';
import * as THREE from 'three';
import { Preview3DScene } from '$lib/utils/preview3dScene';
import { resolveRoomGeometry } from '$lib/utils/roomDetection';
import type { Door, Floor, FurnitureItem, Wall } from '$lib/models/types';

const wall: Wall = {
  id: 'wall-1', start: { x: 0, y: 0 }, end: { x: 700, y: 0 },
  thickness: 15, height: 280, color: '#cccccc',
};

const door: Door = {
  id: 'door-1', wallId: 'wall-1', position: 0.5, width: 90, height: 210,
  type: 'single', swingDirection: 'left', flipSide: false,
};

const sofa: FurnitureItem = {
  id: 'sofa-1', catalogId: 'sofa', position: { x: 100, y: 60 }, rotation: 0,
  scale: { x: 1, y: 1, z: 1 },
};

function floorWith(overrides: Partial<Floor> = {}): Floor {
  return {
    id: 'floor-1', name: 'Floor 1', level: 0,
    walls: [{ ...wall, start: { ...wall.start }, end: { ...wall.end } }],
    rooms: [], doors: [{ ...door }], windows: [],
    furniture: [{ ...sofa, position: { ...sofa.position } }],
    stairs: [], columns: [], guides: [], measurements: [], annotations: [],
    textAnnotations: [], groups: [],
    ...overrides,
  };
}

const meshCount = (scene: Preview3DScene) => {
  let count = 0;
  scene.scene.traverse(object => { if (object instanceof THREE.Mesh) count++; });
  return count;
};

it('draws every wall into the scene at its own height', () => {
  const scene = new Preview3DScene();
  scene.sync(floorWith({ furniture: [], doors: [] }), { ids: new Set(), wallId: null, roomId: null });
  const bounds = scene.bounds();
  // The wall's own body must be part of the scene, not only the room slab.
  expect(bounds.max.y).toBeCloseTo(280, 0);
  expect(bounds.min.x).toBeCloseTo(0, 0);
  expect(bounds.max.x).toBeCloseTo(700, 0);
  expect(bounds.max.z).toBeCloseTo(7.5, 0);
  scene.dispose();
});

it('marks the wall open in the elevation editor', () => {
  const scene = new Preview3DScene();
  const floor = floorWith();
  scene.sync(floor, { ids: new Set(), wallId: null, roomId: null });
  expect(scene.highlightBounds()).toBeNull();

  scene.sync(floor, { ids: new Set(), wallId: wall.id, roomId: null });
  const size = scene.highlightBounds()!.getSize(new THREE.Vector3());
  expect(size.x).toBeCloseTo(700, 0);
  expect(size.y).toBeCloseTo(280, 0);
  expect(size.z).toBeCloseTo(15, 0);
  scene.dispose();
});

it('marks a selected opening where it sits on its wall', () => {
  const scene = new Preview3DScene();
  const floor = floorWith();
  scene.sync(floor, { ids: new Set([door.id]), wallId: null, roomId: null });
  const box = scene.highlightBounds()!;
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  expect(size.x).toBeCloseTo(90, 0);
  expect(size.y).toBeCloseTo(210, 0);
  expect(centre.x).toBeCloseTo(350, 0);
  expect(centre.y).toBeCloseTo(105, 0);
  scene.dispose();
});

it('marks the floor of the selected room', () => {
  const walls = [
    { ...wall, id: 'a', start: { x: 0, y: 0 }, end: { x: 400, y: 0 } },
    { ...wall, id: 'b', start: { x: 400, y: 0 }, end: { x: 400, y: 300 } },
    { ...wall, id: 'c', start: { x: 400, y: 300 }, end: { x: 0, y: 300 } },
    { ...wall, id: 'd', start: { x: 0, y: 300 }, end: { x: 0, y: 0 } },
  ];
  const floor = floorWith({ walls, doors: [], furniture: [] });
  // The plan's detected rooms carry the stable ids the selection uses.
  const rooms = resolveRoomGeometry(floor).map(face => face.room);

  const scene = new Preview3DScene();
  scene.sync(floor, { ids: new Set(), wallId: null, roomId: rooms[0].id }, rooms);
  const size = scene.highlightBounds()!.getSize(new THREE.Vector3());
  expect(size.x).toBeCloseTo(400, 0);
  expect(size.z).toBeCloseTo(300, 0);
  scene.dispose();
});

it('follows an edited element without rebuilding or duplicating the scene', () => {
  const scene = new Preview3DScene();
  const floor = floorWith();
  scene.sync(floor, { ids: new Set([sofa.id]), wallId: null, roomId: null });
  const drawn = meshCount(scene);

  // Same store object mutated in place, as the plan editor does while dragging.
  floor.furniture[0].position.x = 300;
  scene.sync(floor, { ids: new Set([sofa.id]), wallId: null, roomId: null });

  expect(meshCount(scene)).toBe(drawn);
  expect(scene.highlightBounds()!.getCenter(new THREE.Vector3()).x).toBeCloseTo(300, 0);
  scene.dispose();
});

it('puts the camera outside the plan, facing the elevation wall', () => {
  const scene = new Preview3DScene();
  scene.sync(floorWith(), { ids: new Set(), wallId: null, roomId: null });
  const focus = scene.wallFocus(wall.id)!;
  // The wall runs along x, so the view must come from the z side, above the floor.
  expect(focus.target.x).toBeCloseTo(350, 0);
  expect(Math.abs(focus.position.z)).toBeGreaterThan(150);
  expect(focus.position.y).toBeGreaterThan(focus.target.y);
  expect(scene.wallFocus('missing')).toBeNull();
  scene.dispose();
});
