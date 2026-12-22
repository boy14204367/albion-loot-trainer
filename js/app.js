import {
  getCategoryLabel,
  getItemName,
  getProfileLabel,
  getQualityLabel,
  getSubtagLabel,
  getText,
} from "./i18n.js";
import { SoundEngine } from "./audio.js";
import { LootGenerator, PROFILE_SUBTAGS } from "./generator.js";
import { LootInputEngine, bindShiftSafeScroll } from "./input-engine.js";
import { MetricsTracker } from "./metrics.js";

const SETTINGS_KEY = "albion_loot_settings_v1";
const BACKPACK_CAPACITY = 48; // 固定 4 列 x 12 行
const TIME_LIMIT_STEPS = [3, 5, 10, 0];
const NEXT_BAG_BUFFER_SIZE = 2;
const ICON_RETENTION_LIMIT = 240;
const PRELOAD_WAIT_CAP_MS = 240;
const INITIAL_PRELOAD_WAIT_CAP_MS = 450;

const DEFAULT_SETTINGS = {
  lang: "zh", // zh | en
  mode: "pvp", // pvp | chest
  profile: "mixed", // mixed | solo | ava_7v7 | gank
  subTagsByProfile: { solo: [], gank: [] },
  drillMode: "endless", // endless | manual
  timeLimitSec: 0, // 0(无限) | 3 | 5 | 10
  autoClearBp: true,
  trashRate: 0.4,
  dragThresholdPx: 20,
  hudScale: 1.0,
  showTooltip: true,
  showDriftVector: true,
  soundEnabled: true,
  soundVolume: 0.85,
};

// 右侧三套固定配装（装备全 8.3 银边 q4，消耗品无品质边框）
const PLAYER_LOADOUT_PRESETS = {
  solo_1v1: {
    Bag: { id: "T8_BAG@3", count: 1 },
    Head: { id: "T8_HEAD_LEATHER_MORGANA@3", count: 1 },
    Cape: { id: "T8_CAPEITEM_SMUGGLER@3", count: 1 },
    MainHand: { id: "T8_2H_DUALSICKLE_UNDEAD@3", count: 1 },
    Armor: { id: "T8_ARMOR_LEATHER_SET1@3", count: 1 },
    OffHand: null,
    Potion: { id: "T6_POTION_HEAL@3", count: 10 },
    Shoes: { id: "T8_SHOES_CLOTH_AVALON@3", count: 1 },
    Food: { id: "T8_MEAL_STEW_FISH@3", count: 10 },
    Mount: { id: "T8_MOUNT_HORSE", count: 1 },
  },
  group_7v7: {
    Bag: { id: "T8_BAG@3", count: 1 },
    Head: { id: "T8_HEAD_LEATHER_AVALON@3", count: 1 },
    Cape: { id: "T8_CAPEITEM_FW_BRIDGEWATCH@3", count: 1 },
    MainHand: { id: "T8_2H_HAMMER@3", count: 1 },
    Armor: { id: "T8_ARMOR_PLATE_KEEPER@3", count: 1 },
    OffHand: null,
    Potion: { id: "T8_POTION_TORNADO", count: 5 },
    Shoes: { id: "T8_SHOES_CLOTH_HELL@3", count: 1 },
    Food: { id: "T8_MEAL_SANDWICH_AVALON@3", count: 10 },
    Mount: { id: "T8_MOUNT_ARMORED_HORSE", count: 1 },
  },
  gank: {
    Bag: { id: "T8_BAG@3", count: 1 },
    Head: { id: "T8_HEAD_CLOTH_HELL@3", count: 1 },
    Cape: { id: "T8_CAPEITEM_FW_BRIDGEWATCH@3", count: 1 },
    MainHand: { id: "T8_2H_DUALAXE_KEEPER@3", count: 1 },
    Armor: { id: "T8_ARMOR_LEATHER_SET3@3", count: 1 },
    OffHand: null,
    Potion: { id: "T8_POTION_COOLDOWN@3", count: 10 },
    Shoes: { id: "T8_SHOES_CLOTH_ROYAL@3", count: 1 },
    Food: { id: "T8_MEAL_STEW@3", count: 10 },
    Mount: { id: "T8_MOUNT_COUGAR_KEEPER@1", count: 1 },
  },
};

const TIER_ROMAN = { 1: "I", 2: "II", 3: "III", 4: "IV", 5: "V", 6: "VI", 7: "VII", 8: "VIII" };

function formatSilver(val) {
  const n = Math.round(val);
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)} m`;
  return n.toLocaleString("en-US");
}

class AlbionLootApp {
  constructor() {
    this.settings = this.loadSettings();
    this.sound = new SoundEngine();
    this.metrics = new MetricsTracker();
    this.generator = null;
    this.lootData = null;
    this.backpackSlots = new Array(BACKPACK_CAPACITY).fill(null);
    this.playerLoadout = {};
    this.equipCollapsed = false;
    this.bpFullToastTimer = null;
    this.roundClearedToastEl = null;

    this.pressedState = null; // { zone, index }
    this.draggingState = null; // { zone, index, item }
    this.pendingDestroy = null; // { zone, index, item }
    this.timerHandle = null;
    this.roundLocked = false;
    this.roundLockReason = null;
    this.timedSessionArmed = false;
    this.waitingMosaicClick = false;
    this.autoNextTimer = null;
    this.pendingAutoNextOnResume = false;
    this.gradeBurstTimer = null;

    this.decodedIcons = new Set();
    this.inflightIcons = new Map();
    this.iconRetention = new Map();
    this.nextBagQueue = [];
    this.spawnSeq = 0;
    this.isSwitchingBag = false;
    this.currentLoadoutPresetKey = null;

    this.cacheDom();
    this.init();
  }

  loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      if (saved.profile === "solo_1v1") saved.profile = "solo";
      else if (
        saved.profile === "group_5v5" ||
        saved.profile === "group_7v7" ||
        saved.profile === "ava_chest" ||
        saved.profile === "ava_fight"
      ) {
        saved.profile = "ava_7v7";
      } else if (saved.profile === "hauler_budget" || saved.profile === "hauler_gucci") {
        saved.profile = "gank";
      }
      if (!["mixed", "solo", "ava_7v7", "gank"].includes(saved.profile)) saved.profile = "mixed";

      const cleanSub = { solo: [], gank: [] };
      const rawSub = saved.subTagsByProfile || {};
      for (const k of Object.keys(cleanSub)) {
        if (Array.isArray(rawSub[k])) {
          const valid = rawSub[k].filter((t) => (PROFILE_SUBTAGS[k] || []).includes(t));
          cleanSub[k] = valid.length > 0 ? [valid[0]] : [];
        }
      }
      saved.subTagsByProfile = cleanSub;

      if (saved.drillMode !== "endless" && saved.drillMode !== "manual") saved.drillMode = "endless";
      if (!TIME_LIMIT_STEPS.includes(Number(saved.timeLimitSec))) saved.timeLimitSec = 0;
      else saved.timeLimitSec = Number(saved.timeLimitSec);
      if (typeof saved.autoClearBp !== "boolean") saved.autoClearBp = true;
      if (saved.lang !== "zh" && saved.lang !== "en") saved.lang = "zh";
      delete saved.lootPanelPos;
      return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
      return { ...DEFAULT_SETTINGS, subTagsByProfile: { solo: [], gank: [] } };
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  cacheDom() {
    this.stageEl = document.getElementById("arena-stage");
    this.lootPanelEl = document.getElementById("loot-panel");
    this.lootScrollEl = document.getElementById("loot-scroll");
    this.lootGridEl = document.getElementById("loot-grid");
    this.lootTitleEl = document.getElementById("loot-title");
    this.lootSubEl = document.getElementById("loot-subtitle");
    this.lootAvatarEl = document.getElementById("loot-avatar");
    this.lootValueEl = document.getElementById("loot-value");
    this.lootActionNoteEl = document.getElementById("loot-action-note");
    this.btnTakeAllEl = document.getElementById("btn-take-all");
    this.lootFadeEl = document.getElementById("loot-fade-mask");

    this.bpPanelEl = document.getElementById("backpack-panel");
    this.bpEquipSectionEl = document.getElementById("bp-equip-section");
    this.btnToggleEquipEl = document.getElementById("btn-toggle-equip");
    this.bpScrollEl = document.getElementById("backpack-scroll");
    this.bpGridEl = document.getElementById("backpack-grid");
    this.bpValueEl = document.getElementById("backpack-value");
    this.bpFullToastEl = document.getElementById("bp-full-toast");

    this.btnPauseEl = document.getElementById("btn-pause");
    this.pauseOverlayEl = document.getElementById("pause-overlay");
    this.btnResumeOverlayEl = document.getElementById("btn-resume-overlay");

    this.ghostEl = document.getElementById("drag-ghost");
    this.ghostImgEl = document.getElementById("drag-ghost-img");
    this.ghostCountEl = document.getElementById("drag-ghost-count");
    this.tooltipEl = document.getElementById("item-tooltip");
    this.feedbackSvgEl = document.getElementById("feedback-svg");
    this.toastLayerEl = document.getElementById("toast-layer");

    this.destroyModalEl = document.getElementById("destroy-modal");
    this.destroyTextEl = document.getElementById("destroy-modal-text");
    this.btnDestroyYesEl = document.getElementById("btn-destroy-yes");
    this.btnDestroyNoEl = document.getElementById("btn-destroy-no");

    // HUD controls & stats
    this.modeSelectEl = document.getElementById("ctrl-mode");
    this.profileMenuWrapEl = document.getElementById("ctrl-profile-menu");
    this.profileTriggerEl = document.getElementById("btn-profile-trigger");
    this.profileTriggerTextEl = document.getElementById("profile-trigger-text");
    this.profileDropdownEl = document.getElementById("profile-dropdown");
    this.drillSelectEl = document.getElementById("ctrl-drill");
    this.timeSliderEl = document.getElementById("ctrl-time-limit");
    this.timeSliderThumbEl = document.getElementById("time-slider-thumb");
    this.timeOptEls = Array.from(document.querySelectorAll("#ctrl-time-limit .ao-time-opt"));
    this.lootTimerWrapEl = document.getElementById("loot-timer-wrap");
    this.lootTimerFillEl = document.getElementById("loot-timer-fill");
    this.lootTimerTextEl = document.getElementById("loot-timer-text");
    this.lootLockBannerEl = document.getElementById("loot-lock-banner");
    this.lootViewportEl = document.querySelector(".loot-grid-viewport");
    this.mosaicGateEl = document.getElementById("loot-mosaic-gate");
    this.mosaicSubEl = document.getElementById("mosaic-prompt-sub");
    this.lblAutoClearEl = document.getElementById("lbl-auto-clear");
    this.chkAutoClearEl = document.getElementById("chk-auto-clear");
    this.hudStatsEl = document.querySelector(".hud-stats");
    this.statGradeEl = document.getElementById("stat-grade");
    this.pillPriorityEl = document.getElementById("pill-priority");
    this.statPriorityEl = document.getElementById("stat-priority");
    this.gradeStageEl = document.getElementById("grade-stage");
    this.settingsDrawerEl = document.getElementById("settings-drawer");
    this.langBtnEl = document.getElementById("btn-lang");
    this.setLangEl = document.getElementById("set-lang");

    this.statRoundSpeedEl = document.getElementById("stat-round-speed");
    this.statSpeedEl = document.getElementById("stat-speed");
    this.statRoundAccEl = document.getElementById("stat-round-acc");
    this.statAccEl = document.getElementById("stat-acc");
    this.statDriftEl = document.getElementById("stat-drift");
    this.statSlipsEl = document.getElementById("stat-slips");
    this.statTrashEl = document.getElementById("stat-trash");
    this.statOtherErrEl = document.getElementById("stat-other-err");
    this.profileBadgeEl = document.getElementById("loot-profile-badge");
  }

  async init() {
    this.applyHudScale();
    this.applyLanguage();
    this.bindScrollbars();
    this.bindControls();
    this.bindShortcuts();

    // 首次任意指针操作解锁/预解码音频
    window.addEventListener("pointerdown", () => this.sound.preload(), { once: true });

    const res = await fetch("data/loot-pool.json");
    const pool = await res.json();
    this.generator = new LootGenerator(pool);

    this.inputEngine = new LootInputEngine({
      lootGridEl: this.lootGridEl,
      backpackGridEl: this.bpGridEl,
      lootPanelEl: this.lootPanelEl,
      backpackPanelEl: this.bpPanelEl,
      getThresholdPx: () => this.settings.dragThresholdPx * this.settings.hudScale,
      isModalOpen: () => Boolean(this.pendingDestroy) || this.metrics.isPaused,
      isLootLocked: () => this.roundLocked || this.waitingMosaicClick || this.isSwitchingBag,
      callbacks: {
        onEmptyClick: (zone, idx, el, x, y) => this.handleEmptyClick(zone, idx, el, x, y),
        onPressStart: (zone, idx, el) => this.handlePressStart(zone, idx, el),
        onDragStart: (zone, idx, x, y) => this.handleDragStart(zone, idx, x, y),
        onDragMove: (x, y, targetBpIdx) => this.handleDragMove(x, y, targetBpIdx),
        onPressCancel: (zone, idx) => this.handlePressCancel(zone, idx),
        onClickRelease: (info) => this.handleClickRelease(info),
        onDragEnd: (info) => this.handleDragEnd(info),
      },
    });

    this.renderBackpack();
    this.preloadStaticAssets();
    await this.spawnNextBag(true);
    this.startMetricsLoop();
  }

  bindScrollbars() {
    this.lootScrollSync = bindShiftSafeScroll(
      this.lootScrollEl,
      document.getElementById("loot-track"),
      document.getElementById("loot-thumb"),
      document.getElementById("loot-scroll-up"),
      document.getElementById("loot-scroll-down")
    );
    this.bpScrollSync = bindShiftSafeScroll(
      this.bpScrollEl,
      document.getElementById("bp-track"),
      document.getElementById("bp-thumb"),
      document.getElementById("bp-scroll-up"),
      document.getElementById("bp-scroll-down")
    );
    this.lootScrollEl.addEventListener("scroll", () => {
      this.updateLootFadeMask();
      this.syncSeenLootRows();
    });
  }

  syncSeenLootRows() {
    if (!this.lootData || !this.lootScrollEl || this.waitingMosaicClick) return;
    const totalRows = this.lootData.totalRows || 4;
    const scrollTop = this.lootScrollEl.scrollTop || 0;
    const clientHeight = this.lootScrollEl.clientHeight || 344;
    const PAD_TOP = 6;
    const SLOT_H = 68;
    const ROW_PITCH = 80;
    const MIN_VIS_PX = SLOT_H * 0.45;
    const seen = [];
    for (let r = 0; r < totalRows; r++) {
      const rowTop = PAD_TOP + r * ROW_PITCH;
      const rowBottom = rowTop + SLOT_H;
      const visPx = Math.min(rowBottom, scrollTop + clientHeight) - Math.max(rowTop, scrollTop);
      if (visPx >= MIN_VIS_PX) seen.push(r);
    }
    if (seen.length > 0) this.metrics.updateVisibleRows(seen);
  }

  updateLootFadeMask() {
    if (!this.lootFadeEl) return;
    const { scrollTop, scrollHeight, clientHeight } = this.lootScrollEl;
    const hasMoreBelow = scrollHeight - clientHeight - scrollTop > 8;
    this.lootFadeEl.classList.toggle("is-visible", hasMoreBelow);
  }

  applyHudScale() {
    document.documentElement.style.setProperty("--hud-scale", String(this.settings.hudScale));
  }

  bindControls() {
    this.modeSelectEl.value = this.settings.mode;
    this.drillSelectEl.value = this.settings.drillMode;
    this.renderProfileMenu();
    this.syncProfileVisibility();

    this.modeSelectEl.addEventListener("change", () => {
      this.modeSelectEl.blur();
      this.settings.mode = this.modeSelectEl.value;
      this.syncProfileVisibility();
      this.saveSettings();
      this.resetDrillSession();
    });
    this.profileTriggerEl?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleProfileMenu();
    });
    window.addEventListener("pointerdown", (e) => {
      if (this.profileMenuWrapEl && !this.profileMenuWrapEl.contains(e.target)) {
        this.closeProfileMenu();
      }
    });
    this.drillSelectEl.addEventListener("change", () => {
      this.drillSelectEl.blur();
      this.settings.drillMode = this.drillSelectEl.value;
      this.saveSettings();
      this.resetDrillSession();
    });

    this.bindTimeSlider();

    this.langBtnEl?.addEventListener("click", () => {
      this.setLanguage(this.settings.lang === "en" ? "zh" : "en");
    });
    this.setLangEl?.addEventListener("change", () => {
      this.setLanguage(this.setLangEl.value);
    });

    document.getElementById("btn-next-bag").addEventListener("click", () => {
      if (this.metrics.isPaused) this.togglePause(false);
      this.spawnNextBag(false);
    });
    this.btnPauseEl.addEventListener("click", () => this.togglePause());
    this.btnResumeOverlayEl.addEventListener("click", () => this.togglePause(false));

    if (this.chkAutoClearEl) {
      this.chkAutoClearEl.checked = Boolean(this.settings.autoClearBp);
      this.lblAutoClearEl?.classList.toggle("is-checked", this.chkAutoClearEl.checked);
      this.chkAutoClearEl.addEventListener("change", () => {
        this.settings.autoClearBp = Boolean(this.chkAutoClearEl.checked);
        this.lblAutoClearEl?.classList.toggle("is-checked", this.settings.autoClearBp);
        this.chkAutoClearEl.blur();
        this.saveSettings();
      });
    }

    if (this.mosaicGateEl) {
      this.mosaicGateEl.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this.revealMosaic();
      });
      this.mosaicGateEl.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });
    }

    document.getElementById("btn-reset-session").addEventListener("click", () => this.resetDrillSession());
    this.btnToggleEquipEl.addEventListener("click", () => {
      this.equipCollapsed = !this.equipCollapsed;
      this.bpEquipSectionEl.classList.toggle("is-collapsed", this.equipCollapsed);
      this.btnToggleEquipEl.textContent = this.equipCollapsed ? "▼" : "▲";
      requestAnimationFrame(() => this.bpScrollSync?.syncThumb());
    });
    document.getElementById("btn-fullscreen").addEventListener("click", () => this.toggleFullscreen());
    document.getElementById("btn-settings").addEventListener("click", () => {
      this.settingsDrawerEl.classList.toggle("is-open");
    });
    document.getElementById("btn-close-settings").addEventListener("click", () => {
      this.settingsDrawerEl.classList.remove("is-open");
    });
    document.getElementById("btn-loot-close").addEventListener("click", () => this.spawnNextBag(false));
    document.getElementById("btn-bp-close").addEventListener("click", () => this.clearBackpack());

    this.btnTakeAllEl.addEventListener("click", () => this.handleTakeAll());

    // 销毁确认弹窗按钮
    this.btnDestroyYesEl.addEventListener("click", () => this.confirmDestroy(true));
    this.btnDestroyNoEl.addEventListener("click", () => this.confirmDestroy(false));

    // 设置抽屉控件绑定
    const bindRange = (id, labelId, key, fmt, onChange) => {
      const el = document.getElementById(id);
      const lbl = document.getElementById(labelId);
      el.value = String(this.settings[key]);
      lbl.textContent = fmt(this.settings[key]);
      el.addEventListener("input", () => {
        this.settings[key] = Number(el.value);
        lbl.textContent = fmt(this.settings[key]);
        onChange?.(this.settings[key]);
        this.saveSettings();
      });
    };

    bindRange("set-threshold", "val-threshold", "dragThresholdPx", (v) => `${v} px`);
    bindRange("set-scale", "val-scale", "hudScale", (v) => `${Math.round(v * 100)}%`, () => {
      this.applyHudScale();
      this.lootScrollSync?.syncThumb();
      this.bpScrollSync?.syncThumb();
    });
    bindRange("set-trash", "val-trash", "trashRate", (v) => `${Math.round(v * 100)}%`, () => {
      this.invalidateBagQueue();
    });
    bindRange("set-volume", "val-volume", "soundVolume", (v) => `${Math.round(v * 100)}%`, (v) => {
      this.sound.setVolume(v);
    });

    const bindCheck = (id, key, onChange) => {
      const el = document.getElementById(id);
      el.checked = Boolean(this.settings[key]);
      el.addEventListener("change", () => {
        this.settings[key] = el.checked;
        onChange?.(el.checked);
        this.saveSettings();
      });
    };
    bindCheck("set-tooltip", "showTooltip", (v) => {
      if (!v) this.hideTooltip();
    });
    bindCheck("set-vector", "showDriftVector");
    bindCheck("set-sound", "soundEnabled", (v) => {
      this.sound.setEnabled(v);
    });
    this.sound.setEnabled(this.settings.soundEnabled);
    this.sound.setVolume(this.settings.soundVolume);
    if (this.setLangEl) this.setLangEl.value = this.settings.lang;

    // Tooltip 悬停监听
    const handleHover = (e) => {
      if (!this.settings.showTooltip || this.draggingState || this.pendingDestroy) {
        this.hideTooltip();
        return;
      }
      const slotEl = e.target.closest("[data-slot-index]");
      if (!slotEl || slotEl.dataset.hasItem !== "1") {
        this.hideTooltip();
        return;
      }
      const zone = slotEl.closest("#loot-grid") ? "loot" : "backpack";
      const idx = Number(slotEl.dataset.slotIndex);
      const item = zone === "loot" ? this.lootData?.slots[idx] : this.backpackSlots[idx];
      if (!item) {
        this.hideTooltip();
        return;
      }
      this.showTooltip(item, slotEl);
    };
    this.lootGridEl.addEventListener("pointermove", handleHover);
    this.bpGridEl.addEventListener("pointermove", handleHover);
    this.lootGridEl.addEventListener("pointerleave", () => this.hideTooltip());
    this.bpGridEl.addEventListener("pointerleave", () => this.hideTooltip());

    // 自身装备栏悬停 Tooltip
    this.bpEquipSectionEl.addEventListener("pointermove", (e) => {
      if (!this.settings.showTooltip || this.draggingState || this.pendingDestroy) {
        this.hideTooltip();
        return;
      }
      const eqEl = e.target.closest("[data-eq-slot]");
      if (!eqEl) {
        this.hideTooltip();
        return;
      }
      const item = this.playerLoadout[eqEl.dataset.eqSlot];
      if (!item || eqEl.classList.contains("is-ghost-2h")) {
        this.hideTooltip();
        return;
      }
      this.showTooltip(item, eqEl);
    });
    this.bpEquipSectionEl.addEventListener("pointerleave", () => this.hideTooltip());
  }

  togglePause(forceState = null) {
    if (this.pendingDestroy) return;
    const nextPaused = forceState !== null ? Boolean(forceState) : !this.metrics.isPaused;
    if (nextPaused) {
      this.hideTooltip();
      if (this.autoNextTimer) {
        clearTimeout(this.autoNextTimer);
        this.autoNextTimer = null;
        this.pendingAutoNextOnResume = true;
      }
      this.metrics.pause();
    } else {
      this.metrics.resume();
    }
    this.pauseOverlayEl.classList.toggle("is-open", nextPaused);
    this.btnPauseEl.classList.toggle("is-paused", nextPaused);
    this.btnPauseEl.textContent = getText(this.settings.lang, nextPaused ? "btnResume" : "btnPause");
    this.renderMetrics();
    if (!nextPaused && this.pendingAutoNextOnResume) {
      this.pendingAutoNextOnResume = false;
      this.spawnNextBag(false);
    }
  }

  bindTimeSlider() {
    if (!this.timeSliderEl) return;
    this.syncTimeSliderUi(this.settings.timeLimitSec);

    const resolveIdx = (clientX) => {
      const rect = this.timeSliderEl.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
      return Math.floor(ratio * TIME_LIMIT_STEPS.length);
    };

    let dragState = null;
    this.timeSliderEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try {
        this.timeSliderEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const idx = resolveIdx(e.clientX);
      dragState = {
        pointerId: e.pointerId,
        startSec: this.settings.timeLimitSec,
        previewSec: TIME_LIMIT_STEPS[idx],
      };
      this.syncTimeSliderUi(dragState.previewSec);
    });

    window.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const idx = resolveIdx(e.clientX);
      dragState.previewSec = TIME_LIMIT_STEPS[idx];
      this.syncTimeSliderUi(dragState.previewSec);
    });

    const endDrag = (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const nextSec = dragState.previewSec;
      const changed = nextSec !== dragState.startSec;
      dragState = null;
      if (changed) {
        this.settings.timeLimitSec = nextSec;
        this.saveSettings();
        this.resetDrillSession();
      }
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
  }

  syncTimeSliderUi(sec) {
    const idx = Math.max(0, TIME_LIMIT_STEPS.indexOf(Number(sec)));
    if (this.timeSliderThumbEl) {
      this.timeSliderThumbEl.style.transform = `translateX(${idx * 100}%)`;
    }
    this.timeOptEls.forEach((btn, i) => {
      const active = i === idx;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    });
  }

  setLanguage(nextLang) {
    const lang = nextLang === "en" ? "en" : "zh";
    if (this.settings.lang === lang) return;
    this.settings.lang = lang;
    this.saveSettings();
    this.applyLanguage();
  }

  applyLanguage() {
    const lang = this.settings.lang;
    const t = (key) => getText(lang, key);

    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.title = t("pageTitle");

    const brandTitleEl = document.querySelector(".brand-title");
    if (brandTitleEl) {
      brandTitleEl.textContent = t("brandTitle");
      brandTitleEl.dataset.text = t("brandTitle");
    }
    const brandSubEl = document.querySelector(".brand-sub");
    if (brandSubEl) brandSubEl.textContent = t("brandSub");

    // 静态 data-i18n 元素
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const val = t(el.dataset.i18n);
      if (typeof val === "string") el.textContent = val;
    });

    // 顶部下拉选项 & title
    this.modeSelectEl.title = t("modeTitle");
    const modeOpts = { pvp: t("modePvp"), chest: t("modeChest") };
    Array.from(this.modeSelectEl.options).forEach((opt) => {
      if (modeOpts[opt.value]) opt.textContent = modeOpts[opt.value];
    });

    if (this.profileMenuWrapEl) this.profileMenuWrapEl.title = t("profileTitle");
    if (this.profileTriggerEl) this.profileTriggerEl.title = t("profileTitle");
    this.renderProfileMenu();

    this.drillSelectEl.title = t("drillTitle");
    const drillOpts = { endless: t("drillEndless"), manual: t("drillManual") };
    Array.from(this.drillSelectEl.options).forEach((opt) => {
      if (drillOpts[opt.value]) opt.textContent = drillOpts[opt.value];
    });
    if (this.timeSliderEl) this.timeSliderEl.title = t("timeSliderTitle");
    if (this.lblAutoClearEl) this.lblAutoClearEl.title = t("lblAutoClearTitle");
    if (this.waitingMosaicClick && this.mosaicSubEl) {
      this.mosaicSubEl.textContent = t("mosaicSubFmt")(this.settings.timeLimitSec);
    }
    const pillGrade = document.getElementById("pill-grade");
    if (pillGrade) pillGrade.title = t("statGradeTitle");
    if (this.pillPriorityEl) this.pillPriorityEl.title = t("statPriorityTitle");
    if (this.roundLocked) {
      this.updateLockBanner();
      this.lootGridEl?.querySelectorAll(".inv-slot.is-missed-highval").forEach((slotEl) => {
        const silver = slotEl.dataset.missedSilver;
        const badge = slotEl.querySelector(".missed-val-badge");
        if (silver && badge) badge.textContent = t("missedHighValTag")(silver);
      });
    }

    // 按钮 title / aria-label / 语言按钮文案
    const btnNextEl = document.getElementById("btn-next-bag");
    if (btnNextEl) btnNextEl.title = t("btnNextBagTitle");
    this.btnPauseEl.title = t("btnPauseTitle");
    this.btnPauseEl.textContent = t(this.metrics.isPaused ? "btnResume" : "btnPause");
    const btnResetEl = document.getElementById("btn-reset-session");
    if (btnResetEl) {
      btnResetEl.textContent = t("btnReset");
      btnResetEl.title = t("btnResetTitle");
    }

    const catEl = document.getElementById("btn-catalog");
    if (catEl) {
      catEl.title = t("btnCatalogTitle");
      catEl.setAttribute("aria-label", t("btnCatalogTitle"));
    }
    if (this.langBtnEl) {
      this.langBtnEl.textContent = t("btnLangLabel");
      this.langBtnEl.title = t("btnLangTitle");
      this.langBtnEl.setAttribute("aria-label", t("btnLangTitle"));
    }
    if (this.setLangEl) this.setLangEl.value = lang;

    const settingsBtnEl = document.getElementById("btn-settings");
    if (settingsBtnEl) {
      settingsBtnEl.title = t("btnSettingsTitle");
      settingsBtnEl.setAttribute("aria-label", t("btnSettingsTitle"));
    }
    const fullBtnEl = document.getElementById("btn-fullscreen");
    if (fullBtnEl) {
      fullBtnEl.title = t("btnFullscreenTitle");
      fullBtnEl.setAttribute("aria-label", t("btnFullscreenTitle"));
    }

    // 统计项提示 & 底部操作提示
    const pillDrift = document.getElementById("pill-drift");
    if (pillDrift) pillDrift.title = t("statDriftTitle");
    const pillOther = document.getElementById("pill-other-err");
    if (pillOther) pillOther.title = t("statOtherTitle");

    const usageEl = document.getElementById("usage-hint");
    if (usageEl) {
      usageEl.innerHTML = `${t("usageHintPrefix")} <b>${t("usageHintMid1")}</b> ${t("usageHintMid2")} <b>${this.settings.dragThresholdPx}</b>${t("usageHintMid3")} <b>Space</b> ${t("usageHintNext")} · <b>R</b> ${t("usageHintReset")} · <b>P</b> ${t("usageHintPause")} · <b>C</b> ${t("usageHintClear")} · <b>F</b> ${t("usageHintFull")}`;
    }

    // 面板内按钮提示
    const lootCloseEl = document.getElementById("btn-loot-close");
    if (lootCloseEl) lootCloseEl.title = t("btnLootCloseTitle");
    const bpCloseEl = document.getElementById("btn-bp-close");
    if (bpCloseEl) bpCloseEl.title = t("btnBpCloseTitle");
    if (this.btnToggleEquipEl) this.btnToggleEquipEl.title = t("btnToggleEquipTitle");
    document.getElementById("loot-scroll-up")?.setAttribute("aria-label", t("lootScrollUpLabel"));
    document.getElementById("loot-scroll-down")?.setAttribute("aria-label", t("lootScrollDownLabel"));

    if (this.lootActionNoteEl) this.lootActionNoteEl.textContent = t("lootNoTakeAll");

    // 实时更新当前已打开的拾取框、弹窗、手动横幅与统计单位
    if (this.lootData) {
      this.profileBadgeEl.textContent = getProfileLabel(lang, this.lootData.profile);
      if (this.lootData.mode === "chest") {
        this.lootTitleEl.textContent =
          lang === "en" ? this.lootData.titleEn || this.lootData.title : this.lootData.titleZh || this.lootData.title;
        if (this.lootData.bonusPct != null) {
          this.lootSubEl.textContent = t("chestBonusFmt")(this.lootData.bonusPct);
        }
      }
    }
    if (this.pendingDestroy) {
      const label = getItemName(lang, this.pendingDestroy.item);
      this.destroyTextEl.textContent = t("destroyPrompt")(label);
    }
    if (this.roundClearedToastEl) {
      this.roundClearedToastEl.textContent = t("manualClearedToast");
    }
    this.renderMetrics();
  }

  syncProfileVisibility() {
    const disabled = this.settings.mode !== "pvp";
    if (this.profileTriggerEl) this.profileTriggerEl.disabled = disabled;
    if (disabled) this.closeProfileMenu();
  }

  toggleProfileMenu(forceOpen = null) {
    if (!this.profileMenuWrapEl || !this.profileTriggerEl) return;
    if (this.profileTriggerEl.disabled && forceOpen !== false) return;
    const nextOpen =
      forceOpen === null ? !this.profileMenuWrapEl.classList.contains("is-open") : Boolean(forceOpen);
    this.profileMenuWrapEl.classList.toggle("is-open", nextOpen);
    this.profileTriggerEl.setAttribute("aria-expanded", nextOpen ? "true" : "false");
  }

  closeProfileMenu() {
    this.toggleProfileMenu(false);
  }

  selectProfileOption(profileKey, subTag = null) {
    this.settings.profile = profileKey;
    if (!this.settings.subTagsByProfile) this.settings.subTagsByProfile = { solo: [], gank: [] };
    if ((PROFILE_SUBTAGS[profileKey] || []).length > 0) {
      this.settings.subTagsByProfile[profileKey] = subTag ? [subTag] : [];
    }
    this.closeProfileMenu();
    this.profileTriggerEl?.blur();
    this.renderProfileMenu();
    this.saveSettings();
    this.resetDrillSession();
  }

  renderProfileMenu() {
    const lang = this.settings.lang;
    const t = (k) => getText(lang, k);
    const prof = this.settings.profile;
    const activeSubs = this.settings.subTagsByProfile?.[prof] || [];
    const activeSub = activeSubs[0] || null;

    if (this.profileTriggerTextEl) {
      let label;
      if (prof === "solo") {
        label = activeSub ? getSubtagLabel(lang, activeSub) : t("profileSolo");
      } else if (prof === "gank") {
        label = activeSub ? getProfileLabel(lang, activeSub) : t("profileGank");
      } else if (prof === "ava_7v7") {
        label = t("profileAva7v7");
      } else {
        label = t("profileMixed");
      }
      this.profileTriggerTextEl.textContent = label;
    }

    if (!this.profileDropdownEl) return;
    this.profileDropdownEl.innerHTML = "";

    const topDefs = [
      { key: "mixed", label: t("profileMixed") },
      { key: "solo", label: t("profileSolo") },
      { key: "ava_7v7", label: t("profileAva7v7") },
      { key: "gank", label: t("profileGank") },
    ];

    for (const def of topDefs) {
      const subTags = PROFILE_SUBTAGS[def.key] || [];
      const hasSub = subTags.length > 0;
      const isSelectedTop = prof === def.key;
      const selectedChild = isSelectedTop ? activeSub : null;

      const itemEl = document.createElement("div");
      itemEl.className = hasSub ? "ao-cascade-item has-sub" : "ao-cascade-item";

      const rowBtn = document.createElement("button");
      rowBtn.type = "button";
      rowBtn.role = "menuitem";
      rowBtn.className = "ao-cascade-row";
      rowBtn.classList.toggle("is-active", isSelectedTop);

      const checkSpan = document.createElement("span");
      checkSpan.className = "ao-cascade-check";
      checkSpan.textContent = isSelectedTop && !selectedChild ? "✓" : "";

      const labelSpan = document.createElement("span");
      labelSpan.className = "ao-cascade-label";
      labelSpan.textContent = def.label;
      if (hasSub) {
        const hintSpan = document.createElement("span");
        hintSpan.className = "ao-cascade-hint";
        hintSpan.textContent = `(${t("menuRandomHint")})`;
        labelSpan.appendChild(hintSpan);
      }

      rowBtn.append(checkSpan, labelSpan);
      if (hasSub) {
        const arrowSpan = document.createElement("span");
        arrowSpan.className = "ao-cascade-arrow";
        arrowSpan.setAttribute("aria-hidden", "true");
        arrowSpan.textContent = ">";
        rowBtn.appendChild(arrowSpan);
      }
      rowBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectProfileOption(def.key, null);
      });
      itemEl.appendChild(rowBtn);

      if (hasSub) {
        const subMenuEl = document.createElement("div");
        subMenuEl.className = "ao-cascade-submenu";
        subMenuEl.setAttribute("role", "menu");

        for (const tag of subTags) {
          const childBtn = document.createElement("button");
          childBtn.type = "button";
          childBtn.role = "menuitem";
          childBtn.className = "ao-cascade-row";
          const isChildActive = isSelectedTop && selectedChild === tag;
          childBtn.classList.toggle("is-active", isChildActive);

          const cCheck = document.createElement("span");
          cCheck.className = "ao-cascade-check";
          cCheck.textContent = isChildActive ? "✓" : "";

          const cLabel = document.createElement("span");
          cLabel.className = "ao-cascade-label";
          cLabel.textContent = getSubtagLabel(lang, tag);

          childBtn.append(cCheck, cLabel);
          childBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.selectProfileOption(def.key, tag);
          });
          subMenuEl.appendChild(childBtn);
        }
        itemEl.appendChild(subMenuEl);
      }

      this.profileDropdownEl.appendChild(itemEl);
    }
  }

  bindShortcuts() {
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT") return;
      if (e.key === "Escape") {
        if (this.profileMenuWrapEl?.classList.contains("is-open")) {
          this.closeProfileMenu();
        } else if (this.pendingDestroy) {
          this.confirmDestroy(false);
        } else if (this.metrics.isPaused) {
          this.togglePause(false);
        } else {
          this.settingsDrawerEl.classList.remove("is-open");
        }
        return;
      }
      if (this.pendingDestroy) return;
      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        document.activeElement?.blur?.();
        this.togglePause();
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        document.activeElement?.blur?.();
        if (this.metrics.isPaused) this.togglePause(false);
        this.spawnNextBag(false);
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        document.activeElement?.blur?.();
        this.resetDrillSession();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        document.activeElement?.blur?.();
        this.clearBackpack();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        document.activeElement?.blur?.();
        this.toggleFullscreen();
      }
    });
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  resetDrillSession() {
    clearTimeout(this.autoNextTimer);
    this.autoNextTimer = null;
    this.pendingAutoNextOnResume = false;
    this.timedSessionArmed = false;
    this.waitingMosaicClick = false;
    this.togglePause(false);
    this.metrics.resetSession();
    this.updateGradeStatPill(null);
    this.clearBackpack();
    this.spawnNextBag(true);
    this.renderMetrics();
  }

  revealMosaic() {
    if (!this.waitingMosaicClick || this.metrics.isPaused) return;
    this.sound.preload();
    this.waitingMosaicClick = false;
    this.timedSessionArmed = true;
    this.lootViewportEl?.classList.remove("is-mosaiced");
    this.mosaicGateEl?.classList.remove("is-open");
    this.metrics.armImmediateRoundNow();
    this.syncSeenLootRows();
    this.updateTimerBar();
    this.renderMetrics();
  }

  clearBackpack() {
    this.backpackSlots = new Array(BACKPACK_CAPACITY).fill(null);
    this.bpScrollSync?.resetScroll();
    this.renderBackpack();
    if (!this.roundLocked) this.metrics.expandRoundBpCap(BACKPACK_CAPACITY);
  }

  resolveLoadoutPresetKey(profileKey) {
    if (
      profileKey === "group_7v7" ||
      profileKey === "ava_7v7" ||
      profileKey === "ava_chest" ||
      profileKey === "ava_fight"
    ) {
      return "group_7v7";
    }
    if (
      profileKey === "gank" ||
      String(profileKey || "").startsWith("gank_") ||
      profileKey === "hauler_budget" ||
      profileKey === "hauler_gucci"
    ) {
      return "gank";
    }
    return "solo_1v1";
  }

  retainDecodedImage(url, img) {
    if (this.iconRetention.has(url)) {
      this.iconRetention.delete(url);
    }
    this.iconRetention.set(url, img);
    if (this.iconRetention.size > ICON_RETENTION_LIMIT) {
      const oldestKey = this.iconRetention.keys().next().value;
      if (oldestKey !== undefined) this.iconRetention.delete(oldestKey);
    }
  }

  preloadIconUrl(url, fallbackUrl = null) {
    if (!url) return Promise.resolve();
    if (this.decodedIcons.has(url)) {
      const cachedImg = this.iconRetention.get(url);
      if (cachedImg) this.retainDecodedImage(url, cachedImg);
      return Promise.resolve();
    }
    if (this.inflightIcons.has(url)) {
      return this.inflightIcons.get(url);
    }

    const promise = new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      let triedFallback = false;
      let decodingStarted = false;
      let settled = false;

      const done = (ok) => {
        if (settled) return;
        settled = true;
        this.inflightIcons.delete(url);
        if (ok) {
          this.decodedIcons.add(url);
          this.retainDecodedImage(url, img);
        }
        resolve();
      };

      const finishDecode = () => {
        if (decodingStarted || settled) return;
        decodingStarted = true;
        if (typeof img.decode === "function") {
          img.decode().then(
            () => done(true),
            () => done(true)
          );
        } else {
          done(true);
        }
      };

      img.onload = finishDecode;
      img.onerror = () => {
        if (!triedFallback && fallbackUrl && fallbackUrl !== url) {
          triedFallback = true;
          decodingStarted = false;
          img.src = fallbackUrl;
          return;
        }
        done(false);
      };

      img.src = url;
      if (img.complete) {
        if (img.naturalWidth > 0) finishDecode();
        else done(false);
      }
    });

    this.inflightIcons.set(url, promise);
    return promise;
  }

  preloadLoadoutPreset(presetKey) {
    if (!this.generator) return Promise.resolve();
    const preset = PLAYER_LOADOUT_PRESETS[presetKey];
    if (!preset) return Promise.resolve();
    const tasks = [];
    for (const spec of Object.values(preset)) {
      if (!spec) continue;
      const tpl = this.generator.getById(spec.id);
      if (!tpl) continue;
      const icon = tpl.hasQuality
        ? (tpl.qualityIcons && tpl.qualityIcons["4"]) || tpl.localIcon
        : tpl.localIcon;
      if (icon) tasks.push(this.preloadIconUrl(icon, tpl.cdnIcon));
    }
    return Promise.all(tasks);
  }

  preloadStaticAssets() {
    for (let t = 2; t <= 8; t++) {
      this.preloadIconUrl(`assets/trash/T${t}_TRASH.png`);
    }
    this.preloadIconUrl("assets/ui/slot_empty_loot.png");
    this.preloadIconUrl("assets/ui/slot_empty_bp.png");
    for (const presetKey of Object.keys(PLAYER_LOADOUT_PRESETS)) {
      this.preloadLoadoutPreset(presetKey);
    }
  }

  getGenConfigKey() {
    const subs = (this.settings.subTagsByProfile?.[this.settings.profile] || []).join(",");
    return `${this.settings.mode}|${this.settings.profile}|${subs}|${this.settings.trashRate}`;
  }

  createPreparedBag() {
    const key = this.getGenConfigKey();
    const lootData = this.generator.generate({
      mode: this.settings.mode,
      profile: this.settings.profile,
      subTags: this.settings.subTagsByProfile?.[this.settings.profile] || [],
      trashRate: this.settings.trashRate,
      minItems: 10,
      maxItemsOverride: 0,
    });

    const firstFoldMap = new Map();
    const restMap = new Map();
    lootData.slots.forEach((it, idx) => {
      if (!it || !it.icon) return;
      if (idx < 16) {
        if (!firstFoldMap.has(it.icon)) firstFoldMap.set(it.icon, it.fallbackIcon || null);
      } else if (!firstFoldMap.has(it.icon) && !restMap.has(it.icon)) {
        restMap.set(it.icon, it.fallbackIcon || null);
      }
    });

    const loadoutProfile = lootData.mode === "pvp" ? lootData.profile : this.settings.profile;
    const presetKey = this.resolveLoadoutPresetKey(loadoutProfile);
    const firstFoldTasks = [];
    for (const [url, fb] of firstFoldMap.entries()) {
      firstFoldTasks.push(this.preloadIconUrl(url, fb));
    }
    firstFoldTasks.push(this.preloadLoadoutPreset(presetKey));

    for (const [url, fb] of restMap.entries()) {
      this.preloadIconUrl(url, fb);
    }

    const entry = {
      key,
      lootData,
      ready: false,
      firstFoldReady: null,
    };
    entry.firstFoldReady = Promise.all(firstFoldTasks).then(() => {
      entry.ready = true;
    });
    return entry;
  }

  refillBagQueue() {
    if (!this.generator) return;
    const currentKey = this.getGenConfigKey();
    this.nextBagQueue = this.nextBagQueue.filter((entry) => entry.key === currentKey);
    while (this.nextBagQueue.length < NEXT_BAG_BUFFER_SIZE) {
      this.nextBagQueue.push(this.createPreparedBag());
    }
  }

  invalidateBagQueue() {
    this.nextBagQueue = [];
    if (this.generator) {
      this.refillBagQueue();
    }
  }

  applyPlayerLoadout(profileKey) {
    if (!this.generator) return;
    const presetKey = this.resolveLoadoutPresetKey(profileKey);
    if (this.currentLoadoutPresetKey === presetKey && Object.keys(this.playerLoadout).length > 0) {
      return;
    }
    this.currentLoadoutPresetKey = presetKey;
    const preset = PLAYER_LOADOUT_PRESETS[presetKey];

    const buildPresetSlot = (spec) => {
      if (!spec) return null;
      const tpl = this.generator.getById(spec.id);
      if (!tpl) return null;
      const q = tpl.hasQuality ? 4 : 0;
      const icon = tpl.hasQuality
        ? (tpl.qualityIcons && tpl.qualityIcons["4"]) || tpl.localIcon
        : tpl.localIcon;
      const estValue =
        tpl.hasQuality && tpl.qualityValues
          ? tpl.qualityValues["4"] ?? tpl.estValue
          : tpl.estValue;
      return {
        id: tpl.id,
        nameZh: tpl.nameZh,
        nameEn: tpl.nameEn || tpl.nameZh,
        category: tpl.category,
        slot: tpl.slot,
        handedness: tpl.handedness || "",
        quality: q,
        qualityLabel: tpl.hasQuality ? "杰出" : "",
        count: spec.count,
        estValue,
        icon,
        fallbackIcon: tpl.cdnIcon,
        isTrash: false,
      };
    };

    const nextLoadout = {};
    for (const [slotName, spec] of Object.entries(preset)) {
      nextLoadout[slotName] = buildPresetSlot(spec);
    }
    this.playerLoadout = nextLoadout;
    this.renderPlayerEquip();
  }

  renderPlayerEquip() {
    if (!this.bpEquipSectionEl) return;
    const slots = this.bpEquipSectionEl.querySelectorAll("[data-eq-slot]");
    const mh = this.playerLoadout.MainHand;
    slots.forEach((el) => {
      const slotName = el.dataset.eqSlot;
      el.innerHTML = "";
      el.classList.remove("is-ghost-2h");
      let item = this.playerLoadout[slotName];
      let isGhost = false;
      if (slotName === "OffHand" && !item && mh && mh.handedness === "2H") {
        item = mh;
        isGhost = true;
        el.classList.add("is-ghost-2h");
      }
      if (!item) return;

      const img = document.createElement("img");
      img.src = item.icon;
      img.alt = item.nameZh;
      img.draggable = false;
      el.appendChild(img);

      if (!isGhost) {
        const cnt = document.createElement("span");
        cnt.className = "item-count-text";
        cnt.textContent = String(item.count || 1);
        el.appendChild(cnt);
      }
    });
  }

  async spawnNextBag(isReset) {
    if (!this.generator) return;
    clearTimeout(this.autoNextTimer);
    this.autoNextTimer = null;
    this.pendingAutoNextOnResume = false;
    const seq = ++this.spawnSeq;
    const currentKey = this.getGenConfigKey();

    let entry = null;
    while (this.nextBagQueue.length > 0) {
      const candidate = this.nextBagQueue.shift();
      if (candidate.key === currentKey) {
        entry = candidate;
        break;
      }
    }
    if (!entry) {
      entry = this.createPreparedBag();
    }

    if (entry.ready) {
      this.isSwitchingBag = false;
      this.commitSpawnedBag(entry.lootData, isReset);
      requestAnimationFrame(() => this.refillBagQueue());
      return;
    }

    this.isSwitchingBag = true;
    const waitCapMs = isReset ? INITIAL_PRELOAD_WAIT_CAP_MS : PRELOAD_WAIT_CAP_MS;
    await Promise.race([
      entry.firstFoldReady,
      new Promise((resolve) => setTimeout(resolve, waitCapMs)),
    ]);
    if (seq !== this.spawnSeq) return;
    this.isSwitchingBag = false;
    this.commitSpawnedBag(entry.lootData, isReset);
    requestAnimationFrame(() => this.refillBagQueue());
  }

  commitSpawnedBag(lootData, isReset) {
    this.roundLocked = false;
    this.roundLockReason = null;
    this.lootPanelEl?.classList.remove("is-round-locked");
    if (this.lootLockBannerEl) {
      this.lootLockBannerEl.textContent = "";
      this.lootLockBannerEl.classList.remove("is-visible", "is-timeout");
    }

    this.hideTooltip();
    this.roundClearedToastEl?.remove();
    this.roundClearedToastEl = null;

    if (!isReset && this.settings.autoClearBp) {
      this.clearBackpack();
    }

    this.lootData = lootData;

    const limitSec = this.settings.timeLimitSec || 0;
    const needMosaic = limitSec > 0 && !this.timedSessionArmed;
    this.waitingMosaicClick = needMosaic;
    this.lootViewportEl?.classList.toggle("is-mosaiced", needMosaic);
    this.mosaicGateEl?.classList.toggle("is-open", needMosaic);
    if (needMosaic && this.mosaicSubEl) {
      this.mosaicSubEl.textContent = getText(this.settings.lang, "mosaicSubFmt")(limitSec);
    }

    const validSlots = [];
    this.lootData.slots.forEach((it, index) => {
      if (it && !it.isTrash) {
        validSlots.push({
          index,
          value: (it.estValue || 0) * (it.count || 1),
        });
      }
    });
    const bpFreeSlots = Math.max(1, this.backpackSlots.filter((x) => x === null).length);
    const limitMs = limitSec * 1000;
    this.metrics.startNewRound(validSlots.length, {
      immediateStart: limitSec > 0 && !needMosaic,
      totalRows: this.lootData.totalRows || 4,
      timeLimitMs: limitMs,
      validSlots,
      bpFreeSlots,
    });

    const loadoutProfile =
      this.lootData.mode === "pvp" ? this.lootData.profile : this.settings.profile;
    this.applyPlayerLoadout(loadoutProfile);

    this.lootScrollSync?.resetScroll();
    this.renderLootPanel();
    this.syncSeenLootRows();
    this.updateTimerBar();
    this.renderMetrics();
  }

  renderLootPanel() {
    const d = this.lootData;
    const lang = this.settings.lang;
    this.lootTitleEl.textContent =
      d.mode === "chest" && lang === "en" ? d.titleEn || d.title : d.titleZh || d.title;
    const subtitle =
      d.mode === "chest" && d.bonusPct != null ? getText(lang, "chestBonusFmt")(d.bonusPct) : d.subtitle;
    this.lootSubEl.textContent = subtitle;
    this.lootSubEl.style.display = subtitle ? "block" : "none";
    this.profileBadgeEl.textContent = getProfileLabel(lang, d.profile);

    if (d.isPlayerLoot) {
      this.lootAvatarEl.textContent = "☠";
      this.lootAvatarEl.classList.remove("is-chest");
      this.btnTakeAllEl.disabled = true;
      this.lootActionNoteEl.textContent = getText(lang, "lootNoTakeAll");
      this.lootActionNoteEl.style.display = "inline";
    } else {
      this.lootAvatarEl.textContent = "📦";
      this.lootAvatarEl.classList.add("is-chest");
      this.btnTakeAllEl.disabled = false;
      this.lootActionNoteEl.textContent = "";
      this.lootActionNoteEl.style.display = "none";
    }

    this.lootGridEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    d.slots.forEach((item, idx) => {
      frag.appendChild(this.buildSlotElement("loot", idx, item));
    });
    this.lootGridEl.appendChild(frag);

    this.updateLootValue();
    requestAnimationFrame(() => {
      this.lootScrollSync?.syncThumb();
      this.updateLootFadeMask();
      this.syncSeenLootRows();
    });
  }

  renderBackpack() {
    this.bpGridEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    this.backpackSlots.forEach((item, idx) => {
      frag.appendChild(this.buildSlotElement("backpack", idx, item));
    });
    this.bpGridEl.appendChild(frag);
    this.updateBackpackValue();
    requestAnimationFrame(() => this.bpScrollSync?.syncThumb());
  }

  buildSlotElement(zone, idx, item) {
    const el = document.createElement("div");
    el.className = "inv-slot";
    el.dataset.slotIndex = String(idx);
    if (zone === "backpack") el.dataset.bpIndex = String(idx);

    if (!item) {
      el.dataset.hasItem = "0";
      el.classList.add("is-empty");
      return el;
    }

    el.dataset.hasItem = "1";
    if (item.isTrash) el.classList.add("is-trash");

    const img = document.createElement("img");
    img.decoding = zone === "loot" && idx < 16 ? "sync" : "async";
    img.src = item.icon;
    img.alt = item.nameZh;
    img.draggable = false;
    img.onerror = () => {
      if (item.fallbackIcon && img.src !== item.fallbackIcon) {
        img.src = item.fallbackIcon;
      }
    };
    el.appendChild(img);

    if (item.isTrash) {
      if ((item.count || 1) > 1) {
        const badge = document.createElement("span");
        badge.className = "trash-count-pill";
        badge.textContent = String(item.count);
        el.appendChild(badge);
      }
    } else {
      const cnt = document.createElement("span");
      cnt.className = "item-count-text";
      cnt.textContent = String(item.count || 1);
      el.appendChild(cnt);
    }

    return el;
  }

  updateLootSlotDom(idx) {
    const oldEl = this.lootGridEl.children[idx];
    if (!oldEl) return;
    const newEl = this.buildSlotElement("loot", idx, this.lootData.slots[idx]);
    this.lootGridEl.replaceChild(newEl, oldEl);
    this.updateLootValue();
  }

  updateBpSlotDom(idx) {
    const oldEl = this.bpGridEl.children[idx];
    if (!oldEl) {
      this.renderBackpack();
      return;
    }
    const newEl = this.buildSlotElement("backpack", idx, this.backpackSlots[idx]);
    this.bpGridEl.replaceChild(newEl, oldEl);
    this.updateBackpackValue();
  }

  updateLootValue() {
    const total = this.lootData.slots.reduce(
      (sum, it) => (it && !it.isTrash ? sum + it.estValue * (it.count || 1) : sum),
      0
    );
    this.lootValueEl.textContent = formatSilver(total);
  }

  updateBackpackValue() {
    const total = this.backpackSlots.reduce(
      (sum, it) => (it && !it.isTrash ? sum + it.estValue * (it.count || 1) : sum),
      0
    );
    this.bpValueEl.textContent = formatSilver(total);
  }

  getSlotArray(zone) {
    return zone === "loot" ? this.lootData.slots : this.backpackSlots;
  }

  getSlotElement(zone, idx) {
    const parent = zone === "loot" ? this.lootGridEl : this.bpGridEl;
    return parent.children[idx] || null;
  }

  // === 交互回调 ===
  handleEmptyClick(zone, idx, el, clientX = null, clientY = null) {
    if (zone !== "loot" || this.roundLocked || this.waitingMosaicClick) return;
    this.metrics.recordEmptyClick();
    if (el) {
      el.classList.remove("flash-warn");
      void el.offsetWidth;
      el.classList.add("flash-warn");
      this.spawnFloatingHint(el, getText(this.settings.lang, "hintEmpty"), "warn");
    } else if (typeof clientX === "number" && typeof clientY === "number") {
      this.spawnEdgeEmptyFeedback(clientX, clientY);
    }
    this.renderMetrics();
  }

  spawnEdgeEmptyFeedback(x, y) {
    if (!this.toastLayerEl) return;
    const ripple = document.createElement("div");
    ripple.className = "empty-click-ripple";
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    this.toastLayerEl.appendChild(ripple);
    setTimeout(() => ripple.remove(), 420);

    const div = document.createElement("div");
    div.className = "slot-float-hint is-warn";
    div.textContent = getText(this.settings.lang, "hintEmpty");
    div.style.left = `${x}px`;
    div.style.top = `${y - 8}px`;
    this.toastLayerEl.appendChild(div);
    setTimeout(() => div.remove(), 800);
  }

  handlePressStart(zone, idx, el) {
    this.pressedState = { zone, index: idx };
    el.classList.add("is-pressed");
  }

  handlePressCancel(zone, idx) {
    const el = this.getSlotElement(zone, idx);
    el?.classList.remove("is-pressed", "is-drag-source");
    this.pressedState = null;
    this.draggingState = null;
    this.ghostEl.classList.remove("is-visible");
    this.clearBpHoverHighlight();
  }

  handleDragStart(zone, idx, x, y) {
    const arr = this.getSlotArray(zone);
    const item = arr[idx];
    if (!item) return;

    this.hideTooltip();
    this.sound.play("drag");

    const el = this.getSlotElement(zone, idx);
    el?.classList.remove("is-pressed");
    el?.classList.add("is-drag-source");

    this.draggingState = { zone, index: idx, item };
    this.ghostImgEl.src = item.icon;
    const showGhostCount = !item.isTrash || (item.count || 1) > 1;
    this.ghostCountEl.textContent = showGhostCount ? String(item.count || 1) : "";
    this.ghostCountEl.className = item.isTrash ? "trash-count-pill" : "item-count-text";
    this.ghostCountEl.style.display = showGhostCount ? "grid" : "none";
    this.ghostEl.style.left = `${x}px`;
    this.ghostEl.style.top = `${y}px`;
    this.ghostEl.classList.add("is-visible");
  }

  handleDragMove(x, y, targetBpIdx) {
    this.ghostEl.style.left = `${x}px`;
    this.ghostEl.style.top = `${y}px`;
    this.clearBpHoverHighlight();
    if (targetBpIdx !== null) {
      const targetEl = this.getSlotElement("backpack", targetBpIdx);
      targetEl?.classList.add("is-drop-target");
    }
  }

  clearBpHoverHighlight() {
    this.bpGridEl.querySelectorAll(".is-drop-target").forEach((el) => {
      el.classList.remove("is-drop-target");
    });
  }

  handleClickRelease({ zone, index, shiftKey, maxDrift, holdMs, slotEl }) {
    slotEl?.classList.remove("is-pressed");
    this.pressedState = null;

    if (zone === "backpack") {
      // 背包内单纯左键点击不处理特殊动作
      return;
    }
    if (this.roundLocked) return;

    const item = this.lootData.slots[index];
    if (!item) return;

    this.metrics.recordClickDrift(maxDrift, holdMs);

    if (!shiftKey) {
      this.metrics.recordMissedShift();
      slotEl?.classList.remove("flash-warn");
      void slotEl?.offsetWidth;
      slotEl?.classList.add("flash-warn");
      this.spawnFloatingHint(slotEl, getText(this.settings.lang, "hintNoShift"), "warn");
      this.renderMetrics();
      return;
    }

    // Shift + 左键在阈值内：快速拾取成功
    this.executeLootToBackpack(index, null, slotEl);
  }

  handleDragEnd({ zone, index, dropType, targetIndex, downX, downY, upX, upY, maxDrift, holdMs }) {
    this.ghostEl.classList.remove("is-visible");
    this.clearBpHoverHighlight();
    const srcEl = this.getSlotElement(zone, index);
    srcEl?.classList.remove("is-pressed", "is-drag-source");
    this.draggingState = null;
    this.pressedState = null;

    const srcArr = this.getSlotArray(zone);
    const item = srcArr[index];
    if (!item) return;
    if (zone === "loot" && this.roundLocked) return;

    if (dropType === "loot-panel") {
      // 拾取框内松手 -> 弹回原位 + 播松手音
      this.sound.play("pickup");
      if (zone === "loot") {
        this.metrics.recordDragSlip();
        if (this.settings.showDriftVector) {
          this.drawDriftVector(downX, downY, upX, upY, maxDrift, holdMs);
        }
        srcEl?.classList.remove("flash-error");
        void srcEl?.offsetWidth;
        srcEl?.classList.add("flash-error");
      }
      this.renderMetrics();
      return;
    }

    if (dropType === "backpack-slot" && targetIndex !== null) {
      if (zone === "loot") {
        this.executeLootToBackpack(index, targetIndex, srcEl);
      } else {
        this.moveWithinBackpack(index, targetIndex);
      }
      return;
    }

    if (dropType === "backpack-panel") {
      if (zone === "loot") {
        this.executeLootToBackpack(index, null, srcEl);
      } else {
        // 背包面板空白处松手归位
        this.sound.play("pickup");
      }
      return;
    }

    if (dropType === "backpack-equip") {
      // 落到背包上半部装备区/标题区 -> 直接弹回原位，不进背包也不触发销毁
      this.sound.play("pickup");
      return;
    }

    // 落在拾取框与背包之外 -> 弹出高仿销毁确认窗
    this.openDestroyModal(zone, index, item);
  }

  canFitInBackpack(item, preferredSlot = null) {
    if (item.stackable) {
      const canStack = this.backpackSlots.some(
        (x) => x && x.id === item.id && (x.quality || 0) === (item.quality || 0)
      );
      if (canStack) return true;
    }
    if (preferredSlot !== null) {
      const existing = this.backpackSlots[preferredSlot];
      if (!existing) return true;
      return this.backpackSlots.some((x) => x === null);
    }
    return this.backpackSlots.some((x) => x === null);
  }

  triggerBackpackFullAlert(srcEl, playBounceSound = false) {
    if (playBounceSound) this.sound.play("pickup");
    if (srcEl) {
      srcEl.classList.remove("flash-reject-bounce");
      void srcEl.offsetWidth;
      srcEl.classList.add("flash-reject-bounce");
      this.spawnFloatingHint(srcEl, getText(this.settings.lang, "hintBagFull"), "error");
    }
    this.bpPanelEl.classList.remove("flash-error");
    void this.bpPanelEl.offsetWidth;
    this.bpPanelEl.classList.add("flash-error");

    if (this.bpFullToastEl) {
      this.bpFullToastEl.classList.remove("is-open");
      void this.bpFullToastEl.offsetWidth;
      this.bpFullToastEl.classList.add("is-open");
      clearTimeout(this.bpFullToastTimer);
      this.bpFullToastTimer = setTimeout(() => {
        this.bpFullToastEl.classList.remove("is-open");
      }, 1800);
    }
  }

  findFirstEmptyBpSlot() {
    return this.backpackSlots.findIndex((x) => x === null);
  }

  addItemToBackpack(item, preferredSlot = null) {
    if (!this.canFitInBackpack(item, preferredSlot)) return false;

    if (item.stackable) {
      const matchIdx = this.backpackSlots.findIndex(
        (x) => x && x.id === item.id && (x.quality || 0) === (item.quality || 0)
      );
      if (matchIdx !== -1) {
        this.backpackSlots[matchIdx].count += item.count;
        this.updateBpSlotDom(matchIdx);
        return true;
      }
    }

    if (preferredSlot !== null) {
      const existing = this.backpackSlots[preferredSlot];
      if (!existing) {
        this.backpackSlots[preferredSlot] = item;
        this.updateBpSlotDom(preferredSlot);
        return true;
      }
      if (existing.id === item.id && (existing.quality || 0) === (item.quality || 0) && item.stackable) {
        existing.count += item.count;
        this.updateBpSlotDom(preferredSlot);
        return true;
      }
      // 落点已有其他物品：把原格物品先放到首个空格，再把新物放进目标格
      const freeIdx = this.findFirstEmptyBpSlot();
      if (freeIdx === -1) return false;
      this.backpackSlots[freeIdx] = existing;
      this.backpackSlots[preferredSlot] = item;
      this.updateBpSlotDom(freeIdx);
      this.updateBpSlotDom(preferredSlot);
      return true;
    }

    if (item.stackable) {
      const matchIdx = this.backpackSlots.findIndex(
        (x) => x && x.id === item.id && (x.quality || 0) === (item.quality || 0)
      );
      if (matchIdx !== -1) {
        this.backpackSlots[matchIdx].count += item.count;
        this.updateBpSlotDom(matchIdx);
        return true;
      }
    }

    const freeIdx = this.findFirstEmptyBpSlot();
    if (freeIdx === -1) return false;
    this.backpackSlots[freeIdx] = item;
    this.updateBpSlotDom(freeIdx);
    return true;
  }

  executeLootToBackpack(lootIdx, targetBpIdx, srcEl) {
    if (this.roundLocked) return;
    const item = this.lootData.slots[lootIdx];
    if (!item) return;

    if (!this.canFitInBackpack(item, targetBpIdx)) {
      this.triggerBackpackFullAlert(srcEl, targetBpIdx !== null);
      return;
    }

    this.sound.play("pickup");
    this.syncSeenLootRows();

    if (item.isTrash) {
      this.metrics.recordTrashPickup();
      if (srcEl) {
        this.spawnFloatingHint(srcEl, getText(this.settings.lang, "hintTrash"), "error");
      }
    } else {
      this.metrics.recordValidPickup(lootIdx);
    }

    this.lootData.slots[lootIdx] = null;
    this.updateLootSlotDom(lootIdx);
    this.addItemToBackpack(item, targetBpIdx);
    this.renderMetrics();
    this.checkRoundComplete("cleared");
  }

  moveWithinBackpack(fromIdx, toIdx) {
    this.sound.play("pickup");
    if (fromIdx === toIdx) return;
    const src = this.backpackSlots[fromIdx];
    const dst = this.backpackSlots[toIdx];
    if (!src) return;

    if (dst && dst.id === src.id && (dst.quality || 0) === (src.quality || 0) && src.stackable) {
      dst.count += src.count;
      this.backpackSlots[fromIdx] = null;
    } else {
      this.backpackSlots[toIdx] = src;
      this.backpackSlots[fromIdx] = dst;
    }
    this.updateBpSlotDom(fromIdx);
    this.updateBpSlotDom(toIdx);
  }

  openDestroyModal(zone, index, item) {
    this.pendingDestroy = { zone, index, item };
    const el = this.getSlotElement(zone, index);
    el?.classList.add("is-drag-source");

    const label = getItemName(this.settings.lang, item);
    this.destroyTextEl.textContent = getText(this.settings.lang, "destroyPrompt")(label);
    this.destroyModalEl.classList.add("is-open");
  }

  confirmDestroy(confirmed) {
    if (!this.pendingDestroy) return;
    const { zone, index } = this.pendingDestroy;
    this.pendingDestroy = null;
    this.destroyModalEl.classList.remove("is-open");

    const el = this.getSlotElement(zone, index);
    el?.classList.remove("is-drag-source");

    this.metrics.recordDragOut(confirmed);

    if (confirmed) {
      this.sound.play("destroy");
      if (zone === "loot") {
        const doomed = this.lootData.slots[index];
        if (doomed && !doomed.isTrash) this.metrics.markLootSlotRemoved(index);
        this.lootData.slots[index] = null;
        this.updateLootSlotDom(index);
        this.checkRoundComplete("cleared");
      } else {
        this.backpackSlots[index] = null;
        this.updateBpSlotDom(index);
      }
    }

    this.renderMetrics();
  }

  handleTakeAll() {
    if (!this.lootData || this.lootData.isPlayerLoot || this.roundLocked) return;
    let moved = false;
    let hitFull = false;
    for (let idx = 0; idx < this.lootData.slots.length; idx++) {
      const it = this.lootData.slots[idx];
      if (!it) continue;
      if (!this.canFitInBackpack(it, null)) {
        hitFull = true;
        break;
      }
      moved = true;
      if (!it.isTrash) this.metrics.recordValidPickup(idx);
      this.lootData.slots[idx] = null;
      this.addItemToBackpack(it, null);
    }
    if (moved) {
      this.sound.play("pickup");
      this.renderLootPanel();
      this.renderMetrics();
      this.checkRoundComplete("take_all");
    }
    if (hitFull) {
      this.triggerBackpackFullAlert(null, !moved);
    }
  }

  checkRoundComplete(reason = "cleared") {
    const remainingValid = this.lootData.slots.some((x) => x && !x.isTrash);
    if (remainingValid) return;
    this.finalizeRound(reason);
  }

  finalizeRound(reason = "cleared") {
    if (this.roundLocked) return;
    this.roundLocked = true;
    this.roundLockReason = reason;
    this.inputEngine?.cancelActive("loot");

    if (this.pendingDestroy && this.pendingDestroy.zone === "loot") {
      this.pendingDestroy = null;
      this.destroyModalEl.classList.remove("is-open");
    }

    this.lootPanelEl?.classList.add("is-round-locked");
    this.btnTakeAllEl.disabled = true;

    const limitMs = (this.settings.timeLimitSec || 0) * 1000;
    const forcedMs = reason === "timeout" && limitMs > 0 ? limitMs : null;
    this.metrics.finishRound(forcedMs);
    this.renderMetrics();
    this.updateTimerBar();

    if (reason !== "take_all") {
      const gradeInfo = this.metrics.evaluateRoundGrade({
        reason,
        thresholdPx: this.settings.dragThresholdPx * this.settings.hudScale,
      });
      this.updateGradeStatPill(gradeInfo);
      this.showGradeBurst(gradeInfo);
      this.sound.playGrade(gradeInfo.grade);
      if (reason === "timeout") {
        this.highlightMissedHighValueLoot();
      }
    }

    this.updateLockBanner();

    if (this.settings.drillMode === "endless") {
      const delayMs = limitMs > 0 || reason === "timeout" ? 1000 : 420;
      clearTimeout(this.autoNextTimer);
      this.autoNextTimer = setTimeout(() => {
        this.autoNextTimer = null;
        if (this.metrics.isPaused) {
          this.pendingAutoNextOnResume = true;
          return;
        }
        if (!this.pendingDestroy) {
          this.spawnNextBag(false);
        }
      }, delayMs);
    }
  }

  highlightMissedHighValueLoot() {
    if (!this.lootData || !this.lootGridEl) return;
    const seenRows = this.metrics.roundSeenRows || new Set([0, 1, 2, 3]);
    const pickedVals = this.metrics.roundPickupQualities
      .map((q) => q.value)
      .filter((v) => v > 0)
      .sort((a, b) => a - b);
    const medianPicked =
      pickedVals.length > 0 ? pickedVals[Math.floor(pickedVals.length / 2)] : 0;

    const candidates = [];
    this.lootData.slots.forEach((it, idx) => {
      if (!it || it.isTrash) return;
      const totalVal = (it.estValue || 0) * (it.count || 1);
      const row = Math.floor(idx / 4);
      const minMissedVal = seenRows.has(row)
        ? pickedVals.length > 0
          ? Math.max(950_000, medianPicked * 3.5)
          : 600_000
        : pickedVals.length > 0
          ? Math.max(1_800_000, medianPicked * 5.0)
          : 1_200_000;
      if (totalVal >= minMissedVal) {
        candidates.push({ idx, totalVal });
      }
    });
    candidates.sort((a, b) => b.totalVal - a.totalVal);

    const lang = this.settings.lang;
    candidates.slice(0, 4).forEach(({ idx, totalVal }) => {
      const slotEl = this.getSlotElement("loot", idx);
      if (!slotEl) return;
      const silverText = formatSilver(totalVal);
      slotEl.classList.add("is-missed-highval");
      slotEl.dataset.missedSilver = silverText;
      const badge = document.createElement("span");
      badge.className = "missed-val-badge";
      badge.textContent = getText(lang, "missedHighValTag")(silverText);
      slotEl.appendChild(badge);
    });
  }

  updateLockBanner() {
    if (!this.lootLockBannerEl || !this.roundLocked) return;
    const lang = this.settings.lang;
    const isAuto = this.settings.drillMode === "endless";
    let key;
    if (this.roundLockReason === "timeout") {
      key = isAuto ? "lockTimeoutAuto" : "lockTimeoutManual";
    } else {
      key = isAuto ? "lockClearedAuto" : "lockClearedManual";
    }
    this.lootLockBannerEl.textContent = getText(lang, key);
    this.lootLockBannerEl.classList.toggle("is-timeout", this.roundLockReason === "timeout");
    this.lootLockBannerEl.classList.add("is-visible");
  }

  updateTimerBar() {
    if (this.isSwitchingBag) return;
    if (!this.lootTimerWrapEl) return;
    const limitSec = this.settings.timeLimitSec || 0;
    if (limitSec <= 0) {
      this.lootTimerWrapEl.classList.remove("is-active", "is-urgent");
      return;
    }

    this.lootTimerWrapEl.classList.add("is-active");
    if (this.waitingMosaicClick) {
      this.lootTimerWrapEl.classList.remove("is-urgent");
      if (this.lootTimerFillEl) this.lootTimerFillEl.style.width = "100%";
      if (this.lootTimerTextEl) this.lootTimerTextEl.textContent = `${limitSec.toFixed(2)}s`;
      return;
    }

    const limitMs = limitSec * 1000;
    let remainingMs;
    if (this.roundLocked) {
      remainingMs =
        this.roundLockReason === "timeout"
          ? 0
          : Math.max(0, limitMs - (this.metrics.lastFinishedRoundMs || 0));
    } else {
      const elapsed = this.metrics.getCurrentRoundMs();
      remainingMs = Math.max(0, limitMs - elapsed);
      if (!this.metrics.isPaused && remainingMs <= 0) {
        this.finalizeRound("timeout");
        return;
      }
    }

    const pct = Math.max(0, Math.min(100, (remainingMs / limitMs) * 100));
    if (this.lootTimerFillEl) {
      this.lootTimerFillEl.style.width = `${pct.toFixed(2)}%`;
    }
    if (this.lootTimerTextEl) {
      this.lootTimerTextEl.textContent = `${(remainingMs / 1000).toFixed(2)}s`;
    }
    this.lootTimerWrapEl.classList.toggle("is-urgent", remainingMs <= 1000);
  }

  updateGradeStatPill(gradeInfo) {
    if (!this.statGradeEl) return;
    const pill = this.statGradeEl.closest(".stat-pill");
    if (!gradeInfo) {
      this.statGradeEl.textContent = "--";
      if (pill) pill.dataset.grade = "";
      return;
    }
    this.statGradeEl.textContent = gradeInfo.grade;
    if (pill) pill.dataset.grade = gradeInfo.grade;
  }

  showGradeBurst(gradeInfo) {
    if (!this.gradeStageEl || !gradeInfo) return;
    const g = gradeInfo.grade;
    const lootRect = this.lootPanelEl.getBoundingClientRect();
    const hudRect = this.hudStatsEl.getBoundingClientRect();
    const verticalGap = hudRect.top - lootRect.bottom;

    let cx;
    let cy;
    if (verticalGap >= 86) {
      // 放在中央拾取框底边与底部统计栏之间，绝不遮挡拾取框
      cx = lootRect.left + lootRect.width / 2;
      cy = lootRect.bottom + verticalGap / 2;
    } else {
      // 矮屏/高缩放时自动停靠底部统计栏左侧外翼，保证与拾取框零重叠
      cx = Math.max(78, Math.min(lootRect.left - 82, hudRect.left - 80));
      cy = Math.max(110, hudRect.top + 4);
    }

    this.gradeStageEl.style.left = `${Math.round(cx)}px`;
    this.gradeStageEl.style.top = `${Math.round(cy)}px`;
    this.gradeStageEl.innerHTML = "";
    this.gradeStageEl.classList.remove("is-showing");
    void this.gradeStageEl.offsetWidth;

    const wrap = document.createElement("div");
    const tierClass =
      g === "SSS"
        ? "is-tier-sss"
        : g === "SS"
          ? "is-tier-ss"
          : g === "S"
            ? "is-tier-s"
            : `is-tier-cba is-grade-${g.toLowerCase()}`;
    wrap.className = `grade-burst ${tierClass}`;

    if (g === "SSS") {
      const flash = document.createElement("div");
      flash.className = "grade-flash-sss";
      const ringIn = document.createElement("div");
      ringIn.className = "grade-ring grade-ring-sss is-inner";
      const ringOut = document.createElement("div");
      ringOut.className = "grade-ring grade-ring-sss is-outer";
      const slash = document.createElement("div");
      slash.className = "grade-slash is-sss";
      wrap.append(flash, ringIn, ringOut, slash);
      wrap.appendChild(this._buildSparkField(16, 84, true));

      const badge = document.createElement("div");
      badge.className = "grade-badge is-sss";
      for (const ch of ["S", "S", "S"]) {
        const span = document.createElement("span");
        span.className = "grade-char";
        span.textContent = ch;
        badge.appendChild(span);
      }
      wrap.appendChild(badge);
      this._triggerHudReaction("is-pulse-sss", 680);
    } else if (g === "SS") {
      const ring = document.createElement("div");
      ring.className = "grade-ring grade-ring-ss";
      const slash = document.createElement("div");
      slash.className = "grade-slash is-ss";
      wrap.append(ring, slash);
      wrap.appendChild(this._buildSparkField(8, 62, false));

      const badge = document.createElement("div");
      badge.className = "grade-badge is-ss";
      badge.textContent = "SS";
      wrap.appendChild(badge);
      this._triggerHudReaction("is-jolt-ss", 360);
    } else if (g === "S") {
      const ring = document.createElement("div");
      ring.className = "grade-ring grade-ring-s";
      wrap.appendChild(ring);
      const badge = document.createElement("div");
      badge.className = "grade-badge is-s";
      badge.textContent = "S";
      wrap.appendChild(badge);
    } else {
      const badge = document.createElement("div");
      badge.className = `grade-badge is-cba is-grade-${g.toLowerCase()}`;
      badge.textContent = g;
      wrap.appendChild(badge);
    }

    if (typeof gradeInfo.priorityRatio === "number" && gradeInfo.picked > 0) {
      const sub = document.createElement("div");
      sub.className = "grade-prio-sub";
      sub.textContent = getText(this.settings.lang, "gradePrioFmt")(
        Math.round(gradeInfo.priorityRatio * 100)
      );
      wrap.appendChild(sub);
    }

    this.gradeStageEl.appendChild(wrap);
    this.gradeStageEl.classList.add("is-showing");

    const ttl = g === "SSS" ? 1350 : g === "SS" ? 1100 : g === "S" ? 950 : 720;
    clearTimeout(this.gradeBurstTimer);
    this.gradeBurstTimer = setTimeout(() => {
      this.gradeStageEl.classList.remove("is-showing");
      this.gradeStageEl.innerHTML = "";
    }, ttl);
  }

  _buildSparkField(count, maxDist, isSss) {
    const field = document.createElement("div");
    field.className = "grade-spark-field";
    for (let i = 0; i < count; i++) {
      const sp = document.createElement("i");
      sp.className = isSss ? "grade-spark is-sss" : "grade-spark";
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.28;
      const dist = maxDist * (0.68 + Math.random() * 0.45);
      sp.style.setProperty("--sx", `${Math.round(Math.cos(angle) * dist)}px`);
      sp.style.setProperty("--sy", `${Math.round(Math.sin(angle) * dist * 0.58)}px`);
      sp.style.setProperty("--rot", `${Math.round((angle * 180) / Math.PI)}deg`);
      field.appendChild(sp);
    }
    return field;
  }

  _triggerHudReaction(cls, durationMs) {
    if (!this.hudStatsEl) return;
    this.hudStatsEl.classList.remove("is-jolt-ss", "is-pulse-sss");
    void this.hudStatsEl.offsetWidth;
    this.hudStatsEl.classList.add(cls);
    setTimeout(() => this.hudStatsEl.classList.remove(cls), durationMs);
  }

  // === 微移红线与浮字反馈 ===
  drawDriftVector(x1, y1, x2, y2, maxDrift, holdMs) {
    const ns = "http://www.w3.org/2000/svg";
    const g = document.createElementNS(ns, "g");
    g.setAttribute("class", "drift-vector-group");

    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", String(x1));
    circle.setAttribute("cy", String(y1));
    circle.setAttribute("r", String(this.settings.dragThresholdPx * this.settings.hudScale));
    circle.setAttribute("class", "drift-threshold-ring");

    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", String(x1));
    line.setAttribute("y1", String(y1));
    line.setAttribute("x2", String(x2));
    line.setAttribute("y2", String(y2));
    line.setAttribute("class", "drift-arrow-line");

    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(x2));
    dot.setAttribute("cy", String(y2));
    dot.setAttribute("r", "4");
    dot.setAttribute("class", "drift-end-dot");

    g.appendChild(circle);
    g.appendChild(line);
    g.appendChild(dot);
    this.feedbackSvgEl.appendChild(g);

    const tag = document.createElement("div");
    tag.className = "drift-label";
    tag.textContent = getText(this.settings.lang, "slipTag")(maxDrift.toFixed(1), Math.round(holdMs));
    tag.style.left = `${x2 + 12}px`;
    tag.style.top = `${y2 - 14}px`;
    this.toastLayerEl.appendChild(tag);

    setTimeout(() => {
      g.remove();
      tag.remove();
    }, 1050);
  }

  spawnFloatingHint(anchorEl, text, kind) {
    if (!anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const div = document.createElement("div");
    div.className = `slot-float-hint is-${kind}`;
    div.textContent = text;
    div.style.left = `${rect.left + rect.width / 2}px`;
    div.style.top = `${rect.top + 8}px`;
    this.toastLayerEl.appendChild(div);
    setTimeout(() => div.remove(), 800);
  }

  showTooltip(item, slotEl) {
    const rect = slotEl.getBoundingClientRect();
    const lang = this.settings.lang;
    const roman = TIER_ROMAN[item.tier] || "";
    const title = item.isTrash ? `${roman} ${getText(lang, "trashName")}` : getItemName(lang, item);
    const catLabel = getCategoryLabel(lang, item.category);
    const qualText = !item.isTrash && item.quality ? getQualityLabel(lang, item.quality) : "";
    const qualPart = qualText ? ` · ${qualText}` : "";
    const tail = item.isTrash
      ? ` · ${getText(lang, "tooltipSkip")}`
      : ` · ${getText(lang, "tooltipValuePrefix")} ${formatSilver(item.estValue)}`;
    this.tooltipEl.innerHTML = `
      <div class="tt-name">${title}</div>
      <div class="tt-meta">${catLabel}${qualPart}${tail}</div>
    `;
    this.tooltipEl.style.left = `${Math.min(window.innerWidth - 220, rect.right + 8)}px`;
    this.tooltipEl.style.top = `${Math.max(48, rect.top)}px`;
    this.tooltipEl.classList.add("is-visible");
  }

  hideTooltip() {
    this.tooltipEl.classList.remove("is-visible");
  }

  startMetricsLoop() {
    const tick = () => {
      this.updateTimerBar();
      this.renderMetrics();
      this.timerHandle = requestAnimationFrame(tick);
    };
    this.timerHandle = requestAnimationFrame(tick);
  }

  renderMetrics() {
    const s = this.metrics.getSummary();
    const unit = getText(this.settings.lang, "speedUnit");
    const fmtSpeed = (val) => (this.settings.lang === "en" ? `${val}${unit}` : `${val} ${unit}`);

    if (this.statPriorityEl) {
      if (s.roundPriorityPct === null) {
        this.statPriorityEl.textContent = "--";
        if (this.pillPriorityEl) this.pillPriorityEl.dataset.prioState = "";
      } else {
        this.statPriorityEl.textContent = `${Math.round(s.roundPriorityPct)}%`;
        if (this.pillPriorityEl) {
          this.pillPriorityEl.dataset.prioState =
            s.roundPriorityPct >= 90 ? "high" : s.roundPriorityPct < 65 ? "low" : "mid";
        }
      }
    }
    if (this.statRoundSpeedEl) {
      this.statRoundSpeedEl.textContent =
        s.roundValidPickups > 0 && s.roundElapsedMs >= 100
          ? fmtSpeed(s.roundItemsPerSec.toFixed(2))
          : "--";
    }
    this.statSpeedEl.textContent =
      s.totalValidPickups > 0 && s.elapsedMs >= 100
        ? fmtSpeed(s.itemsPerSec.toFixed(2))
        : "--";
    if (this.statRoundAccEl) this.statRoundAccEl.textContent = `${s.roundAccuracy.toFixed(1)}%`;
    this.statAccEl.textContent = `${s.accuracy.toFixed(1)}%`;
    this.statDriftEl.textContent = `${s.roundAvgDrift.toFixed(1)} px`;
    this.statSlipsEl.textContent = String(s.roundDragSlips);
    this.statTrashEl.textContent = String(s.roundTrashPicked);
    this.statOtherErrEl.textContent = `${s.roundDragOut}/${s.roundMissedShift}/${s.roundEmptyClicks}`;
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new AlbionLootApp();
});
