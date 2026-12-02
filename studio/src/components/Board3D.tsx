/*
 * The ORBIT board in 3D, oriented live by the fused quaternion.
 * The KiCad model is rendered in the studio's greyscale (matte mask, light silk,
 * grey pads); guides are ink, and north plus the board's +X axis carry the orange signal.
 */
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { device } from '../device/device.ts';
import { heading as headingOf } from '../device/protocol.ts';
import { onTheme, pal } from '../theme.ts';

// body (board) → GLB frame:   x_G = x_B, y_G = z_B, z_G = −y_B
const DT = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
// earth (X north, Y west, Z up) → three (x right, y up, z toward viewer): north = −z
const C = new THREE.Matrix4().set(0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 1);

export interface Board3DHandle { zeroHeading(): void; home(): void }

export function Board3D({ onReady, follow = true, handle }: { onReady?: () => void; follow?: boolean; handle?: (h: Board3DHandle) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const followRef = useRef(follow);
  followRef.current = follow;

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.15;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
    const HOME = new THREE.Vector3(4.6, 3.6, 7.6);
    camera.position.copy(HOME);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 3; controls.maxDistance = 18; controls.enablePan = false;
    controls.target.set(0, 0, 0);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(4, 8, 5); scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5); fill.position.set(-5, 3, -4); scene.add(fill);

    /* earth frame: floor grid, rings and cardinal marks (rotates with "zero heading") */
    const earth = new THREE.Group();
    scene.add(earth);
    const FLOOR = -1.6;
    /* theme-tracked materials: 'ink' follow the text colour, 'signal' the orange */
    const themed: { m: THREE.Material & { color: THREE.Color }; k: 'ink' | 'signal' }[] = [];
    const track = <M extends THREE.Material & { color: THREE.Color }>(m: M, k: 'ink' | 'signal' = 'ink') => { themed.push({ m, k }); return m; };
    const lineMat = (o: number, k: 'ink' | 'signal' = 'ink') => track(new THREE.LineBasicMaterial({ transparent: true, opacity: o }), k);
    const grid = new THREE.Group();
    for (let i = -10; i <= 10; i++) {
      const o = i === 0 ? 0.16 : 0.06;
      const g1 = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(i, FLOOR, -10), new THREE.Vector3(i, FLOOR, 10)]);
      const g2 = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-10, FLOOR, i), new THREE.Vector3(10, FLOOR, i)]);
      grid.add(new THREE.Line(g1, lineMat(o)), new THREE.Line(g2, lineMat(o)));
    }
    earth.add(grid);
    for (const [r, o] of [[3, 0.32], [4.2, 0.12]] as const) {
      const pts = Array.from({ length: 129 }, (_, i) => { const a = i / 128 * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * r, FLOOR + 0.002, Math.sin(a) * r); });
      earth.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat(o)));
    }
    for (let d = 0; d < 360; d += 10) {     // tick marks on the inner ring
      const a = d * Math.PI / 180, r0 = 3, r1 = d % 90 === 0 ? 2.6 : d % 30 === 0 ? 2.78 : 2.88;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(Math.sin(a) * r0, FLOOR + 0.003, -Math.cos(a) * r0), new THREE.Vector3(Math.sin(a) * r1, FLOOR + 0.003, -Math.cos(a) * r1)]);
      earth.add(new THREE.Line(g, d === 0 ? lineMat(1, 'signal') : lineMat(d % 90 === 0 ? 0.7 : 0.3)));
    }
    const sprites: (() => void)[] = [];
    const sprite = (txt: string, weight = 500, size = 0.42, opacity = 1, k: 'ink' | 'signal' = 'ink') => {
      const c = document.createElement('canvas'); c.width = 128; c.height = 128;
      const g = c.getContext('2d')!;
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const paint = () => {
        g.clearRect(0, 0, 128, 128);
        g.font = `${weight} 64px "Hanken Grotesk", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.globalAlpha = opacity; g.fillStyle = k === 'signal' ? pal().signal : pal().ink; g.fillText(txt, 64, 68);
        t.needsUpdate = true;
      };
      paint(); sprites.push(paint);
      document.fonts?.ready.then(paint);
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true }));
      s.scale.setScalar(size); return s;
    };
    ([['N', 0, 1], ['E', 90, 0.5], ['S', 180, 0.5], ['W', 270, 0.5]] as const).forEach(([t, d, o]) => {
      const s = sprite(t, t === 'N' ? 600 : 500, 0.46, o, t === 'N' ? 'signal' : 'ink'), a = d * Math.PI / 180;
      s.position.set(Math.sin(a) * 3.55, FLOOR + 0.05, -Math.cos(a) * 3.55);
      earth.add(s);
    });

    /* the board */
    const holder = new THREE.Group();
    scene.add(holder);
    const axes = new THREE.Group();
    const arrow = (dir: THREE.Vector3, label: string, opacity: number, dashed: boolean, k: 'ink' | 'signal' = 'ink') => {
      const len = 1.75;
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(len)]);
      const m = dashed ? track(new THREE.LineDashedMaterial({ dashSize: 0.08, gapSize: 0.06, transparent: true, opacity }), k) : lineMat(opacity, k);
      const line = new THREE.Line(g, m); if (dashed) line.computeLineDistances();
      axes.add(line);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 16), track(new THREE.MeshBasicMaterial({ transparent: true, opacity }), k));
      cone.position.copy(dir.clone().multiplyScalar(len)); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      axes.add(cone);
      const s = sprite(label, 500, 0.3, opacity, k); s.position.copy(dir.clone().multiplyScalar(len + 0.22)); axes.add(s);
    };
    // GLB frame: board X = +x, board Y = −z, board Z = +y
    arrow(new THREE.Vector3(1, 0, 0), 'X', 1, false, 'signal');
    arrow(new THREE.Vector3(0, 0, -1), 'Y', 0.75, false);
    arrow(new THREE.Vector3(0, 1, 0), 'Z', 0.6, true);
    const applyTheme = () => {
      const p = pal();
      const ink = new THREE.Color(p.ink), signal = new THREE.Color(p.signal);
      for (const t of themed) t.m.color.copy(t.k === 'signal' ? signal : ink);
      sprites.forEach(f => f());
    };
    applyTheme();
    const offTheme = onTheme(applyTheme);
    holder.add(axes);

    const placeholder = () => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 1.7), new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 })));
      return g;
    };
    let disposed = false;
    new GLTFLoader().load('/board.glb', gltf => {
      if (disposed) return;
      const m = gltf.scene;
      const box = new THREE.Box3().setFromObject(m);
      const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
      const s = 2.3 / Math.max(size.x, size.z);
      m.position.sub(ctr);
      const inner = new THREE.Group(); inner.add(m); inner.scale.setScalar(s);
      m.traverse(o => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats as THREE.MeshStandardMaterial[]) {
          if (!mat.color) continue;
          const c = mat.color;                                     // greyscale, keep tonal contrast
          let l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
          l = 0.07 + 0.85 * Math.pow(l, 1.5);                      // lifted mask so it reads on the dark ground
          c.setRGB(l, l, l);
          if ('envMapIntensity' in mat) mat.envMapIntensity = 0.9;
        }
      });
      holder.add(inner);
      onReady?.();
    }, undefined, () => { holder.add(placeholder()); onReady?.(); });

    /* orientation */
    const tmpR = new THREE.Matrix4(), tmpM = new THREE.Matrix4(), qd = new THREE.Quaternion();
    const shown = new THREE.Quaternion(), target = new THREE.Quaternion(), ez = new THREE.Quaternion();
    const UP = new THREE.Vector3(0, 1, 0);
    let headingZero = 0;
    const boardQuat = (q: number[], out: THREE.Quaternion) => {
      qd.set(q[1], q[2], q[3], q[0]).normalize();
      tmpR.makeRotationFromQuaternion(qd);
      tmpM.multiplyMatrices(C, tmpR).multiply(DT);
      return out.setFromRotationMatrix(tmpM);
    };
    // When there is no compass, put the current heading in front of the camera
    handle?.({
      zeroHeading() {
        const f = device.latest; if (!f) return;
        boardQuat(f.q, target);
        const v = new THREE.Vector3(1, 0, 0).applyQuaternion(target);
        if (Math.hypot(v.x, v.z) < 0.2) { device.toast('Hold the board flatter to zero the heading'); return; }
        headingZero = Math.atan2(v.z, v.x);
        device.toast(`Heading zeroed at ${headingOf(f.q).toFixed(0)}°`);
      },
      home() { camera.position.copy(HOME); controls.target.set(0, 0, 0); },
    });

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
      camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();

    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const f = device.latest;
      if (f) {
        boardQuat(f.q, target);
        shown.slerp(target, 1 - Math.exp(-dt * 30));
      }
      // the whole world (earth marks + board) turns together when the heading is zeroed
      ez.setFromAxisAngle(UP, headingZero);
      earth.quaternion.slerp(ez, 1 - Math.exp(-dt * 8));
      holder.quaternion.multiplyQuaternions(earth.quaternion, shown);
      controls.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      offTheme(); cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); pmrem.dispose(); renderer.dispose();
      el.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} style={{ position: 'absolute', inset: 0 }} />;
}
