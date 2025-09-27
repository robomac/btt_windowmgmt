(async () => {
  /* ==================== CONFIG ==================== */
  const DEFAULT_DIR = 'right';
  const RESPECT_SHORTCUT_ARROW = true;
  const STEP_DELAY_MS = 80;
  const STABILIZE_SAMPLES = 4;
  const STABILIZE_GAP_MS = 40;
  const VERTICAL_MIDDLE_RATIO = 0.75;

  // Named Trigger helpers (optional)
  const FORCE_DIR_VAR = 'winCycle_force_dir'; // 'left'|'right' (horizontal)
  const FORCE_V_DIR_VAR = 'winCycle_force_v'; // 'up'  |'down'  (vertical)

  /* ============== helpers ============== */
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const getN  = (name) => get_number_variable({ variable_name: name });
  const getS  = (name) => get_string_variable({ variable_name: name });
  const setN  = (name, to) => set_number_variable({ variable_name: name, to });
  const setS  = (name, to) => set_string_variable({ variable_name: name, to });
  const setPS = (name, to) => set_persistent_string_variable({ variable_name: name, to });
  const trigger = (obj) => trigger_action({ json: JSON.stringify(obj) });

  const snapLeftHalf  = () => trigger({ BTTPredefinedActionType: 19 });
  const snapRightHalf = () => trigger({ BTTPredefinedActionType: 20 });
  const maximize      = () => trigger({ BTTPredefinedActionType: 21 });
  const moveToRect    = (x, y, w, h) =>
    trigger({ BTTPredefinedActionType: 446, BTTGenericActionConfig: `${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}` });

  const eq = (a,b,eps=0.5)=>Math.abs(a-b)<=eps;

  async function readGeomOnce() {
    const wx = await getN('focused_window_x');
    const wy = await getN('focused_window_y');
    const ww = await getN('focused_window_width');
    const wh = await getN('focused_window_height');
    const sx = await getN('focused_screen_x');
    const sy = await getN('focused_screen_y');
    const sw = await getN('focused_screen_width');
    const sh = await getN('focused_screen_height');
    return { wx, wy, ww, wh, sx, sy, sw, sh };
  }

  async function readGeomStable(samples=STABILIZE_SAMPLES, gap=STABILIZE_GAP_MS) {
    let prev = null;
    for (let i=0;i<samples;i++){
      const g = await readGeomOnce();
      if (prev && eq(g.wx,prev.wx) && eq(g.wy,prev.wy) && eq(g.ww,prev.ww) && eq(g.wh,prev.wh)
          && eq(g.sx,prev.sx) && eq(g.sy,prev.sy) && eq(g.sw,prev.sw) && eq(g.sh,prev.sh)) {
        return g;
      }
      prev = g;
      await sleep(gap);
    }
    return prev;
  }

  async function getScreensSorted() {
    const raw  = await getS('active_screen_resolutions'); // x,y,w,h per display
    const nums = (raw && raw.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const out  = [];
    for (let i = 0; i + 3 < nums.length; i += 4) {
      out.push({ x: nums[i], y: nums[i+1], w: nums[i+2], h: nums[i+3] });
    }
    if (!out.length) {
      const { sx, sy, sw, sh } = await readGeomOnce();
      out.push({ x: sx, y: sy, w: sw, h: sh });
    }
    out.sort((a,b)=> (a.x - b.x) || (a.y - b.y));
    return out;
  }

  function screenIndexForPoint(screens, x, y){
    let idx = screens.findIndex(s => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h);
    if (idx >= 0) return idx;
    let best = 0, bestDist = Infinity;
    for (let i=0;i<screens.length;i++){
      const s = screens[i];
      const dx = (x < s.x) ? s.x - x : (x > s.x+s.w) ? x - (s.x+s.w) : 0;
      const dy = (y < s.y) ? s.y - y : (y > s.y+s.h) ? y - (s.y+s.h) : 0;
      const d = Math.hypot(dx,dy);
      if (d < bestDist){ bestDist = d; best = i; }
    }
    return best;
  }

  function clampW(w, s){ return Math.min(w, s.w); }
  function clampH(h, s){ return Math.min(h, s.h); }
  function clampXWithinScreen(x, w, s){ return Math.max(s.x, Math.min(x, s.x + s.w - w)); }
  function clampYWithinScreen(y, h, s){ return Math.max(s.y, Math.min(y, s.y + s.h - h)); }

  async function movePreservingRelative(target, rx, ry, desiredW, desiredH) {
    const w = clampW(desiredW, target);
    const h = clampH(desiredH, target);
    const cx = target.x + rx * target.w;
    const cy = target.y + ry * target.h;
    const nx = Math.max(target.x, Math.min(cx - w/2, target.x + target.w - w));
    const ny = Math.max(target.y, Math.min(cy - h/2, target.y + target.h - h));
    await moveToRect(nx, ny, w, h);
  }

  async function decideAxisAndDir(defaultHDir) {
    const forcedV = (await getS(FORCE_V_DIR_VAR)) || '';
    const forcedH = (await getS(FORCE_DIR_VAR)) || '';
    if (forcedV) { await setS(FORCE_V_DIR_VAR,''); return { axis:'vertical',   dir: forcedV.trim().toLowerCase()==='down'?'down':'up' }; }
    if (forcedH) { await setS(FORCE_DIR_VAR,'');   return { axis:'horizontal', dir: forcedH.trim().toLowerCase()==='left'?'left':'right' }; }

    if (RESPECT_SHORTCUT_ARROW) {
      const s = (await getS('BTTLastTriggeredKeyboardShortcut')) || '';
      const low = s.toLowerCase();
      if (s.includes('↑') || low.includes('up'))    return { axis:'vertical',   dir:'up' };
      if (s.includes('↓') || low.includes('down'))  return { axis:'vertical',   dir:'down' };
      if (s.includes('→') || low.includes('right')) return { axis:'horizontal', dir:'right' };
      if (s.includes('←') || low.includes('left'))  return { axis:'horizontal', dir:'left' };
    }
    return { axis:'horizontal', dir: defaultHDir };
  }

  /* ====== bail if system fullscreen ====== */
  if ((await getN('fullscreen_active')) === 1) {
    await setS('winCycleHUD','ignored (system fullscreen)');
    return 'ignored (system fullscreen)';
  }

  /* ====== per-window state ====== */
  const winId    = await getN('BTTActiveWindowNumber');
  const rawState = await getS('winCycle_state');
  const state    = rawState ? JSON.parse(rawState) : {};
  // h_index/v_index: -1 means "not started yet"
  let entry = state[winId] || {
    h_index:-1, v_index:-1,
    h_orient:null, v_orient:null,
    origX:null, origY:null, origW:null, origH:null,
    origRLX:null, origRLY:null
  };

  const lastWinId = await getN('winCycle_lastWindowId');
  if (lastWinId !== winId || entry.origW==null || entry.origH==null || entry.origX==null || entry.origY==null) {
    const g0 = await readGeomStable();
    const screens0 = await getScreensSorted();
    const idx0 = screenIndexForPoint(screens0, g0.wx + g0.ww/2, g0.wy + g0.wh/2);
    const s0 = screens0[idx0];

    entry.h_index = -1;
    entry.v_index = -1;
    entry.h_orient = null;
    entry.v_orient = null;

    entry.origX = g0.wx;
    entry.origY = g0.wy;
    entry.origW = g0.ww;
    entry.origH = g0.wh;

    // relative top-left within its original screen
    entry.origRLX = (g0.wx - s0.x) / s0.w;
    entry.origRLY = (g0.wy - s0.y) / s0.h;
  }
  await setN('winCycle_lastWindowId', winId);

  /* ====== fresh, stabilized geometry ====== */
  const g = await readGeomStable();
  const cx = g.wx + g.ww/2, cy = g.wy + g.wh/2;
  const rx = (cx - g.sx) / g.sw, ry = (cy - g.sy) / g.sh;

  const screens = await getScreensSorted();
  const curIdx  = screenIndexForPoint(screens, cx, cy);

  const ax = await decideAxisAndDir(entry.h_orient ?? DEFAULT_DIR);

  /* ================= VERTICAL (Up/Down) ================= */
  if (ax.axis === 'vertical') {
    if (!entry.v_orient) entry.v_orient = ax.dir;
    const reverse = (ax.dir !== entry.v_orient);

    let idx = entry.v_index;
    if (idx === -1)      idx = 0;
    else if (reverse)    idx = (idx + 3 - 1) % 3; // back
    else                 idx = (idx + 1) % 3;     // forward

    const scr = screens[curIdx];

    if (idx === 0) {
      // Full height (keep width & x)
      const w = clampW(g.ww, scr);
      const h = scr.h;
      const x = clampXWithinScreen(g.wx, w, scr);
      const y = scr.y;
      await moveToRect(x, y, w, h);
    } else if (idx === 1) {
      // Middle band
      const w = clampW(g.ww, scr);
      const h = Math.min(Math.round(scr.h * VERTICAL_MIDDLE_RATIO), scr.h);
      const x = clampXWithinScreen(g.wx, w, scr);
      const y = scr.y + Math.round((scr.h - h) / 2);
      await moveToRect(x, y, w, h);
    } else {
      // ORIGINAL HEIGHT + ORIGINAL LOCATION (restore Y and X), clamp to screen
      const w = clampW(g.ww, scr);                                    // keep current width
      const h = Math.min(entry.origH ?? g.wh, scr.h);
      const x0 = entry.origX ?? g.wx;
      const y0 = entry.origY ?? g.wy;
      const x = clampXWithinScreen(x0, w, scr);
      const y = clampYWithinScreen(y0, h, scr);
      await moveToRect(x, y, w, h);
    }

    await sleep(STEP_DELAY_MS);

    entry.v_index = idx;
    state[winId] = entry;
    await setPS('winCycle_state', JSON.stringify(state));

    const hud = `winCycle V${ax.dir === 'down' ? '↓' : '↑'} ${reverse ? '(rev) ' : ''}vstage ${idx}`;
    await setS('winCycleHUD', hud);
    return hud;
  }

  /* ================= HORIZONTAL (Left/Right) ================= */
  if (!entry.h_orient) entry.h_orient = ax.dir;
  const reverse = (ax.dir !== entry.h_orient);

  function nextHIndex(cur) {
    if (cur === -1) return 0;
    if (!reverse) {                 // forward
      if (cur === 4) return 1;      // skip 0 after 4
      return Math.min(cur + 1, 4);
    } else {                        // reverse
      if (cur === 1) return 0;
      if (cur === 0) return 4;
      return Math.max(cur - 1, 0);
    }
  }

  const hIdx = nextHIndex(entry.h_index);
  const firstHalf  = (entry.h_orient === 'right') ? 'left'  : 'right';
  const secondHalf = (entry.h_orient === 'right') ? 'right' : 'left';
  const nextScr    = screens[(curIdx + (entry.h_orient === 'right' ? 1 : -1) + screens.length) % screens.length];

  if (hIdx === 0) {
    // Adjacent monitor, keep size, preserve relative center
    await movePreservingRelative(nextScr, rx, ry, g.ww, g.wh);
  } else if (hIdx === 1) {
    if (firstHalf === 'left') await snapLeftHalf(); else await snapRightHalf();
  } else if (hIdx === 2) {
    await maximize();
  } else if (hIdx === 3) {
    if (secondHalf === 'right') await snapRightHalf(); else await snapLeftHalf();
  } else {
    // ORIGINAL SIZE + ORIGINAL LOCATION (relative to target screen)
    const wantW = entry.origW ?? g.ww;
    const wantH = entry.origH ?? g.wh;
    const w = clampW(wantW, nextScr);
    const h = clampH(wantH, nextScr);

    // place using original RELATIVE top-left within the screen, then clamp
    const relX = (entry.origRLX != null) ? entry.origRLX : 0.5; // center fallback
    const relY = (entry.origRLY != null) ? entry.origRLY : 0.5;
    let x = nextScr.x + relX * nextScr.w;
    let y = nextScr.y + relY * nextScr.h;
    x = clampXWithinScreen(x, w, nextScr);
    y = clampYWithinScreen(y, h, nextScr);

    await moveToRect(x, y, w, h);
  }

  await sleep(STEP_DELAY_MS);

  entry.h_index = hIdx;
  state[winId] = entry;
  await setPS('winCycle_state', JSON.stringify(state));

  const hud = `winCycle H${ax.dir === 'left' ? '←' : '→'} ${reverse ? '(rev) ' : ''}stage ${hIdx}`;
  await setS('winCycleHUD', hud);
  return hud;
})();