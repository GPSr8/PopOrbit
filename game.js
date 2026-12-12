/* ==========================================================================
   Pop Orbit — Core Game Engine & Renderer (game.js)
   Classes: SoundEngine, Bubble, Grid, Cannon, Game
   ========================================================================== */

(function () {
  'use strict';

  // Logical canvas dimensions (aspect ratio 480:680)
  const BOARD_W = 480;
  const BOARD_H = 680;
  const BUBBLE_R = 24;
  const DANGER_Y = 556;
  const CANNON_X = BOARD_W / 2;
  const CANNON_Y = BOARD_H - 48;
  const MIN_ANGLE = (-78 * Math.PI) / 180;
  const MAX_ANGLE = (78 * Math.PI) / 180;
  const HINTS_PER_LEVEL = 3;
  const STORAGE_KEY = 'popOrbitHighScore';

  // 6 Glass-Candy Bubble Colors + Colorblind-Friendly Shapes
  const BUBBLE_PALETTE = [
    { name: 'Coral',  main: '#FF5C7A', light: '#FFB3C1', dark: '#B81D3D', shape: 'diamond' },
    { name: 'Yellow', main: '#FFD23F', light: '#FFF0A8', dark: '#C49000', shape: 'star' },
    { name: 'Mint',   main: '#3DDC97', light: '#A8F5D4', dark: '#158A58', shape: 'triangle' },
    { name: 'Sky',    main: '#4CC9F0', light: '#B4ECFC', dark: '#1180A6', shape: 'ring' },
    { name: 'Violet', main: '#A66BFF', light: '#D8BFFF', dark: '#5F25B8', shape: 'plus' },
    { name: 'Orange', main: '#FF9F43', light: '#FFD4A8', dark: '#BA5B06', shape: 'hex' }
  ];

  const COLOR_NAMES = BUBBLE_PALETTE.map((c) => c.name);

  // Respect user's reduced-motion preference
  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ========================================================================
     SoundEngine — Pure Web Audio API Synthesizer (No External Audio Files)
     ======================================================================== */
  class SoundEngine {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    playTone(freqStart, freqEnd, duration, type = 'sine', gainVal = 0.14, delay = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playShoot() {
      this.playTone(280, 560, 0.11, 'triangle', 0.13);
    }

    playBounce() {
      this.playTone(420, 300, 0.06, 'sine', 0.08);
    }

    playPop(combo = 1) {
      const pitchBoost = Math.min(1.6, 1 + (combo - 1) * 0.12);
      this.playTone(440 * pitchBoost, 860 * pitchBoost, 0.13, 'sine', 0.16);
      this.playTone(660 * pitchBoost, 1120 * pitchBoost, 0.09, 'triangle', 0.08, 0.03);
    }

    playDrop(count = 1) {
      const steps = Math.min(4, count);
      for (let i = 0; i < steps; i++) {
        this.playTone(580 - i * 70, 220, 0.14, 'sine', 0.1, i * 0.045);
      }
    }

    playHint() {
      this.playTone(523.25, 659.25, 0.12, 'sine', 0.11);
      this.playTone(783.99, 1046.5, 0.18, 'sine', 0.1, 0.09);
    }

    playWin() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        this.playTone(n, n * 1.03, 0.22, 'triangle', 0.14, idx * 0.09);
      });
    }

    playGameOver() {
      const notes = [392, 349.23, 311.13, 261.63];
      notes.forEach((n, idx) => {
        this.playTone(n, n * 0.92, 0.24, 'sawtooth', 0.08, idx * 0.12);
      });
    }
  }

  /* ========================================================================
     Bubble — Data & Glass-Candy Canvas Renderer with Colorblind Shapes
     ======================================================================== */
  class Bubble {
    constructor(colorIndex) {
      this.colorIndex = colorIndex;
      this.spawnScale = 0.2;
    }

    static drawCandyBubble(ctx, x, y, r, colorIndex, scale = 1, alpha = 1) {
      const palette = BUBBLE_PALETTE[colorIndex % BUBBLE_PALETTE.length];
      const radius = r * scale;
      if (radius <= 0.5) return;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Soft drop shadow
      ctx.shadowColor = 'rgba(8, 4, 24, 0.36)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 4;

      // Radial glass-candy gradient
      const grad = ctx.createRadialGradient(
        x - radius * 0.32,
        y - radius * 0.32,
        radius * 0.12,
        x,
        y,
        radius
      );
      grad.addColorStop(0, palette.light);
      grad.addColorStop(0.55, palette.main);
      grad.addColorStop(1, palette.dark);

      ctx.beginPath();
      ctx.arc(x, y, radius - 0.8, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // Clear shadow before inner details
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      // Crisp inner rim
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.stroke();

      // Colorblind-friendly shape emblem in center
      Bubble.drawSymbol(ctx, x, y + 1, radius * 0.36, palette.shape);

      // Glossy specular highlight (top-left)
      ctx.save();
      ctx.translate(x - radius * 0.34, y - radius * 0.36);
      ctx.rotate(-0.55);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 0.28, radius * 0.14, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fill();
      ctx.restore();

      // Tiny secondary rim gleam (bottom-right)
      ctx.beginPath();
      ctx.arc(x + radius * 0.38, y + radius * 0.38, radius * 0.09, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fill();

      ctx.restore();
    }

    static drawSymbol(ctx, x, y, s, shape) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      ctx.beginPath();
      if (shape === 'diamond') {
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s * 0.85, y);
        ctx.lineTo(x, y + s);
        ctx.lineTo(x - s * 0.85, y);
        ctx.closePath();
        ctx.fill();
      } else if (shape === 'star') {
        for (let i = 0; i < 8; i++) {
          const rad = i % 2 === 0 ? s * 1.05 : s * 0.42;
          const a = (i * Math.PI) / 4 - Math.PI / 2;
          const px = x + Math.cos(a) * rad;
          const py = y + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      } else if (shape === 'triangle') {
        ctx.moveTo(x, y - s * 0.9);
        ctx.lineTo(x + s * 0.9, y + s * 0.72);
        ctx.lineTo(x - s * 0.9, y + s * 0.72);
        ctx.closePath();
        ctx.fill();
      } else if (shape === 'ring') {
        ctx.arc(x, y, s * 0.72, 0, Math.PI * 2);
        ctx.stroke();
      } else if (shape === 'plus') {
        const arm = s * 0.85;
        ctx.moveTo(x - arm, y);
        ctx.lineTo(x + arm, y);
        ctx.moveTo(x, y - arm);
        ctx.lineTo(x, y + arm);
        ctx.lineWidth = 2.6;
        ctx.stroke();
      } else {
        // Hexagon
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          const px = x + Math.cos(a) * s * 0.85;
          const py = y + Math.sin(a) * s * 0.85;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /* ========================================================================
     Grid — Hexagonal Staggered Grid with Ceiling Parity Management
     ======================================================================== */
  class Grid {
    constructor(width, radius) {
      this.width = width;
      this.radius = radius;
      this.diameter = radius * 2;
      this.rowHeight = radius * Math.sqrt(3);
      this.topOffset = 10;
      this.maxColsEven = Math.floor(width / this.diameter); // 10
      this.maxColsOdd = this.maxColsEven - 1;               // 9
      this.rows = 15;
      this.parity = 0; // Flips 0 <-> 1 whenever a new row is pushed at top
      this.cells = [];
      this.initEmpty();
    }

    initEmpty() {
      this.parity = 0;
      this.cells = [];
      for (let r = 0; r < this.rows; r++) {
        this.cells.push(new Array(this.getColsInRow(r)).fill(null));
      }
    }

    isRowShifted(row) {
      return ((row + this.parity) % 2) === 1;
    }

    getColsInRow(row) {
      return this.isRowShifted(row) ? this.maxColsOdd : this.maxColsEven;
    }

    getCellCenter(row, col) {
      const shifted = this.isRowShifted(row);
      const x = this.radius + (shifted ? this.radius : 0) + col * this.diameter;
      const y = this.topOffset + this.radius + row * this.rowHeight;
      return { x, y };
    }

    getNeighbors(row, col) {
      const shifted = this.isRowShifted(row);
      const offsets = shifted
        ? [
            [0, -1], [0, 1],
            [-1, 0], [-1, 1],
            [1, 0],  [1, 1]
          ]
        : [
            [0, -1], [0, 1],
            [-1, -1], [-1, 0],
            [1, -1],  [1, 0]
          ];

      const result = [];
      for (let i = 0; i < offsets.length; i++) {
        const nr = row + offsets[i][0];
        const nc = col + offsets[i][1];
        if (nr >= 0 && nr < this.rows && nc >= 0 && nc < this.getColsInRow(nr)) {
          result.push([nr, nc]);
        }
      }
      return result;
    }

    /**
     * Finds the nearest unoccupied grid cell to (x, y) that is either at row 0
     * or adjacent to at least one existing bubble.
     */
    findBestSnapCell(x, y) {
      let best = null;
      let bestDistSq = Infinity;

      for (let r = 0; r < this.rows; r++) {
        const cols = this.getColsInRow(r);
        for (let c = 0; c < cols; c++) {
          if (this.cells[r][c]) continue;

          // Ensure cell is anchored (row 0 or has an occupied neighbor)
          let valid = r === 0;
          if (!valid) {
            const neighbors = this.getNeighbors(r, c);
            for (let i = 0; i < neighbors.length; i++) {
              const [nr, nc] = neighbors[i];
              if (this.cells[nr][nc]) {
                valid = true;
                break;
              }
            }
          }
          if (!valid) continue;

          const center = this.getCellCenter(r, c);
          const dx = x - center.x;
          const dy = y - center.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = { row: r, col: c };
          }
        }
      }
      return best;
    }

    populateLevel(level, colorCount) {
      this.initEmpty();
      const initialRows = Math.min(7, 4 + Math.floor((level - 1) / 2));

      for (let r = 0; r < initialRows; r++) {
        const cols = this.getColsInRow(r);
        for (let c = 0; c < cols; c++) {
          // Create playful level patterns (gaps on odd levels, arches on even)
          if (level % 2 === 0 && r >= initialRows - 1 && (c === 0 || c === cols - 1)) {
            continue;
          }
          if (level >= 3 && r === initialRows - 1 && c % 3 === 1) {
            continue;
          }
          // Cluster colors slightly so early shots feel rewarding
          let colorIdx = Math.floor(Math.random() * colorCount);
          if (c > 0 && this.cells[r][c - 1] && Math.random() < 0.42) {
            colorIdx = this.cells[r][c - 1].colorIndex;
          }
          this.cells[r][c] = new Bubble(colorIdx);
        }
      }
    }

    addTopRow(colorCount) {
      this.parity = 1 - this.parity;
      const newCols = this.getColsInRow(0);
      const newRow = new Array(newCols).fill(null);

      for (let c = 0; c < newCols; c++) {
        let colorIdx = Math.floor(Math.random() * colorCount);
        if (c > 0 && newRow[c - 1] && Math.random() < 0.35) {
          colorIdx = newRow[c - 1].colorIndex;
        }
        newRow[c] = new Bubble(colorIdx);
      }

      this.cells.unshift(newRow);
      this.cells.pop();
    }

    hasCrossedDangerLine(dangerY) {
      for (let r = 0; r < this.rows; r++) {
        const cols = this.getColsInRow(r);
        for (let c = 0; c < cols; c++) {
          if (this.cells[r][c]) {
            const center = this.getCellCenter(r, c);
            if (center.y + this.radius >= dangerY) {
              return true;
            }
          }
        }
      }
      return false;
    }

    isEmpty() {
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cells[r].length; c++) {
          if (this.cells[r][c]) return false;
        }
      }
      return true;
    }

    findSameColorCluster(startRow, startCol) {
      const startBubble = this.cells[startRow][startCol];
      if (!startBubble) return [];
      const targetColor = startBubble.colorIndex;
      const visited = new Set([`${startRow},${startCol}`]);
      const queue = [[startRow, startCol]];
      const cluster = [];

      while (queue.length > 0) {
        const [r, c] = queue.shift();
        cluster.push([r, c]);
        const neighbors = this.getNeighbors(r, c);
        for (let i = 0; i < neighbors.length; i++) {
          const [nr, nc] = neighbors[i];
          const key = `${nr},${nc}`;
          const cell = this.cells[nr][nc];
          if (!visited.has(key) && cell && cell.colorIndex === targetColor) {
            visited.add(key);
            queue.push([nr, nc]);
          }
        }
      }
      return cluster;
    }

    findFloatingBubbles() {
      const anchored = new Set();
      const queue = [];

      const topCols = this.getColsInRow(0);
      for (let c = 0; c < topCols; c++) {
        if (this.cells[0][c]) {
          anchored.add(`0,${c}`);
          queue.push([0, c]);
        }
      }

      while (queue.length > 0) {
        const [r, c] = queue.shift();
        const neighbors = this.getNeighbors(r, c);
        for (let i = 0; i < neighbors.length; i++) {
          const [nr, nc] = neighbors[i];
          const key = `${nr},${nc}`;
          if (!anchored.has(key) && this.cells[nr][nc]) {
            anchored.add(key);
            queue.push([nr, nc]);
          }
        }
      }

      const floating = [];
      for (let r = 0; r < this.rows; r++) {
        const cols = this.getColsInRow(r);
        for (let c = 0; c < cols; c++) {
          if (this.cells[r][c] && !anchored.has(`${r},${c}`)) {
            floating.push({ row: r, col: c, bubble: this.cells[r][c] });
          }
        }
      }
      return floating;
    }

    update(dt) {
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cells[r].length; c++) {
          const b = this.cells[r][c];
          if (b && b.spawnScale < 1) {
            b.spawnScale = Math.min(1, b.spawnScale + dt * 6);
          }
        }
      }
    }

    draw(ctx) {
      for (let r = 0; r < this.rows; r++) {
        const cols = this.getColsInRow(r);
        for (let c = 0; c < cols; c++) {
          const b = this.cells[r][c];
          if (!b) continue;
          const center = this.getCellCenter(r, c);
          Bubble.drawCandyBubble(ctx, center.x, center.y, this.radius, b.colorIndex, b.spawnScale, 1);
        }
      }
    }
  }

  /* ========================================================================
     Cannon — Aiming, Dotted Bounce Guide & Barrel Rendering
     ======================================================================== */
  class Cannon {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.angle = 0;
      this.targetAngle = 0;
      this.recoil = 0;
    }

    setAimFromPoint(px, py) {
      const dx = px - this.x;
      const dy = this.y - py;
      // Only aim upward
      if (dy <= 14) {
        this.angle = dx < 0 ? MIN_ANGLE : MAX_ANGLE;
      } else {
        const raw = Math.atan2(dx, dy);
        this.angle = Math.max(MIN_ANGLE, Math.min(MAX_ANGLE, raw));
      }
      this.targetAngle = this.angle;
    }

    rotateBy(deltaRad) {
      this.angle = Math.max(MIN_ANGLE, Math.min(MAX_ANGLE, this.angle + deltaRad));
      this.targetAngle = this.angle;
    }

    triggerRecoil() {
      this.recoil = 8;
    }

    update(dt) {
      if (this.recoil > 0) {
        this.recoil = Math.max(0, this.recoil - dt * 36);
      }
    }

    drawAimGuide(ctx, pathPoints, colorHex, isGhost = false) {
      if (!pathPoints || pathPoints.length < 2) return;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pathPoints[0].x, pathPoints[0].y);
      for (let i = 1; i < pathPoints.length; i++) {
        ctx.lineTo(pathPoints[i].x, pathPoints[i].y);
      }

      if (isGhost) {
        ctx.setLineDash([8, 7]);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(255, 210, 63, 0.9)';
        ctx.shadowColor = '#FFD23F';
        ctx.shadowBlur = 12;
      } else {
        ctx.setLineDash([4, 9]);
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = colorHex || 'rgba(255, 255, 255, 0.55)';
      }

      ctx.lineCap = 'round';
      ctx.stroke();

      // Target reticle at landing spot
      const last = pathPoints[pathPoints.length - 1];
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(last.x, last.y, isGhost ? BUBBLE_R * 0.72 : 6, 0, Math.PI * 2);
      ctx.strokeStyle = isGhost ? '#FFD23F' : 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = isGhost ? 2.5 : 2;
      ctx.stroke();
      ctx.restore();
    }

    draw(ctx, loadedColorIndex) {
      ctx.save();
      ctx.translate(this.x, this.y);

      // Base ring
      ctx.beginPath();
      ctx.arc(0, 6, 36, Math.PI, 0);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.stroke();

      // Rotating barrel
      ctx.save();
      ctx.rotate(this.angle);
      ctx.translate(0, this.recoil);

      const barrelGrad = ctx.createLinearGradient(-16, 0, 16, 0);
      barrelGrad.addColorStop(0, '#4CC9F0');
      barrelGrad.addColorStop(0.5, '#ffffff');
      barrelGrad.addColorStop(1, '#A66BFF');

      ctx.beginPath();
      ctx.roundRect(-15, -52, 30, 50, 12);
      ctx.fillStyle = barrelGrad;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.stroke();

      ctx.restore();

      // Loaded bubble sitting in the cannon hub
      if (loadedColorIndex !== null && loadedColorIndex !== undefined) {
        Bubble.drawCandyBubble(ctx, 0, 0, BUBBLE_R * 0.92, loadedColorIndex, 1, 1);
      }

      ctx.restore();
    }
  }

  /* ========================================================================
     Game — Main Controller, Physics, Effects, Input, & HUD Sync
     ======================================================================== */
  class Game {
    constructor() {
      this.canvas = document.getElementById('game-canvas');
      this.ctx = this.canvas.getContext('2d');
      this.nextCanvas = document.getElementById('next-bubble-canvas');
      this.nextCtx = this.nextCanvas.getContext('2d');

      this.sound = new SoundEngine();
      this.grid = new Grid(BOARD_W, BUBBLE_R);
      this.cannon = new Cannon(CANNON_X, CANNON_Y);
      this.adaptiveAI = new window.PopOrbitAI.AdaptiveDifficulty('normal');

      // Game State
      this.baseDifficulty = 'normal';
      this.watchAIMode = false;
      this.paused = false;
      this.gameOver = false;
      this.levelClearing = false;

      this.score = 0;
      this.highScore = Number(localStorage.getItem(STORAGE_KEY)) || 0;
      this.level = 1;
      this.combo = 0;
      this.maxCombo = 0;

      // Telemetry stats
      this.shotsFired = 0;
      this.shotsHit = 0;
      this.totalPopped = 0;
      this.hintsUsed = 0;
      this.hintsRemaining = HINTS_PER_LEVEL;
      this.missesSinceRow = 0;
      this.lastShotTimestamp = performance.now();

      // Active projectile & queues
      this.loadedColor = 0;
      this.nextColor = 1;
      this.projectile = null;

      // Visual effects
      this.particles = [];
      this.fallingBubbles = [];
      this.floatingTexts = [];
      this.shakeTime = 0;
      this.shakeMagnitude = 0;

      // AI Hint & Watch AI state
      this.activeHint = null;
      this.hintTimer = 0;
      this.aiPlan = null;
      this.aiThinkDelay = 0;

      // Keyboard state
      this.keys = { left: false, right: false };

      this.bindDOM();
      this.setupCanvasDPI();
      this.startNewGame();

      // 60 FPS loop
      this.lastFrameTime = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    }

    setupCanvasDPI() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = BOARD_W * dpr;
      this.canvas.height = BOARD_H * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const nSize = 56;
      this.nextCanvas.width = nSize * dpr;
      this.nextCanvas.height = nSize * dpr;
      this.nextCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    bindDOM() {
      // Cache DOM nodes
      this.dom = {
        hudScore: document.getElementById('hud-score'),
        hudHigh: document.getElementById('hud-highscore'),
        hudLevel: document.getElementById('hud-level'),
        hudCombo: document.getElementById('hud-combo'),
        missText: document.getElementById('miss-counter-text'),
        missDots: document.getElementById('miss-dots'),
        hintBtn: document.getElementById('btn-hint'),
        hintCount: document.getElementById('hint-count'),
        hintBanner: document.getElementById('ai-hint-banner'),
        hintText: document.getElementById('ai-hint-text'),
        levelBanner: document.getElementById('level-banner'),
        levelBannerTitle: document.getElementById('level-banner-title'),
        levelBannerSub: document.getElementById('level-banner-sub'),
        pauseOverlay: document.getElementById('pause-overlay'),
        gameOverModal: document.getElementById('gameover-modal'),
        goFinal: document.getElementById('go-final-score'),
        goBest: document.getElementById('go-best-score'),
        goLevel: document.getElementById('go-level'),
        goAcc: document.getElementById('go-accuracy'),
        goCombo: document.getElementById('go-combo'),
        goPopped: document.getElementById('go-popped'),
        aiDiffBadge: document.getElementById('ai-diff-badge'),
        aiMeterBar: document.getElementById('ai-meter-bar'),
        aiMeterFill: document.getElementById('ai-meter-fill'),
        aiStatusMsg: document.getElementById('ai-status-msg'),
        aiLogPanel: document.getElementById('ai-log-panel'),
        aiLogList: document.getElementById('ai-log-list'),
        liveAcc: document.getElementById('live-accuracy'),
        liveDiff: document.getElementById('live-difficulty'),
        liveHints: document.getElementById('live-hints-used'),
        liveSkill: document.getElementById('live-skill-score'),
        btnPause: document.getElementById('btn-pause'),
        btnSoundNav: document.getElementById('btn-sound-nav'),
        btnSoundStart: document.getElementById('btn-sound-start'),
        btnSoundHud: document.getElementById('btn-sound-hud'),
        btnWatchStart: document.getElementById('btn-watch-ai-start'),
        btnWatchHud: document.getElementById('btn-watch-ai-hud')
      };

      // Difficulty selector on Start Screen
      document.querySelectorAll('#difficulty-selector .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#difficulty-selector .seg-btn').forEach((b) => {
            b.classList.remove('active');
            b.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('active');
          btn.setAttribute('aria-pressed', 'true');
          this.baseDifficulty = btn.dataset.difficulty;
          this.adaptiveAI.setBaseDifficulty(this.baseDifficulty);
          this.syncHUD();
        });
      });

      // Play button scrolls smoothly to game and starts fresh
      document.getElementById('btn-play').addEventListener('click', () => {
        this.sound.ensureContext();
        this.startNewGame();
        document.getElementById('game-section').scrollIntoView({ behavior: 'smooth' });
      });

      // Sound toggles (all 3 stay synced)
      const toggleSound = () => {
        this.sound.enabled = !this.sound.enabled;
        if (this.sound.enabled) this.sound.ensureContext();
        this.syncSoundButtons();
      };
      this.dom.btnSoundNav.addEventListener('click', toggleSound);
      this.dom.btnSoundStart.addEventListener('click', toggleSound);
      this.dom.btnSoundHud.addEventListener('click', toggleSound);

      // Watch AI Play toggles (synced)
      const toggleWatchAI = () => {
        this.watchAIMode = !this.watchAIMode;
        this.aiPlan = null;
        this.aiThinkDelay = 0.35;
        this.syncWatchAIButtons();
        if (this.watchAIMode) {
          this.addAILog('Watch AI Play enabled — analyzing board...');
        }
      };
      this.dom.btnWatchStart.addEventListener('click', toggleWatchAI);
      this.dom.btnWatchHud.addEventListener('click', toggleWatchAI);

      // Pause / Resume / Restart / Play Again / Hint
      this.dom.btnPause.addEventListener('click', () => this.togglePause());
      document.getElementById('btn-resume').addEventListener('click', () => this.setPaused(false));
      document.getElementById('btn-restart').addEventListener('click', () => this.startNewGame());
      document.getElementById('btn-restart-pause').addEventListener('click', () => this.startNewGame());
      document.getElementById('btn-play-again').addEventListener('click', () => this.startNewGame());
      this.dom.hintBtn.addEventListener('click', () => this.triggerAIHint());

      // Canvas Pointer & Touch Controls
      const toBoardCoords = (clientX, clientY) => {
        const rect = this.canvas.getBoundingClientRect();
        return {
          x: ((clientX - rect.left) / rect.width) * BOARD_W,
          y: ((clientY - rect.top) / rect.height) * BOARD_H
        };
      };

      this.canvas.addEventListener('mousemove', (e) => {
        if (this.watchAIMode || this.paused || this.gameOver) return;
        const pt = toBoardCoords(e.clientX, e.clientY);
        this.cannon.setAimFromPoint(pt.x, pt.y);
      });

      this.canvas.addEventListener('click', (e) => {
        if (this.watchAIMode || this.paused || this.gameOver) return;
        this.sound.ensureContext();
        const pt = toBoardCoords(e.clientX, e.clientY);
        this.cannon.setAimFromPoint(pt.x, pt.y);
        this.fireShot();
      });

      // Touch aiming & release-to-shoot
      this.canvas.addEventListener('touchstart', (e) => {
        if (this.watchAIMode || this.paused || this.gameOver) return;
        e.preventDefault();
        this.sound.ensureContext();
        const touch = e.touches[0];
        const pt = toBoardCoords(touch.clientX, touch.clientY);
        this.cannon.setAimFromPoint(pt.x, pt.y);
      }, { passive: false });

      this.canvas.addEventListener('touchmove', (e) => {
        if (this.watchAIMode || this.paused || this.gameOver) return;
        e.preventDefault();
        const touch = e.touches[0];
        const pt = toBoardCoords(touch.clientX, touch.clientY);
        this.cannon.setAimFromPoint(pt.x, pt.y);
      }, { passive: false });

      this.canvas.addEventListener('touchend', (e) => {
        if (this.watchAIMode || this.paused || this.gameOver) return;
        e.preventDefault();
        this.fireShot();
      }, { passive: false });

      // Keyboard controls
      window.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          this.keys.left = true;
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          this.keys.right = true;
        } else if (e.code === 'Space' && document.activeElement === this.canvas) {
          e.preventDefault();
          if (!this.watchAIMode && !this.paused && !this.gameOver) {
            this.sound.ensureContext();
            this.fireShot();
          }
        } else if (e.key === 'p' || e.key === 'P') {
          if (!this.gameOver) this.togglePause();
        }
      });

      window.addEventListener('keyup', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          this.keys.left = false;
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          this.keys.right = false;
        }
      });

      // Auto-pause when tab is hidden
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && !this.gameOver && !this.paused) {
          this.setPaused(true);
        }
      });

      window.addEventListener('resize', () => this.setupCanvasDPI());
    }

    startNewGame() {
      this.score = 0;
      this.level = 1;
      this.combo = 0;
      this.maxCombo = 0;
      this.shotsFired = 0;
      this.shotsHit = 0;
      this.totalPopped = 0;
      this.hintsUsed = 0;
      this.hintsRemaining = HINTS_PER_LEVEL;
      this.missesSinceRow = 0;
      this.paused = false;
      this.gameOver = false;
      this.levelClearing = false;
      this.projectile = null;
      this.activeHint = null;
      this.hintTimer = 0;
      this.aiPlan = null;
      this.aiThinkDelay = 0.45;
      this.particles = [];
      this.fallingBubbles = [];
      this.floatingTexts = [];
      this.cannon.angle = 0;

      this.adaptiveAI.reset(this.baseDifficulty);
      const summary = this.adaptiveAI.getSummary();
      this.grid.populateLevel(this.level, summary.activeColorCount);

      this.loadedColor = window.PopOrbitAI.chooseNextBubbleColor(this.grid, this.adaptiveAI);
      this.nextColor = window.PopOrbitAI.chooseNextBubbleColor(this.grid, this.adaptiveAI);
      this.lastShotTimestamp = performance.now();

      this.dom.pauseOverlay.classList.add('hidden');
      this.dom.gameOverModal.classList.add('hidden');
      this.dom.levelBanner.classList.add('hidden');
      this.dom.hintBanner.classList.add('hidden');

      this.syncHUD();
      this.drawNextBubblePreview();
    }

    togglePause() {
      this.setPaused(!this.paused);
    }

    setPaused(state) {
      this.paused = state;
      this.dom.pauseOverlay.classList.toggle('hidden', !state);
      this.dom.btnPause.textContent = state ? '▶ Resume' : '⏸ Pause';
    }

    syncSoundButtons() {
      const on = this.sound.enabled;
      this.dom.btnSoundNav.setAttribute('aria-pressed', String(on));
      this.dom.btnSoundNav.querySelector('.sound-icon').textContent = on ? '🔊' : '🔇';

      this.dom.btnSoundStart.classList.toggle('active', on);
      this.dom.btnSoundStart.setAttribute('aria-pressed', String(on));
      this.dom.btnSoundStart.querySelector('.toggle-text').textContent = `Sound: ${on ? 'ON' : 'OFF'}`;

      this.dom.btnSoundHud.setAttribute('aria-pressed', String(on));
      this.dom.btnSoundHud.textContent = on ? '🔊 Sound' : '🔇 Muted';
    }

    syncWatchAIButtons() {
      const on = this.watchAIMode;
      this.dom.btnWatchStart.classList.toggle('active', on);
      this.dom.btnWatchStart.setAttribute('aria-pressed', String(on));
      this.dom.btnWatchStart.querySelector('.toggle-text').textContent = `Watch AI Play: ${on ? 'ON' : 'OFF'}`;

      this.dom.btnWatchHud.classList.toggle('active', on);
      this.dom.btnWatchHud.setAttribute('aria-pressed', String(on));
      this.dom.btnWatchHud.textContent = `🤖 Watch AI Play: ${on ? 'ON' : 'OFF'}`;

      this.dom.aiLogPanel.classList.toggle('hidden', !on);
    }

    addAILog(text) {
      const li = document.createElement('li');
      li.textContent = text;
      this.dom.aiLogList.prepend(li);
      while (this.dom.aiLogList.children.length > 6) {
        this.dom.aiLogList.lastElementChild.remove();
      }
    }

    triggerAIHint() {
      if (this.paused || this.gameOver || this.projectile || this.hintsRemaining <= 0) return;

      const best = window.PopOrbitAI.findBestShot(
        this.grid,
        { x: this.cannon.x, y: this.cannon.y },
        this.loadedColor,
        MIN_ANGLE,
        MAX_ANGLE,
        COLOR_NAMES
      );

      if (!best) return;

      this.hintsRemaining--;
      this.hintsUsed++;
      this.activeHint = best;
      this.hintTimer = 5.0; // Show ghost line for 5 seconds or until shot
      this.sound.playHint();

      this.dom.hintText.textContent = best.tip;
      this.dom.hintBanner.classList.remove('hidden');
      this.syncHUD();
    }

    fireShot() {
      if (this.projectile || this.paused || this.gameOver || this.levelClearing) return;

      const speedMult = this.adaptiveAI.getSummary().shotSpeedMultiplier;
      const baseSpeed = 820 * speedMult;

      this.projectile = {
        x: this.cannon.x + Math.sin(this.cannon.angle) * 34,
        y: this.cannon.y - Math.cos(this.cannon.angle) * 34,
        vx: Math.sin(this.cannon.angle) * baseSpeed,
        vy: -Math.cos(this.cannon.angle) * baseSpeed,
        colorIndex: this.loadedColor
      };

      this.cannon.triggerRecoil();
      this.sound.playShoot();

      // Clear active hint once shot is fired
      this.activeHint = null;
      this.dom.hintBanner.classList.add('hidden');

      // Advance bubble queue
      this.loadedColor = this.nextColor;
      this.nextColor = window.PopOrbitAI.chooseNextBubbleColor(this.grid, this.adaptiveAI);
      this.drawNextBubblePreview();
    }

    drawNextBubblePreview() {
      const ctx = this.nextCtx;
      ctx.clearRect(0, 0, 56, 56);
      Bubble.drawCandyBubble(ctx, 28, 28, 20, this.nextColor, 1, 1);
    }

    updateProjectile(dt) {
      if (!this.projectile) return;

      // Sub-step movement to prevent tunneling through bubbles
      const totalDist = Math.hypot(this.projectile.vx * dt, this.projectile.vy * dt);
      const steps = Math.max(1, Math.ceil(totalDist / (BUBBLE_R * 0.35)));
      const subDt = dt / steps;

      const minX = BUBBLE_R;
      const maxX = BOARD_W - BUBBLE_R;
      const ceilingY = this.grid.topOffset + BUBBLE_R;
      const hitDistSq = (BUBBLE_R * 1.86) * (BUBBLE_R * 1.86);

      for (let s = 0; s < steps; s++) {
        this.projectile.x += this.projectile.vx * subDt;
        this.projectile.y += this.projectile.vy * subDt;

        // Bounce off left and right walls
        if (this.projectile.x <= minX) {
          this.projectile.x = minX + (minX - this.projectile.x);
          this.projectile.vx = -this.projectile.vx;
          this.sound.playBounce();
        } else if (this.projectile.x >= maxX) {
          this.projectile.x = maxX - (this.projectile.x - maxX);
          this.projectile.vx = -this.projectile.vx;
          this.sound.playBounce();
        }

        // Check ceiling collision
        if (this.projectile.y <= ceilingY) {
          this.projectile.y = ceilingY;
          this.landProjectile();
          return;
        }

        // Check collision with existing grid bubbles
        for (let r = 0; r < this.grid.rows; r++) {
          const cols = this.grid.getColsInRow(r);
          for (let c = 0; c < cols; c++) {
            if (!this.grid.cells[r][c]) continue;
            const center = this.grid.getCellCenter(r, c);
            const dx = this.projectile.x - center.x;
            const dy = this.projectile.y - center.y;
            if (dx * dx + dy * dy <= hitDistSq) {
              this.landProjectile();
              return;
            }
          }
        }
      }
    }

    landProjectile() {
      const proj = this.projectile;
      this.projectile = null;

      const snap = this.grid.findBestSnapCell(proj.x, proj.y);
      if (!snap) {
        this.triggerGameOver();
        return;
      }

      this.grid.cells[snap.row][snap.col] = new Bubble(proj.colorIndex);
      const snapPos = this.grid.getCellCenter(snap.row, snap.col);

      // Update shot timing & accuracy
      const now = performance.now();
      const shotDuration = now - this.lastShotTimestamp;
      this.lastShotTimestamp = now;
      this.shotsFired++;

      // Check for 3+ match via flood-fill
      const cluster = this.grid.findSameColorCluster(snap.row, snap.col);

      if (cluster.length >= 3) {
        this.shotsHit++;
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        const comboMult = 1 + (this.combo - 1) * 0.5;

        // Pop matched bubbles
        let popPoints = 0;
        cluster.forEach(([r, c]) => {
          const b = this.grid.cells[r][c];
          if (b) {
            const pos = this.grid.getCellCenter(r, c);
            this.spawnPopParticles(pos.x, pos.y, b.colorIndex);
            this.grid.cells[r][c] = null;
            this.totalPopped++;
          }
        });
        popPoints = Math.round(cluster.length * 100 * comboMult);
        this.sound.playPop(this.combo);

        // Find and drop floating clusters
        const floating = this.grid.findFloatingBubbles();
        let dropPoints = 0;
        if (floating.length > 0) {
          floating.forEach(({ row, col, bubble }) => {
            const pos = this.grid.getCellCenter(row, col);
            this.grid.cells[row][col] = null;
            this.fallingBubbles.push({
              x: pos.x,
              y: pos.y,
              vx: (Math.random() - 0.5) * 90,
              vy: -60 - Math.random() * 60,
              colorIndex: bubble.colorIndex,
              alpha: 1
            });
            this.totalPopped++;
          });
          dropPoints = Math.round((floating.length * 150 + floating.length * floating.length * 15) * comboMult);
          this.sound.playDrop(floating.length);
        }

        const totalGain = popPoints + dropPoints;
        this.score += totalGain;

        let label = `+${totalGain}`;
        if (this.combo >= 2) label += ` (${this.combo}x!)`;
        this.spawnFloatingText(snapPos.x, snapPos.y - 10, label, '#FFD23F');

        // Subtle screen shake on big combos or drops
        if (!prefersReducedMotion() && (this.combo >= 2 || floating.length >= 3)) {
          this.shakeTime = 0.22;
          this.shakeMagnitude = Math.min(8, 2 + this.combo * 1.2);
        }

        this.adaptiveAI.recordShot({ hit: true, durationMs: shotDuration, combo: this.combo });
      } else {
        // Missed shot
        this.combo = 0;
        this.missesSinceRow++;
        this.adaptiveAI.recordShot({ hit: false, durationMs: shotDuration, combo: 0 });

        const interval = this.adaptiveAI.getSummary().rowAddInterval;
        if (this.missesSinceRow >= interval) {
          this.missesSinceRow = 0;
          const colorCount = this.adaptiveAI.getSummary().activeColorCount;
          this.grid.addTopRow(colorCount);
          this.spawnFloatingText(BOARD_W / 2, 48, 'Ceiling Drop!', '#FF5C7A');
        }
      }

      // Refresh high score
      if (this.score > this.highScore) {
        this.highScore = this.score;
        localStorage.setItem(STORAGE_KEY, String(this.highScore));
      }

      // Ensure loaded/next bubbles are still valid colors on board
      if (!this.grid.isEmpty()) {
        // Check game over first
        if (this.grid.hasCrossedDangerLine(DANGER_Y)) {
          this.triggerGameOver();
          return;
        }
      } else {
        this.advanceLevel();
      }

      this.aiPlan = null;
      this.aiThinkDelay = 0.35;
      this.syncHUD();
    }

    advanceLevel() {
      this.levelClearing = true;
      this.sound.playWin();
      this.level++;
      this.hintsRemaining = HINTS_PER_LEVEL;
      this.missesSinceRow = 0;

      this.dom.levelBannerTitle.textContent = `Level ${this.level - 1} Clear!`;
      this.dom.levelBannerSub.textContent = `Entering Level ${this.level}...`;
      this.dom.levelBanner.classList.remove('hidden');

      setTimeout(() => {
        if (this.gameOver) return;
        const colorCount = this.adaptiveAI.getSummary().activeColorCount;
        this.grid.populateLevel(this.level, colorCount);
        this.loadedColor = window.PopOrbitAI.chooseNextBubbleColor(this.grid, this.adaptiveAI);
        this.nextColor = window.PopOrbitAI.chooseNextBubbleColor(this.grid, this.adaptiveAI);
        this.drawNextBubblePreview();
        this.dom.levelBanner.classList.add('hidden');
        this.levelClearing = false;
        this.aiPlan = null;
        this.syncHUD();
      }, 1500);
    }

    triggerGameOver() {
      this.gameOver = true;
      this.sound.playGameOver();

      const acc = this.shotsFired > 0 ? Math.round((this.shotsHit / this.shotsFired) * 100) : 0;
      this.dom.goFinal.textContent = this.score.toLocaleString();
      this.dom.goBest.textContent = this.highScore.toLocaleString();
      this.dom.goLevel.textContent = String(this.level);
      this.dom.goAcc.textContent = `${acc}%`;
      this.dom.goCombo.textContent = `${this.maxCombo}x`;
      this.dom.goPopped.textContent = String(this.totalPopped);
      this.dom.gameOverModal.classList.remove('hidden');
      this.syncHUD();
    }

    spawnPopParticles(x, y, colorIndex) {
      const count = prefersReducedMotion() ? 3 : 10;
      const color = BUBBLE_PALETTE[colorIndex % BUBBLE_PALETTE.length].main;
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
        const speed = 70 + Math.random() * 140;
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r: 3 + Math.random() * 4,
          color,
          life: 0.45 + Math.random() * 0.25,
          maxLife: 0.7
        });
      }
    }

    spawnFloatingText(x, y, text, color = '#FFFFFF') {
      this.floatingTexts.push({
        x: Math.max(60, Math.min(BOARD_W - 60, x)),
        y,
        text,
        color,
        life: 1.05
      });
    }

    updateEffects(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 260 * dt;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.fallingBubbles.length - 1; i >= 0; i--) {
        const fb = this.fallingBubbles[i];
        fb.x += fb.vx * dt;
        fb.y += fb.vy * dt;
        fb.vy += 680 * dt;
        fb.alpha -= dt * 1.1;
        if (fb.y > BOARD_H + 30 || fb.alpha <= 0) {
          this.fallingBubbles.splice(i, 1);
        }
      }

      for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
        const ft = this.floatingTexts[i];
        ft.y -= 36 * dt;
        ft.life -= dt;
        if (ft.life <= 0) this.floatingTexts.splice(i, 1);
      }

      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - dt);
      }

      if (this.hintTimer > 0) {
        this.hintTimer -= dt;
        if (this.hintTimer <= 0) {
          this.activeHint = null;
          this.dom.hintBanner.classList.add('hidden');
        }
      }
    }

    updateWatchAI(dt) {
      if (!this.watchAIMode || this.paused || this.gameOver || this.levelClearing || this.projectile) {
        return;
      }

      if (!this.aiPlan) {
        this.aiThinkDelay -= dt;
        if (this.aiThinkDelay <= 0) {
          this.aiPlan = window.PopOrbitAI.findBestShot(
            this.grid,
            { x: this.cannon.x, y: this.cannon.y },
            this.loadedColor,
            MIN_ANGLE,
            MAX_ANGLE,
            COLOR_NAMES
          );
          if (this.aiPlan) {
            this.addAILog(`Best shot score: ${this.aiPlan.score} — ${this.aiPlan.tip}`);
          }
        }
        return;
      }

      // Smoothly rotate cannon toward the AI's chosen angle
      const diff = this.aiPlan.angle - this.cannon.angle;
      const step = 4.2 * dt;
      if (Math.abs(diff) <= step) {
        this.cannon.angle = this.aiPlan.angle;
        this.fireShot();
      } else {
        this.cannon.angle += Math.sign(diff) * step;
      }
    }

    syncHUD() {
      this.dom.hudScore.textContent = this.score.toLocaleString();
      this.dom.hudHigh.textContent = this.highScore.toLocaleString();
      this.dom.hudLevel.textContent = String(this.level);
      this.dom.hudCombo.textContent = `${Math.max(1, this.combo)}x`;

      // Hint counter
      this.dom.hintCount.textContent = String(this.hintsRemaining);
      this.dom.hintBtn.disabled = this.hintsRemaining <= 0 || this.gameOver;

      // Adaptive AI summary
      const summary = this.adaptiveAI.getSummary();
      const shotsLeft = Math.max(1, summary.rowAddInterval - this.missesSinceRow);
      this.dom.missText.textContent = `${shotsLeft} ${shotsLeft === 1 ? 'miss' : 'misses'}`;

      // Render miss dots
      this.dom.missDots.innerHTML = '';
      for (let i = 0; i < summary.rowAddInterval; i++) {
        const dot = document.createElement('span');
        dot.className = 'miss-dot' + (i < this.missesSinceRow ? ' filled' : '');
        this.dom.missDots.appendChild(dot);
      }

      this.dom.aiDiffBadge.textContent = summary.label;
      this.dom.aiMeterFill.style.width = `${summary.skillScore}%`;
      this.dom.aiMeterBar.setAttribute('aria-valuenow', String(summary.skillScore));
      this.dom.aiStatusMsg.textContent = summary.message;

      // Meet the AI live telemetry
      const acc = this.shotsFired > 0 ? Math.round((this.shotsHit / this.shotsFired) * 100) : 0;
      this.dom.liveAcc.textContent = `${acc}%`;
      this.dom.liveDiff.textContent = summary.label;
      this.dom.liveHints.textContent = String(this.hintsUsed);
      this.dom.liveSkill.textContent = `${summary.skillScore} / 100`;
    }

    loop(now) {
      const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;

      if (!this.paused && !this.gameOver) {
        // Keyboard aiming
        if (!this.watchAIMode) {
          if (this.keys.left) this.cannon.rotateBy(-1.9 * dt);
          if (this.keys.right) this.cannon.rotateBy(1.9 * dt);
        }

        this.grid.update(dt);
        this.cannon.update(dt);
        this.updateProjectile(dt);
        this.updateEffects(dt);
        this.updateWatchAI(dt);
      } else {
        this.updateEffects(dt);
      }

      this.render();
      requestAnimationFrame((t) => this.loop(t));
    }

    render() {
      const ctx = this.ctx;
      ctx.save();
      ctx.clearRect(0, 0, BOARD_W, BOARD_H);

      // Subtle screen shake
      if (this.shakeTime > 0 && !prefersReducedMotion()) {
        const sx = (Math.random() - 0.5) * this.shakeMagnitude * 2;
        const sy = (Math.random() - 0.5) * this.shakeMagnitude * 2;
        ctx.translate(sx, sy);
      }

      // Danger line
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([8, 8]);
      ctx.moveTo(14, DANGER_Y);
      ctx.lineTo(BOARD_W - 14, DANGER_Y);
      ctx.strokeStyle = 'rgba(255, 92, 122, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();

      // Grid bubbles
      this.grid.draw(ctx);

      // Player aim guide (when idle)
      if (!this.projectile && !this.gameOver && !this.levelClearing) {
        const sim = window.PopOrbitAI.simulateShotTrajectory(
          this.grid,
          { x: this.cannon.x, y: this.cannon.y },
          this.cannon.angle
        );
        const guideColor = this.watchAIMode ? 'rgba(76, 201, 240, 0.78)' : 'rgba(255, 255, 255, 0.55)';
        this.cannon.drawAimGuide(ctx, sim.pathPoints, guideColor, false);
      }

      // AI Coach ghost aim line
      if (this.activeHint && this.activeHint.pathPoints) {
        this.cannon.drawAimGuide(ctx, this.activeHint.pathPoints, '#FFD23F', true);
      }

      // Active flying projectile
      if (this.projectile) {
        Bubble.drawCandyBubble(
          ctx,
          this.projectile.x,
          this.projectile.y,
          BUBBLE_R,
          this.projectile.colorIndex,
          1,
          1
        );
      }

      // Falling clusters
      for (let i = 0; i < this.fallingBubbles.length; i++) {
        const fb = this.fallingBubbles[i];
        Bubble.drawCandyBubble(ctx, fb.x, fb.y, BUBBLE_R, fb.colorIndex, 0.94, Math.max(0, fb.alpha));
      }

      // Pop particles
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.restore();
      }

      // Cannon + loaded bubble
      this.cannon.draw(ctx, this.projectile ? null : this.loadedColor);

      // Floating score text
      for (let i = 0; i < this.floatingTexts.length; i++) {
        const ft = this.floatingTexts[i];
        ctx.save();
        ctx.globalAlpha = Math.min(1, ft.life * 1.4);
        ctx.font = '700 20px Fredoka, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = ft.color;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
        ctx.shadowBlur = 6;
        ctx.fillText(ft.text, ft.x, ft.y);
        ctx.restore();
      }

      ctx.restore();
    }
  }

  // Boot game when DOM is ready
  window.addEventListener('DOMContentLoaded', () => {
    window.popOrbitGame = new Game();
  });
})();
