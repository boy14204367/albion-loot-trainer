// Web Audio API 并发音效引擎：预解码 WAV，防止高频连点吞音
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.gainNode = null;
    this.buffers = new Map();
    this.enabled = true;
    this.volume = 0.85;
    this.loadingPromise = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.enabled ? this.volume : 0;
      this.gainNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  async preload() {
    if (this.loadingPromise) return this.loadingPromise;
    this.ensureContext();
    const files = {
      pickup: "assets/audio/pickup_place.wav",
      drag: "assets/audio/drag_start.wav",
      destroy: "assets/audio/destroy.wav",
    };
    this.loadingPromise = Promise.all(
      Object.entries(files).map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch (err) {
          console.warn("[SoundEngine] Failed to preload", key, err);
        }
      })
    );
    return this.loadingPromise;
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime);
    }
  }

  setVolume(val01) {
    this.volume = Math.max(0, Math.min(1, Number(val01)));
    if (this.gainNode && this.ctx && this.enabled) {
      this.gainNode.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  play(key) {
    if (!this.enabled) return;
    this.ensureContext();
    const buf = this.buffers.get(key);
    if (!buf) {
      // 兜底触发懒加载，下一音就能响
      this.preload();
      return;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gainNode);
    src.start(0);
  }
}
