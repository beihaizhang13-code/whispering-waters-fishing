import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function createMockElement(id, attrs = {}) {
  let _text = '';
  let _className = '';
  const _attrs = { ...attrs };
  const stats = { textWrites: 0, classWrites: 0, activeWrites: 0 };

  const dataset = new Proxy({}, {
    get(_target, prop) {
      return _attrs[`data-${String(prop)}`];
    },
    set(_target, prop, value) {
      const attrName = `data-${String(prop)}`;
      const strVal = String(value);
      if (prop === 'active') stats.activeWrites++;
      _attrs[attrName] = strVal;
      return true;
    },
    deleteProperty(_target, prop) {
      delete _attrs[`data-${String(prop)}`];
      return true;
    }
  });

  return {
    id,
    stats,
    dataset,
    get textContent() { return _text; },
    set textContent(v) {
      stats.textWrites++;
      _text = String(v);
    },
    get className() { return _className; },
    set className(v) {
      stats.classWrites++;
      _className = String(v);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(_attrs, name) ? _attrs[name] : null;
    },
    setAttribute(name, value) {
      if (name === 'data-active') stats.activeWrites++;
      _attrs[name] = String(value);
    },
    classList: {
      add() {},
      remove() {},
      contains: () => true
    },
    closest: () => null,
    addEventListener: () => {}
  };
}

function createTrackingCanvas(metrics) {
  const grad = { addColorStop() {} };
  const ctxState = {
    shadowBlur: 0,
    shadowColor: '',
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic'
  };

  const ctx = new Proxy(ctxState, {
    get(target, prop) {
      if (prop === 'createLinearGradient') {
        return () => {
          metrics.linearGradients++;
          return grad;
        };
      }
      if (prop === 'createRadialGradient') {
        return () => {
          metrics.radialGradients++;
          return grad;
        };
      }
      if (prop === 'roundRect') {
        return (x, y, w, h, r) => {
          metrics.roundRects.push({ x, y, w, h, r });
        };
      }
      if (prop === 'measureText') return () => ({ width: 40 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      if (prop === 'shadowBlur' && Number(value) > 0) {
        metrics.nonZeroShadowBlur++;
      }
      target[prop] = value;
      return true;
    }
  });

  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx
  };
  return { canvas, ctx };
}

function loadSceneSandbox(opts = {}) {
  const metrics = {
    linearGradients: 0,
    radialGradients: 0,
    nonZeroShadowBlur: 0,
    resizeRectCalls: 0,
    roundRects: []
  };
  const { canvas, ctx } = createTrackingCanvas(metrics);
  const rectWidth = opts.width || 960;
  const rectHeight = opts.height || 480;

  const elementsById = {
    fishingCanvas: canvas,
    canvasWrapper: {
      getBoundingClientRect: () => {
        metrics.resizeRectCalls++;
        return { width: rectWidth, height: rectHeight };
      }
    },
    boatBtnText: createMockElement('boatBtnText'),
    mobileBoatBtnText: createMockElement('mobileBoatBtnText'),
    biomeLabel: createMockElement('biomeLabel')
  };

  const jumpBtns = [0, 1, 2, 3].map(idx =>
    createMockElement(`jump_${idx}`, {
      'data-biome': String(idx),
      ...(idx === 1 ? { 'data-active': 'true' } : {})
    })
  );

  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Set,
    Map,
    setTimeout,
    clearTimeout,
    devicePixelRatio: opts.devicePixelRatio || 1,
    performance: { now: () => 1000 },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.document = {
    getElementById: (id) => elementsById[id] || null,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '.biome-jump-btn' ? jumpBtns : []),
    addEventListener: () => {}
  };
  vm.createContext(sandbox);

  const orderedScripts = [
    'shared/game_catalog.js',
    'js/core.js',
    'js/scene_character.js',
    'js/gameplay_physics.js'
  ];
  for (const rel of orderedScripts) {
    const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    vm.runInContext(src, sandbox, { filename: rel });
  }

  return { WWF: sandbox.window.WWF, elementsById, jumpBtns, metrics, ctx };
}

function resetDomWriteCounts(elementsById, jumpBtns) {
  elementsById.boatBtnText.stats.textWrites = 0;
  elementsById.mobileBoatBtnText.stats.textWrites = 0;
  elementsById.biomeLabel.stats.textWrites = 0;
  for (const btn of jumpBtns) {
    btn.stats.classWrites = 0;
    btn.stats.activeWrites = 0;
  }
}

test('同生态持续移动 60 帧不触发多余 DOM textContent 与 className 写入', () => {
  const { WWF, elementsById, jumpBtns } = loadSceneSandbox();
  WWF.initScene();
  resetDomWriteCounts(elementsById, jumpBtns);

  WWF.player.worldX = 760;
  WWF.game.state = 'IDLE';
  WWF.game.moveRight = true;
  WWF.game.lastMoveDir = 1;

  for (let i = 0; i < 60; i++) {
    WWF.game.time += 1 / 60;
    WWF.updateSceneAndMovement(1 / 60);
    // 控制仍在木栈桥生态区间内 (600..1200)
    if (WWF.player.worldX > 1100) WWF.player.worldX = 760;
  }

  assert.equal(elementsById.boatBtnText.stats.textWrites, 0);
  assert.equal(elementsById.mobileBoatBtnText.stats.textWrites, 0);
  assert.equal(elementsById.biomeLabel.stats.textWrites, 0);
  for (const btn of jumpBtns) {
    assert.equal(btn.stats.classWrites, 0);
    assert.equal(btn.stats.activeWrites, 0);
  }
});

test('跨生态边界仅更新一次 biomeLabel 与 data-active，不重写 className', () => {
  const { WWF, elementsById, jumpBtns } = loadSceneSandbox();
  WWF.initScene();
  resetDomWriteCounts(elementsById, jumpBtns);

  WWF.player.worldX = 602;
  WWF.game.state = 'IDLE';
  WWF.game.moveLeft = true;
  WWF.game.lastMoveDir = -1;

  for (let i = 0; i < 40; i++) {
    WWF.game.time += 1 / 60;
    WWF.updateSceneAndMovement(1 / 60);
  }

  assert.ok(WWF.player.worldX < 600, '玩家应跨入芦苇浅滩 (< 600)');
  assert.equal(elementsById.biomeLabel.stats.textWrites, 1);
  assert.ok(elementsById.biomeLabel.textContent.includes('芦苇浅滩'));
  assert.equal(jumpBtns[0].dataset.active, 'true');
  assert.equal(jumpBtns[1].dataset.active, 'false');
  for (const btn of jumpBtns) {
    assert.equal(btn.stats.classWrites, 0);
  }
});

test('尺寸未变化时重复调用 resizeCanvas 不重绘不重置', () => {
  const { WWF, metrics } = loadSceneSandbox();
  WWF.initScene();
  const baseGradients = metrics.linearGradients;

  WWF.resizeCanvas();
  WWF.resizeCanvas();
  assert.equal(metrics.linearGradients, baseGradients);
});

test('正常移动渲染全天气/黄金鱼潮/满级钓竿均不报错且不触发 shadowBlur', () => {
  const { WWF, metrics } = loadSceneSandbox();
  WWF.initScene();
  WWF.player.rodLevel = 5;
  WWF.player.inBoat = true;
  WWF.player.equippedBoat = 'spirit_boat';
  WWF.player.worldX = 1480;
  WWF.game.state = 'IDLE';

  for (const weatherId of ['sunny', 'rain', 'storm', 'meteor']) {
    WWF.player.weatherId = weatherId;
    WWF.game.goldenTideTimer = weatherId === 'meteor' ? 30 : 0;
    WWF.game.time += 0.016;
    WWF.updateSceneAndMovement(0.016);
    WWF.renderScene();
  }

  assert.equal(metrics.nonZeroShadowBlur, 0);
});

test('生态简图在桌面端渲染于右下角避让左下控制栏，在移动端保持底部居中', () => {
  const { WWF, metrics, ctx } = loadSceneSandbox();
  WWF.initScene();
  WWF.game.state = 'IDLE';

  for (const [cw, ch] of [[960, 480], [1280, 800]]) {
    metrics.roundRects.length = 0;
    WWF.renderFishingOverlays(ctx, cw, ch, WWF.game.cameraX || 0);
    assert.ok(metrics.roundRects.length > 0, `桌面端 ${cw}x${ch} 应绘制生态简图`);
    const frame = metrics.roundRects[0];
    const mx = frame.x + 6;
    const mapW = frame.w - 12;
    assert.ok(mx > cw * 0.5, `桌面端 ${cw}x${ch} 生态简图应位于右半屏 (mx=${mx})`);
    assert.ok(Math.abs((mx + mapW) - (cw - 18)) < 0.01, `桌面端 ${cw}x${ch} 生态简图应贴右保留 18px 边距`);
  }

  metrics.roundRects.length = 0;
  WWF.renderFishingOverlays(ctx, 390, 844, WWF.game.cameraX || 0);
  assert.ok(metrics.roundRects.length > 0, '移动端应绘制生态简图');
  const mobileFrame = metrics.roundRects[0];
  const mobileMx = mobileFrame.x + 6;
  const mobileMapW = mobileFrame.w - 12;
  assert.ok(Math.abs((mobileMx + mobileMapW * 0.5) - 390 * 0.5) < 0.01, '移动端生态简图应保持水平居中');
});

test('持续移动 30 帧主湖与芦苇水道零逐帧渐变对象创建', () => {
  const { WWF, metrics } = loadSceneSandbox();
  WWF.initScene();
  WWF.player.rodLevel = 5;
  WWF.game.state = 'IDLE';

  // 预热一次静态缓存 (陆地/木船/湖心岛/画舫/沉船/水道)
  WWF.player.sceneId = 'main_lake';
  WWF.player.inBoat = false;
  WWF.player.worldX = 760;
  WWF.game.cameraX = 120;
  WWF.renderScene();

  WWF.player.inBoat = true;
  WWF.player.equippedBoat = 'rowboat';
  WWF.player.worldX = 1480;
  WWF.game.cameraX = 1000;
  WWF.renderScene();

  WWF.player.equippedBoat = 'spirit_boat';
  WWF.player.worldX = 2080;
  WWF.game.cameraX = 1440;
  WWF.renderScene();

  WWF.player.sceneId = 'reed_channel';
  WWF.player.channelX = 680;
  WWF.game.cameraX = 200;
  WWF.renderScene();

  const baseLinear = metrics.linearGradients;
  const baseRadial = metrics.radialGradients;

  WWF.game.moveRight = true;
  WWF.game.lastMoveDir = 1;
  for (let i = 0; i < 30; i++) {
    if (i < 10) {
      WWF.player.sceneId = 'main_lake';
      WWF.player.inBoat = false;
      WWF.player.worldX = 480 + i * 28;
    } else if (i < 20) {
      WWF.player.sceneId = 'main_lake';
      WWF.player.inBoat = true;
      WWF.player.equippedBoat = i % 2 === 0 ? 'rowboat' : 'spirit_boat';
      WWF.player.worldX = 1350 + (i - 10) * 75;
    } else {
      WWF.player.sceneId = 'reed_channel';
      WWF.player.inBoat = true;
      WWF.player.channelX = 220 + (i - 20) * 85;
    }
    WWF.game.time += 1 / 60;
    WWF.updateSceneAndMovement(1 / 60);
    WWF.renderScene();
  }

  assert.equal(metrics.linearGradients, baseLinear, '持续移动 30 帧不应新创建任何 LinearGradient');
  assert.equal(metrics.radialGradients, baseRadial, '持续移动 30 帧不应新创建任何 RadialGradient');
});

test('全钓鱼状态机(蓄力/等钩闪光鮟鱇/咬钩/QTE/飞鱼)渲染零 shadowBlur', () => {
  const { WWF, metrics } = loadSceneSandbox();
  WWF.initScene();
  WWF.ROD_UPGRADES = [
    { level: 1, zoneSize: 0.24 },
    { level: 2, zoneSize: 0.27 },
    { level: 3, zoneSize: 0.30 },
    { level: 4, zoneSize: 0.33 },
    { level: 5, zoneSize: 0.36 }
  ];
  WWF.RARITIES = {
    common: { color: '#94a3b8' },
    rare: { color: '#38bdf8' },
    epic: { color: '#c084fc' },
    legendary: { color: '#fbbf24' },
    mythic: { color: '#f472b6' }
  };
  WWF.player.rodLevel = 5;
  WWF.player.inBoat = true;
  WWF.player.equippedBoat = 'spirit_boat';
  WWF.player.worldX = 2050;
  WWF.game.bobberX = 2120;
  WWF.game.bobberY = 250;

  const anglerRoll = {
    fish: { id: 'sunken_angler', name: '深渊灯笼鮟鱇', rarity: 'mythic', difficulty: 0.85, speed: 0.65, erratic: 0.55 },
    isShiny: true
  };

  const stateSetups = [
    () => {
      WWF.game.state = 'CHARGING';
      WWF.game.chargePower = 0.78;
    },
    () => {
      WWF.game.state = 'WAITING';
      WWF.game.hookedRoll = anglerRoll;
      WWF.game.approachingFish = { x: 2090, y: 270, size: 18, alpha: 0.5, isShiny: true };
    },
    () => {
      WWF.game.state = 'BITING';
      WWF.game.approachingFish = { x: 2115, y: 262, size: 18, alpha: 0.55, isShiny: true };
    },
    () => {
      WWF.game.state = 'REELING';
      WWF.game.qteActive = true;
      WWF.game.qteTimer = 0.85;
      WWF.game.qteMaxTime = 1.45;
      WWF.game.reelFishPos = 0.52;
      WWF.game.reelZonePos = 0.48;
      WWF.game.reelProgress = 0.62;
    },
    () => {
      WWF.game.state = 'LEAPING';
      WWF.game.qteActive = false;
      WWF.game.leapProgress = 0.48;
      WWF.game.leapStartX = 2120;
      WWF.game.leapStartY = 250;
      WWF.game.leapEndX = 2050;
      WWF.game.leapEndY = 205;
      WWF.game.leapParticles = [
        { x: 2100, y: 175, r: 3.8, color: '#fde047', life: 0.85 },
        { x: 2090, y: 188, r: 3.0, color: '#f472b6', life: 0.65 }
      ];
    }
  ];

  for (const applyState of stateSetups) {
    applyState();
    WWF.game.time += 0.016;
    WWF.renderScene();
  }

  assert.equal(metrics.nonZeroShadowBlur, 0, '任何垂钓演出的渲染状态均不应启用 shadowBlur');
});

test('高分屏像素预算 DPR 上限与手动极速流畅模式降分辨率生效', () => {
  const { WWF } = loadSceneSandbox({ width: 1280, height: 600, devicePixelRatio: 2 });
  WWF.initScene();

  const autoPixels = WWF.canvas.width * WWF.canvas.height;
  assert.ok(autoPixels <= 820000, `auto 模式像素总数应受预算约束 (actual=${autoPixels})`);

  WWF.setPerfMode('smooth');
  const smoothPixels = WWF.canvas.width * WWF.canvas.height;
  assert.ok(smoothPixels <= 520000, `smooth 模式像素总数应进一步降低 (actual=${smoothPixels})`);
  assert.ok(smoothPixels < autoPixels, 'smooth 模式总渲染像素应严格低于 auto 模式');
});
