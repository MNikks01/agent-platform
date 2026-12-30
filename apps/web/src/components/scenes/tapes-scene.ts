import {
  BoxGeometry,
  Color,
  Fog,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { createStage } from './stage.ts';

const LANES = 15;
const LENGTH = 44;
const KINDS = ['mark', 'mark-light', 'mark-wait'] as const;

interface Piece {
  lane: number;
  from: number;
  long: number;
  high: number;
  kind: (typeof KINDS)[number];
}

/** The same numbers on every visit, so the picture is designed and not drawn by chance. */
function sequence(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** Solid stretches of work, and now and then a row of short dashes that waits for somebody. */
function cut(): Piece[] {
  const next = sequence(271);
  const pieces: Piece[] = [];
  for (let lane = 0; lane < LANES; lane++) {
    let from = 0;
    let sinceWait = lane % 3;
    while (from < LENGTH - 1) {
      if (sinceWait++ >= 2 && next() > 0.45) {
        sinceWait = 0;
        for (let dash = 0; dash < 5 && from < LENGTH - 0.6; dash++, from += 0.62) {
          pieces.push({ lane, from, long: 0.34, high: 0.5, kind: 'mark-wait' });
        }
      } else {
        const long = Math.min(LENGTH - from - 0.2, 1.4 + next() * 5.5);
        const kind = next() > 0.82 ? 'mark-light' : 'mark';
        pieces.push({ lane, from, long, high: 0.16 + next() * 0.55, kind });
        from += long;
      }
      from += 0.28;
    }
  }
  return pieces;
}

/** Decoration for the pages before signing in. It shows no data and says so nowhere, because it has no numbers. */
export function createTapes(host: HTMLElement): (() => void) | null {
  const pieces = cut();
  const box = new BoxGeometry(1, 1, 1);
  const material = new MeshStandardMaterial({ roughness: 0.5, metalness: 0.08 });
  const mesh = new InstancedMesh(box, material, pieces.length);
  mesh.frustumCulled = false;
  const fog = new Fog('#000000', 15, 37);
  const place = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const upright = new Quaternion();
  let shift = 0;

  const lay = () => {
    for (const [index, { lane, from, long, high }] of pieces.entries()) {
      // Lanes move at their own pace, all in one direction.
      const pace = 0.35 + ((lane * 7) % 5) * 0.12;
      const at = (((from + shift * pace) % LENGTH) + LENGTH) % LENGTH;
      place.compose(
        position.set(at - LENGTH / 2 + long / 2, high / 2, (lane - LANES / 2) * 1.05),
        upright,
        scale.set(long, high, 0.5),
      );
      mesh.setMatrixAt(index, place);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  const stage = createStage(host, {
    framesPerSecond: 30,
    onFrame(seconds) {
      shift += seconds;
      lay();
      return !stage?.still;
    },
    onTheme(colour) {
      const colours = new Map<string, Color>(KINDS.map((kind) => [kind, colour(kind)]));
      for (const [index, { kind }] of pieces.entries()) mesh.setColorAt(index, colours.get(kind)!);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      fog.color.copy(colour('rail'));
    },
  });
  if (!stage) return null;
  stage.scene.fog = fog;
  stage.scene.add(mesh);
  stage.camera.position.set(-9.5, 8.5, 15);
  stage.camera.lookAt(0.5, 0, 0);
  stage.draw();
  return () => {
    mesh.dispose();
    box.dispose();
    material.dispose();
    stage.dispose();
  };
}
