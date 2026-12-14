import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { Terrain, T_SEA, T_LAKE, T_LAND } from '../world/terrain';
import { llToWorld, WORLD_W, WORLD_H } from '../world/projection';
import { hexCenter, worldToHex, hexDirs, HEX_CORNERS } from '../world/hex';
import { clamp, lerp, mulberry32 } from '../world/noise';
import { Decor, propMat, at, windTime } from './decor';
import { Life } from './life';
import { PostFX } from './post';
import { mark } from '../perf';
import { houseBodyGeometry, roofGeometry, churchGeometry, pierGeometry, boatGeometry } from './town';
import { TerrainMesh, surfaceY, surfaceAt, SEA_Y, Overlay } from './terrainMesh';
import { plantModel, stationModel, stationInstance, marketModel, industryModel, craneModel, solidMat, pylonGeometry, PYLON, ModelInstance, Vox } from './models';
import type { Game } from '../sim/game';
import type { GNode, GLine } from '../sim/types';
import { CITIES, MARKETS } from '../data/geo';
import { LINES, popAt, PlantType, seasonOf } from '../sim/config';

/** Sekunder (sanntid) som overgangen mellom sommer og vinter tar */
const SEASON_FADE_S = 1.2;

interface NodeObj {
  group: THREE.Group;
  model: THREE.Group;
  inst?: ModelInstance;
  crane?: THREE.Group;
  built: boolean;
  ghost: boolean;
  upgrading: boolean;
}
interface LineObj {
  group: THREE.Group;
  wire: THREE.Mesh;
  wireMat: THREE.MeshLambertMaterial;
  pylons: THREE.InstancedMesh | null;
  pylonCount: number;
  pts: THREE.Vector3[];
  cum: number[];
  len: number;
  key: string;
}
interface CitySlot { x: number; z: number; y: number; w: number; d: number; h: number; color: THREE.Color; roof: THREE.Color; rot: number }
/** Båt på sjøen: seiler i en liten sirkel rundt (x, z), eller ligger fortøyd ved en brygge */
interface Boat { x: number; z: number; yaw: number; r: number; sp: number; ph: number; moored: boolean; mesh: null }
/** Takfarger: tegl, skifer og torv */
const ROOFS = ['#a8432f', '#a8432f', '#8e3a2a', '#4e4b4f', '#5b5a5e', '#6d5a3c'];
interface CityVis { nodeId: number; ref: string; slots: CitySlot[]; start: number; visible: number; pop2020: number }

export type MapMode = 'none' | 'load' | 'n1';

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpV2 = new THREE.Vector3();
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color('#ffffff');
/** Bygninger og kraftverk skaleres opp så de fyller heksagonruta (2 enheter bred) */
export const NODE_SCALE = 1.35;

export class World {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: MapControls;
  terrain: Terrain;
  tmesh: TerrainMesh;
  game: Game | null = null;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  /** Svakt, kjølig motlys som fremhever kantene på brikkene */
  private rim: THREE.DirectionalLight;
  /** Etterbehandling (glød, fargegradering, tilt-shift) */
  private post!: PostFX;
  mapMode: MapMode = 'none';
  private nodeObjs = new Map<number, NodeObj>();
  private lineObjs = new Map<number, LineObj>();
  private pulses: THREE.InstancedMesh;
  private particles: THREE.InstancedMesh;
  private parts: { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number; size: number; color: THREE.Color; grow: number }[] = [];
  private buildings!: THREE.InstancedMesh;
  private houses: THREE.InstancedMesh | null = null;
  private roofs: THREE.InstancedMesh | null = null;
  private churches: THREE.InstancedMesh | null = null;
  private piers: THREE.InstancedMesh | null = null;
  private boatMesh: THREE.InstancedMesh | null = null;
  private boats: Boat[] = [];
  private lights!: THREE.InstancedMesh;
  private glows: THREE.Sprite[] = [];
  private cities: CityVis[] = [];
  /** Trær, fjelltopper, steiner, busker og åkre */
  decor: Decor;
  hover: THREE.LineLoop;
  ghost: THREE.Group | null = null;
  private ghostKey = '';
  preview: THREE.Mesh | null = null;
  selRing: THREE.Mesh;
  /** Pulserende markører for foreslåtte byggeplasser (brukes i starten av kampanjen) */
  private suggestGroup = new THREE.Group();
  private suggestKey = '';
  private focusAnim: { from: THREE.Vector3; to: THREE.Vector3; d0: number; d1: number; t: number } | null = null;
  private keys = new Set<string>();
  time = 0;
  private lastYearShown = -1;

  private rnd = mulberry32(42);
  onUpdateCallbacks: ((dt: number) => void)[] = [];

  constructor(container: HTMLElement, terrain: Terrain) {
    this.terrain = terrain;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(42, container.clientWidth / container.clientHeight, 0.1, 2000);
    this.camera.position.set(70, 60, 230);
    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 300;
    this.controls.maxPolarAngle = 1.25;
    this.controls.minPolarAngle = 0.15;
    this.controls.zoomSpeed = 1.2;
    this.controls.target.set(70, 0, 180);

    // Himmel med fargeovergang (dypere blå øverst, varm dis mot horisonten). Tåka får samme farge som disen.
    this.skyCanvas.width = 2; this.skyCanvas.height = 256;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.skyTex;
    this.scene.fog = new THREE.Fog('#a9d4ee', 150, 600);
    this.paintSky(new THREE.Color('#a9d4ee'));
    this.hemi = new THREE.HemisphereLight('#d9ecff', '#8c7446', 1.2);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff3dd', 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    this.rim = new THREE.DirectionalLight('#a9c8ff', 0.45);
    this.rim.target = this.sun.target;
    this.scene.add(this.rim);

    this.tmesh = new TerrainMesh(terrain);
    this.scene.add(this.tmesh.mesh, this.tmesh.water, this.tmesh.rivers, this.tmesh.foam);

    // pulser
    const pg = new THREE.BoxGeometry(0.13, 0.13, 0.13);
    // Strømpulsene er lysere enn hvitt, så de gløder svakt
    const pm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(2.2), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    this.pulses = new THREE.InstancedMesh(pg, pm, 6000);
    this.pulses.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(6000 * 3), 3);
    this.pulses.count = 0;
    this.pulses.frustumCulled = false;
    this.pulses.renderOrder = 3;
    this.scene.add(this.pulses);

    // partikler (røyk, gnister)
    const partG = new THREE.BoxGeometry(1, 1, 1);
    const partM = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false });
    this.particles = new THREE.InstancedMesh(partG, partM, 1500);
    this.particles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(1500 * 3), 3);
    this.particles.count = 0;
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);

    // markør for flis
    const hg = new THREE.BufferGeometry().setFromPoints(HEX_CORNERS.map(([x, z]) => new THREE.Vector3(x * 0.96, 0, z * 0.96)));
    this.hover = new THREE.LineLoop(hg, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
    this.hover.renderOrder = 10;
    this.hover.visible = false;
    this.scene.add(this.hover);

    const rg = new THREE.RingGeometry(0.9, 1.1, 40);
    rg.rotateX(-Math.PI / 2);
    this.selRing = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9, depthTest: false }));
    this.selRing.renderOrder = 9;
    this.selRing.visible = false;
    this.scene.add(this.selRing);
    this.scene.add(this.suggestGroup);

    mark('terrengmesh');
    this.decor = new Decor(terrain, this.tmesh);
    mark('pynt (trær, fjell)');
    this.scene.add(this.decor.group);
    this.life = new Life(terrain);
    this.life.blocked = (k) => this.decor.isOffBoard(k) || (this.game?.occ[k] ?? -1) >= 0;
    this.scene.add(this.life.group);
    mark('dyr og folk');
    this.tmesh.recolor();

    this.post = new PostFX(this.renderer, this.scene, this.camera);
    try { this.post.enabled = localStorage.getItem('statgrid-fx') !== '0'; } catch { /* ignorer */ }

    window.addEventListener('resize', () => this.resize(container));
    window.addEventListener('keydown', (e) => { if (!(e.target instanceof HTMLInputElement)) this.keys.add(e.key.toLowerCase()); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  resize(container: HTMLElement) {
    this.camera.aspect = container.clientWidth / container.clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.post.setSize(container.clientWidth, container.clientHeight);
  }

  /** Slå grafikkeffektene (glød, fargegradering, miniatyr-uskarphet) av eller på */
  setFx(on: boolean) {
    this.post.enabled = on;
    try { localStorage.setItem('statgrid-fx', on ? '1' : '0'); } catch { /* ignorer */ }
  }
  get fxEnabled() { return this.post.enabled; }

  // ---------------------------------------------------------------- trær
  private recolorTrees() {
    this.decor.recolor();
  }

  /** Fjern trær, steiner og åkre rundt et punkt (der det bygges) */
  clearTreesAround(x: number, z: number, r: number) {
    this.decor.clearAround(x, z, r);
  }

  // ---------------------------------------------------------------- byer
  private buildCities() {
    const g = this.game!;
    // rydd opp etter et eventuelt tidligere spill
    if (this.buildings) { this.scene.remove(this.buildings, this.lights); this.buildings.dispose(); this.lights.dispose(); }
    for (const m of [this.houses, this.roofs, this.churches, this.piers, this.boatMesh]) if (m) { this.scene.remove(m); m.dispose(); }
    this.boats = [];
    for (const s of this.glows) this.scene.remove(s);
    this.glows = [];
    this.cities = [];
    this.lastYearShown = -1;
    // Byrutene får tettstedsfarge, og lavlandet rundt får åkerlapper
    const cityNodes = g.state.nodes.filter((x) => x.kind === 'city');
    this.tmesh.setTints(new Map(cityNodes.map((n) => [n.j * this.terrain.W + n.i, '#c4b8a6'])));
    this.decor.setCities(cityNodes);
    this.decor.reset();
    this.life.setFarms(this.decor.fieldTiles);
    const t = this.terrain;
    const palette = ['#f1efe9', '#f1efe9', '#b0413e', '#b0413e', '#e2c36b', '#c98f4b', '#8aa1b1', '#e9e2d0'];
    const slotsAll: CitySlot[] = [];
    const churches: THREE.Matrix4[] = [];
    const piers: THREE.Matrix4[] = [];
    for (const n of g.state.nodes.filter((x) => x.kind === 'city')) {
      const def = CITIES.find((c) => c.id === n.ref)!;
      const max = Math.round(clamp(4 + Math.sqrt(def.pop[2]) * 1.15, 5, 42));
      const [cx, cz] = hexCenter(n.i, n.j);
      const slots: CitySlot[] = [];
      let tries = 0;
      let k = 0;
      const y0 = surfaceY(t, n.i, n.j);
      // Gatenettet i byen har en egen retning; husene står langs det
      const street = this.rnd() * Math.PI;
      // Kirka står litt utenfor sentrum
      const ca = this.rnd() * Math.PI * 2;
      const church = { x: cx + Math.cos(ca) * 0.42, z: cz + Math.sin(ca) * 0.42 };
      while (slots.length < max && tries < max * 12) {
        tries++;
        const ang = k * 2.39996;
        // Byen holder seg innenfor sin egen heksagon
        const r = 0.8 * Math.sqrt(k / max);
        k++;
        const x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
        if (t.type[n.j * t.W + n.i] !== T_LAND) continue;
        if (Math.hypot(x - church.x, z - church.z) < 0.2) continue;
        const centre = 1 - r / 0.85;
        const big = def.pop[2] > 150 ? 1 : def.pop[2] > 50 ? 0.5 : 0.2;
        const h = 0.12 + this.rnd() * 0.08 + centre * centre * big * (0.4 + this.rnd() * 0.6);
        const w = (0.1 + this.rnd() * 0.06) * 1.25;
        const tall = h > 0.4;
        const col = new THREE.Color(tall ? (this.rnd() < 0.5 ? '#9fb7c9' : '#d8d8d2') : palette[Math.floor(this.rnd() * palette.length)]);
        const roof = new THREE.Color(ROOFS[Math.floor(this.rnd() * ROOFS.length)]);
        const rot = street + (this.rnd() < 0.5 ? 0 : Math.PI / 2) + (this.rnd() - 0.5) * 0.15;
        slots.push({ x, z, y: y0, w, d: w * (1.1 + this.rnd() * 0.5), h, color: col, roof, rot });
      }
      this.cities.push({ nodeId: n.id, ref: def.id, slots, start: slotsAll.length, visible: 0, pop2020: def.pop[2] });
      slotsAll.push(...slots);
      churches.push(at(church.x, y0, church.z, 1.15, 1.15, 1.15, street));
      this.clearTreesAround(cx, cz, 1.05);
      // Havn: brygge og fortøyde båter mot sjøen
      const dirs = hexDirs(n.j);
      for (let d = 0; d < 6; d++) {
        const ni = n.i + dirs[d][0], nj = n.j + dirs[d][1];
        if (ni < 0 || nj < 0 || ni >= t.W || nj >= t.H || t.type[nj * t.W + ni] !== T_SEA) continue;
        const a = HEX_CORNERS[d], b = HEX_CORNERS[(d + 1) % 6];
        const ux = (a[0] + b[0]) / 2, uz = (a[1] + b[1]) / 2; // ut mot sjøen (lengde 1)
        const yaw = Math.atan2(ux, uz);
        piers.push(at(cx + ux * 0.8, SEA_Y, cz + uz * 0.8, 1, 1, 1, yaw));
        const side = this.rnd() < 0.5 ? 1 : -1;
        this.boats.push({ x: cx + ux * 1.15 + uz * 0.14 * side, z: cz + uz * 1.15 - ux * 0.14 * side, yaw: yaw + Math.PI / 2 * side * 0.1, r: 0, sp: 0, ph: this.rnd() * 6.28, moored: true, mesh: null });
        break;
      }
    }
    const bg = new Vox().box(0, 0, 0, 1, 1, 1, '#ffffff').box(0, 1, 0, 1.06, 0.08, 1.06, '#bbbbbb').build();
    this.buildings = new THREE.InstancedMesh(bg, solidMat, slotsAll.length);
    this.houses = new THREE.InstancedMesh(houseBodyGeometry(), propMat, slotsAll.length);
    this.roofs = new THREE.InstancedMesh(roofGeometry(), propMat, slotsAll.length);
    for (const m of [this.buildings, this.houses, this.roofs]) { m.castShadow = true; m.receiveShadow = true; }
    const lg = new THREE.BoxGeometry(1, 1, 1);
    // Lysere enn hvitt, så vinduene gløder i etterbehandlingen
    this.lights = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd977').multiplyScalar(2.6) }), slotsAll.length * 2);
    for (let s = 0; s < slotsAll.length; s++) {
      this.buildings.setColorAt(s, slotsAll[s].color);
      this.houses.setColorAt(s, slotsAll[s].color);
      this.roofs.setColorAt(s, slotsAll[s].roof);
    }
    this.churches = new THREE.InstancedMesh(churchGeometry(), propMat, Math.max(1, churches.length));
    churches.forEach((m, i) => this.churches!.setMatrixAt(i, m));
    this.churches.count = churches.length;
    this.piers = new THREE.InstancedMesh(pierGeometry(), propMat, Math.max(1, piers.length));
    piers.forEach((m, i) => this.piers!.setMatrixAt(i, m));
    this.piers.count = piers.length;
    for (const m of [this.churches, this.piers]) { m.castShadow = true; m.receiveShadow = true; }
    this.scene.add(this.buildings, this.houses, this.roofs, this.lights, this.churches, this.piers);
    this.buildBoats();
    // Folk i gatene: flere i store byer
    this.life.setCities(this.cities.map((c) => {
      const n = g.node(c.nodeId)!;
      const [x, z] = hexCenter(n.i, n.j);
      return { x, z, y: surfaceY(t, n.i, n.j), max: Math.round(clamp(2 + Math.sqrt(c.pop2020) * 0.45, 3, 16)) };
    }));
    // glød
    const cvs = document.createElement('canvas');
    cvs.width = cvs.height = 64;
    const ctx = cvs.getContext('2d')!;
    const grd = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,220,130,0.9)');
    grd.addColorStop(1, 'rgba(255,200,100,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cvs);
    for (const c of this.cities) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
      const n = g.node(c.nodeId)!;
      const [gx, gz] = hexCenter(n.i, n.j);
      sp.position.set(gx, surfaceY(t, n.i, n.j) + 0.6, gz);
      this.glows.push(sp);
      this.scene.add(sp);
    }
    this.updateCityGrowth(true);
  }

  private updateCityGrowth(force = false) {
    const g = this.game!;
    const year = g.yearFrac;
    if (!force && Math.floor(year) === this.lastYearShown) return;
    this.lastYearShown = Math.floor(year);
    const era = clamp((year - 1900) / 120, 0, 1);
    for (const c of this.cities) {
      const def = CITIES.find((x) => x.id === c.ref)!;
      const p = popAt(def.pop, year);
      const frac = clamp(Math.sqrt(p / c.pop2020), 0.18, 1.15);
      c.visible = Math.min(c.slots.length, Math.ceil(c.slots.length * Math.min(1, frac)));
      const ci = this.cities.indexOf(c);
      this.life.setCityActive(ci, Math.max(1, Math.round(clamp(2 + Math.sqrt(c.pop2020) * 0.45, 3, 16) * c.visible / Math.max(1, c.slots.length))));
      for (let s = 0; s < c.slots.length; s++) {
        const sl = c.slots[s];
        const vis = s < c.visible;
        const hh = this.slotHeight(sl, era) * (frac > 1 ? frac : 1);
        // Høye bygg (blokker) kommer først når byen er stor nok; før det er alt småhus med saltak
        const tower = vis && this.isTower(sl, era);
        const house = vis && !tower;
        tmpQ.setFromAxisAngle(UP_AXIS, sl.rot);
        tmpM.compose(tmpV.set(sl.x, sl.y, sl.z), tmpQ, tmpS.set(tower ? sl.w : 0, tower ? hh : 0, tower ? sl.d : 0));
        this.buildings.setMatrixAt(c.start + s, tmpM);
        tmpM.compose(tmpV.set(sl.x, sl.y, sl.z), tmpQ, tmpS.set(house ? sl.w : 0, house ? hh : 0, house ? sl.d : 0));
        this.houses!.setMatrixAt(c.start + s, tmpM);
        tmpM.compose(tmpV.set(sl.x, sl.y + hh, sl.z), tmpQ, tmpS.set(house ? sl.w * 1.12 : 0, house ? sl.w * 0.55 : 0, house ? sl.d * 1.06 : 0));
        this.roofs!.setMatrixAt(c.start + s, tmpM);
      }
    }
    this.buildings.instanceMatrix.needsUpdate = true;
    this.houses!.instanceMatrix.needsUpdate = true;
    this.roofs!.instanceMatrix.needsUpdate = true;
    if (this.buildings.instanceColor) this.buildings.instanceColor.needsUpdate = true;
  }

  private slotHeight(sl: CitySlot, era: number) {
    return sl.h * (sl.h > 0.4 ? 0.25 + 0.75 * era : 0.7 + 0.3 * era);
  }
  private isTower(sl: CitySlot, era: number) {
    return sl.h > 0.4 && this.slotHeight(sl, era) > 0.3;
  }

  /** Seilbåter langs kysten og fortøyde båter ved bryggene */
  private buildBoats() {
    const t = this.terrain;
    const rnd = mulberry32(5);
    for (let j = 0; j < t.H; j++)
      for (let i = 0; i < t.W; i++) {
        const k = j * t.W + i;
        // Små båter på de store innsjøene også
        if (t.type[k] === T_LAKE && rnd() < 0.12) {
          const [x, z] = hexCenter(i, j);
          this.boats.push({ x, z, yaw: 0, r: 0.22, sp: 0.06 * (rnd() < 0.5 ? 1 : -1), ph: rnd() * 6.28, moored: false, mesh: null });
          continue;
        }
        if (t.type[k] !== T_SEA || t.dLand[k] < 3 || t.dLand[k] > 9 || rnd() > 0.035) continue;
        const [x, z] = hexCenter(i, j);
        this.boats.push({ x, z, yaw: 0, r: 0.45 + rnd() * 0.4, sp: (0.08 + rnd() * 0.1) * (rnd() < 0.5 ? 1 : -1), ph: rnd() * 6.28, moored: false, mesh: null });
      }
    this.boatMesh = new THREE.InstancedMesh(boatGeometry(), propMat, Math.max(1, this.boats.length));
    this.boatMesh.count = this.boats.length;
    this.boatMesh.castShadow = true;
    this.boatMesh.frustumCulled = false;
    this.scene.add(this.boatMesh);
    this.updateBoats();
  }

  private updateBoats() {
    const m = this.boatMesh;
    if (!m) return;
    for (let b = 0; b < this.boats.length; b++) {
      const o = this.boats[b];
      const bob = Math.sin(this.time * 1.6 + o.ph) * 0.012;
      const roll = Math.sin(this.time * 1.3 + o.ph) * 0.06;
      let x = o.x, z = o.z, yaw = o.yaw;
      if (!o.moored) {
        const a = o.ph + this.time * o.sp;
        x += Math.cos(a) * o.r; z += Math.sin(a) * o.r;
        // Baugen peker langs sirkelen
        yaw = Math.atan2(-Math.sin(a) * Math.sign(o.sp), Math.cos(a) * Math.sign(o.sp));
      }
      tmpQ.setFromEuler(new THREE.Euler(0, yaw, roll, 'YXZ'));
      tmpM.compose(tmpV.set(x, SEA_Y + 0.005 + bob, z), tmpQ, tmpS.set(1.3, 1.3, 1.3));
      m.setMatrixAt(b, tmpM);
    }
    m.instanceMatrix.needsUpdate = true;
  }

  private updateCityLights() {
    const g = this.game!;
    let li = 0;
    const era = clamp((g.yearFrac - 1900) / 120, 0, 1);
    for (let ci = 0; ci < this.cities.length; ci++) {
      const c = this.cities[ci];
      const n = g.node(c.nodeId)!;
      const on = !!n.everPowered && (n.served ?? 0) > 0.05;
      const flicker = n.blackout ? (Math.sin(this.time * 17 + ci) > 0.2 ? 1 : 0) : 1;
      const ratio = n.demand ? clamp((n.served ?? 0) / n.demand, 0, 1) : 0;
      for (let s = 0; s < c.visible; s++) {
        const sl = c.slots[s];
        if (!on || flicker === 0 || (n.blackout && s / c.visible > ratio)) continue;
        const hh = this.slotHeight(sl, era);
        // Opplyst vindu på langveggen, dreid med huset
        tmpQ.setFromAxisAngle(UP_AXIS, sl.rot);
        tmpV.set(0, hh * 0.5, sl.d * 0.5 + 0.006).applyQuaternion(tmpQ).add(tmpV2.set(sl.x, sl.y, sl.z));
        tmpM.compose(tmpV, tmpQ, tmpS.set(sl.w * 0.55, Math.min(0.06, hh * 0.35), 0.012));
        this.lights.setMatrixAt(li++, tmpM);
      }
      const sp = this.glows[ci];
      const target = on ? (n.blackout ? 0.25 * flicker : 0.55) : 0;
      const mat = sp.material as THREE.SpriteMaterial;
      mat.opacity = lerp(mat.opacity, target, 0.1);
      const sc = 1.6 + Math.sqrt(c.pop2020) * 0.22;
      sp.scale.set(sc, sc, 1);
    }
    this.lights.count = li;
    this.lights.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- spillbrett
  private board: { x: number; z: number; r: number } | null = null;
  private ghostSpin: THREE.Object3D | null = null;
  private life!: Life;
  private lifeHidden = false;

  /**
   * Begrens spillet til et lite brett (opplæringen). Rutene utenfor tones ned uten pynt,
   * og kameraet holder seg over brettet. null = hele kartet.
   */
  setBoard(b: { x: number; z: number; r: number } | null) {
    this.board = b;
    let off: Set<number> | null = null;
    if (b) {
      off = new Set();
      const t = this.terrain;
      for (let j = 0; j < t.H; j++)
        for (let i = 0; i < t.W; i++) {
          const [x, z] = hexCenter(i, j);
          if (Math.hypot(x - b.x, z - b.z) > b.r) off.add(j * t.W + i);
        }
    }
    this.tmesh.setOffBoard(off);
    this.decor.setOffBoard(off);
    this.controls.maxDistance = b ? 70 : 300;
  }

  // ---------------------------------------------------------------- spill-kobling
  setGame(g: Game) {
    this.game = g;
    for (const [, o] of this.nodeObjs) this.scene.remove(o.group);
    for (const [, o] of this.lineObjs) this.scene.remove(o.group);
    this.nodeObjs.clear();
    this.lineObjs.clear();
    this.buildCities();
    for (const n of g.state.nodes) if (n.kind === 'plant' || n.kind === 'station') this.clearTreesAround(...hexCenter(n.i, n.j), 1.05);
    g.on('built', (p) => {
      if (p.node) {
        const n = p.node as GNode;
        const [bx, bz] = hexCenter(n.i, n.j);
        this.burst(bx, surfaceY(this.terrain, n.i, n.j) + 0.3, bz, p.done ? '#ffe066' : '#d9d0c0', p.done ? 26 : 14);
        if (p.started) this.clearTreesAround(bx, bz, 1.05);
      }
      if (p.line && p.done) {
        const l = p.line as GLine;
        const o = this.lineObjs.get(l.id);
        if (o) for (let k = 0; k < 8; k++) { const q = this.pathAt(o, k / 7); this.burst(q.x, q.y, q.z, '#ffe066', 4); }
      }
      if (p.a) this.clearTreesAround(...hexCenter(p.a.i, p.a.j), 1.05);
      if (p.b) this.clearTreesAround(...hexCenter(p.b.i, p.b.j), 1.05);
    });
    this.sync();
  }

  nodeTop(n: GNode): THREE.Vector3 {
    const y = surfaceY(this.terrain, n.i, n.j);
    const [x, z] = hexCenter(n.i, n.j);
    return new THREE.Vector3(x, y, z);
  }

  private makeNodeObj(n: GNode): NodeObj {
    const g = this.game!;
    const group = new THREE.Group();
    let model: THREE.Group;
    let inst: ModelInstance | undefined;
    const t = this.terrain;
    const isSea = t.type[n.j * t.W + n.i] === T_SEA;
    if (n.kind === 'plant') { inst = plantModel(n.ptype!); model = inst.group; }
    else if (n.kind === 'station') { inst = stationInstance(); model = inst.group; }
    else if (n.kind === 'market') { const d = MARKETS.find((m) => m.id === n.ref)!; model = marketModel(d.flag, isSea); }
    else if (n.kind === 'industry') { inst = industryModel(g.indDef(n).kind); model = inst.group; }
    else model = new THREE.Group();
    model.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.add(model);
    group.scale.setScalar(NODE_SCALE);
    const p = this.nodeTop(n);
    group.position.copy(p);
    if (inst?.spin) inst.spin.rotation.y = this.riverAngle(n.i, n.j);
    this.scene.add(group);
    return { group, model, inst, built: n.progress >= 1, ghost: false, upgrading: false };
  }

  /** Retningen elva renner gjennom ruta (vinkel for modellens +z), så dammen står på tvers av elva */
  private riverAngle(i: number, j: number): number {
    const t = this.terrain;
    const bits = t.riverLinks[j * t.W + i];
    const dirs: number[] = [];
    for (let d = 0; d < 6; d++) if (bits & (1 << d)) dirs.push(d);
    if (!dirs.length) return 0;
    // Retning d peker mot kantmidtpunktet mellom hjørne d og d+1
    const edge = (d: number) => {
      const a = HEX_CORNERS[d], b = HEX_CORNERS[(d + 1) % 6];
      return [a[0] + b[0], a[1] + b[1]];
    };
    const [x1, z1] = edge(dirs[0]);
    if (dirs.length === 1) return Math.atan2(x1, z1);
    // Elva går inn på én kant og ut på en annen: still dammen på tvers av snittretningen
    const [x2, z2] = edge(dirs[1]);
    return Math.atan2(x1 - x2, z1 - z2);
  }

  private setGhost(o: NodeObj, ghost: boolean) {
    if (o.ghost === ghost) return;
    o.ghost = ghost;
    o.model.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (ghost) {
        mesh.userData.mat = mesh.material;
        const gm = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false });
        mesh.material = gm;
        mesh.castShadow = false;
      } else if (mesh.userData.mat) {
        (mesh.material as THREE.Material).dispose();
        mesh.material = mesh.userData.mat;
        mesh.castShadow = true;
      }
    });
  }

  private lineKey(l: GLine): string {
    const g = this.game!;
    const par = this.parallelIndex(l);
    return `${l.v}:${l.a}:${l.b}:${par.idx}/${par.n}`;
  }

  private parallelIndex(l: GLine) {
    const g = this.game!;
    const same = g.state.lines.filter((x) => (x.a === l.a && x.b === l.b) || (x.a === l.b && x.b === l.a));
    return { idx: same.indexOf(l), n: same.length };
  }

  private makeLineObj(l: GLine): LineObj {
    const g = this.game!;
    const t = this.terrain;
    const A = g.node(l.a)!, B = g.node(l.b)!;
    const spec = PYLON[l.v];
    const par = this.parallelIndex(l);
    const [ax, az] = hexCenter(A.i, A.j), [bx, bz] = hexCenter(B.i, B.j);
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const px = -dz / len, pz = dx / len;
    const off = (par.idx - (par.n - 1) / 2) * 0.28;
    const endH = (n: GNode) => (n.kind === 'city' ? 0.35 : n.kind === 'market' ? 0.5 : n.kind === 'station' ? 0.4 : 0.45);
    const hvdc = l.v === 'hvdc';
    const spans = Math.max(1, Math.round(len / (hvdc ? 1.2 : 1.35)));
    const anchors: { p: THREE.Vector3; sea: boolean; pylon: boolean }[] = [];
    for (let s = 0; s <= spans; s++) {
      const u = s / spans;
      const x = ax + dx * u + px * off * (s === 0 || s === spans ? 0.3 : 1);
      const z = az + dz * u + pz * off * (s === 0 || s === spans ? 0.3 : 1);
      const [ti, tj] = worldToHex(x, z);
      const k = clamp(tj, 0, t.H - 1) * t.W + clamp(ti, 0, t.W - 1);
      const sea = t.type[k] === T_SEA;
      const ground = surfaceY(t, ti, tj);
      let y: number;
      if (s === 0) y = surfaceY(t, A.i, A.j) + endH(A);
      else if (s === spans) y = surfaceY(t, B.i, B.j) + endH(B);
      else y = sea ? SEA_Y - 0.02 : ground + (hvdc ? 0.06 : spec.h - 0.04);
      anchors.push({ p: new THREE.Vector3(x, y, z), sea, pylon: s > 0 && s < spans && !sea });
    }
    // trådpunkter med nedheng
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s < anchors.length - 1; s++) {
      const a = anchors[s].p, b = anchors[s + 1].p;
      const overhead = !hvdc && !(anchors[s].sea && anchors[s + 1].sea);
      const sag = overhead ? 0.06 + a.distanceTo(b) * 0.05 : 0;
      const sub = 5;
      for (let q = 0; q < sub; q++) {
        const u = q / sub;
        const p = new THREE.Vector3().lerpVectors(a, b, u);
        p.y -= sag * 4 * u * (1 - u);
        pts.push(p);
      }
    }
    pts.push(anchors[anchors.length - 1].p.clone());
    const cum = [0];
    for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + pts[q].distanceTo(pts[q - 1]));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0);
    const radius = Math.max(0.028, spec.radius * 1.5);
    const tg = new THREE.TubeGeometry(curve, Math.min(400, pts.length * 2), radius, 5, false);
    const wireMat = new THREE.MeshLambertMaterial({ color: LINES[l.v].color, emissive: new THREE.Color(LINES[l.v].color), emissiveIntensity: 0.35, transparent: true, opacity: 1 });
    const wire = new THREE.Mesh(tg, wireMat);
    const group = new THREE.Group();
    group.add(wire);
    let pylons: THREE.InstancedMesh | null = null;
    const pl = anchors.filter((a) => a.pylon);
    if (pl.length) {
      pylons = new THREE.InstancedMesh(pylonGeometry(l.v), solidMat, pl.length);
      const yaw = Math.atan2(dx, dz);
      tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      pl.forEach((a, idx) => {
        const ground = surfaceAt(t, a.p.x, a.p.z);
        tmpM.compose(tmpV.set(a.p.x, ground, a.p.z), tmpQ, tmpS.set(1, 1, 1));
        pylons!.setMatrixAt(idx, tmpM);
      });
      pylons.castShadow = true;
      group.add(pylons);
    }
    this.scene.add(group);
    return { group, wire, wireMat, pylons, pylonCount: pl.length, pts, cum, len: cum[cum.length - 1], key: this.lineKey(l) };
  }

  private pathAt(o: LineObj, u: number): THREE.Vector3 {
    const d = u * o.len;
    let lo = 0, hi = o.cum.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (o.cum[m] <= d) lo = m; else hi = m; }
    const seg = o.cum[hi] - o.cum[lo] || 1;
    return tmpV.lerpVectors(o.pts[lo], o.pts[hi], (d - o.cum[lo]) / seg);
  }

  /** Synkroniser 3D-objekter med spilltilstanden */
  sync() {
    const g = this.game;
    if (!g) return;
    const seenN = new Set<number>();
    for (const n of g.state.nodes) {
      if (n.kind === 'city') continue;
      if (!g.isVisible(n)) continue;
      seenN.add(n.id);
      let o = this.nodeObjs.get(n.id);
      if (!o) { o = this.makeNodeObj(n); this.nodeObjs.set(n.id, o); }
      const building = n.progress < 1;
      this.setGhost(o, building);
      if (building) {
        if (!o.crane) { o.crane = craneModel(); o.crane.position.set(0.55, 0, 0.45); o.group.add(o.crane); }
        o.model.scale.set(1, 0.25 + 0.75 * n.progress, 1);
      } else {
        if (o.crane && !n.upgrade) { o.group.remove(o.crane); o.crane = undefined; }
        if (n.upgrade && !o.crane) { o.crane = craneModel(); o.crane.position.set(0.55, 0, 0.45); o.group.add(o.crane); }
        o.model.scale.set(1, 1, 1);
      }
    }
    for (const [id, o] of this.nodeObjs) if (!seenN.has(id)) { this.scene.remove(o.group); this.nodeObjs.delete(id); }

    const seenL = new Set<number>();
    for (const l of g.state.lines) {
      seenL.add(l.id);
      let o = this.lineObjs.get(l.id);
      const key = this.lineKey(l);
      if (o && o.key !== key) { this.disposeLine(o); this.lineObjs.delete(l.id); o = undefined; }
      if (!o) { o = this.makeLineObj(l); this.lineObjs.set(l.id, o); }
    }
    for (const [id, o] of this.lineObjs) if (!seenL.has(id)) { this.disposeLine(o); this.lineObjs.delete(id); }
  }

  private disposeLine(o: LineObj) {
    this.scene.remove(o.group);
    o.wire.geometry.dispose();
    o.wireMat.dispose();
    o.pylons?.dispose();
  }

  // ---------------------------------------------------------------- effekter
  burst(x: number, y: number, z: number, color: string, n: number) {
    const c = new THREE.Color(color);
    for (let k = 0; k < n; k++) {
      if (this.parts.length >= 1400) break;
      const a = this.rnd() * Math.PI * 2, s = 0.6 + this.rnd() * 1.4;
      this.parts.push({ p: new THREE.Vector3(x, y, z), v: new THREE.Vector3(Math.cos(a) * s, 1.2 + this.rnd() * 2, Math.sin(a) * s), life: 0, max: 0.6 + this.rnd() * 0.5, size: 0.06 + this.rnd() * 0.05, color: c, grow: -0.5 });
    }
  }

  private smoke(p: THREE.Vector3) {
    if (this.parts.length >= 1400) return;
    const shade = 0.75 + this.rnd() * 0.2;
    this.parts.push({ p: p.clone(), v: new THREE.Vector3((this.rnd() - 0.5) * 0.1 + 0.15, 0.35 + this.rnd() * 0.2, (this.rnd() - 0.5) * 0.1), life: 0, max: 2.2 + this.rnd(), size: 0.07, color: new THREE.Color(shade, shade, shade), grow: 0.09 });
  }

  // ---------------------------------------------------------------- sesong og lys
  /**
   * Velg årstid ut fra uka. Landskapet har bare to tilstander (sommer og vinter).
   * Ved skifte tones det over i sanntid (SEASON_FADE_S), uavhengig av spillhastigheten.
   */
  setSeason(woy: number, instant = false) {
    this.seasonTarget = seasonOf(woy) === 'winter' ? 1 : 0;
    if (instant || this.seasonBlend < 0) this.applySeason(this.seasonTarget);
  }

  private updateSeason(dt: number) {
    const cur = this.seasonBlend, tgt = this.seasonTarget;
    if (cur === tgt || cur < 0) return;
    const step = dt / SEASON_FADE_S;
    this.applySeason(tgt > cur ? Math.min(tgt, cur + step) : Math.max(tgt, cur - step));
  }

  /** b: 0 = sommer, 1 = vinter (lineær framdrift i overgangen) */
  private applySeason(b: number) {
    this.seasonBlend = b;
    const s = b * b * (3 - 2 * b); // myk start og slutt
    this.tmesh.applyBlend(s);
    this.recolorTrees();
    const sky = new THREE.Color('#a9d4ee').lerp(new THREE.Color('#7d93b4'), s * 0.75);
    this.paintSky(sky);
    this.sun.intensity = lerp(2.3, 1.15, s);
    this.sun.color.set('#fff2da').lerp(new THREE.Color('#ffd0a0'), s * 0.7);
    this.hemi.intensity = lerp(1.25, 1.0, s);
    this.sunElev = lerp(1.0, 0.42, s);
  }
  private sunElev = 1;
  private skyCanvas = document.createElement('canvas');
  private skyTex!: THREE.CanvasTexture;

  /** Tegn himmelen ut fra grunnfargen, og gi tåka samme farge som disen i horisonten */
  private paintSky(sky: THREE.Color) {
    const top = sky.clone().offsetHSL(0.01, 0.12, -0.14);
    const haze = sky.clone().lerp(new THREE.Color('#f4ead6'), 0.42);
    const ctx = this.skyCanvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#' + top.getHexString());
    g.addColorStop(0.55, '#' + sky.getHexString());
    g.addColorStop(1, '#' + haze.getHexString());
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    this.skyTex.needsUpdate = true;
    (this.scene.fog as THREE.Fog).color.copy(haze);
  }
  /** Gjeldende overgang mellom sommer (0) og vinter (1); -1 før første setSeason */
  private seasonBlend = -1;
  private seasonTarget = 0;

  // ---------------------------------------------------------------- kamera
  focusTile(x: number, z: number, dist?: number, instant = false) {
    const to = new THREE.Vector3(x, 0, z);
    const d1 = dist ?? this.camera.position.distanceTo(this.controls.target);
    if (instant) {
      const off = this.camera.position.clone().sub(this.controls.target).setLength(d1);
      this.controls.target.copy(to);
      this.camera.position.copy(to).add(off);
      return;
    }
    this.focusAnim = { from: this.controls.target.clone(), to, d0: this.camera.position.distanceTo(this.controls.target), d1, t: 0 };
  }
  focusLL(lon: number, lat: number, dist?: number, instant = false) {
    const [x, z] = llToWorld(lon, lat);
    this.focusTile(x, z, dist, instant);
  }
  setView(polar: number, azimuth = 0) {
    const d = this.camera.position.distanceTo(this.controls.target);
    const off = new THREE.Vector3().setFromSphericalCoords(d, polar, azimuth);
    this.camera.position.copy(this.controls.target).add(off);
  }

  /** Finn flisen under musepekeren ved å marsjere langs strålen gjennom høydefeltet */
  pick(clientX: number, clientY: number): { x: number; z: number; i: number; j: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin.clone(), d = ray.ray.direction.clone();
    const t = this.terrain;
    let prev = o.clone();
    const stepLen = 0.12;
    for (let s = 0; s < 6000; s++) {
      const p = o.clone().addScaledVector(d, s * stepLen);
      if (p.y < -2) break;
      const h = surfaceAt(t, p.x, p.z);
      if (p.y <= h) {
        // finjuster
        let a = prev, b = p;
        for (let r = 0; r < 6; r++) {
          const m = a.clone().lerp(b, 0.5);
          const hm = surfaceAt(t, m.x, m.z);
          if (m.y <= hm) b = m; else a = m;
        }
        const [ii, jj] = worldToHex(b.x, b.z);
        if (ii < 0 || jj < 0 || ii >= t.W || jj >= t.H) return null;
        return { x: b.x, z: b.z, i: ii, j: jj, y: surfaceY(t, ii, jj) };
      }
      prev = p;
    }
    return null;
  }

  toScreen(p: THREE.Vector3): { x: number; y: number; visible: boolean; dist: number } {
    const v = p.clone().project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
      visible: v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.2 && v.y < 1.2,
      dist: this.camera.position.distanceTo(p),
    };
  }

  camDistance() { return this.camera.position.distanceTo(this.controls.target); }

  // ---------------------------------------------------------------- forhåndsvisning
  /** Vis forslag til byggeplasser. Tom liste fjerner dem. */
  setSuggestions(sites: { i: number; j: number }[]) {
    const key = sites.map((s) => `${s.i},${s.j}`).join(';');
    if (key === this.suggestKey) return;
    this.suggestKey = key;
    for (const c of [...this.suggestGroup.children]) {
      this.suggestGroup.remove(c);
      c.traverse((m) => { const mesh = m as THREE.Mesh; if (mesh.isMesh) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); } });
    }
    for (const s of sites) {
      const g = new THREE.Group();
      const [sx, sz] = hexCenter(s.i, s.j);
      g.position.set(sx, surfaceY(this.terrain, s.i, s.j) + 0.06, sz);
      const rg = new THREE.RingGeometry(0.75, 0.95, 40);
      rg.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0x7dffd0, transparent: true, opacity: 0.9, depthTest: false }));
      ring.renderOrder = 9;
      const cg = new THREE.ConeGeometry(0.32, 0.6, 4);
      cg.rotateX(Math.PI); // spissen ned
      const arrow = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ color: 0x7dffd0, transparent: true, opacity: 0.95, depthTest: false }));
      arrow.renderOrder = 9;
      g.add(ring, arrow);
      this.suggestGroup.add(g);
    }
  }

  setHover(i: number | null, j: number | null, ok = true) {
    if (i === null || j === null) { this.hover.visible = false; return; }
    const y = surfaceY(this.terrain, i, j) + 0.03;
    const [x, z] = hexCenter(i, j);
    this.hover.position.set(x, y, z);
    (this.hover.material as THREE.LineBasicMaterial).color.set(ok ? '#7dff9a' : '#ff6b6b');
    this.hover.visible = true;
  }

  setGhostModel(kind: PlantType | 'station' | null, i = 0, j = 0, ok = true) {
    const key = kind ?? '';
    if (key !== this.ghostKey) {
      if (this.ghost) this.scene.remove(this.ghost);
      this.ghost = null;
      this.ghostKey = key;
      if (kind) {
        const gi = kind === 'station' ? stationInstance() : plantModel(kind);
        this.ghost = gi.group;
        this.ghostSpin = gi.spin ?? null;
        gi.anim?.(0, null, false);
        this.ghost.traverse((m) => {
          const mesh = m as THREE.Mesh;
          if (mesh.isMesh) mesh.material = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false, emissive: new THREE.Color('#203040') });
        });
        this.ghost.scale.setScalar(NODE_SCALE);
        this.scene.add(this.ghost);
      }
    }
    if (this.ghost) {
      const [x, z] = hexCenter(i, j);
      if (this.ghostSpin) this.ghostSpin.rotation.y = this.riverAngle(i, j);
      this.ghost.position.set(x, surfaceY(this.terrain, i, j), z);
      this.ghost.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (mesh.isMesh) (mesh.material as THREE.MeshLambertMaterial).emissive.set(ok ? '#1d4d2a' : '#6a1010');
      });
    }
  }

  setPreviewLine(a: THREE.Vector3 | null, b?: THREE.Vector3, ok = true, color = '#ffffff') {
    if (this.preview) { this.scene.remove(this.preview); this.preview.geometry.dispose(); this.preview = null; }
    if (!a || !b) return;
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 0.4 + a.distanceTo(b) * 0.04;
    const c = new THREE.QuadraticBezierCurve3(a, mid, b);
    const g = new THREE.TubeGeometry(c, 40, 0.07, 6, false);
    this.preview = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: ok ? color : '#ff5a5a', transparent: true, opacity: 0.75, depthTest: false }));
    this.preview.renderOrder = 8;
    this.scene.add(this.preview);
  }

  select(n: GNode | null, l: GLine | null) {
    this.selectedLine = l?.id ?? null;
    if (n) {
      const p = this.nodeTop(n);
      this.selRing.position.set(p.x, p.y + 0.05, p.z);
      const s = 0.95;
      this.selRing.scale.set(s, 1, s);
      this.selRing.visible = true;
    } else this.selRing.visible = false;
  }
  selectedLine: number | null = null;

  // ---------------------------------------------------------------- oppdatering
  update(dt: number) {
    this.time += dt;
    this.updateSeason(dt);
    const g = this.game;
    // kamera-animasjon
    if (this.focusAnim) {
      const f = this.focusAnim;
      f.t = Math.min(1, f.t + dt * 1.4);
      const e = 1 - Math.pow(1 - f.t, 3);
      const target = f.from.clone().lerp(f.to, e);
      const off = this.camera.position.clone().sub(this.controls.target);
      off.setLength(lerp(f.d0, f.d1, e));
      this.controls.target.copy(target);
      this.camera.position.copy(target).add(off);
      if (f.t >= 1) this.focusAnim = null;
    }
    // tastaturpanorering
    const pan = new THREE.Vector3();
    const fwd = this.controls.target.clone().sub(this.camera.position).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    if (this.keys.has('w') || this.keys.has('arrowup')) pan.add(fwd);
    if (this.keys.has('s') || this.keys.has('arrowdown')) pan.sub(fwd);
    if (this.keys.has('d') || this.keys.has('arrowright')) pan.add(right);
    if (this.keys.has('a') || this.keys.has('arrowleft')) pan.sub(right);
    if (pan.lengthSq() > 0) {
      pan.setLength(dt * this.camDistance() * 0.9);
      this.controls.target.add(pan);
      this.camera.position.add(pan);
    }
    // hold målet innenfor kartet
    const tg = this.controls.target;
    let cx = clamp(tg.x, 0, WORLD_W), cz = clamp(tg.z, 0, WORLD_H);
    if (this.board) {
      // På opplæringsbrettet holder kameraet seg over brettet
      const b = this.board, dx = cx - b.x, dz = cz - b.z, d = Math.hypot(dx, dz), m = b.r * 0.85;
      if (d > m) { cx = b.x + dx / d * m; cz = b.z + dz / d * m; }
    }
    if (cx !== tg.x || cz !== tg.z) { this.camera.position.x += cx - tg.x; this.camera.position.z += cz - tg.z; tg.x = cx; tg.z = cz; }
    this.controls.update();

    // sol og skygge følger kameraet
    const dist = this.camDistance();
    const sh = clamp(dist * 0.85, 25, 150);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    if (Math.abs(sc.right - sh) > 1) { sc.left = -sh; sc.right = sh; sc.top = sh; sc.bottom = -sh; sc.near = 1; sc.far = 400; sc.updateProjectionMatrix(); }
    // Sola litt lavere enn før gir lengre skygger og mer relieff i terrenget
    this.sun.position.set(tg.x - 65, 58 * this.sunElev + 16, tg.z + 45);
    this.sun.target.position.copy(tg);
    this.rim.position.set(tg.x + 60, 35, tg.z - 50);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = dist * 1.6 + 40;
    fog.far = dist * 4.5 + 200;

    if (g) {
      this.updateCityGrowth();
      this.updateCityLights();
      this.updateNodesAnim(dt);
      this.updateLines();
    }
    this.updateParticles(dt);
    this.updateBoats();
    this.tmesh.waterTime.value = this.time;
    windTime.value = this.time;
    this.life.winter = this.tmesh.blend;
    if (!this.lifeHidden) this.life.update(this.time, this.camDistance());
    (this.tmesh.foam.material as THREE.MeshBasicMaterial).opacity = 0.42 + 0.16 * Math.sin(this.time * 1.1);
    this.selRing.rotation.y += dt * 0.6;
    (this.selRing.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.3 * Math.sin(this.time * 4);
    this.suggestGroup.children.forEach((m, idx) => {
      // Ring som vokser utover og blekner, pluss en pil som vipper over feltet
      const ph = (this.time * 0.8 + idx * 0.33) % 1;
      const ring = m.children[0] as THREE.Mesh, arrow = m.children[1] as THREE.Mesh;
      ring.scale.setScalar(0.7 + ph * 1.1);
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - ph);
      arrow.position.y = 1.6 + Math.sin(this.time * 3 + idx) * 0.25;
      arrow.rotation.y += dt * 1.5;
    });
    (this.tmesh.water.material as THREE.MeshPhongMaterial).color.setHSL(0.545, 0.6, 0.46 + Math.sin(this.time * 0.6) * 0.012);
    for (const cb of this.onUpdateCallbacks) cb(dt);
  }

  private smokeAcc = 0;
  private updateNodesAnim(dt: number) {
    const g = this.game!;
    this.smokeAcc += dt;
    const doSmoke = this.smokeAcc > 0.18;
    if (doSmoke) this.smokeAcc = 0;
    for (const [id, o] of this.nodeObjs) {
      const n = g.node(id);
      if (!n) continue;
      if (o.inst) {
        const running = n.progress >= 1 && ((n.out ?? 0) > 0.01 || (n.kind === 'industry' && (n.served ?? 0) > 0.1));
        o.inst.anim?.(this.time, n, running);
        const sp = n.kind === 'plant' && n.cap ? clamp((n.out ?? 0) / n.cap, 0, 1) : 0;
        for (const r of o.inst.rotors) r.rotation.z -= dt * (n.progress >= 1 ? 0.6 + sp * 7 : 0);
        if (doSmoke && running && o.inst.smoke)
          for (const s of o.inst.smoke) this.smoke(tmpV.copy(s).applyMatrix4(o.group.matrixWorld).clone());
      }
      if (o.crane) o.crane.rotation.y = Math.sin(this.time * 0.7 + id) * 0.8;
    }
  }

  private updateLines() {
    const g = this.game!;
    let pc = 0;
    const max = this.pulses.instanceMatrix.count;
    const blink = Math.sin(this.time * 8) > 0;
    const pulseScale = clamp(0.7 + this.camDistance() / 160, 0.7, 1.5);
    for (const l of g.state.lines) {
      const o = this.lineObjs.get(l.id);
      if (!o) continue;
      const built = l.progress >= 1;
      const load = built ? Math.abs(l.flow ?? 0) / l.cap : 0;
      // utseende
      const mat = o.wireMat;
      let col: string = LINES[l.v].color;
      let emi = 0.35;
      if (!built) { mat.opacity = 0.35; col = '#ffffff'; emi = 0.2; }
      else mat.opacity = 1;
      if (this.mapMode === 'load' && built) col = load > 0.95 ? '#ff3b3b' : load > 0.7 ? '#ffb020' : load > 0.02 ? '#5ee06a' : '#9aa3ab';
      if (this.mapMode === 'n1' && built) col = l.critical ? '#ff8a1f' : '#5ee06a';
      if (built && load > 0.97 && this.mapMode === 'none') { col = blink ? '#ff5050' : col; emi = 0.6; }
      if (l.outage > 0) { col = blink ? '#ff2020' : '#401010'; emi = 0.8; }
      if (this.selectedLine === l.id) emi = 0.9 + 0.3 * Math.sin(this.time * 6);
      mat.color.set(col);
      mat.emissive.set(col);
      mat.emissiveIntensity = emi;
      if (o.pylons) {
        const showN = built ? o.pylonCount : Math.floor(o.pylonCount * l.progress);
        o.pylons.count = showN;
      }
      o.wire.visible = built || l.progress > 0;
      // pulser
      const f = l.flow ?? 0;
      if (!built || l.outage > 0 || Math.abs(f) < 0.05) continue;
      const nP = Math.max(2, Math.floor(o.len / 0.85));
      const speed = (0.8 + 2.6 * load) / o.len;
      const dir = f > 0 ? 1 : -1;
      const phase = this.time * speed * dir;
      tmpC.set(this.mapMode === 'load' ? col : LINES[l.v].color).lerp(WHITE, 0.2);
      const s = (0.4 + Math.min(0.8, Math.sqrt(Math.abs(f)) / 30)) * pulseScale;
      for (let k = 0; k < nP && pc < max; k++) {
        let u = (k / nP + phase) % 1;
        if (u < 0) u += 1;
        const p = this.pathAt(o, u);
        tmpM.compose(p, tmpQ.identity(), tmpS.set(s, s, s));
        this.pulses.setMatrixAt(pc, tmpM);
        this.pulses.setColorAt(pc, tmpC);
        pc++;
      }
    }
    this.pulses.count = pc;
    this.pulses.instanceMatrix.needsUpdate = true;
    if (this.pulses.instanceColor) this.pulses.instanceColor.needsUpdate = true;
  }

  private updateParticles(dt: number) {
    let c = 0;
    const keep: typeof this.parts = [];
    for (const p of this.parts) {
      p.life += dt;
      if (p.life >= p.max) continue;
      p.p.addScaledVector(p.v, dt);
      if (p.grow < 0) p.v.y -= 5 * dt;
      else p.v.multiplyScalar(0.995);
      const k = p.life / p.max;
      const s = p.grow > 0 ? p.size + p.grow * p.life * 1.5 : p.size * (1 - k);
      tmpM.compose(p.p, tmpQ.identity(), tmpS.set(s, s, s));
      this.particles.setMatrixAt(c, tmpM);
      this.particles.setColorAt(c, p.color);
      c++;
      keep.push(p);
    }
    this.parts = keep;
    this.particles.count = c;
    this.particles.instanceMatrix.needsUpdate = true;
    if (this.particles.instanceColor) this.particles.instanceColor.needsUpdate = true;
  }

  setOverlay(ov: Overlay, q: ((i: number, j: number) => number) | null) {
    this.tmesh.setOverlay(ov, q);
    this.recolorTrees();
    const dim = ov !== 'none';
    this.decor.setVisible(!dim);
    this.life.group.visible = !dim;
    this.lifeHidden = dim;
  }

  render() {
    if (!this.post.enabled) { this.renderer.render(this.scene, this.camera); return; }
    // Miniatyrpreget passer best når kameraet ser skrått ned og er nær brettet
    const tilt = clamp((this.controls.getPolarAngle() - 0.45) / 0.6, 0, 1) * clamp(1.15 - this.camDistance() / 220, 0.25, 1);
    this.post.render(tilt * 0.9);
  }
}
