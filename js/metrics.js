// 训练统计、点击按压微移遥测与本地最好成绩持久化
const BEST_KEY = "albion_loot_trainer_best_v1";

export function computeValueWeight(silverVal) {
  const v = Math.max(0, Number(silverVal) || 0);
  return Math.pow(Math.log(1 + v / 15000), 1.5);
}

const PRIORITY_DECAY_EXP = 0.7; // d(k) = (k + 1)^(-0.7) for 0-based k
const DECENT_GEAR_MIN_VAL = 100_000; // >=10万(如 6.0/6.1/7.0 装备)顺手带走并在随后几下内收掉同页巨货可回补满分
const OFFSCREEN_JUNK_CAP_VAL = 85_000; // 非当前页物品最高仅提示跳过 <8.5万 的破烂(如运货佬T4平装)，绝不跨页卡正经装备
const OFFSCREEN_CARGO_MIN_VAL = 600_000;
const OFFSCREEN_NOTCH_DECAY = 0.12;
const SAME_PAGE_BASE_MULT = 3.0; // 同页跨格跳过倍数 = 3.0 + 2.5 * detour (紧挨 5.5x，隔2格 8x，跨页对角 ~11.5x)
const SAME_PAGE_DIST_MULT = 2.5;
const SWEEP_RECOVERY_WINDOW = 8; // 顺手扫完同页(最多8锤内)收掉大件即可回补前序正经装备点击
const PRIORITY_PENALTY_EXP = 1.35;
const UNIFORM_BAG_SPREAD_MIN = 0.35;

export class MetricsTracker {
  constructor() {
    this.bestRecords = this.loadBest();
    this.resetSession();
  }

  loadBest() {
    try {
      return JSON.parse(localStorage.getItem(BEST_KEY) || "{}");
    } catch {
      return {};
    }
  }

  saveBest() {
    try {
      localStorage.setItem(BEST_KEY, JSON.stringify(this.bestRecords));
    } catch {
      // ignore quota errors
    }
  }

  resetSession() {
    this.sessionStartMs = null;
    this.completedRounds = 0;
    this.totalValidPickups = 0;
    this.totalTrashPicked = 0;
    this.totalDragSlips = 0;
    this.totalDragOut = 0;
    this.totalConfirmedDestroy = 0;
    this.totalMissedShift = 0;
    this.totalEmptyClicks = 0;
    this.clickDrifts = []; // 成功/点内释放时的 maxDrift(px)
    this.holdDurations = []; // ms
    this.activeElapsedMs = 0; // 仅计已开始操作后的累积毫秒
    this.roundTargetCount = 0;
    this.roundPickedCount = 0;
    this.roundStartMs = null;
    this.roundFinished = false;
    this.isPaused = false;
    this.pauseStartMs = null;
    this.roundPausedAccumMs = 0;
    this.lastGrade = null;
    this.lastGradeInfo = null;
    this.resetRoundTelemetry();
  }

  resetRoundTelemetry() {
    this.roundValidPickups = 0;
    this.roundTrashPicked = 0;
    this.roundDragSlips = 0;
    this.roundDragOut = 0;
    this.roundMissedShift = 0;
    this.roundEmptyClicks = 0;
    this.roundClickDrifts = [];
    this.roundHoldDurations = [];
    this.roundTotalRows = 4;
    this.roundImmediateStart = false;
    this.roundTimeLimitMs = 0;
    this.lastFinishedRoundMs = 0;
    this.roundValidSlots = [];
    this.roundPickedIndices = new Set();
    this.roundSeenRows = new Set([0, 1, 2, 3]);
    this.currentVisibleRows = new Set([0, 1, 2, 3]);
    this.roundMaxSeenRow = 3;
    this.roundBpCap = 48;
    this.roundPickupQualities = [];
    this.lastPickedIndex = null;
  }

  startNewRound(
    targetValidCount,
    { immediateStart = false, totalRows = 4, timeLimitMs = 0, validSlots = [], bpFreeSlots = 48 } = {}
  ) {
    this.roundTargetCount = targetValidCount;
    this.roundPickedCount = 0;
    this.roundFinished = false;
    this.roundPausedAccumMs = 0;
    this.resetRoundTelemetry();
    this.roundTotalRows = totalRows || 4;
    this.roundImmediateStart = Boolean(immediateStart);
    this.roundTimeLimitMs = Math.max(0, Number(timeLimitMs) || 0);
    this.roundBpCap = Math.max(1, Number(bpFreeSlots) || 48);
    this.roundValidSlots = Array.isArray(validSlots)
      ? validSlots.map((s) => {
          const val = Math.max(0, Number(s.value) || 0);
          return {
            index: Number(s.index),
            row: Math.floor(Number(s.index) / 4),
            value: val,
            weight: computeValueWeight(val),
          };
        })
      : [];

    const now = performance.now();
    if (this.roundImmediateStart) {
      if (this.sessionStartMs === null) this.sessionStartMs = now;
      this.roundStartMs = now;
    } else {
      this.roundStartMs = null;
    }
    this.pauseStartMs = this.isPaused ? now : null;
  }

  updateVisibleRows(rowIndices) {
    if (!rowIndices) return;
    const next = new Set();
    for (const r of rowIndices) {
      if (typeof r === "number" && r >= 0) {
        next.add(r);
        this.roundSeenRows.add(r);
        if (r > this.roundMaxSeenRow) this.roundMaxSeenRow = r;
      }
    }
    if (next.size > 0) {
      this.currentVisibleRows = next;
    }
  }

  markRowsSeen(rowIndices) {
    this.updateVisibleRows(rowIndices);
  }

  expandRoundBpCap(freeSlots) {
    const cap = this.roundValidPickups + Math.max(0, Number(freeSlots) || 0);
    if (cap > this.roundBpCap) this.roundBpCap = cap;
  }

  markLootSlotRemoved(lootIdx) {
    if (typeof lootIdx === "number") {
      this.roundPickedIndices.add(lootIdx);
    }
  }

  armImmediateRoundNow() {
    const now = performance.now();
    if (this.sessionStartMs === null) this.sessionStartMs = now;
    this.roundStartMs = now;
    this.roundImmediateStart = true;
    this.roundPausedAccumMs = 0;
    this.pauseStartMs = this.isPaused ? now : null;
  }

  pause() {
    if (this.isPaused) return;
    this.isPaused = true;
    this.pauseStartMs = performance.now();
  }

  resume() {
    if (!this.isPaused) return;
    const now = performance.now();
    if (this.roundStartMs !== null && this.pauseStartMs !== null) {
      this.roundPausedAccumMs += Math.max(0, now - this.pauseStartMs);
    }
    this.isPaused = false;
    this.pauseStartMs = null;
  }

  getPausedMsNow(now) {
    if (this.roundStartMs === null) return 0;
    const activePause = this.isPaused && this.pauseStartMs !== null ? Math.max(0, now - this.pauseStartMs) : 0;
    return this.roundPausedAccumMs + activePause;
  }

  markActivity() {
    const now = performance.now();
    if (this.sessionStartMs === null) this.sessionStartMs = now;
    if (this.roundStartMs === null) this.roundStartMs = now;
  }

  recordClickDrift(driftPx, holdMs) {
    this.clickDrifts.push(driftPx);
    this.holdDurations.push(holdMs);
    this.roundClickDrifts.push(driftPx);
    this.roundHoldDurations.push(holdMs);
  }

  recordValidPickup(lootIdx = null) {
    this.markActivity();
    this.totalValidPickups += 1;
    this.roundPickedCount += 1;
    this.roundValidPickups += 1;

    if (typeof lootIdx === "number" && this.roundValidSlots.length > 0) {
      const clickedRow = Math.floor(lootIdx / 4);
      const clickedCol = lootIdx % 4;
      if (!this.currentVisibleRows.has(clickedRow)) {
        const startR = Math.max(0, clickedRow - 3);
        const inferred = [];
        for (let r = startR; r <= Math.max(startR + 3, clickedRow); r++) inferred.push(r);
        this.updateVisibleRows(inferred);
      } else {
        this.roundSeenRows.add(clickedRow);
        if (clickedRow > this.roundMaxSeenRow) this.roundMaxSeenRow = clickedRow;
      }

      const pickedSlot = this.roundValidSlots.find((s) => s.index === lootIdx);
      if (pickedSlot) {
        const prevIdx = this.lastPickedIndex;
        const prevRow = prevIdx !== null ? Math.floor(prevIdx / 4) : null;
        const prevCol = prevIdx !== null ? prevIdx % 4 : null;
        const dPrevHere =
          prevRow !== null ? Math.hypot(clickedRow - prevRow, clickedCol - prevCol) : null;
        const visMaxRow = Math.max(...this.currentVisibleRows, 3);

        let maxReqVal = pickedSlot.value;
        const threats = [];

        for (const s of this.roundValidSlots) {
          if (s.index === lootIdx || this.roundPickedIndices.has(s.index)) continue;
          const rj = s.row;
          const cj = s.index % 4;
          let reqVal = 0;

          if (this.currentVisibleRows.has(rj)) {
            // 仅在同一页且价值跨度非常大(按鼠标顺手绕路距离需要 5.5x ~ 12x+ 跨度)时才要求跳点
            const dij = Math.hypot(rj - clickedRow, cj - clickedCol);
            const detour =
              dPrevHere !== null && dPrevHere <= 2.5
                ? Math.max(0.6, Math.hypot(rj - prevRow, cj - prevCol) - dPrevHere + 1.0)
                : Math.max(1.0, dij);
            const skipMult = SAME_PAGE_BASE_MULT + SAME_PAGE_DIST_MULT * detour;
            reqVal = s.value / skipMult;
          } else if (rj > visMaxRow && s.value >= OFFSCREEN_CARGO_MIN_VAL) {
            // 未显示在当前页：最多只惩罚死磕 <8.5万 破烂平装/杂物不滚轮，绝不跨页惩罚 6.0/6.1/7.0 等正经装备
            const notches = Math.max(1, Math.ceil((rj - visMaxRow) / 2));
            reqVal = Math.min(
              OFFSCREEN_JUNK_CAP_VAL,
              (s.value / 10) * Math.exp(-OFFSCREEN_NOTCH_DECAY * notches)
            );
          }

          if (reqVal > pickedSlot.value) {
            threats.push({ index: s.index, reqVal });
            if (reqVal > maxReqVal) maxReqVal = reqVal;
          }
        }

        this.roundPickedIndices.add(lootIdx);
        this.lastPickedIndex = lootIdx;

        // 顺手连扫回补：若前几锤顺手带走了 >=10万 的正经装备(如6.0/6.1/7.0)，随后把同页那件巨货也收进了包，则回补前序点击得分
        const startRec = Math.max(0, this.roundPickupQualities.length - SWEEP_RECOVERY_WINDOW);
        for (let p = startRec; p < this.roundPickupQualities.length; p++) {
          const rec = this.roundPickupQualities[p];
          if (rec.value >= DECENT_GEAR_MIN_VAL && rec.threats && rec.threats.length > 0) {
            rec.threats = rec.threats.filter((t) => t.index !== lootIdx);
            const remMax = rec.threats.reduce((m, t) => Math.max(m, t.reqVal), rec.value);
            const newQ =
              remMax <= rec.value
                ? 1
                : Math.pow(
                    Math.max(0, computeValueWeight(rec.value) / Math.max(1e-6, computeValueWeight(remMax))),
                    PRIORITY_PENALTY_EXP
                  );
            if (newQ > rec.qk) rec.qk = Math.min(1, newQ);
          }
        }

        const qk =
          maxReqVal <= pickedSlot.value
            ? 1
            : Math.min(
                1,
                Math.pow(
                  Math.max(0, pickedSlot.weight / Math.max(1e-6, computeValueWeight(maxReqVal))),
                  PRIORITY_PENALTY_EXP
                )
              );

        this.roundPickupQualities.push({
          index: lootIdx,
          value: pickedSlot.value,
          weight: pickedSlot.weight,
          benchmark: computeValueWeight(maxReqVal),
          qk,
          threats,
        });
      } else {
        this.roundPickupQualities.push({ index: lootIdx, value: 0, weight: 0, benchmark: 0, qk: 1, threats: [] });
      }
    } else {
      this.roundPickupQualities.push({ index: -1, value: 0, weight: 0, benchmark: 0, qk: 1, threats: [] });
    }
  }

  recordTrashPickup() {
    this.markActivity();
    this.totalTrashPicked += 1;
    this.roundTrashPicked += 1;
  }

  recordDragSlip() {
    this.markActivity();
    this.totalDragSlips += 1;
    this.roundDragSlips += 1;
  }

  recordDragOut(confirmed) {
    this.markActivity();
    this.totalDragOut += 1;
    this.roundDragOut += 1;
    if (confirmed) this.totalConfirmedDestroy += 1;
  }

  recordMissedShift() {
    this.markActivity();
    this.totalMissedShift += 1;
    this.roundMissedShift += 1;
  }

  recordEmptyClick() {
    this.markActivity();
    this.totalEmptyClicks += 1;
    this.roundEmptyClicks += 1;
  }

  finishRound(forcedRoundMs = null) {
    if (this.roundFinished) return this.lastFinishedRoundMs;
    this.roundFinished = true;
    this.completedRounds += 1;
    const now = performance.now();
    let roundMs = this.roundStartMs !== null ? Math.max(0, now - this.roundStartMs - this.getPausedMsNow(now)) : 0;
    if (forcedRoundMs !== null) {
      roundMs = Math.max(0, Number(forcedRoundMs));
    } else if (this.roundTimeLimitMs > 0) {
      roundMs = Math.min(roundMs, this.roundTimeLimitMs);
    }
    this.activeElapsedMs += roundMs;
    this.lastFinishedRoundMs = roundMs;
    this.roundPausedAccumMs = 0;
    if (this.isPaused) this.pauseStartMs = now;
    return roundMs;
  }

  _isUniformValueBag() {
    if (this.roundValidSlots.length <= 1) return true;
    let maxW = -Infinity;
    let minW = Infinity;
    for (const s of this.roundValidSlots) {
      if (s.weight > maxW) maxW = s.weight;
      if (s.weight < minW) minW = s.weight;
    }
    return maxW - minW < UNIFORM_BAG_SPREAD_MIN;
  }

  getLivePriorityRatio() {
    const n = this.roundPickupQualities.length;
    if (n <= 0) return 0;
    if (this._isUniformValueBag()) return 1;
    let num = 0;
    let den = 0;
    for (let k = 0; k < n; k++) {
      const dk = Math.pow(k + 1, -PRIORITY_DECAY_EXP);
      num += dk * this.roundPickupQualities[k].qk;
      den += dk;
    }
    return den > 0 ? Math.max(0, Math.min(1, num / den)) : 1;
  }

  computeRoundPriorityRatio() {
    const n = this.roundPickupQualities.length;
    if (n <= 0) return 0;
    const availSlots = Math.max(1, this.roundValidSlots.length - this.roundDragOut);
    const bagCap = Math.min(availSlots, this.roundBpCap);
    const limitSec = (this.roundTimeLimitMs || 0) / 1000;
    const kFloor = limitSec > 0 ? Math.ceil(2.2 * limitSec) : bagCap;
    const targetK = Math.max(1, Math.min(bagCap, Math.max(n, kFloor)));

    if (this._isUniformValueBag()) {
      let numU = 0;
      let denU = 0;
      for (let k = 0; k < targetK; k++) {
        const dk = Math.pow(k + 1, -PRIORITY_DECAY_EXP);
        if (k < n) numU += dk;
        denU += dk;
      }
      return denU > 0 ? Math.max(0, Math.min(1, numU / denU)) : 1;
    }

    let num = 0;
    for (let k = 0; k < n; k++) {
      num += Math.pow(k + 1, -PRIORITY_DECAY_EXP) * this.roundPickupQualities[k].qk;
    }
    let den = 0;
    for (let k = 0; k < targetK; k++) {
      den += Math.pow(k + 1, -PRIORITY_DECAY_EXP);
    }
    return den > 0 ? Math.max(0, Math.min(1, num / den)) : 1;
  }

  evaluateRoundGrade({ reason = "cleared", thresholdPx = 20 } = {}) {
    const N = this.roundValidPickups;
    const roundMs = this.lastFinishedRoundMs || 0;
    if (N <= 0) {
      const zero = {
        grade: "C",
        totalScore: 0,
        speedScore: 0,
        priorityScore: 0,
        priorityRatio: 0,
        precisionScore: 0,
        stabilityScore: 0,
        effRate: 0,
        roundMs,
        picked: 0,
        reason,
      };
      this.lastGrade = "C";
      this.lastGradeInfo = zero;
      return zero;
    }

    const tSec = Math.max(0.2, roundMs / 1000);
    // 立即开表模式下扣除 ~0.35s 人类首眼扫视反应时间
    const tEff = this.roundImmediateStart ? Math.max(0.12 * N, tSec - 0.35) : Math.max(0.12 * N, tSec);
    const rowFactor = 1 + Math.max(0, (this.roundTotalRows || 4) - 4) * 0.015;
    const effRate = (N / tEff) * rowFactor;

    // 1. 分段线性手速分 (0..400)
    const speedAnchors = [
      [0, 0],
      [1.2, 64],
      [2.0, 140],
      [2.8, 224],
      [3.5, 296],
      [4.2, 360],
      [4.8, 400],
    ];
    let speedScore = 400;
    for (let i = 1; i < speedAnchors.length; i++) {
      const [x0, y0] = speedAnchors[i - 1];
      const [x1, y1] = speedAnchors[i];
      if (effRate <= x1) {
        speedScore = y0 + ((effRate - x0) / (x1 - x0)) * (y1 - y0);
        break;
      }
    }

    // 2. 高价值优先拾取分 (0..180)
    const priorityRatio = this.computeRoundPriorityRatio();
    const rawPriority = 180 * priorityRatio;

    // 3. 分级权重精准分 (0..270)：空点/滑手适度减轻，保留废品与核心评级区分度
    const weightedErr =
      1.25 * this.roundDragSlips +
      2.2 * this.roundTrashPicked +
      2.1 * this.roundDragOut +
      0.65 * this.roundMissedShift +
      0.48 * this.roundEmptyClicks;
    const rawPrecision = 270 * Math.exp(-3.0 * (weightedErr / N));

    // 4. 稳定性分 (0..150): 微移均值+P90 余量 (110) + 按压干脆度 (40)
    const drifts = this.roundClickDrifts;
    const holds = this.roundHoldDurations;
    const thr = Math.max(4, thresholdPx || 20);
    let driftScore = 92;
    if (drifts.length > 0) {
      const avgD = drifts.reduce((a, b) => a + b, 0) / drifts.length;
      const sorted = [...drifts].sort((a, b) => a - b);
      const p90D = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      const avgScore = avgD <= 0.22 * thr ? 64 : Math.max(0, 64 * (1 - (avgD - 0.22 * thr) / (0.68 * thr)));
      const p90Score = p90D <= 0.45 * thr ? 46 : Math.max(0, 46 * (1 - (p90D - 0.45 * thr) / (0.55 * thr)));
      driftScore = avgScore + p90Score;
    }
    let holdScore = 32;
    if (holds.length > 0) {
      const avgH = holds.reduce((a, b) => a + b, 0) / holds.length;
      holdScore = avgH <= 75 ? 40 : Math.max(8, 40 - ((avgH - 75) / 120) * 32);
    }
    const rawStability = driftScore + holdScore;

    // 防止只捡 1~2 件极慢操作凭 0 失误刷高分
    const tempoFactor = Math.max(0.25, Math.min(1, effRate / 2.2));
    const priorityScore = rawPriority * tempoFactor;
    const precisionScore = rawPrecision * tempoFactor;
    const stabilityScore = rawStability * tempoFactor;
    const totalScore = Math.round(speedScore + priorityScore + precisionScore + stabilityScore);

    let grade = "C";
    if (
      totalScore >= 910 &&
      priorityRatio >= 0.8 &&
      this.roundTrashPicked === 0 &&
      this.roundDragSlips === 0 &&
      this.roundDragOut === 0
    ) {
      grade = "SSS";
    } else if (totalScore >= 815 && this.roundTrashPicked === 0 && this.roundDragOut === 0) {
      grade = "SS";
    } else if (totalScore >= 700) {
      grade = "S";
    } else if (totalScore >= 560) {
      grade = "A";
    } else if (totalScore >= 400) {
      grade = "B";
    }

    const info = {
      grade,
      totalScore,
      speedScore: Math.round(speedScore),
      priorityScore: Math.round(priorityScore),
      priorityRatio: Number(priorityRatio.toFixed(3)),
      precisionScore: Math.round(precisionScore),
      stabilityScore: Math.round(stabilityScore),
      effRate: Number(effRate.toFixed(2)),
      roundMs: Math.round(roundMs),
      picked: N,
      reason,
    };
    this.lastGrade = grade;
    this.lastGradeInfo = info;
    return info;
  }

  getLiveElapsedMs() {
    if (this.roundFinished || this.roundStartMs === null) {
      return this.activeElapsedMs;
    }
    const now = performance.now();
    return this.activeElapsedMs + Math.max(0, now - this.roundStartMs - this.getPausedMsNow(now));
  }

  getCurrentRoundMs() {
    if (this.roundFinished) return this.lastFinishedRoundMs || 0;
    if (this.roundStartMs === null) return 0;
    const now = performance.now();
    return Math.max(0, now - this.roundStartMs - this.getPausedMsNow(now));
  }

  getSummary() {
    const elapsedMs = this.getLiveElapsedMs();
    const elapsedSec = elapsedMs / 1000;
    const errors =
      this.totalTrashPicked +
      this.totalDragSlips +
      this.totalDragOut +
      this.totalMissedShift +
      this.totalEmptyClicks;
    const totalAttempts = this.totalValidPickups + errors;
    const accuracy = totalAttempts > 0 ? (this.totalValidPickups / totalAttempts) * 100 : 100;

    const roundElapsedMs = this.getCurrentRoundMs();
    const roundElapsedSec = roundElapsedMs / 1000;
    const roundErrors =
      this.roundTrashPicked +
      this.roundDragSlips +
      this.roundDragOut +
      this.roundMissedShift +
      this.roundEmptyClicks;
    const roundAttempts = this.roundValidPickups + roundErrors;
    const roundAccuracy = roundAttempts > 0 ? (this.roundValidPickups / roundAttempts) * 100 : 100;
    const roundItemsPerSec = roundElapsedSec > 0 ? this.roundValidPickups / roundElapsedSec : 0;

    const avgMsPerItem =
      this.totalValidPickups > 0 && elapsedMs > 0 ? elapsedMs / this.totalValidPickups : 0;
    const itemsPerSec = elapsedSec > 0 ? this.totalValidPickups / elapsedSec : 0;

    const avgDrift =
      this.clickDrifts.length > 0
        ? this.clickDrifts.reduce((a, b) => a + b, 0) / this.clickDrifts.length
        : 0;
    const roundAvgDrift =
      this.roundClickDrifts.length > 0
        ? this.roundClickDrifts.reduce((a, b) => a + b, 0) / this.roundClickDrifts.length
        : 0;
    const maxDrift = this.clickDrifts.length > 0 ? Math.max(...this.clickDrifts) : 0;
    const roundPriorityPct =
      this.roundValidPickups > 0
        ? (this.roundFinished ? this.computeRoundPriorityRatio() : this.getLivePriorityRatio()) * 100
        : null;

    return {
      completedRounds: this.completedRounds,
      roundPicked: this.roundPickedCount,
      roundTarget: this.roundTargetCount,
      elapsedMs,
      roundElapsedMs,
      avgMsPerItem,
      itemsPerSec,
      roundItemsPerSec,
      roundAccuracy,
      accuracy,
      roundPriorityPct,
      totalValidPickups: this.totalValidPickups,
      totalTrashPicked: this.totalTrashPicked,
      totalDragSlips: this.totalDragSlips,
      totalDragOut: this.totalDragOut,
      totalConfirmedDestroy: this.totalConfirmedDestroy,
      totalMissedShift: this.totalMissedShift,
      totalEmptyClicks: this.totalEmptyClicks,
      roundValidPickups: this.roundValidPickups,
      roundTrashPicked: this.roundTrashPicked,
      roundDragSlips: this.roundDragSlips,
      roundDragOut: this.roundDragOut,
      roundMissedShift: this.roundMissedShift,
      roundEmptyClicks: this.roundEmptyClicks,
      avgDrift,
      roundAvgDrift,
      maxDrift,
    };
  }

  tryUpdateBest(modeKey) {
    const s = this.getSummary();
    if (s.totalValidPickups <= 0 || s.elapsedMs <= 0) return false;
    const prev = this.bestRecords[modeKey];
    if (!prev || s.avgMsPerItem < prev.avgMsPerItem) {
      this.bestRecords[modeKey] = {
        avgMsPerItem: Math.round(s.avgMsPerItem),
        accuracy: Number(s.accuracy.toFixed(1)),
        elapsedMs: Math.round(s.elapsedMs),
        updatedAt: Date.now(),
      };
      this.saveBest();
      return true;
    }
    return false;
  }
}
