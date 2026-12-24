// The 3D city itself: one building per company, sun by day and lit windows by night. Loaded only on the home page.
import { AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Color, DirectionalLight, Fog, HemisphereLight, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from 'three';
import type { Stock } from './data';

type Tower = { s: Stock; x: number; z: number; w: number; d: number; h: number; wait: number };
const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;
const rough = (i: number) => { const v = Math.sin(i * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

/** The most traded companies get the middle of town. Every fifth row is a wide street. */
function plan(stocks: Stock[]): Tower[] {
  const n = stocks.length, side = Math.ceil(Math.sqrt(n) * .75) + 2, street = (i: number) => i + Math.floor(i / 4) * .55, spots: { x: number; z: number; d: number }[] = [];
  for (let i = -side; i <= side; i++) for (let j = -side; j <= side; j++) { const x = street(i), z = street(j); spots.push({ x, z, d: Math.hypot(x, z) + rough(i * 57 + j * 131) * 2.2 }); }
  const ranked = [...stocks].sort((a, b) => b.traded - a.traded), most = ranked[0]?.traded || 1, tall = 6 + Math.sqrt(n) * .3;
  spots.sort((a, b) => a.d - b.d); const far = spots[n - 1]?.d || 1;
  return ranked.map((s, i) => ({ s, x: spots[i].x, z: spots[i].z, w: .64 + rough(i) * .24, d: .64 + rough(i + 9999) * .24, h: .35 + rough(i + 77) * .3 + tall * (s.traded / most) ** .36, wait: spots[i].d / far }));
}

export function build(canvas: HTMLCanvasElement, tags: HTMLElement, first: Stock[], startDark: boolean, still: boolean) {
  const gl = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  gl.shadowMap.enabled = true; gl.shadowMap.type = PCFShadowMap; gl.shadowMap.autoUpdate = false;
  const scene = new Scene(), cam = new PerspectiveCamera(26, 1, 1, 400), fog = new Fog(0xffffff, 1, 2); scene.fog = fog;
  const sky = new HemisphereLight(), sun = new DirectionalLight(), fill = new AmbientLight(); scene.add(sky, sun, sun.target, fill);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03;
  const u = { night: { value: startDark ? 1 : 0 }, base: { value: new Color() }, up: { value: new Color() }, down: { value: new Color() }, on: { value: -1 } };
  const wall = new MeshStandardMaterial({ roughness: .78, metalness: .02 });
  wall.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uNight: u.night, uBase: u.base, uUp: u.up, uDown: u.down, uOn: u.on });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute float move; attribute float id; varying float vMove; varying float vId; varying vec3 vAt; varying vec3 vFace;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vMove = move; vId = id; vFace = normal; vAt = position * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uNight; uniform float uOn; uniform vec3 uBase; uniform vec3 uUp; uniform vec3 uDown; varying float vMove; varying float vId; varying vec3 vAt; varying vec3 vFace;
      float spin(vec3 p) { return fract(sin(dot(p, vec3(12.98, 78.23, 37.71))) * 43758.5453); }`).replace('#include <color_fragment>', `#include <color_fragment>
      float size = abs(vMove); vec3 tone = vMove > 0. ? uUp : uDown; bool chosen = abs(vId - uOn) < .5;
      vec3 body = mix(uBase, tone, size * mix(.95, .3, uNight)); float pane = 0.; float lamp = 0.;
      if (vFace.y < .5) {
        vec2 at = vec2(abs(vFace.x) > .5 ? vAt.z : vAt.x, vAt.y) / vec2(.15, .2) + vec2(50.5, 0.); vec2 f = fract(at), w = fwidth(at);
        vec2 edge = smoothstep(.2 - w, .2 + w, f) * smoothstep(.2 - w, .2 + w, 1. - f); float soft = smoothstep(.45, 1.1, max(w.x, w.y));
        pane = mix(edge.x * edge.y, .36, soft); float r = spin(vec3(floor(at), vId + vFace.x * 3.)); lamp = mix(step(.42, r) * (.45 + r * .8), .55, soft);
        body *= mix(.86 + .14 * smoothstep(0., 1.6, vAt.y), 1., uNight);
      }
      if (chosen) body = vec3(1., .62, .08);
      diffuseColor.rgb = body * (1. - pane * mix(.2, .35, uNight));`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec3 glow = mix(vec3(1., .68, .3), tone * 1.35, smoothstep(.22, .75, size)); totalEmissiveRadiance += uNight * pane * lamp * glow * 1.05 + (vFace.y > .5 ? uNight * tone * size * .2 : vec3(0.)) + (chosen ? vec3(.5, .28, .02) : vec3(0.));`);
  };
  const glowMap = document.createElement('canvas'); glowMap.width = glowMap.height = 256; const g2 = glowMap.getContext('2d')!, fade = g2.createRadialGradient(128, 128, 20, 128, 128, 128); fade.addColorStop(0, '#fff'); fade.addColorStop(.55, '#ddd'); fade.addColorStop(1, '#000'); g2.fillStyle = fade; g2.fillRect(0, 0, 256, 256);
  const land = new MeshStandardMaterial({ roughness: 1, transparent: true, alphaMap: new CanvasTexture(glowMap) }), ground = new Mesh(new CircleGeometry(1, 72), land); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const box = new BoxGeometry(1, 1, 1); box.translate(0, .5, 0);
  let towers: Tower[] = [], mesh: InstancedMesh | undefined, reach = 10, W = 1, H = 1, angle = .62, stretch = 1, clear = 120, words = [0, 0], grown = still ? 1 : 0, id = 0, last = 0, goal = startDark ? 1 : 0, names: { el: HTMLElement; t: Tower; half: number }[] = [], moved: () => void = () => {};
  const m = new Matrix4(), v = new Vector3(), mixed = (day: string, night: string) => new Color(day).lerp(new Color(night), u.night.value);

  const raise = () => { towers.forEach((t, i) => { m.makeScale(t.w, Math.max(.01, t.h * stretch * ease(grown * 1.75 - t.wait * .75)), t.d).setPosition(t.x, 0, t.z); mesh!.setMatrixAt(i, m); }); mesh!.instanceMatrix.needsUpdate = true; mesh!.boundingSphere = null; };
  const light = () => { const n = u.night.value;
    u.base.value.copy(mixed('#f4f7fc', '#25375f')); u.up.value.copy(mixed('#22b573', '#2fd39a')); u.down.value.copy(mixed('#ee5a55', '#ff5f6b')); land.color.copy(mixed('#cddaea', '#0c1730')); fog.color.copy(mixed('#dcebfb', '#24355f'));
    sky.color.copy(mixed('#e8f3ff', '#5a78c8')); sky.groundColor.copy(mixed('#c9d6ea', '#141d38')); sky.intensity = 2.3 - n * 1.2; sun.color.copy(mixed('#fff0d6', '#9db8ff')); sun.intensity = 3.1 - n * 2; fill.intensity = .25; };
  const look = () => { const tall = W < 760, away = reach * (tall ? 3.3 : 2.3), spin = angle + (1 - ease(grown)) * .55, lift = tall ? .42 : .31;
    cam.aspect = W / H; cam.position.set(Math.sin(spin) * Math.cos(lift) * away, Math.sin(lift) * away, Math.cos(spin) * Math.cos(lift) * away); cam.lookAt(0, reach * .16, 0);
    cam.setViewOffset(W, H, tall ? 0 : -W * .19, tall ? -H * .27 : -H * .16, W, H); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); fog.near = away * .95; fog.far = away + reach * 2.3; };
  const onScreen = (t: Tower) => { v.set(t.x, t.h * stretch, t.z).project(cam); return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H }; };
  /** Lowers the whole city until its tallest building clears the words above it. */
  const fit = () => { const was = grown; grown = 1; look(); const top = [...towers].sort((a, b) => b.h - a.h).slice(0, 6), high = () => Math.min(...top.map(t => onScreen(t).y)); let lo = .05, hi = 1.6; for (let i = 0; i < 18; i++) { stretch = (lo + hi) / 2; if (high() < clear) hi = stretch; else lo = stretch; } grown = was; raise(); gl.shadowMap.needsUpdate = true; };
  const label = () => { const used: number[][] = []; for (const n of names) { const p = onScreen(n.t), y = p.y - 13, ok = grown >= 1 && p.x > n.half + 8 && p.x < W - n.half - 8 && y > 90 && !(p.x - n.half < words[0] + 14 && y < words[1] + 14) && !used.some(q => Math.abs(q[0] - p.x) < q[2] + n.half + 4 && Math.abs(q[1] - y) < 25); if (ok) used.push([p.x, y, n.half]); n.el.style.opacity = ok ? '1' : '0'; n.el.style.transform = `translate(${p.x}px,${y}px) translate(-50%,-50%)`; } };
  const frame = (now: number) => { id = 0; const dt = Math.min(.2, last ? (now - last) / 1000 : .016); last = now; let busy = false;
    if (grown < 1) { grown = Math.min(1, grown + dt / 2.4); raise(); gl.shadowMap.needsUpdate = true; busy = true; }
    if (u.night.value !== goal) { const step = still ? 1 : dt / .9; u.night.value = goal > u.night.value ? Math.min(goal, u.night.value + step) : Math.max(goal, u.night.value - step); light(); busy = true; }
    look(); gl.render(scene, cam); label(); moved(); if (busy) ask(); else last = 0; };
  const ask = () => { if (!id) id = requestAnimationFrame(frame); };

  const update = (stocks: Stock[]) => { towers = plan(stocks); reach = Math.max(8, Math.max(...towers.map(t => Math.hypot(t.x, t.z))));
    if (mesh) { scene.remove(mesh); mesh.dispose(); }
    const geo = box.clone(); geo.setAttribute('move', new InstancedBufferAttribute(new Float32Array(towers.map(({ s: { day: d } }) => d == null || Math.abs(d) < .0005 ? 0 : Math.sign(d) * Math.min(1, .2 + Math.abs(d) / .045))), 1)); geo.setAttribute('id', new InstancedBufferAttribute(new Float32Array(towers.map((_, i) => i)), 1));
    mesh = new InstancedMesh(geo, wall, towers.length); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; scene.add(mesh); ground.scale.setScalar(reach * 1.9);
    sun.position.set(-reach * .55, reach * 1.2, reach * 1.05); const c = sun.shadow.camera; c.left = c.bottom = -reach * 1.15; c.right = c.top = reach * 1.15; c.near = .1; c.far = reach * 4; c.updateProjectionMatrix();
    tags.textContent = ''; names = towers.slice(0, 14).map(t => { const el = document.createElement('span'); el.textContent = t.s.symbol; tags.append(el); return { el, t, half: el.offsetWidth / 2 }; });
    fit(); light(); ask(); };
  update(first);
  const ray = new Raycaster(), at = new Vector2();
  return {
    update, size(w: number, h: number, top: number, text: number[]) { W = w; H = h; clear = top; words = text; gl.setPixelRatio(Math.min(2, devicePixelRatio || 1)); gl.setSize(w, h, false); gl.outputColorSpace = SRGBColorSpace; fit(); ask(); },
    night(dark: boolean) { goal = dark ? 1 : 0; ask(); }, turn(by: number) { angle += by; ask(); }, onMove(f: () => void) { moved = f; },
    find(x: number, y: number) { if (!mesh || grown < 1) return; at.set(x / W * 2 - 1, 1 - y / H * 2); ray.setFromCamera(at, cam); const hit = ray.intersectObject(mesh)[0]?.instanceId; return hit == null ? undefined : towers[hit].s; },
    choose(s?: Stock) { const i = s ? towers.findIndex(t => t.s.symbol === s.symbol) : -1; if (u.on.value !== i) { u.on.value = i; ask(); } }, where(s: Stock) { const t = towers.find(x => x.s.symbol === s.symbol); return t && onScreen(t); },
    end() { cancelAnimationFrame(id); id = -1; mesh?.dispose(); gl.dispose(); tags.textContent = ''; },
  };
}
export type City = ReturnType<typeof build>;
