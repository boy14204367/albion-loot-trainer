// 全物品图鉴页逻辑：加载 ~6,333 基础物品，支持搜索、分类/等阶/附魔切换、中英无刷新切换、分页渲染与 CSV 导出
import { getCategoryLabel, getText } from "./i18n.js";

const SETTINGS_KEY = "albion_loot_settings_v1";
const PAGE_SIZE = 72;
const QUALITY_SLOTS = new Set([
  "MainHand", "OffHand", "Head", "Armor", "Shoes", "Bag", "Cape", "Mount", "Tool",
]);

class CatalogBrowser {
  constructor() {
    this.lang = this.loadLang();
    this.allItems = [];
    this.filtered = [];
    this.categories = [];
    this.page = 1;
    this.enchant = 0;
    this.quality = 1;

    this.searchEl = document.getElementById("cat-search");
    this.catEl = document.getElementById("cat-category");
    this.tierEl = document.getElementById("cat-tier");
    this.enchEl = document.getElementById("cat-enchant");
    this.qualEl = document.getElementById("cat-quality");
    this.countEl = document.getElementById("cat-count");
    this.gridEl = document.getElementById("cat-grid");
    this.loadMoreEl = document.getElementById("cat-load-more");
    this.langBtnEl = document.getElementById("cat-lang-btn");

    this.init();
  }

  loadLang() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      return saved.lang === "en" ? "en" : "zh";
    } catch {
      return "zh";
    }
  }

  saveLang(lang) {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      saved.lang = lang;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
    } catch {
      // ignore
    }
  }

  async init() {
    const res = await fetch("data/albion-items-catalog.json");
    this.allItems = await res.json();
    this.categories = Array.from(new Set(this.allItems.map((x) => x.category))).sort();

    this.populateCategoryOptions();
    this.bindEvents();
    this.applyLanguage();
    this.applyFilter();
  }

  populateCategoryOptions() {
    const prevVal = this.catEl.value || "ALL";
    this.catEl.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "ALL";
    allOpt.textContent = getText(this.lang, "catAllCategories");
    this.catEl.appendChild(allOpt);
    for (const c of this.categories) {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = getCategoryLabel(this.lang, c);
      this.catEl.appendChild(opt);
    }
    this.catEl.value = prevVal;
  }

  bindEvents() {
    let timer = null;
    this.searchEl.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.applyFilter(), 120);
    });
    this.catEl.addEventListener("change", () => this.applyFilter());
    this.tierEl.addEventListener("change", () => this.applyFilter());
    this.enchEl.addEventListener("change", () => {
      this.enchant = Number(this.enchEl.value);
      this.renderPage(true);
    });
    this.qualEl.addEventListener("change", () => {
      this.quality = Number(this.qualEl.value);
      this.renderPage(true);
    });
    this.loadMoreEl.addEventListener("click", () => {
      this.page += 1;
      this.renderPage(false);
    });
    this.langBtnEl?.addEventListener("click", () => {
      this.lang = this.lang === "en" ? "zh" : "en";
      this.saveLang(this.lang);
      this.applyLanguage();
      this.updateCountText();
      this.renderPage(true);
    });
  }

  applyLanguage() {
    const lang = this.lang;
    const t = (k) => getText(lang, k);
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.title = t("catPageTitle");

    const backEl = document.getElementById("cat-back-link");
    if (backEl) backEl.textContent = t("catBackLink");
    const hdrEl = document.getElementById("cat-header-title");
    if (hdrEl) hdrEl.textContent = t("catHeaderTitle");
    const expEl = document.getElementById("cat-export-btn");
    if (expEl) expEl.textContent = t("catExportCsv");
    if (this.langBtnEl) {
      this.langBtnEl.textContent = t("btnLangLabel");
      this.langBtnEl.title = t("btnLangTitle");
    }
    this.searchEl.placeholder = t("catSearchPlaceholder");

    this.populateCategoryOptions();

    Array.from(this.tierEl.options).forEach((opt) => {
      if (opt.value === "ALL") opt.textContent = t("catAllTiers");
      else if (opt.value === "0") opt.textContent = t("catTierNone");
    });
    Array.from(this.enchEl.options).forEach((opt) => {
      opt.textContent = t("catEnchantOpt")(opt.value);
    });
    const qMap = t("catQualityOpts");
    Array.from(this.qualEl.options).forEach((opt) => {
      if (qMap[opt.value]) opt.textContent = qMap[opt.value];
    });
  }

  updateCountText() {
    this.countEl.textContent = getText(this.lang, "catCountFmt")(this.filtered.length, this.allItems.length);
  }

  applyFilter() {
    const q = this.searchEl.value.trim().toLowerCase();
    const cat = this.catEl.value;
    const tier = this.tierEl.value;

    this.filtered = this.allItems.filter((it) => {
      if (cat !== "ALL" && it.category !== cat) return false;
      if (tier !== "ALL" && String(it.tier) !== tier) return false;
      if (q) {
        const hay = `${it.nameZh} ${it.nameEn} ${it.id} ${it.purposeZh}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    this.page = 1;
    this.updateCountText();
    this.renderPage(true);
  }

  getRenderUrl(item) {
    const hasEnch = this.enchant > 0 && item.enchants && item.enchants.includes(this.enchant);
    const idWithEnch = hasEnch ? `${item.id}@${this.enchant}` : item.id;
    const q = QUALITY_SLOTS.has(item.slot) ? this.quality : 1;
    return `https://render.albiononline.com/v1/item/${idWithEnch}.png?size=96&quality=${q}`;
  }

  renderPage(reset) {
    if (reset) this.gridEl.innerHTML = "";
    const start = reset ? 0 : (this.page - 1) * PAGE_SIZE;
    const slice = this.filtered.slice(start, this.page * PAGE_SIZE);
    const lang = this.lang;
    const t = (k) => getText(lang, k);

    const frag = document.createDocumentFragment();
    for (const item of slice) {
      const card = document.createElement("div");
      card.className = "cat-card";

      const displayName = lang === "en" ? item.nameEn || item.nameZh : item.nameZh;
      const img = document.createElement("img");
      img.loading = "lazy";
      img.src = this.getRenderUrl(item);
      img.alt = displayName;
      img.onerror = () => {
        img.onerror = null;
        img.src =
          "data:image/svg+xml;utf8," +
          encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="66" height="66" viewBox="0 0 66 66"><rect width="66" height="66" rx="6" fill="#1a1e26" stroke="#39404d"/><text x="33" y="37" text-anchor="middle" fill="#6e7787" font-size="11" font-family="sans-serif">${t("catNoImg")}</text></svg>`
          );
      };

      const body = document.createElement("div");
      body.className = "cat-card-body";
      const tierStr = t("tierLabel")(item.tier);
      const handStr = item.handedness
        ? ` · ${item.handedness === "1H" ? t("catHand1H") : t("catHand2H")}`
        : "";
      const catStr = getCategoryLabel(lang, item.category);
      const subText = lang === "en" ? `${item.nameZh} · ${item.purposeZh}` : item.purposeZh;
      body.innerHTML = `
        <div class="cat-title">${displayName}</div>
        <div class="cat-meta">${tierStr} · ${catStr}${handStr}</div>
        <div class="cat-purpose">${subText}</div>
        <div class="cat-id">${item.id}</div>
      `;

      card.appendChild(img);
      card.appendChild(body);
      frag.appendChild(card);
    }
    this.gridEl.appendChild(frag);

    const shown = Math.min(this.page * PAGE_SIZE, this.filtered.length);
    this.loadMoreEl.style.display = shown < this.filtered.length ? "inline-flex" : "none";
    this.loadMoreEl.textContent = t("catLoadMore")(shown, this.filtered.length);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new CatalogBrowser();
});
