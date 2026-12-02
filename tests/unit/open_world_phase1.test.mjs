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
  const stats = {
    textWrites: 0,
    classWrites: 0,
    activeWrites: 0,
    visibleWrites: 0,
    stateWrites: 0,
    pressedWrites: 0
  };

  const recordAttrWrite = (prop) => {
    if (prop === 'active') stats.activeWrites++;
    else if (prop === 'visible') stats.visibleWrites++;
    else if (prop === 'state') stats.stateWrites++;
    else if (prop === 'pressed') stats.pressedWrites++;
  };

  const dataset = new Proxy({}, {
    get(_target, prop) {
      return _attrs[`data-${String(prop)}`];
    },
    set(_target, prop, value) {
      const key = String(prop);
      recordAttrWrite(key);
      _attrs[`data-${key}`] = String(value);
      return true;
    },
    deleteProperty(_target, prop) {
      const key = String(prop);
      if (Object.prototype.hasOwnProperty.call(_attrs, `data-${key}`)) {
        recordAttrWrite(key);
      }
      delete _attrs[`data-${key}`];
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
      if (name.startsWith('data-')) {
        recordAttrWrite(name.slice(5));
      }
      _attrs[name] = String(value);
    },
    removeAttribute(name) {
      if (name.startsWith('data-') && Object.prototype.hasOwnProperty.call(_attrs, name)) {
        recordAttrWrite(name.slice(5));
      }
      delete _attrs[name];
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
        return () => grad;
      }
      if (prop === 'measureText') return () => ({ width: 40 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      if (prop === 'shadowBlur' && Number(value) > 0) {
        metrics.nonZeroShadowBlur++;
      }
      if (metrics.captureStyles && (prop === 'strokeStyle' || prop === 'fillStyle')) {
        metrics.recordedStyles.push(String(value));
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

function loadOpenWorldSandbox() {
  const metrics = {
    linearGradients: 0,
    nonZeroShadowBlur: 0,
    resizeRectCalls: 0,
    captureStyles: false,
    recordedStyles: []
  };
  const { canvas, ctx } = createTrackingCanvas(metrics);

  const elementsById = {
    fishingCanvas: canvas,
    canvasWrapper: {
      getBoundingClientRect: () => {
        metrics.resizeRectCalls++;
        return { width: 960, height: 480 };
      }
    },
    boatBtnText: createMockElement('boatBtnText'),
    mobileBoatBtnText: createMockElement('mobileBoatBtnText'),
    btnToggleBoat: createMockElement('btnToggleBoat', { 'data-state': 'ready' }),
    mobileBtnToggleBoat: createMockElement('mobileBtnToggleBoat', { 'data-state': 'ready' }),
    btnScenePortal: createMockElement('btnScenePortal', { 'data-visible': 'false', 'data-state': 'ready' }),
    scenePortalBtnText: createMockElement('scenePortalBtnText'),
    mobileBtnScenePortal: createMockElement('mobileBtnScenePortal', { 'data-visible': 'false', 'data-state': 'ready' }),
    mobileScenePortalBtnText: createMockElement('mobileScenePortalBtnText'),
    btnMoveLeft: createMockElement('btnMoveLeft'),
    btnMoveRight: createMockElement('btnMoveRight'),
    mobileBtnMoveLeft: createMockElement('mobileBtnMoveLeft'),
    mobileBtnMoveRight: createMockElement('mobileBtnMoveRight'),
    biomeLabel: createMockElement('biomeLabel')
  };

  const jumpBtns = [0, 1, 2, 3].map(idx =>
    createMockElement(`jump_${idx}`, {
      'data-biome': String(idx),
      ...(idx === 1 ? { 'data-active': 'true' } : { 'data-active': 'false' })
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
    devicePixelRatio: 1,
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

  const WWF = sandbox.window.WWF;
  const events = {
    toasts: [],
    hudUpdates: 0,
    saveCalls: 0,
    shopOpens: 0,
    oddsUpdates: 0
  };

  WWF.showToast = (msg, kind) => events.toasts.push({ msg: String(msg), kind });
  WWF.updateHUD = () => {
    events.hudUpdates++;
    if (typeof WWF.syncSceneUI === 'function') WWF.syncSceneUI(true);
  };
  WWF.saveGame = () => { events.saveCalls++; };
  WWF.saveProgress = WWF.saveGame;
  WWF.openShopModal = () => { events.shopOpens++; };
  WWF.updateOddsPreview = () => { events.oddsUpdates++; };

  WWF.initScene();

  return { WWF, elementsById, jumpBtns, metrics, events, ctx, catalog: sandbox.WWF_SHARED.GameCatalog };
}

function getTrackedDomElements(elementsById, jumpBtns) {
  return [
    elementsById.boatBtnText,
    elementsById.mobileBoatBtnText,
    elementsById.btnToggleBoat,
    elementsById.mobileBtnToggleBoat,
    elementsById.btnScenePortal,
    elementsById.scenePortalBtnText,
    elementsById.mobileBtnScenePortal,
    elementsById.mobileScenePortalBtnText,
    elementsById.biomeLabel,
    ...jumpBtns
  ];
}

function resetDomWriteCounts(elementsById, jumpBtns) {
  for (const el of getTrackedDomElements(elementsById, jumpBtns)) {
    if (!el || !el.stats) continue;
    el.stats.textWrites = 0;
    el.stats.classWrites = 0;
    el.stats.activeWrites = 0;
    el.stats.visibleWrites = 0;
    el.stats.stateWrites = 0;
    el.stats.pressedWrites = 0;
  }
}

function assertZeroDomWrites(elementsById, jumpBtns, label) {
  for (const el of getTrackedDomElements(elementsById, jumpBtns)) {
    assert.equal(el.stats.textWrites, 0, `${label}: ${el.id} textContent 不应多余写入`);
    assert.equal(el.stats.classWrites, 0, `${label}: ${el.id} className 不应写入`);
    assert.equal(el.stats.activeWrites, 0, `${label}: ${el.id} data-active 不应多余写入`);
    assert.equal(el.stats.visibleWrites, 0, `${label}: ${el.id} data-visible 不应多余写入`);
    assert.equal(el.stats.stateWrites, 0, `${label}: ${el.id} data-state 不应多余写入`);
  }
}

function stepFrames(WWF, count, dt = 1 / 60, onFrame = null) {
  for (let i = 0; i < count; i++) {
    WWF.game.time += dt;
    WWF.updateSceneAndMovement(dt);
    if (onFrame) onFrame(i);
  }
}

function steerToX(WWF, targetX, tolerance = 12, maxFrames = 600) {
  const dt = 1 / 60;
  for (let i = 0; i < maxFrames; i++) {
    const curX = WWF.getPlayerX();
    if (Math.abs(curX - targetX) <= tolerance) {
      WWF.game.moveLeft = false;
      WWF.game.moveRight = false;
      WWF.game.lastMoveDir = 0;
      WWF.game.vx = 0;
      return true;
    }
    if (curX < targetX) {
      WWF.game.moveLeft = false;
      WWF.game.moveRight = true;
      WWF.game.lastMoveDir = 1;
    } else {
      WWF.game.moveRight = false;
      WWF.game.moveLeft = true;
      WWF.game.lastMoveDir = -1;
    }
    WWF.game.time += dt;
    WWF.updateSceneAndMovement(dt);
  }
  WWF.game.moveLeft = false;
  WWF.game.moveRight = false;
  WWF.game.lastMoveDir = 0;
  return Math.abs(WWF.getPlayerX() - targetX) <= tolerance;
}

test('1. 无船禁止绕过：拦截 1160 右移、码头登船、切区入口与快捷跳转', () => {
  const { WWF, elementsById, events } = loadOpenWorldSandbox();
  assert.deepEqual(Array.from(WWF.player.unlockedBoats), ['none']);
  assert.equal(WWF.player.inBoat, false);
  assert.equal(WWF.player.sceneId, 'main_lake');

  // 向 1160 右移被拦在岸边
  WWF.setPlayerX(1140);
  WWF.game.state = 'IDLE';
  WWF.game.moveRight = true;
  WWF.game.lastMoveDir = 1;
  stepFrames(WWF, 35);
  assert.ok(WWF.getPlayerX() <= 1160, '无船右移不应越过 1160');
  assert.equal(WWF.player.worldX, 1160);
  assert.equal(WWF.player.inBoat, false);
  assert.equal(WWF.game.vx, 0);
  WWF.game.moveRight = false;
  WWF.game.lastMoveDir = 0;

  // 码头与登船均不可用
  WWF.setPlayerX(760);
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, false);
  assert.ok(events.shopOpens >= 1, '无船尝试登船应引导打开商店');

  // 即使处于岛岸西码头区域，无船也不可登船
  WWF.setPlayerX(1425);
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, false);
  if (typeof WWF.getBoatActionInfo === 'function') {
    const info = WWF.getBoatActionInfo();
    assert.equal(info.enabled, false);
  }
  if (typeof WWF.syncSceneUI === 'function') WWF.syncSceneUI(true);
  assert.equal(elementsById.btnToggleBoat.dataset.state, 'disabled');
  assert.equal(elementsById.mobileBtnToggleBoat.dataset.state, 'disabled');

  // 水道入口处调用 tryUseActivePortal() 被拦截返回 false，UI 呈锁定态
  WWF.setPlayerX(165);
  WWF.updateSceneAndMovement(1 / 60);
  assert.equal(WWF.tryUseActivePortal(), false);
  assert.equal(WWF.player.sceneId, 'main_lake');
  if (typeof WWF.getPortalActionInfo === 'function') {
    const pInfo = WWF.getPortalActionInfo();
    assert.equal(pInfo.visible, true);
    assert.equal(pInfo.enabled, false);
    assert.equal(pInfo.reason, 'no_boat');
  }
  assert.equal(elementsById.btnScenePortal.dataset.visible, 'true');
  assert.equal(elementsById.btnScenePortal.dataset.state, 'locked');
  assert.equal(elementsById.mobileBtnScenePortal.dataset.visible, 'true');
  assert.equal(elementsById.mobileBtnScenePortal.dataset.state, 'locked');

  WWF.setPlayerX(1755);
  assert.equal(WWF.tryUseActivePortal(), false);
  assert.equal(WWF.player.sceneId, 'main_lake');

  // 快捷跳转至湖心岛(2)与沉船湾(3)均被拦截返回 false
  WWF.setPlayerX(760);
  assert.equal(WWF.jumpToBiome(2), false);
  assert.equal(WWF.getPlayerX(), 760);
  assert.equal(WWF.player.sceneId, 'main_lake');

  assert.equal(WWF.jumpToBiome(3), false);
  assert.equal(WWF.getPlayerX(), 760);
  assert.equal(WWF.player.sceneId, 'main_lake');
});

test('2. 解锁 rowboat 后正反向完整闭环航行与湖心岛双码头登岸步行', () => {
  const { WWF, elementsById, metrics, catalog } = loadOpenWorldSandbox();
  WWF.player.unlockedBoats = ['none', 'rowboat'];
  WWF.player.equippedBoat = 'rowboat';
  WWF.game.state = 'IDLE';
  WWF.setPlayerX(760);
  const pierRodBaseY = WWF.getRodTip().baseY;

  // --- 正向闭环 ---
  // 1) 主湖栈桥登船
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, true);
  assert.equal(WWF.player.sceneId, 'main_lake');

  // 2) 驶到西码头 (x=1360) 并登岸
  assert.ok(steerToX(WWF, 1360, 15, 500), '应能划船抵达湖心岛西码头航道区域');
  const westDock = WWF.getActiveDock(WWF.getPlayerX(), true, 'main_lake');
  assert.ok(westDock && westDock.id === 'islet_west_dock', '应命中湖心岛西码头');
  assert.equal(elementsById.btnToggleBoat.dataset.state, 'ready');
  assert.equal(elementsById.boatBtnText.textContent, '码头登岸');
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, false);
  assert.ok(WWF.player.worldX >= 1410 && WWF.player.worldX <= 1620, '登岸后应在岛岸 1410..1620 内');
  assert.equal(WWF.player.worldX, 1425);

  // 验证岛岸左边界不能走出踏入深水
  WWF.game.moveLeft = true;
  WWF.game.lastMoveDir = -1;
  stepFrames(WWF, 45);
  assert.ok(WWF.getPlayerX() >= 1410, '岛岸左行不应越过 1410 踏入深水');
  assert.equal(WWF.player.inBoat, false);
  WWF.game.moveLeft = false;

  // 验证湖心岛草坪高度高于主湖木栈桥 (Y 更小)
  assert.ok(steerToX(WWF, 1515, 8, 250));
  const isletRodBaseY = WWF.getRodTip().baseY;
  assert.ok(isletRodBaseY < pierRodBaseY - 10, '湖心岛草坪步行高度应高于木栈桥');

  // 3) 步行走至东码头 (x=1605)，并验证右边界不能走出岛岸踏入深水
  assert.ok(steerToX(WWF, 1605, 8, 300), '应能沿湖心岛步行至东码头');
  WWF.game.moveRight = true;
  WWF.game.lastMoveDir = 1;
  stepFrames(WWF, 45);
  assert.ok(WWF.getPlayerX() <= 1620, '岛岸右行不应越过 1620 踏入深水');
  assert.equal(WWF.player.inBoat, false, '岛岸边界禁止自动登船');
  WWF.game.moveRight = false;
  WWF.game.lastMoveDir = 0;

  // 4) 东码头登船
  assert.ok(steerToX(WWF, 1605, 8, 120));
  const eastLandDock = WWF.getActiveDock(WWF.getPlayerX(), false, 'main_lake');
  assert.ok(eastLandDock && eastLandDock.id === 'islet_east_dock', '应命中湖心岛东码头陆地侧');
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, true);
  assert.equal(WWF.getPlayerX(), 1665);

  // 5) 驶到东水道口 (x=1755) 触发切入 reed_channel (targetX = 1120)
  assert.ok(steerToX(WWF, 1755, 10, 200));
  assert.equal(elementsById.btnScenePortal.dataset.visible, 'true');
  assert.equal(elementsById.btnScenePortal.dataset.state, 'ready');
  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'reed_channel');
  assert.equal(WWF.getPlayerX(), 1120);
  assert.equal(WWF.player.inBoat, true);
  assert.equal(elementsById.btnScenePortal.dataset.visible, 'false');

  // 6) 驶至「幽芦秘潭」东侧 (x=860) 向西抛入秘潭 (560..800) 抽鱼与渲染小地图，随后驶至西出口 (x=110) 切回 main_lake (targetX = 270)
  assert.ok(steerToX(WWF, 860, 12, 450), '应能驶抵幽芦秘潭东侧准备抛竿');
  stepFrames(WWF, 15, 1 / 60);
  const channelScene = WWF.getCurrentScene();
  assert.equal(channelScene.id, 'reed_channel');
  WWF.startCharging();
  WWF.game.chargePower = 0.57;
  WWF.releaseCast();
  assert.ok(WWF.game.targetBobberX >= 560 && WWF.game.targetBobberX <= 800, `水道抛竿落点应命中幽芦秘潭 (560..800)，实际 ${WWF.game.targetBobberX}`);
  assert.equal(WWF.game.depthZone, 2, '幽芦秘潭深水蓄力应叠加 depthBonus 达到深水区');
  WWF.FISH_SPECIES = WWF.FISH_SPECIES || catalog.FISH_SPECIES;
  WWF.BAITS = WWF.BAITS || catalog.BAITS;
  WWF.BOATS = WWF.BOATS || catalog.BOATS;
  WWF.RARITIES = WWF.RARITIES || catalog.RARITIES;
  const rolledInChannel = WWF.rollFish('dough', WWF.game.depthZone, () => 0.5);
  assert.ok(rolledInChannel && rolledInChannel.fish && rolledInChannel.biomeIndex === 2, '幽芦秘潭抽鱼应归属湖心岛生态池');
  WWF.cancelFishing();

  assert.ok(steerToX(WWF, 680, 15, 300), '应能驶入幽芦秘潭中心');
  assert.ok(
    channelScene.fishingSpots.some(s => s.id === 'reed_channel_hidden_pool' && s.name === '幽芦秘潭' && WWF.getPlayerX() >= s.minX && WWF.getPlayerX() <= s.maxX),
    '应经过幽芦秘潭钓位区间 (560..800)'
  );
  assert.equal(WWF.getCurrentBiome().id, 'islet');
  WWF.renderScene();
  assert.equal(metrics.nonZeroShadowBlur, 0);

  assert.ok(steerToX(WWF, 110, 12, 450), '应能驶抵水道西出口');
  assert.ok(WWF.getPlayerX() < 420 && WWF.getCurrentBiome().id === 'reed', '水道西段应映射为 reed 生态');
  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'main_lake');
  assert.equal(WWF.getPlayerX(), 270);
  assert.equal(WWF.player.inBoat, true);
  assert.equal(WWF.getActivePortal(270, 'main_lake'), null, '落点 270 应位于浅滩水道入口触发区之外');
  assert.equal(elementsById.btnScenePortal.dataset.visible, 'false');

  // 7) 返回栈桥靠岸下船
  assert.ok(steerToX(WWF, 760, 15, 500));
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, false);
  assert.ok(WWF.player.worldX >= 600 && WWF.player.worldX <= 1180);

  // --- 反向闭环 ---
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, true);
  assert.ok(steerToX(WWF, 165, 12, 500), '应能驶回浅滩水道口');
  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'reed_channel');
  assert.equal(WWF.getPlayerX(), 220);
  assert.equal(WWF.getActivePortal(220, 'reed_channel'), null, '落点 220 应位于西出口触发区之外');

  assert.ok(steerToX(WWF, 1235, 12, 700), '应能驶穿芦苇水道抵达东出口');
  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'main_lake');
  assert.equal(WWF.getPlayerX(), 1665);
  assert.equal(WWF.player.inBoat, true);
  assert.equal(WWF.getActivePortal(1665, 'main_lake'), null, '落点 1665 应位于东水道入口触发区之外');

  // 在东码头靠岸并步行至西码头
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, false);
  assert.equal(WWF.getPlayerX(), 1605);
  assert.ok(steerToX(WWF, 1425, 10, 300), '应能从东码头步行回西码头');
  assert.ok(WWF.getPlayerX() >= 1410 && WWF.getPlayerX() <= 1620);
});

test('3. 船岸与状态机安全拦截：深水/岛中/水道禁下船、切区清理、防乒乓与非 IDLE 拦截', () => {
  const { WWF, elementsById, metrics } = loadOpenWorldSandbox();
  WWF.player.unlockedBoats = ['none', 'rowboat'];
  WWF.player.equippedBoat = 'rowboat';
  WWF.game.state = 'IDLE';

  // 开阔深水水面 (x=1950) 禁止下船
  WWF.player.sceneId = 'main_lake';
  WWF.player.inBoat = true;
  WWF.setPlayerX(1950);
  WWF.updateSceneAndMovement(1 / 60);
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, true);
  assert.equal(WWF.getPlayerX(), 1950);
  assert.equal(elementsById.btnToggleBoat.dataset.state, 'disabled');
  assert.equal(elementsById.boatBtnText.textContent, '需靠近码头');

  // 岛岸中间非码头区域 (x=1515) 禁止登船
  WWF.player.inBoat = false;
  WWF.setPlayerX(1515);
  WWF.updateSceneAndMovement(1 / 60);
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, false);
  assert.equal(WWF.getPlayerX(), 1515);
  assert.equal(elementsById.btnToggleBoat.dataset.state, 'disabled');
  assert.equal(elementsById.boatBtnText.textContent, '前往码头');

  // 已解锁船但未登船站在浅滩入口 (x=165) 时，切区按钮锁定且 tryUseActivePortal() 被拦
  WWF.setPlayerX(165);
  WWF.updateSceneAndMovement(1 / 60);
  assert.equal(WWF.tryUseActivePortal(), false);
  assert.equal(elementsById.btnScenePortal.dataset.visible, 'true');
  assert.equal(elementsById.btnScenePortal.dataset.state, 'locked');
  assert.equal(WWF.getPortalActionInfo().reason, 'need_board');

  // 水道内禁止下船
  WWF.player.sceneId = 'reed_channel';
  WWF.player.inBoat = true;
  WWF.setPlayerX(680);
  WWF.updateSceneAndMovement(1 / 60);
  WWF.toggleBoat();
  assert.equal(WWF.player.inBoat, true);
  assert.equal(WWF.getPlayerX(), 680);
  assert.equal(elementsById.btnToggleBoat.dataset.state, 'disabled');
  assert.equal(elementsById.boatBtnText.textContent, '水道禁下');

  // 切区时自动清空持续按压、旧场景粒子、重设 cameraX，且 portalCooldown > 0 期间防乒乓
  WWF.player.sceneId = 'main_lake';
  WWF.player.inBoat = true;
  WWF.setPlayerX(165);
  WWF.game.moveLeft = true;
  WWF.game.moveRight = true;
  WWF.game.lastMoveDir = 1;
  WWF.game.vx = 180;
  WWF.game.portalCooldown = 0;
  elementsById.btnMoveLeft.dataset.pressed = 'true';
  elementsById.btnMoveRight.dataset.pressed = 'true';
  elementsById.mobileBtnMoveLeft.dataset.pressed = 'true';
  elementsById.mobileBtnMoveRight.dataset.pressed = 'true';
  // 在目标坐标 220 埋入旧场景特殊颜色涟漪，切区后不应再被渲染
  WWF.addRipple(220, 260, 45, '255, 0, 123');

  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'reed_channel');
  assert.equal(WWF.getPlayerX(), 220);
  assert.equal(WWF.game.moveLeft, false);
  assert.equal(WWF.game.moveRight, false);
  assert.equal(WWF.game.lastMoveDir, 0);
  assert.equal(WWF.game.vx, 0);
  assert.equal(elementsById.btnMoveLeft.dataset.pressed, undefined);
  assert.equal(elementsById.btnMoveRight.dataset.pressed, undefined);
  assert.equal(elementsById.mobileBtnMoveLeft.dataset.pressed, undefined);
  assert.equal(elementsById.mobileBtnMoveRight.dataset.pressed, undefined);

  const channelMaxCam = Math.max(0, 1360 - WWF.cw);
  assert.ok(WWF.game.cameraX >= 0 && WWF.game.cameraX <= channelMaxCam, '切区后 cameraX 应重设到新场景合法范围');

  metrics.captureStyles = true;
  metrics.recordedStyles.length = 0;
  WWF.renderScene();
  metrics.captureStyles = false;
  assert.equal(
    metrics.recordedStyles.some(s => s.includes('255, 0, 123')),
    false,
    '切区应清空旧场景粒子'
  );

  // portalCooldown > 0 期间即使处于出口区连点也不会反复乒乓跳
  assert.ok(WWF.game.portalCooldown > 0, '切区后应设置 portalCooldown');
  WWF.setPlayerX(110);
  assert.equal(WWF.tryUseActivePortal(), false);
  assert.equal(WWF.player.sceneId, 'reed_channel');

  // 等待冷却结束后恢复可触发
  stepFrames(WWF, 35, 1 / 60);
  assert.equal(WWF.game.portalCooldown, 0);
  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'main_lake');

  // 非 IDLE 状态 (CHARGING / WAITING / REELING) 全部拦截
  for (const state of ['CHARGING', 'WAITING', 'REELING']) {
    WWF.game.portalCooldown = 0;
    WWF.player.sceneId = 'main_lake';
    WWF.player.inBoat = true;
    WWF.setPlayerX(165);
    WWF.game.state = state;

    WWF.toggleBoat();
    assert.equal(WWF.player.inBoat, true, `${state} 状态下不应允许 toggleBoat`);

    assert.equal(WWF.tryUseActivePortal(), false, `${state} 状态下不应允许 tryUseActivePortal`);
    assert.equal(WWF.player.sceneId, 'main_lake');

    assert.equal(WWF.jumpToBiome(1), false, `${state} 状态下不应允许 jumpToBiome`);
    assert.equal(WWF.getPlayerX(), 165);
  }
});

test('4. 切区主湖安全回退坐标 worldX 保持与水道内 jumpToBiome(1) 返回主湖同步 UI', () => {
  const { WWF, elementsById, jumpBtns, events } = loadOpenWorldSandbox();
  WWF.player.unlockedBoats = ['none', 'rowboat'];
  WWF.player.equippedBoat = 'rowboat';
  WWF.game.state = 'IDLE';

  // 从主湖东水道口切入 reed_channel
  WWF.player.sceneId = 'main_lake';
  WWF.player.inBoat = true;
  WWF.setPlayerX(1755);
  assert.equal(WWF.tryUseActivePortal(), true);
  assert.equal(WWF.player.sceneId, 'reed_channel');
  assert.equal(WWF.player.sceneX, 1120);
  assert.equal(WWF.getPlayerX(), 1120);
  assert.equal(WWF.player.worldX, WWF.MAIN_LAKE_SAFE_X || 760, '进入水道后 worldX 应保持为主湖安全坐标');
  assert.notEqual(WWF.player.worldX, WWF.player.sceneX);

  // 水道内移动后 sceneX 变化，worldX 仍不被水道坐标污染
  assert.ok(steerToX(WWF, 680, 15, 350));
  assert.notEqual(WWF.player.sceneX, WWF.player.worldX);
  assert.equal(WWF.player.worldX, WWF.MAIN_LAKE_SAFE_X || 760);

  // 水道内 UI 标签与主湖跳转按钮高亮同步
  assert.ok(elementsById.biomeLabel.textContent.includes('芦苇水道'), '水道内应更新 biomeLabel');
  for (const btn of jumpBtns) {
    assert.equal(btn.dataset.active, 'false', '水道内主湖四大生态快捷按钮均不应高亮');
  }

  // 在水道内调用 jumpToBiome(1) 返回主湖栈桥并同步小地图/UI
  const prevHudUpdates = events.hudUpdates;
  assert.equal(WWF.jumpToBiome(1), true);
  assert.equal(WWF.player.sceneId, 'main_lake');
  assert.equal(WWF.player.inBoat, false);
  const returnedX = WWF.getPlayerX();
  assert.ok(returnedX === 760 || returnedX === 780, `jumpToBiome(1) 应回到主湖栈桥 (实际: ${returnedX})`);
  assert.equal(WWF.getCurrentBiome().id, 'pier');
  assert.equal(WWF.player.worldX, returnedX);
  assert.equal(elementsById.btnScenePortal.dataset.visible, 'false');
  assert.ok(elementsById.biomeLabel.textContent.includes('微风木栈桥'));
  assert.equal(jumpBtns[1].dataset.active, 'true');
  assert.ok(events.hudUpdates > prevHudUpdates);
  assert.doesNotThrow(() => WWF.renderScene());
});

test('5. 性能守卫回归：reed_channel 与湖心岛 60 帧移动/渲染零多余 DOM 写入且零 shadowBlur', () => {
  const { WWF, elementsById, jumpBtns, metrics } = loadOpenWorldSandbox();
  WWF.player.unlockedBoats = ['none', 'rowboat'];
  WWF.player.equippedBoat = 'rowboat';
  WWF.game.state = 'IDLE';

  // (a) reed_channel 航行 60 帧 (稳态在 500..1120 区间内不跨生态与出口阈值)
  WWF.player.sceneId = 'reed_channel';
  WWF.player.inBoat = true;
  WWF.setPlayerX(960);
  WWF.game.portalCooldown = 0;
  WWF.game.cameraX = 120;
  WWF.updateSceneAndMovement(1 / 60);
  WWF.renderScene();
  resetDomWriteCounts(elementsById, jumpBtns);
  metrics.nonZeroShadowBlur = 0;

  WWF.game.moveLeft = true;
  WWF.game.lastMoveDir = -1;
  stepFrames(WWF, 60, 1 / 60, () => {
    WWF.renderScene();
    if (WWF.getPlayerX() < 560) WWF.setPlayerX(960);
  });
  WWF.game.moveLeft = false;
  WWF.game.lastMoveDir = 0;

  assertZeroDomWrites(elementsById, jumpBtns, 'reed_channel 航行 60 帧');
  assert.equal(metrics.nonZeroShadowBlur, 0, 'reed_channel renderScene() 不得触发 ctx.shadowBlur > 0');

  // (a2) reed_channel 跨生态边界 (x=420) 仅写入一次 biomeLabel 且绝不写入 className
  WWF.setPlayerX(424);
  WWF.updateSceneAndMovement(1 / 60);
  resetDomWriteCounts(elementsById, jumpBtns);
  WWF.game.moveLeft = true;
  WWF.game.lastMoveDir = -1;
  stepFrames(WWF, 30, 1 / 60);
  WWF.game.moveLeft = false;
  WWF.game.lastMoveDir = 0;
  assert.ok(WWF.getPlayerX() < 420);
  assert.equal(elementsById.biomeLabel.stats.textWrites, 1);
  assert.ok(elementsById.biomeLabel.textContent.includes('芦苇水道 · 芦苇浅滩'));
  assert.equal(elementsById.biomeLabel.stats.classWrites, 0);
  for (const btn of jumpBtns) {
    assert.equal(btn.stats.classWrites, 0);
  }

  // (b) 湖心岛步行 60 帧 (稳态在 1470..1560 区间内)
  WWF.player.sceneId = 'main_lake';
  WWF.player.inBoat = false;
  WWF.setPlayerX(1480);
  WWF.game.cameraX = 1000;
  WWF.updateSceneAndMovement(1 / 60);
  WWF.renderScene();
  resetDomWriteCounts(elementsById, jumpBtns);

  WWF.game.moveRight = true;
  WWF.game.lastMoveDir = 1;
  stepFrames(WWF, 60, 1 / 60, () => {
    WWF.renderScene();
    if (WWF.getPlayerX() > 1555) WWF.setPlayerX(1480);
  });
  WWF.game.moveRight = false;
  WWF.game.lastMoveDir = 0;

  assertZeroDomWrites(elementsById, jumpBtns, '湖心岛步行 60 帧');
  assert.equal(metrics.nonZeroShadowBlur, 0, '湖心岛 renderScene() 不得触发 ctx.shadowBlur > 0');
});
