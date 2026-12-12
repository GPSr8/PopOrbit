/* ==========================================================================
   Pop Orbit — AI Engine (ai.js)
   Contains:
   1. AI Coach (1-degree raycast simulation + multi-factor shot scoring)
   2. Adaptive Difficulty (10-shot rolling skill tracker + live tuning)
   3. Smart Bubble Queue (board-aware & helpful color selection)
   ========================================================================== */

(function (global) {
  'use strict';

  /**
   * Simulates a bubble trajectory from the cannon at a given angle (radians from straight up,
   * where 0 is straight up, negative is left, positive is right), including left/right wall bounces.
   * Returns the path points (for drawing the ghost aim line) and the snapped grid cell.
   */
  function simulateShotTrajectory(grid, cannonPos, angleRad) {
    const r = grid.radius;
    const stepSize = Math.max(4, r * 0.32);
    const maxSteps = 260;

    let x = cannonPos.x;
    let y = cannonPos.y;
    let vx = Math.sin(angleRad) * stepSize;
    let vy = -Math.cos(angleRad) * stepSize;

    const pathPoints = [{ x, y }];
    const minX = r;
    const maxX = grid.width - r;
    const ceilingY = grid.topOffset + r;
    const collisionDistSq = (r * 1.86) * (r * 1.86);

    let hit = false;

    for (let step = 0; step < maxSteps; step++) {
      x += vx;
      y += vy;

      // Bounce off left or right wall
      if (x <= minX) {
        x = minX + (minX - x);
        vx = -vx;
        pathPoints.push({ x, y });
      } else if (x >= maxX) {
        x = maxX - (x - maxX);
        vx = -vx;
        pathPoints.push({ x, y });
      }

      // Check collision with ceiling
      if (y <= ceilingY) {
        y = ceilingY;
        hit = true;
        break;
      }

      // Check collision with any existing bubble on the grid
      for (let row = 0; row < grid.rows; row++) {
        const cols = grid.getColsInRow(row);
        for (let col = 0; col < cols; col++) {
          if (!grid.cells[row][col]) continue;
          const center = grid.getCellCenter(row, col);
          const dx = x - center.x;
          const dy = y - center.y;
          if (dx * dx + dy * dy <= collisionDistSq) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }

      if (hit) break;
    }

    pathPoints.push({ x, y });

    const landingCell = grid.findBestSnapCell(x, y);
    if (landingCell) {
      const snapCenter = grid.getCellCenter(landingCell.row, landingCell.col);
      pathPoints[pathPoints.length - 1] = { x: snapCenter.x, y: snapCenter.y };
    }

    return { pathPoints, landingCell };
  }

  /**
   * Evaluates a simulated landing cell for a given bubble color.
   * Factors:
   *  - Match size (3+ pops)
   *  - Floating cluster drops
   *  - Progress toward clearing a color completely
   *  - Danger-line height relief (clearing low bubbles vs stacking lower)
   */
  function evaluateShotOutcome(grid, landingCell, colorIndex, colorNames) {
    if (!landingCell) {
      return { score: -999, matchCount: 0, dropCount: 0, clearsColor: false };
    }

    const { row, col } = landingCell;

    // Clone lightweight color matrix for simulation
    const sim = grid.cells.map((r) => r.map((cell) => (cell ? cell.colorIndex : -1)));
    if (!sim[row] || sim[row][col] !== -1) {
      return { score: -999, matchCount: 0, dropCount: 0, clearsColor: false };
    }

    sim[row][col] = colorIndex;

    // 1. Flood-fill (BFS) to find connected bubbles of the same color
    const matchGroup = [];
    const visited = new Set();
    const queue = [[row, col]];
    visited.add(`${row},${col}`);

    while (queue.length > 0) {
      const [cr, cc] = queue.shift();
      matchGroup.push([cr, cc]);
      const neighbors = grid.getNeighbors(cr, cc);
      for (let i = 0; i < neighbors.length; i++) {
        const [nr, nc] = neighbors[i];
        const key = `${nr},${nc}`;
        if (!visited.has(key) && sim[nr] && sim[nr][nc] === colorIndex) {
          visited.add(key);
          queue.push([nr, nc]);
        }
      }
    }

    const matchCount = matchGroup.length;
    let dropCount = 0;
    let clearsColor = false;
    let lowestClearedRow = row;

    if (matchCount >= 3) {
      // Remove matched bubbles in simulation
      for (let i = 0; i < matchGroup.length; i++) {
        const [mr, mc] = matchGroup[i];
        sim[mr][mc] = -1;
        if (mr > lowestClearedRow) lowestClearedRow = mr;
      }

      // 2. BFS from row 0 to find all bubbles still anchored to the ceiling
      const anchored = new Set();
      const anchorQueue = [];
      const topCols = grid.getColsInRow(0);
      for (let c = 0; c < topCols; c++) {
        if (sim[0][c] !== -1) {
          anchored.add(`0,${c}`);
          anchorQueue.push([0, c]);
        }
      }

      while (anchorQueue.length > 0) {
        const [ar, ac] = anchorQueue.shift();
        const neighbors = grid.getNeighbors(ar, ac);
        for (let i = 0; i < neighbors.length; i++) {
          const [nr, nc] = neighbors[i];
          const key = `${nr},${nc}`;
          if (!anchored.has(key) && sim[nr] && sim[nr][nc] !== -1) {
            anchored.add(key);
            anchorQueue.push([nr, nc]);
          }
        }
      }

      // Count floating bubbles that would drop
      for (let r = 0; r < sim.length; r++) {
        for (let c = 0; c < sim[r].length; c++) {
          if (sim[r][c] !== -1 && !anchored.has(`${r},${c}`)) {
            dropCount++;
            if (r > lowestClearedRow) lowestClearedRow = r;
          }
        }
      }

      // 3. Check how close this gets to clearing the color completely
      let remainingOfColor = 0;
      for (let r = 0; r < sim.length; r++) {
        for (let c = 0; c < sim[r].length; c++) {
          if (sim[r][c] === colorIndex && anchored.has(`${r},${c}`)) {
            remainingOfColor++;
          }
        }
      }
      clearsColor = remainingOfColor === 0;

      // Score formula for a popping shot
      let score = 35;
      score += matchCount * 11;
      score += dropCount * 16;
      if (clearsColor) score += 28;
      else if (remainingOfColor <= 2) score += 10;

      // Height relief: popping lower rows (closer to danger line) is extra valuable
      score += lowestClearedRow * 2.5;

      return {
        score: Math.round(score),
        matchCount,
        dropCount,
        clearsColor,
        colorName: colorNames[colorIndex] || 'Color'
      };
    }

    // Non-popping shot: score based on setup potential & keeping board high
    let score = 18;
    if (matchCount === 2) {
      score += 14; // Good setup for next shot
    }
    // Penalize placing a bubble low toward the danger line
    score -= row * 2.8;

    return {
      score: Math.round(score),
      matchCount,
      dropCount: 0,
      clearsColor: false,
      colorName: colorNames[colorIndex] || 'Color'
    };
  }

  /**
   * AI Coach: Sweeps all valid shot angles in 1-degree steps, simulates each shot,
   * and returns the highest-scoring shot with a friendly text tip.
   */
  function findBestShot(grid, cannonPos, colorIndex, minAngleRad, maxAngleRad, colorNames) {
    const minDeg = Math.ceil((minAngleRad * 180) / Math.PI);
    const maxDeg = Math.floor((maxAngleRad * 180) / Math.PI);

    let best = null;

    for (let deg = minDeg; deg <= maxDeg; deg += 1) {
      const angleRad = (deg * Math.PI) / 180;
      const sim = simulateShotTrajectory(grid, cannonPos, angleRad);
      const evalResult = evaluateShotOutcome(grid, sim.landingCell, colorIndex, colorNames);

      // Slight tie-breaker preferring cleaner, more central/direct angles
      const tieBreaker = -Math.abs(deg) * 0.01;
      const totalScore = evalResult.score + tieBreaker;

      if (!best || totalScore > best.totalScore) {
        best = {
          angle: angleRad,
          deg,
          score: evalResult.score,
          totalScore,
          matchCount: evalResult.matchCount,
          dropCount: evalResult.dropCount,
          clearsColor: evalResult.clearsColor,
          colorName: evalResult.colorName,
          pathPoints: sim.pathPoints,
          landingCell: sim.landingCell
        };
      }
    }

    if (!best) return null;

    // Build concise human-readable tip
    let tip = '';
    if (best.matchCount >= 3) {
      tip = `Aim here: pops ${best.matchCount}`;
      if (best.dropCount > 0) {
        tip += ` and drops ${best.dropCount}`;
      }
      if (best.clearsColor) {
        tip += ` (clears ${best.colorName}!)`;
      }
    } else if (best.matchCount === 2) {
      tip = 'Aim here: pairs up 2 for your next pop';
    } else {
      tip = 'Aim here: safest spot to keep rows high';
    }

    best.tip = tip;
    return best;
  }

  /**
   * Adaptive Difficulty Engine
   * Tracks the last 10 shots (accuracy, speed, combo) and computes a live skill score (0..100).
   * Adjusts row drop interval, active color count (4..6), and shot speed.
   */
  class AdaptiveDifficulty {
    constructor(baseDifficulty = 'normal') {
      this.baseDifficulty = baseDifficulty;
      this.windowSize = 10;
      this.history = [];
      this.skillScore = 50;
      this.currentLevelLabel = 'Balanced';
      this.statusMessage = 'Warming up — play at your own pace!';
      this.recompute();
    }

    setBaseDifficulty(baseDifficulty) {
      this.baseDifficulty = baseDifficulty;
      this.recompute();
    }

    reset(baseDifficulty) {
      if (baseDifficulty) this.baseDifficulty = baseDifficulty;
      this.history = [];
      this.skillScore = 50;
      this.recompute();
    }

    recordShot({ hit, durationMs, combo }) {
      this.history.push({
        hit: Boolean(hit),
        durationMs: Math.max(300, Math.min(12000, durationMs || 2500)),
        combo: combo || 0
      });
      if (this.history.length > this.windowSize) {
        this.history.shift();
      }
      this.recompute();
    }

    recompute() {
      const count = this.history.length;

      if (count === 0) {
        const baseSeed = this.baseDifficulty === 'chill' ? 32 : this.baseDifficulty === 'hard' ? 68 : 50;
        this.skillScore = baseSeed;
      } else {
        // 1. Accuracy (0..55 pts)
        const hits = this.history.filter((s) => s.hit).length;
        const accuracy = hits / count;
        const accScore = accuracy * 55;

        // 2. Average shot speed (0..20 pts): <=1.5s = 20, >=6s = 4
        const avgMs = this.history.reduce((sum, s) => sum + s.durationMs, 0) / count;
        const speedNorm = Math.max(0, Math.min(1, (6000 - avgMs) / 4500));
        const speedScore = 4 + speedNorm * 16;

        // 3. Combo streak (0..25 pts)
        const maxRecentCombo = this.history.reduce((m, s) => Math.max(m, s.combo), 0);
        const comboScore = Math.min(25, maxRecentCombo * 5);

        const rawSkill = Math.round(accScore + speedScore + comboScore);
        // Blend smoothly with base difficulty bias
        const bias = this.baseDifficulty === 'chill' ? -10 : this.baseDifficulty === 'hard' ? 12 : 0;
        this.skillScore = Math.max(5, Math.min(98, rawSkill + bias));
      }

      // Map skillScore to live game parameters
      if (this.skillScore < 35) {
        this.currentLevelLabel = 'Chill';
        this.rowAddInterval = 7;
        this.activeColorCount = 4;
        this.shotSpeedMultiplier = 0.94;
        this.statusMessage = 'AI is making it easier for you.';
      } else if (this.skillScore < 62) {
        this.currentLevelLabel = 'Balanced';
        this.rowAddInterval = 5;
        this.activeColorCount = 5;
        this.shotSpeedMultiplier = 1.0;
        this.statusMessage = 'Balanced pace — keep it up!';
      } else if (this.skillScore < 80) {
        this.currentLevelLabel = 'Challenging';
        this.rowAddInterval = 4;
        this.activeColorCount = 6;
        this.shotSpeedMultiplier = 1.07;
        this.statusMessage = 'Nice aim! AI is stepping up the challenge.';
      } else {
        this.currentLevelLabel = 'Intense';
        this.rowAddInterval = 3;
        this.activeColorCount = 6;
        this.shotSpeedMultiplier = 1.14;
        this.statusMessage = 'Hot streak! AI is turning up the heat.';
      }
    }

    isStruggling() {
      if (this.skillScore < 42) return true;
      if (this.history.length >= 2) {
        const lastTwo = this.history.slice(-2);
        if (!lastTwo[0].hit && !lastTwo[1].hit) return true;
      }
      return false;
    }

    getSummary() {
      return {
        skillScore: this.skillScore,
        label: this.currentLevelLabel,
        message: this.statusMessage,
        rowAddInterval: this.rowAddInterval,
        activeColorCount: this.activeColorCount,
        shotSpeedMultiplier: this.shotSpeedMultiplier
      };
    }
  }

  /**
   * Smart Bubble Queue:
   * - Only chooses from colors currently present on the board (never cleared colors).
   * - When the player is struggling, increases the chance of picking a color that can
   *   immediately create a 3+ match on an exposed frontier cell.
   * - Keeps a fair, slightly unpredictable feel.
   */
  function chooseNextBubbleColor(grid, adaptiveAI) {
    const colorCounts = new Map();

    for (let r = 0; r < grid.rows; r++) {
      const cols = grid.getColsInRow(r);
      for (let c = 0; c < cols; c++) {
        const cell = grid.cells[r][c];
        if (cell) {
          colorCounts.set(cell.colorIndex, (colorCounts.get(cell.colorIndex) || 0) + 1);
        }
      }
    }

    const presentColors = Array.from(colorCounts.keys());
    if (presentColors.length === 0) {
      // Board is empty — pick from active colors
      const count = adaptiveAI ? adaptiveAI.activeColorCount : 5;
      return Math.floor(Math.random() * count);
    }

    if (presentColors.length === 1) {
      return presentColors[0];
    }

    // Find colors that have exposed pairs/clusters on the lower frontier (helpful shots)
    const helpfulColors = new Set();
    for (let r = grid.rows - 1; r >= 0; r--) {
      const cols = grid.getColsInRow(r);
      for (let c = 0; c < cols; c++) {
        const cell = grid.cells[r][c];
        if (!cell) continue;
        const neighbors = grid.getNeighbors(r, c);
        let hasEmptyNeighbor = false;
        let hasSameColorNeighbor = false;
        for (let i = 0; i < neighbors.length; i++) {
          const [nr, nc] = neighbors[i];
          const nCell = grid.cells[nr] && grid.cells[nr][nc];
          if (!nCell) hasEmptyNeighbor = true;
          else if (nCell.colorIndex === cell.colorIndex) hasSameColorNeighbor = true;
        }
        if (hasEmptyNeighbor && hasSameColorNeighbor) {
          helpfulColors.add(cell.colorIndex);
        }
      }
    }

    const struggling = adaptiveAI ? adaptiveAI.isStruggling() : false;
    const helpfulList = Array.from(helpfulColors).filter((c) => colorCounts.has(c));

    // If player is struggling and helpful colors exist, 65% chance to deal a helpful color
    if (struggling && helpfulList.length > 0 && Math.random() < 0.65) {
      return helpfulList[Math.floor(Math.random() * helpfulList.length)];
    }

    // Otherwise, 30% chance to pick a helpful color for flow, 70% weighted by board presence
    if (helpfulList.length > 0 && Math.random() < 0.3) {
      return helpfulList[Math.floor(Math.random() * helpfulList.length)];
    }

    // Weighted random among present colors
    let totalWeight = 0;
    const weights = presentColors.map((colorIdx) => {
      const w = Math.sqrt(colorCounts.get(colorIdx));
      totalWeight += w;
      return w;
    });

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < presentColors.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return presentColors[i];
    }

    return presentColors[0];
  }

  // Expose public API on window.PopOrbitAI
  global.PopOrbitAI = {
    simulateShotTrajectory,
    evaluateShotOutcome,
    findBestShot,
    AdaptiveDifficulty,
    chooseNextBubbleColor
  };
})(window);
