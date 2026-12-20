// 精确 20px 圆形欧氏距离拖拽状态机 + Shift+滚轮垂直滚动修复
export class LootInputEngine {
  constructor({
    lootGridEl,
    backpackGridEl,
    lootPanelEl,
    backpackPanelEl,
    getThresholdPx,
    isModalOpen,
    isLootLocked,
    callbacks,
  }) {
    this.lootGridEl = lootGridEl;
    this.backpackGridEl = backpackGridEl;
    this.lootPanelEl = lootPanelEl;
    this.backpackPanelEl = backpackPanelEl;
    this.getThresholdPx = getThresholdPx;
    this.isModalOpen = isModalOpen;
    this.isLootLocked = isLootLocked;
    this.cb = callbacks;

    this.active = null;
    this.bindEvents();
  }

  cancelActive(onlyZone = null) {
    if (!this.active) return;
    if (onlyZone && this.active.zone !== onlyZone) return;
    const st = this.active;
    this.active = null;
    try {
      if (st.slotEl.hasPointerCapture(st.pointerId)) {
        st.slotEl.releasePointerCapture(st.pointerId);
      }
    } catch {
      // ignore
    }
    this.cb.onPressCancel?.(st.zone, st.index, st.isDragging);
  }

  bindEvents() {
    const onDown = (zone, e) => {
      if (this.isModalOpen()) return;
      if (zone === "loot" && this.isLootLocked?.()) return;
      if (e.button !== 0) return;

      if (zone === "loot" && e.target.closest("button, .albion-scrollbar, #loot-mosaic-gate")) {
        return;
      }

      const slotEl = e.target.closest("[data-slot-index]");
      if (!slotEl) {
        if (zone === "loot") {
          this.cb.onEmptyClick?.(zone, -1, null, e.clientX, e.clientY);
        }
        return;
      }

      const index = Number(slotEl.dataset.slotIndex);
      if (slotEl.dataset.hasItem !== "1") {
        this.cb.onEmptyClick?.(zone, index, slotEl, e.clientX, e.clientY);
        return;
      }

      e.preventDefault();
      try {
        slotEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }

      this.active = {
        pointerId: e.pointerId,
        zone,
        index,
        slotEl,
        downX: e.clientX,
        downY: e.clientY,
        downTime: performance.now(),
        maxDrift: 0,
        isDragging: false,
      };

      this.cb.onPressStart?.(zone, index, slotEl);
    };

    const lootHost = this.lootPanelEl || this.lootGridEl;
    lootHost.addEventListener("pointerdown", (e) => onDown("loot", e));
    this.backpackGridEl.addEventListener("pointerdown", (e) => onDown("backpack", e));

    window.addEventListener("pointermove", (e) => {
      if (!this.active || e.pointerId !== this.active.pointerId) return;
      const st = this.active;
      const threshold = this.getThresholdPx();

      const samples = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : null;
      const pts = samples && samples.length > 0 ? samples : [e];

      for (const pt of pts) {
        const d = Math.hypot(pt.clientX - st.downX, pt.clientY - st.downY);
        if (d > st.maxDrift) st.maxDrift = d;
        if (!st.isDragging && st.maxDrift > threshold) {
          st.isDragging = true;
          this.cb.onDragStart?.(st.zone, st.index, pt.clientX, pt.clientY);
        }
      }

      if (st.isDragging) {
        const targetSlot = this.findBackpackSlotUnder(e.clientX, e.clientY);
        this.cb.onDragMove?.(e.clientX, e.clientY, targetSlot);
      }
    });

    const finishPointer = (e, cancelled = false) => {
      if (!this.active || e.pointerId !== this.active.pointerId) return;
      const st = this.active;
      this.active = null;

      try {
        if (st.slotEl.hasPointerCapture(e.pointerId)) {
          st.slotEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      const holdMs = performance.now() - st.downTime;
      const finalDrift = Math.hypot(e.clientX - st.downX, e.clientY - st.downY);
      const maxDrift = Math.max(st.maxDrift, finalDrift);

      if (cancelled) {
        this.cb.onPressCancel?.(st.zone, st.index, st.isDragging);
        return;
      }

      if (!st.isDragging) {
        this.cb.onClickRelease?.({
          zone: st.zone,
          index: st.index,
          shiftKey: Boolean(e.shiftKey),
          maxDrift,
          holdMs,
          slotEl: st.slotEl,
        });
        return;
      }

      const drop = this.classifyDropTarget(e.clientX, e.clientY);
      this.cb.onDragEnd?.({
        zone: st.zone,
        index: st.index,
        dropType: drop.type,
        targetIndex: drop.targetIndex,
        downX: st.downX,
        downY: st.downY,
        upX: e.clientX,
        upY: e.clientY,
        maxDrift,
        holdMs,
      });
    };

    window.addEventListener("pointerup", (e) => finishPointer(e, false));
    window.addEventListener("pointercancel", (e) => finishPointer(e, true));
  }

  findBackpackSlotUnder(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const slot = el.closest("#backpack-grid [data-slot-index]");
    return slot ? Number(slot.dataset.slotIndex) : null;
  }

  classifyDropTarget(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return { type: "outside", targetIndex: null };

    const bpSlot = el.closest("#backpack-grid [data-slot-index]");
    if (bpSlot) {
      return { type: "backpack-slot", targetIndex: Number(bpSlot.dataset.slotIndex) };
    }
    if (el.closest(".bp-grid-viewport")) {
      return { type: "backpack-panel", targetIndex: null };
    }
    if (el.closest("#backpack-panel")) {
      return { type: "backpack-equip", targetIndex: null };
    }
    if (el.closest("#loot-panel")) {
      return { type: "loot-panel", targetIndex: null };
    }
    return { type: "outside", targetIndex: null };
  }
}

// 绑定复刻游戏内 2 格步长(~176px)与限速指数阻尼动画的垂直滚动，并修复 Shift+滚轮横向映射及高刷/DPI 取整导致无法到顶/底问题
export function bindShiftSafeScroll(scrollContainer, trackEl, thumbEl, upBtn, downBtn) {
  const WHEEL_STEP_PX = 176; // 约 2.2 个物品行距 (2 * 80 + 16 = 176px，匹配实机录屏 177.5px)
  let virtualScroll = scrollContainer.scrollTop;
  let targetScroll = scrollContainer.scrollTop;
  let rafId = null;
  let lastTs = 0;

  const getMaxScroll = () => Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);

  const syncThumb = () => {
    const { scrollTop, scrollHeight, clientHeight } = scrollContainer;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    if (maxScroll <= 1) {
      trackEl.parentElement.classList.add("is-hidden");
      return;
    }
    trackEl.parentElement.classList.remove("is-hidden");
    const trackH = trackEl.clientHeight;
    const ratio = clientHeight / scrollHeight;
    const thumbH = Math.max(26, Math.round(trackH * ratio));
    const maxTop = Math.max(0, trackH - thumbH);
    let top;
    if (scrollTop <= 1) {
      top = 0;
    } else if (maxScroll - scrollTop <= 1.5) {
      top = maxTop;
    } else {
      top = Math.max(0, Math.min(maxTop, Math.round((scrollTop / maxScroll) * maxTop)));
    }
    thumbEl.style.height = `${thumbH}px`;
    thumbEl.style.transform = `translateY(${top}px)`;
  };

  const stopAnim = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const stepFrame = (now) => {
    const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    const maxScroll = getMaxScroll();
    targetScroll = Math.max(0, Math.min(maxScroll, targetScroll));
    const rem = targetScroll - virtualScroll;
    const dist = Math.abs(rem);
    const minStep = 125 * dtSec;

    if (dist <= Math.max(0.5, minStep)) {
      virtualScroll = targetScroll;
      scrollContainer.scrollTop = targetScroll;
      rafId = null;
      syncThumb();
      return;
    }

    const maxSpeed = Math.max(720, dist * 4.0);
    const expStep = dist * (1 - Math.exp(-10.0 * dtSec));
    const move = Math.min(dist, Math.min(maxSpeed * dtSec, Math.max(minStep, expStep)));
    virtualScroll = Math.max(0, Math.min(maxScroll, virtualScroll + Math.sign(rem) * move));
    scrollContainer.scrollTop = virtualScroll;
    syncThumb();
    rafId = requestAnimationFrame(stepFrame);
  };

  const startSmoothLoop = () => {
    if (rafId === null) {
      virtualScroll = scrollContainer.scrollTop;
      lastTs = performance.now();
      rafId = requestAnimationFrame(stepFrame);
    }
  };

  const resetScroll = () => {
    stopAnim();
    virtualScroll = 0;
    targetScroll = 0;
    scrollContainer.scrollTop = 0;
    syncThumb();
  };

  const wheelHost = scrollContainer.parentElement || scrollContainer;
  wheelHost.addEventListener(
    "wheel",
    (e) => {
      const maxScroll = getMaxScroll();
      if (maxScroll <= 0) return;
      e.preventDefault();
      if (rafId === null) {
        virtualScroll = scrollContainer.scrollTop;
        targetScroll = virtualScroll;
      }
      // 按住 Shift 时浏览器常把滚轮映射为 deltaX
      const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      let step;
      if (e.deltaMode === 1) {
        step = (raw / 3) * WHEEL_STEP_PX;
      } else if (e.deltaMode === 2) {
        step = Math.sign(raw) * scrollContainer.clientHeight * 0.85;
      } else if (Math.abs(raw) >= 48) {
        const notches = Math.sign(raw) * Math.max(1, Math.round(Math.abs(raw) / 100));
        step = notches * WHEEL_STEP_PX;
      } else {
        step = raw * (WHEEL_STEP_PX / 100);
      }
      targetScroll = Math.max(0, Math.min(maxScroll, targetScroll + step));
      startSmoothLoop();
    },
    { passive: false }
  );

  scrollContainer.addEventListener("scroll", syncThumb);

  // 支持拖动滚动条滑块（实时跟手，不额外延迟）
  let dragState = null;
  thumbEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    stopAnim();
    thumbEl.setPointerCapture(e.pointerId);
    dragState = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startScroll: scrollContainer.scrollTop,
    };
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const trackH = trackEl.clientHeight;
    const thumbH = thumbEl.offsetHeight;
    const maxTop = Math.max(1, trackH - thumbH);
    const maxScroll = getMaxScroll();
    const dy = e.clientY - dragState.startY;
    const nextTop = Math.max(0, Math.min(maxScroll, dragState.startScroll + (dy / maxTop) * maxScroll));
    scrollContainer.scrollTop = nextTop;
    virtualScroll = nextTop;
    targetScroll = nextTop;
  });
  window.addEventListener("pointerup", (e) => {
    if (dragState && e.pointerId === dragState.pointerId) {
      dragState = null;
    }
  });

  // 点击轨道平滑跳转
  trackEl.addEventListener("pointerdown", (e) => {
    if (e.target === thumbEl || e.button !== 0) return;
    const rect = trackEl.getBoundingClientRect();
    const clickRatio = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const maxScroll = getMaxScroll();
    if (rafId === null) {
      virtualScroll = scrollContainer.scrollTop;
      targetScroll = virtualScroll;
    }
    targetScroll = clickRatio * maxScroll;
    startSmoothLoop();
  });

  upBtn?.addEventListener("click", () => {
    const maxScroll = getMaxScroll();
    if (rafId === null) {
      virtualScroll = scrollContainer.scrollTop;
      targetScroll = virtualScroll;
    }
    targetScroll = Math.max(0, Math.min(maxScroll, targetScroll - WHEEL_STEP_PX));
    startSmoothLoop();
  });
  downBtn?.addEventListener("click", () => {
    const maxScroll = getMaxScroll();
    if (rafId === null) {
      virtualScroll = scrollContainer.scrollTop;
      targetScroll = virtualScroll;
    }
    targetScroll = Math.max(0, Math.min(maxScroll, targetScroll + WHEEL_STEP_PX));
    startSmoothLoop();
  });

  return { syncThumb, resetScroll };
}
