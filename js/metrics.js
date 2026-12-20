// 训练统计、点击按压微移遥测与本地最好成绩持久化
const BEST_KEY = "albion_loot_trainer_best_v1";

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
  }

  startNewRound(targetValidCount, { immediateStart = false, totalRows = 4, timeLimitMs = 0 } = {}) {
    this.roundTargetCount = targetValidCount;
    this.roundPickedCount = 0;
    this.roundFinished = false;
    this.roundPausedAccumMs = 0;
    this.resetRoundTelemetry();
    this.roundTotalRows = totalRows || 4;
    this.roundImmediateStart = Boolean(immediateStart);
    this.roundTimeLimitMs = Math.max(0, Number(timeLimitMs) || 0);

    const now = performance.now();
    if (this.roundImmediateStart) {
      if (this.sessionStartMs === null) this.sessionStartMs = now;
      this.roundStartMs = now;
    } else {
      this.roundStartMs = null;
    }
    this.pauseStartMs = this.isPaused ? now : null;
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

  recordValidPickup() {
    this.markActivity();
    this.totalValidPickups += 1;
    this.roundPickedCount += 1;
    this.roundValidPickups += 1;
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

  evaluateRoundGrade({ reason = "cleared", thresholdPx = 20 } = {}) {
    const N = this.roundValidPickups;
    const roundMs = this.lastFinishedRoundMs || 0;
    if (N <= 0) {
      const zero = {
        grade: "C",
        totalScore: 0,
        speedScore: 0,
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

    // 分段线性手速分 (0..500)
    const speedAnchors = [
      [0, 0],
      [1.5, 85],
      [2.5, 175],
      [3.3, 260],
      [4.1, 355],
      [4.9, 445],
      [5.5, 500],
    ];
    let speedScore = 500;
    for (let i = 1; i < speedAnchors.length; i++) {
      const [x0, y0] = speedAnchors[i - 1];
      const [x1, y1] = speedAnchors[i];
      if (effRate <= x1) {
        speedScore = y0 + ((effRate - x0) / (x1 - x0)) * (y1 - y0);
        break;
      }
    }

    // 分级权重精准分 (0..320)：空点/滑手适度减轻，保留废品与核心评级区分度
    const weightedErr =
      1.25 * this.roundDragSlips +
      2.2 * this.roundTrashPicked +
      2.1 * this.roundDragOut +
      0.65 * this.roundMissedShift +
      0.48 * this.roundEmptyClicks;
    const rawPrecision = 320 * Math.exp(-3.0 * (weightedErr / N));

    // 稳定性分 (0..180): 微移均值+P90 余量 (130) + 按压干脆度 (50)
    const drifts = this.roundClickDrifts;
    const holds = this.roundHoldDurations;
    const thr = Math.max(4, thresholdPx || 20);
    let driftScore = 110;
    if (drifts.length > 0) {
      const avgD = drifts.reduce((a, b) => a + b, 0) / drifts.length;
      const sorted = [...drifts].sort((a, b) => a - b);
      const p90D = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      const avgScore = avgD <= 0.22 * thr ? 75 : Math.max(0, 75 * (1 - (avgD - 0.22 * thr) / (0.68 * thr)));
      const p90Score = p90D <= 0.45 * thr ? 55 : Math.max(0, 55 * (1 - (p90D - 0.45 * thr) / (0.55 * thr)));
      driftScore = avgScore + p90Score;
    }
    let holdScore = 40;
    if (holds.length > 0) {
      const avgH = holds.reduce((a, b) => a + b, 0) / holds.length;
      holdScore = avgH <= 75 ? 50 : Math.max(10, 50 - ((avgH - 75) / 120) * 40);
    }
    const rawStability = driftScore + holdScore;

    // 防止只捡 1~2 件极慢操作凭 0 失误刷高分
    const tempoFactor = Math.max(0.25, Math.min(1, effRate / 2.4));
    const precisionScore = rawPrecision * tempoFactor;
    const stabilityScore = rawStability * tempoFactor;
    const totalScore = Math.round(speedScore + precisionScore + stabilityScore);

    let grade = "C";
    if (totalScore >= 910 && this.roundTrashPicked === 0 && this.roundDragSlips === 0 && this.roundDragOut === 0) {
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
