import {
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { followTheme } from '../../lib/theme.ts';

export interface Stage {
  scene: Scene;
  camera: PerspectiveCamera;
  canvas: HTMLCanvasElement;
  /** True when the person asked their system for less movement. */
  still: boolean;
  /** Draws the next frame, and goes on for as long as `onFrame` answers true. */
  draw: () => void;
  dispose: () => void;
}

interface Hooks {
  /** `seconds` since the last frame, never more than a tenth. */
  onFrame?: (seconds: number) => boolean;
  onResize?: (width: number, height: number) => void;
  onTheme?: (colour: (token: string) => Color) => void;
  framesPerSecond?: number;
}

/**
 * A canvas that fills `host` and rests when nothing changes, when it is out of sight and when the tab
 * is hidden. Null without WebGL: asking first keeps three.js from reporting an error of its own.
 */
export function createStage(host: HTMLElement, hooks: Hooks): Stage | null {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!context) return null;
  const renderer = new WebGLRenderer({ canvas, context });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  canvas.className = 'block';
  host.append(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(26, 1, 0.1, 200);
  const sky = new HemisphereLight('#ffffff', '#8fb4c2', 2);
  const sun = new DirectionalLight('#ffffff', 2);
  sun.position.set(-6, 14, 10);
  scene.add(sky, sun);

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pause = hooks.framesPerSecond ? 1_000 / hooks.framesPerSecond - 4 : 0;
  let request = 0;
  let last = 0;
  let seen = true;
  const frame = (now: number) => {
    request = 0;
    if (now - last < pause) {
      draw();
      return;
    }
    const more = hooks.onFrame?.(last ? Math.min(0.1, (now - last) / 1_000) : 0) ?? false;
    renderer.render(scene, camera);
    last = more ? now : 0;
    if (more) draw();
  };
  const draw = () => {
    if (!request && seen && !document.hidden) request = requestAnimationFrame(frame);
  };

  const sight = new IntersectionObserver(([entry]) => {
    seen = entry?.isIntersecting ?? true;
    draw();
  });
  sight.observe(host);
  const size = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    hooks.onResize?.(width, height);
    draw();
  });
  size.observe(host);
  const unfollow = followTheme((colour) => {
    hooks.onTheme?.((token) => new Color(colour(token)));
    draw();
  });
  document.addEventListener('visibilitychange', draw);

  return {
    scene,
    camera,
    canvas,
    still,
    draw,
    dispose() {
      cancelAnimationFrame(request);
      sight.disconnect();
      size.disconnect();
      unfollow();
      document.removeEventListener('visibilitychange', draw);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

/**
 * Moves the camera along `direction` until the corners fill the picture, with `left` pixels kept free
 * for words, and puts them in the middle of the rest.
 */
export function fit(
  camera: PerspectiveCamera,
  corners: Vector3[],
  target: Vector3,
  direction: Vector3,
  { width, height, left }: { width: number; height: number; left: number },
) {
  const point = new Vector3();
  const bounds = () => {
    const at = corners.map((corner) => {
      point.copy(corner).project(camera);
      return { x: ((point.x + 1) / 2) * width, y: ((1 - point.y) / 2) * height, z: point.z };
    });
    const xs = at.map(({ x }) => x);
    const ys = at.map(({ y }) => y);
    const [west, east] = [Math.min(...xs), Math.max(...xs)];
    const [north, south] = [Math.min(...ys), Math.max(...ys)];
    return { west, east, north, south, isInFront: at.every(({ z }) => z < 1) };
  };
  camera.clearViewOffset();
  let near = 1;
  let far = 160;
  for (let step = 0; step < 24; step++) {
    const distance = (near + far) / 2;
    camera.position.copy(direction).normalize().multiplyScalar(distance).add(target);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    const { west, east, north, south, isInFront } = bounds();
    const fits = east - west < (width - left) * 0.97 && south - north < height * 0.94;
    if (isInFront && fits) far = distance;
    else near = distance;
  }
  const { west, east, north, south } = bounds();
  camera.setViewOffset(
    width,
    height,
    (west + east) / 2 - (left + width) / 2,
    (north + south) / 2 - height / 2,
    width,
    height,
  );
}
