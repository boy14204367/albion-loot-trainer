import {
  getCategoryLabel,
  getItemName,
  getProfileLabel,
  getQualityLabel,
  getText,
} from "./i18n.js";
import { SoundEngine } from "./audio.js";
import { LootGenerator } from "./generator.js";
import { LootInputEngine, bindShiftSafeScroll } from "./input-engine.js";
import { MetricsTracker } from "./metrics.js";

const SETTINGS_KEY = "albion_loot_settings_v1";
const BACKPACK_CAPACITY = 48; // 固定 4 列 x 12 行

const DEFAULT_SETTINGS = {
  lang: "zh", // zh | en
  mode: "pvp", // pvp | chest
  profile: "mixed", // mixed | solo_1v1 | group_7v7 | hauler_budget | hauler_gucci
  drillMode: "endless", // endless | manual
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

    this.cacheDom();
    this.init();
  }

  loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      if (saved.profile === "group_5v5") saved.profile = "group_7v7";
      if (saved.drillMode !== "endless" && saved.drillMode !== "manual") saved.drillMode = "endless";
      if (saved.lang !== "zh" && saved.lang !== "en") saved.lang = "zh";
      delete saved.lootPanelPos;
      return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
      return { ...DEFAULT_SETTINGS };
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
    this.profileSelectEl = document.getElementById("ctrl-profile");
    this.drillSelectEl = document.getElementById("ctrl-drill");
    this.settingsDrawerEl = document.getElementById("settings-drawer");
    this.langBtnEl = document.getElementById("btn-lang");
    this.setLangEl = document.getElementById("set-lang");

    this.statSpeedEl = document.getElementById("stat-speed");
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
      callbacks: {
        onEmptyClick: (zone, idx, el) => this.handleEmptyClick(zone, idx, el),
        onPressStart: (zone, idx, el) => this.handlePressStart(zone, idx, el),
        onDragStart: (zone, idx, x, y) => this.handleDragStart(zone, idx, x, y),
        onDragMove: (x, y, targetBpIdx) => this.handleDragMove(x, y, targetBpIdx),
        onPressCancel: (zone, idx) => this.handlePressCancel(zone, idx),
        onClickRelease: (info) => this.handleClickRelease(info),
        onDragEnd: (info) => this.handleDragEnd(info),
      },
    });

    this.renderBackpack();
    this.spawnNextBag(true);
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
    this.lootScrollEl.addEventListener("scroll", () => this.updateLootFadeMask());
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
    this.profileSelectEl.value = this.settings.profile;
    this.drillSelectEl.value = this.settings.drillMode;
    this.syncProfileVisibility();

    this.modeSelectEl.addEventListener("change", () => {
      this.modeSelectEl.blur();
      this.settings.mode = this.modeSelectEl.value;
      this.syncProfileVisibility();
      this.saveSettings();
      this.resetDrillSession();
    });
    this.profileSelectEl.addEventListener("change", () => {
      this.profileSelectEl.blur();
      this.settings.profile = this.profileSelectEl.value;
      this.saveSettings();
      this.resetDrillSession();
    });
    this.drillSelectEl.addEventListener("change", () => {
      this.drillSelectEl.blur();
      this.settings.drillMode = this.drillSelectEl.value;
      this.saveSettings();
      this.resetDrillSession();
    });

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
    document.getElementById("btn-clear-bp").addEventListener("click", () => this.clearBackpack());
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
    bindRange("set-trash", "val-trash", "trashRate", (v) => `${Math.round(v * 100)}%`);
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
      this.metrics.pause();
    } else {
      this.metrics.resume();
    }
    this.pauseOverlayEl.classList.toggle("is-open", nextPaused);
    this.btnPauseEl.classList.toggle("is-paused", nextPaused);
    this.btnPauseEl.textContent = getText(this.settings.lang, nextPaused ? "btnResume" : "btnPause");
    this.renderMetrics();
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

    this.profileSelectEl.title = t("profileTitle");
    const profOpts = {
      mixed: t("profileMixed"),
      solo_1v1: t("profileSolo"),
      group_7v7: t("profile7v7"),
      hauler_budget: t("profileHaulerBudget"),
      hauler_gucci: t("profileHaulerGucci"),
    };
    Array.from(this.profileSelectEl.options).forEach((opt) => {
      if (profOpts[opt.value]) opt.textContent = profOpts[opt.value];
    });

    this.drillSelectEl.title = t("drillTitle");
    const drillOpts = { endless: t("drillEndless"), manual: t("drillManual") };
    Array.from(this.drillSelectEl.options).forEach((opt) => {
      if (drillOpts[opt.value]) opt.textContent = drillOpts[opt.value];
    });

    // 按钮 title / aria-label / 语言按钮文案
    const btnNextEl = document.getElementById("btn-next-bag");
    if (btnNextEl) btnNextEl.title = t("btnNextBagTitle");
    this.btnPauseEl.title = t("btnPauseTitle");
    this.btnPauseEl.textContent = t(this.metrics.isPaused ? "btnResume" : "btnPause");
    const btnClearEl = document.getElementById("btn-clear-bp");
    if (btnClearEl) {
      btnClearEl.textContent = t("btnClearBp");
      btnClearEl.title = t("btnClearBpTitle");
    }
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
    this.profileSelectEl.disabled = this.settings.mode !== "pvp";
  }

  bindShortcuts() {
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT") return;
      if (e.key === "Escape") {
        if (this.pendingDestroy) {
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
    this.togglePause(false);
    this.metrics.resetSession();
    this.clearBackpack();
    this.spawnNextBag(true);
    this.renderMetrics();
  }

  clearBackpack() {
    this.backpackSlots = new Array(BACKPACK_CAPACITY).fill(null);
    this.bpScrollSync?.resetScroll();
    this.renderBackpack();
  }

  applyPlayerLoadout(profileKey) {
    if (!this.generator) return;
    const presetKey =
      profileKey === "group_7v7"
        ? "group_7v7"
        : profileKey === "hauler_budget" || profileKey === "hauler_gucci"
          ? "gank"
          : "solo_1v1";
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

  spawnNextBag(isReset) {
    if (!this.generator) return;
    this.hideTooltip();
    this.roundClearedToastEl?.remove();
    this.roundClearedToastEl = null;
    this.lootData = this.generator.generate({
      mode: this.settings.mode,
      profile: this.settings.profile,
      trashRate: this.settings.trashRate,
      minItems: 10,
      maxItemsOverride: 0,
    });

    const validTargets = this.lootData.slots.filter((x) => x && !x.isTrash).length;
    this.metrics.startNewRound(validTargets);

    const loadoutProfile =
      this.lootData.mode === "pvp" ? this.lootData.profile : this.settings.profile;
    this.applyPlayerLoadout(loadoutProfile);

    this.lootScrollSync?.resetScroll();
    this.renderLootPanel();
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
  handleEmptyClick(zone, idx, el) {
    if (zone !== "loot") return;
    this.metrics.recordEmptyClick();
    el.classList.remove("flash-warn");
    void el.offsetWidth;
    el.classList.add("flash-warn");
    this.spawnFloatingHint(el, getText(this.settings.lang, "hintEmpty"), "warn");
    this.renderMetrics();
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
    if (preferredSlot !== null) {
      const existing = this.backpackSlots[preferredSlot];
      if (!existing) return true;
      if (
        existing.id === item.id &&
        (existing.quality || 0) === (item.quality || 0) &&
        item.stackable
      ) {
        return true;
      }
      return this.backpackSlots.some((x) => x === null);
    }

    if (item.stackable) {
      const canStack = this.backpackSlots.some(
        (x) => x && x.id === item.id && (x.quality || 0) === (item.quality || 0)
      );
      if (canStack) return true;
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
    const item = this.lootData.slots[lootIdx];
    if (!item) return;

    if (!this.canFitInBackpack(item, targetBpIdx)) {
      this.triggerBackpackFullAlert(srcEl, targetBpIdx !== null);
      return;
    }

    this.sound.play("pickup");

    if (item.isTrash) {
      this.metrics.recordTrashPickup();
      if (srcEl) {
        this.spawnFloatingHint(srcEl, getText(this.settings.lang, "hintTrash"), "error");
      }
    } else {
      this.metrics.recordValidPickup();
    }

    this.lootData.slots[lootIdx] = null;
    this.updateLootSlotDom(lootIdx);
    this.addItemToBackpack(item, targetBpIdx);
    this.renderMetrics();
    this.checkRoundComplete();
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
        this.lootData.slots[index] = null;
        this.updateLootSlotDom(index);
        this.checkRoundComplete();
      } else {
        this.backpackSlots[index] = null;
        this.updateBpSlotDom(index);
      }
    }

    this.renderMetrics();
  }

  handleTakeAll() {
    if (!this.lootData || this.lootData.isPlayerLoot) return;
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
      if (!it.isTrash) this.metrics.recordValidPickup();
      this.lootData.slots[idx] = null;
      this.addItemToBackpack(it, null);
    }
    if (moved) {
      this.sound.play("pickup");
      this.renderLootPanel();
      this.renderMetrics();
      this.checkRoundComplete();
    }
    if (hitFull) {
      this.triggerBackpackFullAlert(null, !moved);
    }
  }

  checkRoundComplete() {
    const remainingValid = this.lootData.slots.some((x) => x && !x.isTrash);
    if (remainingValid) return;

    this.metrics.finishRound();
    this.renderMetrics();

    if (this.settings.drillMode === "manual") {
      this.roundClearedToastEl?.remove();
      const banner = document.createElement("div");
      banner.className = "round-cleared-toast";
      banner.textContent = getText(this.settings.lang, "manualClearedToast");
      document.body.appendChild(banner);
      this.roundClearedToastEl = banner;
      return;
    }

    // 短暂停顿后切换下一包，保留最后一刻清空视觉
    setTimeout(() => {
      if (!this.pendingDestroy && !this.metrics.isPaused) {
        this.spawnNextBag(false);
      }
    }, 240);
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
      this.renderMetrics();
      this.timerHandle = requestAnimationFrame(tick);
    };
    this.timerHandle = requestAnimationFrame(tick);
  }

  renderMetrics() {
    const s = this.metrics.getSummary();
    const unit = getText(this.settings.lang, "speedUnit");
    const rate = s.itemsPerSec.toFixed(2);
    this.statSpeedEl.textContent =
      s.totalValidPickups > 0 && s.elapsedMs >= 100
        ? this.settings.lang === "en"
          ? `${rate}${unit}`
          : `${rate} ${unit}`
        : "--";
    this.statAccEl.textContent = `${s.accuracy.toFixed(1)}%`;
    this.statDriftEl.textContent = `${s.avgDrift.toFixed(1)} px`;
    this.statSlipsEl.textContent = String(s.totalDragSlips);
    this.statTrashEl.textContent = String(s.totalTrashPicked);
    this.statOtherErrEl.textContent = `${s.totalDragOut}/${s.totalMissedShift}/${s.totalEmptyClicks}`;
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new AlbionLootApp();
});
