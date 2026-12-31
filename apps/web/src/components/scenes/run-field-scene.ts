import {
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import { layField, type FieldRun } from '../../lib/run-field.ts';
import { createStage, fit } from './stage.ts';

const STEP = 0.52;
const LANE = 1.75;
const RISE = 0.5;
const SPREAD = 0.7;

export interface Anchor {
  x: number;
  y: number;
}
export interface RunField {
  show: (runs: FieldRun[]) => void;
  dispose: () => void;
}

/** One block for each run. `onPoint` names the run under the pointer and where its top is. */
export function createRunField(
  host: HTMLElement,
  on: {
    point: (at: { run: number; anchor: Anchor } | null) => void;
    open: (run: number) => void;
    lanes: (anchors: Anchor[]) => void;
  },
): RunField | null {
  let { lanes, blocks } = layField([]);
  let count = 0;
  let age = 0;
  let colour: ((token: string) => Color) | undefined;
  let pointed = -1;
  const lean = new Vector2();
  const leaning = new Vector2();

  const box = new BoxGeometry(1, 1, 1);
  const material = new MeshStandardMaterial({ roughness: 0.62, metalness: 0.05 });
  const floor = new MeshBasicMaterial({ transparent: true, opacity: 0.55 });
  let mesh: InstancedMesh | undefined;
  let strips: Mesh[] = [];

  const place = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const upright = new Quaternion();
  const x = (slot: number) => (slot - (count - 1) / 2) * STEP;
  const z = (lane: number) => (lane - (lanes.length - 1) / 2) * LANE;

  const stage = createStage(host, {
    onResize: frame,
    onTheme(next) {
      colour = next;
      paint();
    },
    onFrame(seconds) {
      const rising = age < RISE + SPREAD;
      if (rising) {
        age += seconds || 1 / 60;
        raise();
      }
      const gap = leaning.distanceTo(lean);
      if (gap > 0.002) {
        leaning.lerp(lean, 1 - Math.exp(-seconds * 6 || -0.1));
        look();
      }
      return rising || gap > 0.002;
    },
  });
  if (!stage) return null;
  const { scene, camera, canvas } = stage;
  if (stage.still) age = RISE + SPREAD;

  const base = new Vector3();
  const target = new Vector3();

  function frame() {
    if (!count) return;
    const wide = (count / 2) * STEP;
    const deep = (lanes.length / 2) * LANE;
    const corners = [-wide, wide].flatMap((cx) =>
      [-deep, deep].flatMap((cz) => [0, 3.4].map((cy) => new Vector3(cx, cy, cz))),
    );
    target.set(0, 1.1, 0);
    const { clientWidth: width, clientHeight: height } = host;
    // The names of the lanes are hidden where there is no room for them.
    const left = innerWidth >= 640 ? 140 : 0;
    fit(camera, corners, target, new Vector3(-0.1, 0.74, 1), { width, height, left });
    base.copy(camera.position);
    look();
  }

  function look() {
    camera.position.set(
      base.x + leaning.x * base.z * 0.1,
      base.y - leaning.y * base.z * 0.05,
      base.z,
    );
    camera.lookAt(target);
    camera.updateMatrixWorld();
    on.lanes(lanes.map((_, lane) => onScreen(position.set(x(-0.9), 0, z(lane)))));
  }

  function onScreen(point: Vector3): Anchor {
    point.project(camera);
    return {
      x: ((point.x + 1) / 2) * host.clientWidth,
      y: ((1 - point.y) / 2) * host.clientHeight,
    };
  }

  /** From left to right, once. After that every block stands at its full height. */
  function raise() {
    if (!mesh) return;
    for (const [index, { slot, lane, bottom, height }] of blocks.entries()) {
      const begin = (slot / Math.max(1, count - 1)) * SPREAD;
      const part = Math.min(1, Math.max(0, (age - begin) / RISE));
      const grown = Math.max(0.001, 1 - (1 - part) ** 3);
      place.compose(
        position.set(x(slot), (bottom + height / 2) * grown, z(lane)),
        upright,
        scale.set(STEP * 0.68, height * grown, LANE * 0.62),
      );
      mesh.setMatrixAt(index, place);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }

  function paint() {
    if (!colour) return;
    floor.color.copy(colour('line'));
    if (!mesh) return;
    const ink = colour('ink');
    for (const [index, { run, tone }] of blocks.entries()) {
      const own = colour(tone);
      mesh.setColorAt(index, run === pointed ? own.lerp(ink, 0.45) : own);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  const ray = new Raycaster();
  const pointer = new Vector2();
  const move = (event: PointerEvent) => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - left) / width) * 2 - 1, 1 - ((event.clientY - top) / height) * 2);
    if (event.pointerType === 'mouse' && !stage.still) lean.copy(pointer);
    ray.setFromCamera(pointer, camera);
    const hit = mesh && ray.intersectObject(mesh)[0]?.instanceId;
    point(hit === undefined ? -1 : blocks[hit]!.run);
    stage.draw();
  };
  const leave = () => {
    lean.set(0, 0);
    point(-1);
    stage.draw();
  };
  const point = (run: number) => {
    if (run === pointed) return;
    pointed = run;
    canvas.style.cursor = run < 0 ? '' : 'pointer';
    paint();
    const own = blocks.filter((block) => block.run === run).at(-1);
    on.point(
      own
        ? {
            run,
            anchor: onScreen(position.set(x(own.slot), own.bottom + own.height, z(own.lane))),
          }
        : null,
    );
  };
  const open = () => {
    if (pointed >= 0) on.open(pointed);
  };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerdown', move);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('click', open);

  return {
    show(runs) {
      ({ lanes, blocks } = layField(runs));
      count = runs.length;
      point(-1);
      if (mesh) {
        scene.remove(mesh);
        mesh.dispose();
      }
      scene.remove(...strips);
      mesh = new InstancedMesh(box, material, blocks.length);
      strips = lanes.map((_, lane) => {
        const strip = new Mesh(box, floor);
        strip.scale.set(count * STEP + 0.3, 0.02, LANE * 0.74);
        strip.position.set(0, -0.02, z(lane));
        return strip;
      });
      scene.add(mesh, ...strips);
      paint();
      raise();
      frame();
      stage.draw();
    },
    dispose() {
      mesh?.dispose();
      box.dispose();
      material.dispose();
      floor.dispose();
      stage.dispose();
    },
  };
}
