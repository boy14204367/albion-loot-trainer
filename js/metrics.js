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
  }

  startNewRound(targetValidCount) {
    this.roundTargetCount = targetValidCount;
    this.roundPickedCount = 0;
    this.roundStartMs = null;
    this.roundFinished = false;
    this.roundPausedAccumMs = 0;
    if (this.isPaused) {
      this.pauseStartMs = performance.now();
    } else {
      this.pauseStartMs = null;
    }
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
  }

  recordValidPickup() {
    this.markActivity();
    this.totalValidPickups += 1;
    this.roundPickedCount += 1;
  }

  recordTrashPickup() {
    this.markActivity();
    this.totalTrashPicked += 1;
  }

  recordDragSlip() {
    this.markActivity();
    this.totalDragSlips += 1;
  }

  recordDragOut(confirmed) {
    this.markActivity();
    this.totalDragOut += 1;
    if (confirmed) this.totalConfirmedDestroy += 1;
  }

  recordMissedShift() {
    this.markActivity();
    this.totalMissedShift += 1;
  }

  recordEmptyClick() {
    this.markActivity();
    this.totalEmptyClicks += 1;
  }

  finishRound() {
    if (this.roundFinished) return 0;
    this.roundFinished = true;
    this.completedRounds += 1;
    const now = performance.now();
    const roundMs = this.roundStartMs ? Math.max(0, now - this.roundStartMs - this.getPausedMsNow(now)) : 0;
    this.activeElapsedMs += roundMs;
    this.roundPausedAccumMs = 0;
    if (this.isPaused) this.pauseStartMs = now;
    return roundMs;
  }

  getLiveElapsedMs() {
    if (this.roundFinished || this.roundStartMs === null) {
      return this.activeElapsedMs;
    }
    const now = performance.now();
    return this.activeElapsedMs + Math.max(0, now - this.roundStartMs - this.getPausedMsNow(now));
  }

  getCurrentRoundMs() {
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
    const avgMsPerItem =
      this.totalValidPickups > 0 && elapsedMs > 0 ? elapsedMs / this.totalValidPickups : 0;
    const itemsPerSec = elapsedSec > 0 ? this.totalValidPickups / elapsedSec : 0;

    const avgDrift =
      this.clickDrifts.length > 0
        ? this.clickDrifts.reduce((a, b) => a + b, 0) / this.clickDrifts.length
        : 0;
    const maxDrift = this.clickDrifts.length > 0 ? Math.max(...this.clickDrifts) : 0;

    return {
      completedRounds: this.completedRounds,
      roundPicked: this.roundPickedCount,
      roundTarget: this.roundTargetCount,
      elapsedMs,
      avgMsPerItem,
      itemsPerSec,
      accuracy,
      totalValidPickups: this.totalValidPickups,
      totalTrashPicked: this.totalTrashPicked,
      totalDragSlips: this.totalDragSlips,
      totalDragOut: this.totalDragOut,
      totalConfirmedDestroy: this.totalConfirmedDestroy,
      totalMissedShift: this.totalMissedShift,
      totalEmptyClicks: this.totalEmptyClicks,
      avgDrift,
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
