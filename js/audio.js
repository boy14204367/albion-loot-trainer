// Web Audio API 并发音效引擎：预解码原生 WAV + 《吸血鬼爬行者》风立体声爆箱/连击评级 WAV 音效
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.gainNode = null;
    this.buffers = new Map();
    this.enabled = true;
    this.volume = 0.85;
    this.loadingPromise = null;
    this.lastVariant = { SS: -1, SSS: -1 };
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

  _pickVariant(grade) {
    const prev = this.lastVariant[grade] ?? -1;
    const choices = [0, 1, 2].filter((v) => v !== prev || Math.random() < 0.15);
    const next = choices[Math.floor(Math.random() * choices.length)];
    this.lastVariant[grade] = next;
    return next;
  }

  async preload() {
    if (this.loadingPromise) return this.loadingPromise;
    this.ensureContext();
    const files = {
      pickup: "assets/audio/pickup_place.wav",
      drag: "assets/audio/drag_start.wav",
      destroy: "assets/audio/destroy.wav",
      grade_s: "assets/audio/grade_s.wav",
      grade_ss_0: "assets/audio/grade_ss_0.wav",
      grade_ss_1: "assets/audio/grade_ss_1.wav",
      grade_ss_2: "assets/audio/grade_ss_2.wav",
      grade_sss_0: "assets/audio/grade_sss_0.wav",
      grade_sss_1: "assets/audio/grade_sss_1.wav",
      grade_sss_2: "assets/audio/grade_sss_2.wav",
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

  _playBuffer(key, gainScale = 1.0) {
    const buf = this.buffers.get(key);
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    if (gainScale !== 1.0) {
      const g = this.ctx.createGain();
      g.gain.value = gainScale;
      src.connect(g);
      g.connect(this.gainNode);
    } else {
      src.connect(this.gainNode);
    }
    src.start(0);
    return true;
  }

  play(key) {
    if (!this.enabled) return;
    this.ensureContext();
    if (!this._playBuffer(key)) {
      this.preload();
    }
  }

  playGrade(grade, forcedVariant = null) {
    if (!this.enabled) return { grade, variant: null };
    if (grade !== "S" && grade !== "SS" && grade !== "SSS") {
      return { grade, variant: null };
    }

    this.ensureContext();
    let variant = 0;
    let key = "grade_s";
    if (grade === "SS" || grade === "SSS") {
      variant =
        forcedVariant !== null && [0, 1, 2].includes(forcedVariant)
          ? forcedVariant
          : this._pickVariant(grade);
      key = `grade_${grade.toLowerCase()}_${variant}`;
    }

    const played = this._playBuffer(key, grade === "SSS" ? 1.05 : 0.95);
    if (!played) {
      this.preload().then(() => {
        if (this.enabled) this._playBuffer(key, grade === "SSS" ? 1.05 : 0.95);
      });
    }
    return { grade, variant };
  }
}
