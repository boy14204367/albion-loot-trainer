// 尸体包（抢包模式）与宝箱（抢箱子模式）生成器
// 严格遵循：固定前排装备顺序、单双手副手联动、高阶装备配高阶坐骑、运货佬最高20行(80格)、真实独立40%碎率

const EQUIPMENT_SLOTS = new Set([
  "MainHand",
  "OffHand",
  "Head",
  "Armor",
  "Shoes",
  "Bag",
  "Cape",
  "Mount",
  "Tool",
]);

// 欧服击杀统计实测品质分布（严格锁定 q5 金边 = 1%）
const WEIGHTS_EQ_COMBAT = [0.11, 0.13, 0.12, 0.63, 0.01]; // 身上战斗装
const WEIGHTS_EQ_BUDGET = [0.34, 0.32, 0.19, 0.14, 0.01]; // 平民运货佬廉价装
const WEIGHTS_EQ_BAG = [0.28, 0.24, 0.19, 0.28, 0.01]; // 身上背包
const WEIGHTS_MOUNT = [0.51, 0.14, 0.08, 0.26, 0.01]; // 坐骑 (T3马固定q1)
const WEIGHTS_TOOL = [0.65, 0.2, 0.1, 0.04, 0.01]; // 采集工具
const WEIGHTS_INV_GEAR = [0.33, 0.38, 0.17, 0.11, 0.01]; // 背包栏装备 & 宝箱装备

const QUALITY_LABELS = {
  1: "普通",
  2: "良好",
  3: "卓著",
  4: "杰出",
  5: "★ 杰作",
};

const QUALITY_VALUE_MULT = {
  0: 1.0,
  1: 1.0,
  2: 1.03,
  3: 1.08,
  4: 1.18,
  5: 1.85,
};

function rollQuality(weights) {
  const r = Math.random();
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i];
    if (r < acc) return i + 1;
  }
  return weights.length;
}

const TIER_PREFIX = {
  2: "新兵级",
  3: "老手级",
  4: "专家级",
  5: "高手级",
  6: "大师级",
  7: "宗师级",
  8: "禅师级",
};

const PLAYER_NAMES = [
  "Shyrastik", "Adventurra", "Sacellum", "saratomb", "MelodyEuro",
  "Tarik9", "KragothEU", "VexedRat", "BrimstoneX", "MistWalker88",
  "FrostClap", "IronMule", "OxExpress", "ShadowGank", "CarleonRunner",
];

const CHEST_NAMES = [
  { name: "罕见宝箱", nameEn: "Rare Chest", bonusPct: 271, bonus: "+271%加成" },
  { name: "传奇宝箱", nameEn: "Legendary Chest", bonusPct: 412, bonus: "+412%加成" },
  { name: "精英大型宝箱", nameEn: "Elite Large Chest", bonusPct: 328, bonus: "+328%加成" },
  { name: "阿瓦隆黄金宝箱", nameEn: "Avalonian Gold Chest", bonusPct: 480, bonus: "+480%加成" },
  { name: "迷雾遗迹宝箱", nameEn: "Mists Relic Chest", bonusPct: 295, bonus: "+295%加成" },
];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickOne(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function clampTier(tier) {
  const t = Number(tier) || 4;
  return Math.max(2, Math.min(8, t));
}

function isGucciItem(item) {
  if (!item) return false;
  if (item.role === "gucci") return true;
  if (item.tier === 7 && item.enchant >= 3) return true;
  if (item.tier === 8 && item.enchant >= 1) return true;
  return false;
}

function cloneItem(template, countOverride = null, qualityContext = "inv") {
  const count =
    countOverride !== null
      ? countOverride
      : template.stackable && template.maxStack > 1
        ? randInt(1, template.maxStack)
        : 1;

  let quality = 0;
  let qualityLabel = "";
  let icon = template.localIcon;
  let fallbackIcon = template.cdnIcon;
  let estValue = template.estValue;

  if (template.hasQuality) {
    if (template.id === "T3_MOUNT_HORSE") {
      quality = 1;
    } else if (template.slot === "Tool") {
      quality = rollQuality(WEIGHTS_TOOL);
    } else if (qualityContext === "eq_combat") {
      quality = rollQuality(WEIGHTS_EQ_COMBAT);
    } else if (qualityContext === "eq_budget") {
      quality = rollQuality(WEIGHTS_EQ_BUDGET);
    } else if (qualityContext === "eq_bag") {
      quality = rollQuality(WEIGHTS_EQ_BAG);
    } else if (qualityContext === "mount") {
      quality = rollQuality(WEIGHTS_MOUNT);
    } else {
      quality = rollQuality(WEIGHTS_INV_GEAR);
    }
    qualityLabel = QUALITY_LABELS[quality] || "";
    icon = (template.qualityIcons && template.qualityIcons[String(quality)]) || template.localIcon;
    fallbackIcon = `https://render.albiononline.com/v1/item/${template.id}.png?size=110&quality=${quality}`;
    const qVal = template.qualityValues && template.qualityValues[String(quality)];
    estValue = qVal != null ? qVal : Math.round(template.estValue * (QUALITY_VALUE_MULT[quality] || 1));
  }

  return {
    uid: `${template.id}_${Math.random().toString(36).slice(2, 9)}`,
    id: template.id,
    baseId: template.baseId,
    tier: template.tier,
    enchant: template.enchant,
    quality,
    qualityLabel,
    nameZh: template.nameZh,
    nameEn: template.nameEn || template.nameZh,
    category: template.category,
    slot: template.slot,
    handedness: template.handedness || "",
    stackable: Boolean(template.stackable),
    count,
    estValue,
    icon,
    fallbackIcon,
    isTrash: false,
  };
}

function makeTrashFor(item, count = 1) {
  const tier = clampTier(item.tier);
  return {
    uid: `TRASH_T${tier}_${Math.random().toString(36).slice(2, 9)}`,
    id: `T${tier}_TRASH`,
    baseId: `T${tier}_TRASH`,
    tier,
    enchant: 0,
    nameZh: "废品",
    nameEn: "Trash",
    fullNameZh: `${TIER_PREFIX[tier] || ""}废品`,
    category: "废品",
    slot: item.slot,
    handedness: "",
    stackable: true,
    count,
    estValue: 0,
    icon: `assets/trash/T${tier}_TRASH.png`,
    fallbackIcon: `assets/trash/T${tier}_TRASH.png`,
    isTrash: true,
  };
}

// 真实死亡损毁：只有装备类会变成废品；药品、食物、资源等非装备损毁后直接按数量消失，绝不产废品
function applyDeathRolls(item, trashRate) {
  const total = Math.max(1, item.count || 1);
  let survived = 0;
  for (let i = 0; i < total; i++) {
    if (Math.random() >= trashRate) survived += 1;
  }
  const trashed = total - survived;

  if (!EQUIPMENT_SLOTS.has(item.slot)) {
    if (survived <= 0) return [];
    return [{ ...item, count: survived }];
  }

  const out = [];
  if (survived > 0) out.push({ ...item, count: survived });
  if (trashed > 0) out.push(makeTrashFor(item, trashed));
  return out;
}

function pushOrMergeLootItem(list, item, maxCap = 999) {
  if (!item) return false;
  const canMerge = !item.isTrash && (item.stackable || (item.count || 1) > 1);
  if (canMerge) {
    const q = item.quality || 0;
    const existing = list.find(
      (x) =>
        x &&
        !x.isTrash &&
        (x.stackable || (x.count || 1) > 1) &&
        x.id === item.id &&
        (x.quality || 0) === q &&
        (x.count || 1) < maxCap
    );
    if (existing) {
      const cur = existing.count || 1;
      const inc = item.count || 1;
      const add = Math.min(maxCap - cur, inc);
      existing.count = cur + add;
      const rem = inc - add;
      if (rem > 0) {
        list.push({ ...item, count: rem });
        return true;
      }
      return false;
    }
  }
  list.push(item);
  return true;
}

export const PROFILE_SUBTAGS = {
  mixed: [],
  solo: ["solo_mists", "solo_cd", "solo_bz"],
  ava_7v7: ["ava_chest", "ava_fight"],
  gank: ["gank_bm", "gank_bulk", "gank_gather"],
};

const ALL_LEAF_PROFILES = [
  "solo_mists",
  "solo_cd",
  "solo_bz",
  "ava_chest",
  "ava_fight",
  "gank_bm",
  "gank_bulk",
  "gank_gather",
];

const MIXED_LEAF_WEIGHTS = [
  ["solo_mists", 0.22],
  ["solo_cd", 0.14],
  ["solo_bz", 0.14],
  ["ava_chest", 0.12],
  ["ava_fight", 0.12],
  ["gank_bm", 0.1],
  ["gank_bulk", 0.08],
  ["gank_gather", 0.08],
];

const LEAF_PROFILE_LABELS_ZH = {
  solo_mists: "迷雾 1v1",
  solo_cd: "黄洞 1v1",
  solo_bz: "黑区独狼",
  ava_chest: "阿瓦隆 7v7 · 王座金箱",
  ava_fight: "阿瓦隆 7v7 · 团战缴获",
  gank_bm: "（抓鸡）黑市军火商",
  gank_bulk: "（抓鸡）大宗材料跑商",
  gank_gather: "（抓鸡）满载大采集佬",
};

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class LootGenerator {
  constructor(poolItems) {
    this.pool = poolItems;
    this.byId = new Map(poolItems.map((it) => [it.id, it]));
    this.bySlot = new Map();
    for (const it of poolItems) {
      if (!this.bySlot.has(it.slot)) this.bySlot.set(it.slot, []);
      this.bySlot.get(it.slot).push(it);
    }

    const excludePveOnly = (it) =>
      it.role !== "pve_silverbag" &&
      it.role !== "pve_tome" &&
      !String(it.id || "").includes("SILVERBAG");

    this.combatGearPool = poolItems.filter(
      (x) =>
        ["MainHand", "OffHand", "Head", "Armor", "Shoes", "Bag", "Cape"].includes(x.slot) &&
        x.role !== "gather_gear" &&
        excludePveOnly(x)
    );
    this.awakenedWeapons = poolItems.filter(
      (x) => x.slot === "MainHand" && (x.role === "awakened" || x.enchant >= 4)
    );
    this.avaGearPool = poolItems.filter((x) => x.role === "ava_gear");
    this.lowEnchCapes = poolItems.filter((x) => x.slot === "Cape" && x.role === "cape_low_ench");
    this.gatherGearPool = poolItems.filter((x) => x.role === "gather_gear");
    this.gatherTools = poolItems.filter((x) => x.slot === "Tool");
    this.gatherJournals = poolItems.filter((x) => x.role === "gather_journal");
    this.gatherRawPool = poolItems.filter(
      (x) =>
        x.role === "gather_raw" ||
        /_(ORE|HIDE|WOOD|FIBER|ROCK)(_LEVEL\d+)?(@\d+)?$/.test(String(x.id || ""))
    );
    this.refinedBulkPool = poolItems.filter((x) =>
      /_(METALBAR|PLANKS|LEATHER|CLOTH)(_LEVEL\d+)?(@\d+)?$/.test(String(x.id || ""))
    );
    this.runesSoulsRelics = poolItems.filter((x) =>
      /_(RUNE|SOUL|RELIC)$/.test(String(x.id || ""))
    );
    this.chestTreasures = poolItems.filter(
      (x) => x.role === "chest_treasure" || String(x.id || "").startsWith("TREASURE_")
    );
    this.chestArtefacts = poolItems.filter(
      (x) => x.role === "chest_artefact" || String(x.id || "").includes("ARTEFACT")
    );
    this.tomesPool = poolItems.filter((x) => String(x.id || "").includes("SKILLBOOK"));
    this.tradableTomes = this.tomesPool.filter((x) => !String(x.id || "").includes("NONTRADABLE"));
    this.boundTomes = this.tomesPool.filter((x) => String(x.id || "").includes("NONTRADABLE"));
    this.silverBagPool = poolItems.filter((x) => String(x.id || "").includes("SILVERBAG"));
    this.avaConsumables = poolItems.filter((x) =>
      /(MOB_RESET|STONESKIN|TORNADO)/.test(String(x.id || ""))
    );
    this.potFoodPool = poolItems.filter(
      (x) =>
        x.slot === "Potion" ||
        x.slot === "Food" ||
        x.id === "T7_FISH_FRESHWATER_ALL_COMMON"
    );
    this.commonLootPool = poolItems.filter(
      (x) =>
        ["loot_common", "loot_rich", "loot_bulk", "chest_treasure", "chest_artefact"].includes(x.role) &&
        excludePveOnly(x)
    );
    this.richLootPool = poolItems.filter(
      (x) =>
        (x.role === "loot_rich" ||
          x.role === "chest_artefact" ||
          (x.role === "gucci" && x.slot !== "Mount")) &&
        excludePveOnly(x)
    );
  }

  getById(id) {
    return this.byId.get(id) || null;
  }

  pickFromList(list, predicate = null) {
    const arr = predicate ? list.filter(predicate) : list;
    if (arr.length > 0) return pickOne(arr);
    return list.length > 0 ? pickOne(list) : pickOne(this.pool);
  }

  pickByIds(ids, fallbackList = null, extraPredicate = null) {
    const found = ids.map((id) => this.byId.get(id)).filter(Boolean);
    if (found.length > 0) return pickOne(found);
    if (fallbackList && fallbackList.length > 0) {
      const fb = extraPredicate ? fallbackList.filter(extraPredicate) : fallbackList;
      return fb.length > 0 ? pickOne(fb) : pickOne(fallbackList);
    }
    return pickOne(this.pool);
  }

  pickFromSlot(slot, allowedRoles = null, extraPredicate = null) {
    let list = (this.bySlot.get(slot) || []).filter((x) => x.role !== "gather_gear");
    if (extraPredicate) {
      const sub = list.filter(extraPredicate);
      if (sub.length > 0) list = sub;
    }
    if (!allowedRoles || allowedRoles.length === 0) return pickOne(list);
    const filtered = list.filter((x) => allowedRoles.includes(x.role));
    return filtered.length > 0 ? pickOne(filtered) : pickOne(list);
  }

  chooseProfile(profileSetting, subTags = []) {
    let normalized = profileSetting || "mixed";
    if (normalized === "solo_1v1") normalized = "solo";
    else if (normalized === "group_5v5" || normalized === "group_7v7") normalized = "ava_7v7";
    else if (normalized === "hauler_budget" || normalized === "hauler_gucci") normalized = "gank";

    if (ALL_LEAF_PROFILES.includes(normalized)) return normalized;

    const allowed = PROFILE_SUBTAGS[normalized];
    if (allowed && allowed.length > 0) {
      const active = Array.isArray(subTags) ? subTags.filter((t) => allowed.includes(t)) : [];
      return active.length > 0 ? pickOne(active) : pickOne(allowed);
    }

    const r = Math.random();
    let acc = 0;
    for (const [leaf, w] of MIXED_LEAF_WEIGHTS) {
      acc += w;
      if (r < acc) return leaf;
    }
    return "solo_mists";
  }

  generate({
    mode = "pvp",
    profile = "mixed",
    subTags = [],
    trashRate = 0.4,
    minItems = 10,
    maxItemsOverride = 0,
  }) {
    if (mode === "chest") {
      return this.generateChest({ minItems, maxItemsOverride });
    }
    return this.generatePvp({ profile, subTags, trashRate, minItems, maxItemsOverride });
  }

  // 簇1：击杀缴获的一套/残套敌方装备
  buildVictimGearCluster({
    gearRoles = ["mid"],
    capeStyle = "low_ench",
    mountPool = "cheap",
    keepRange = [4, 7],
    equipCtx = "eq_combat",
  } = {}) {
    const kit = [];
    const mh =
      gearRoles.includes("awakened") && Math.random() < 0.35
        ? cloneItem(this.pickFromList(this.awakenedWeapons), null, equipCtx)
        : cloneItem(this.pickFromSlot("MainHand", gearRoles), null, equipCtx);
    kit.push(mh);
    if (mh.handedness === "1H") {
      kit.push(cloneItem(this.pickFromSlot("OffHand", gearRoles), null, equipCtx));
    }
    kit.push(cloneItem(this.pickFromSlot("Head", gearRoles), null, equipCtx));
    kit.push(cloneItem(this.pickFromSlot("Armor", gearRoles), null, equipCtx));
    kit.push(cloneItem(this.pickFromSlot("Shoes", gearRoles), null, equipCtx));
    if (Math.random() < 0.85) {
      kit.push(cloneItem(this.pickFromSlot("Bag", gearRoles), null, "eq_bag"));
    }
    const capeTpl =
      capeStyle === "low_ench" && this.lowEnchCapes.length > 0 && Math.random() < 0.72
        ? pickOne(this.lowEnchCapes)
        : this.pickFromSlot("Cape", gearRoles);
    kit.push(cloneItem(capeTpl, null, equipCtx));

    if (mountPool && Math.random() < 0.75) {
      let mt;
      if (mountPool === "cheap") {
        mt = this.pickByIds(
          ["T3_MOUNT_HORSE", "T4_MOUNT_HORSE", "T4_MOUNT_GIANTSTAG", "T5_MOUNT_SPIDER_HELL", "T5_MOUNT_OWL_FW_BRECILIEN"],
          this.bySlot.get("Mount")
        );
      } else if (mountPool === "ava") {
        mt = this.pickByIds(
          ["T6_MOUNT_DIREWOLF", "T5_MOUNT_HORSE", "T6_MOUNT_HORSE", "T5_MOUNT_COUGAR_KEEPER@1"],
          this.bySlot.get("Mount")
        );
      } else if (mountPool === "bz_regular") {
        mt = this.pickFromSlot(
          "Mount",
          gearRoles.includes("gucci") ? ["gucci_mount"] : ["regular_mount"],
          (m) => m.id !== "T3_MOUNT_HORSE"
        );
      } else {
        mt = this.pickFromSlot("Mount", gearRoles.includes("gucci") ? ["gucci_mount"] : ["regular_mount"]);
      }
      kit.push(cloneItem(mt, null, "mount"));
    }

    const keepN = Math.min(kit.length, randInt(keepRange[0], keepRange[1]));
    return shuffleArray(kit).slice(0, keepN);
  }

  // 簇2：开箱战利品簇（绿/蓝箱 vs 阿瓦隆王座金箱）
  buildChestCluster({ bigAva = false, includeBound = true, includeGearDrop = true } = {}) {
    const out = [];
    if (includeBound && this.silverBagPool.length > 0 && Math.random() < (bigAva ? 0.5 : 0.75)) {
      out.push(cloneItem(pickOne(this.silverBagPool), randInt(2, bigAva ? 18 : 12)));
    }
    const tomeCandidates = bigAva
      ? this.tradableTomes.length > 0
        ? this.tradableTomes
        : this.tomesPool
      : includeBound
        ? this.tomesPool
        : this.tradableTomes;
    if (tomeCandidates.length > 0 && Math.random() < 0.85) {
      out.push(cloneItem(pickOne(tomeCandidates), randInt(1, bigAva ? 12 : 6)));
    }

    const runeCnt = randInt(bigAva ? 3 : 2, bigAva ? 5 : 4);
    for (let i = 0; i < runeCnt; i++) {
      const tpl = this.pickFromList(this.runesSoulsRelics);
      const qty = bigAva ? randInt(35, 240) : randInt(6, 48);
      out.push(cloneItem(tpl, qty));
    }

    const treasureCnt = randInt(1, bigAva ? 3 : 2);
    for (let i = 0; i < treasureCnt; i++) {
      const tpl = bigAva
        ? this.pickFromList(this.chestTreasures, (t) => t.id.includes("RARITY3"))
        : this.pickFromList(this.chestTreasures);
      out.push(cloneItem(tpl, randInt(1, bigAva ? 6 : 4)));
    }

    if (this.chestArtefacts.length > 0 && Math.random() < (bigAva ? 0.85 : 0.45)) {
      const artCnt = bigAva ? randInt(1, 2) : 1;
      for (let i = 0; i < artCnt; i++) {
        out.push(cloneItem(pickOne(this.chestArtefacts), randInt(1, bigAva ? 4 : 2)));
      }
    }

    if (includeGearDrop && Math.random() < (bigAva ? 0.75 : 0.5)) {
      const dropRoles = bigAva ? ["mid", "gucci"] : ["budget", "mid"];
      const slot = pickOne(["MainHand", "Armor", "Head", "Shoes", "Bag", "Cape"]);
      out.push(cloneItem(this.pickFromSlot(slot, dropRoles), null, "inv"));
    }
    return out;
  }

  // 簇3：采集作业簇（工具 / 劳工日志 / 同系附魔原矿木皮纤石严格匹配）
  buildGatheringCluster({ heavy = false } = {}) {
    const out = [];
    const disciplines = [
      {
        toolRe: /PICK/,
        journalRe: /JOURNAL_ORE/,
        resRe: /_ORE/,
      },
      {
        toolRe: /KNIFE/,
        journalRe: /JOURNAL_HIDE/,
        resRe: /_HIDE/,
      },
      {
        toolRe: /AXE/,
        journalRe: /JOURNAL_WOOD/,
        resRe: /_WOOD/,
      },
      {
        toolRe: /SICKLE/,
        journalRe: /JOURNAL/,
        resRe: /_FIBER/,
      },
      {
        toolRe: /HAMMER/,
        journalRe: /JOURNAL/,
        resRe: /_ROCK/,
      },
    ];
    const pickedDiscs = shuffleArray(disciplines).slice(0, heavy ? randInt(2, 3) : 1);

    for (const disc of pickedDiscs) {
      const matchingTools = this.gatherTools.filter((t) => disc.toolRe.test(t.id));
      if (matchingTools.length > 0 && Math.random() < (heavy ? 0.9 : 0.72)) {
        out.push(cloneItem(pickOne(matchingTools), 1, "inv"));
      }
      const matchingJournals = this.gatherJournals.filter((j) => disc.journalRe.test(j.id));
      if (matchingJournals.length > 0 && Math.random() < (heavy ? 0.9 : 0.55)) {
        const jCnt = heavy ? randInt(1, 2) : 1;
        for (let i = 0; i < jCnt; i++) {
          out.push(cloneItem(pickOne(matchingJournals), randInt(1, heavy ? 6 : 3)));
        }
      }
      const matchingRes = this.gatherRawPool.filter((r) => disc.resRe.test(r.id));
      const resPool = matchingRes.length > 0 ? matchingRes : this.gatherRawPool;
      const resStacks = heavy ? randInt(2, 4) : randInt(2, 3);
      for (let i = 0; i < resStacks; i++) {
        out.push(cloneItem(pickOne(resPool), heavy ? randInt(15, 75) : randInt(5, 32)));
      }
    }

    if (heavy && Math.random() < 0.7) {
      const gp = this.byId.get("T6_POTION_GATHER");
      if (gp) out.push(cloneItem(gp, randInt(1, 4)));
    }
    return out;
  }

  // 簇4：实战切装 / 备用消耗品底子
  buildSwapCluster({ avaMode = false, equippedIds = new Set() } = {}) {
    const out = [];
    if (avaMode) {
      const resetPot = this.pickByIds(["T3_POTION_MOB_RESET@2", "T5_POTION_MOB_RESET"], this.avaConsumables);
      if (resetPot && !equippedIds.has(resetPot.id)) out.push(cloneItem(resetPot, randInt(2, 7)));
      const fightPot = this.pickByIds(["T7_POTION_STONESKIN@1", "T8_POTION_TORNADO", "T7_POTION_REVIVE@1"], this.potFoodPool);
      if (fightPot && !equippedIds.has(fightPot.id)) out.push(cloneItem(fightPot, randInt(2, 6)));
      const swapCount = randInt(2, 4);
      for (let i = 0; i < swapCount; i++) {
        const useAva = this.avaGearPool.length > 0 && Math.random() < 0.65;
        const tpl = useAva
          ? pickOne(this.avaGearPool)
          : this.pickFromSlot(pickOne(["MainHand", "OffHand", "Head", "Armor", "Shoes", "Cape"]), ["mid", "gucci"]);
        out.push(cloneItem(tpl, null, "inv"));
      }
      return out;
    }

    const counterPot = this.pickByIds(
      ["T8_POTION_CLEANSE", "T7_POTION_REVIVE", "T8_POTION_COOLDOWN@1", "T6_POTION_HEAL@2", "T8_POTION_LAVA"],
      this.potFoodPool
    );
    if (counterPot && !equippedIds.has(counterPot.id) && Math.random() < 0.78) {
      out.push(cloneItem(counterPot, randInt(1, 4)));
    }
    const altFood = this.pickByIds(
      ["T8_MEAL_STEW_FISH@2", "T7_MEAL_ROAST_FISH@2", "T7_FISH_FRESHWATER_ALL_COMMON", "T7_MEAL_OMELETTE@1"],
      this.potFoodPool
    );
    if (altFood && !equippedIds.has(altFood.id) && Math.random() < 0.65) {
      out.push(cloneItem(altFood, randInt(1, 3)));
    }
    return out;
  }

  generatePvp({ profile = "mixed", subTags = [], trashRate = 0.4, minItems = 10, maxItemsOverride = 0 }) {
    const chosenProfile = this.chooseProfile(profile, subTags);

    // 确定目标总格数（黄洞偏少 10~28；迷雾 10~38；黑区独狼 14~32；7v7 16~44；抓鸡最高 80=20行）
    let targetTotal;
    if (chosenProfile === "solo_mists") {
      targetTotal = randInt(Math.max(10, minItems), 34);
    } else if (chosenProfile === "solo_cd") {
      targetTotal = randInt(Math.max(10, minItems), 28);
    } else if (chosenProfile === "solo_bz") {
      targetTotal = randInt(14, 32);
    } else if (chosenProfile === "ava_chest") {
      targetTotal = randInt(16, 36);
    } else if (chosenProfile === "ava_fight") {
      targetTotal = randInt(20, 44);
    } else if (chosenProfile === "gank_bm") {
      targetTotal = randInt(32, 76);
    } else if (chosenProfile === "gank_bulk") {
      targetTotal = randInt(16, 48);
    } else {
      targetTotal = randInt(22, 52);
    }
    if (maxItemsOverride > 0) {
      const cap = Math.max(10, Math.min(80, maxItemsOverride));
      targetTotal = Math.min(targetTotal, cap);
      if (chosenProfile.startsWith("gank_")) {
        targetTotal = Math.max(Math.min(20, cap), targetTotal);
      }
    }
    targetTotal = Math.max(10, targetTotal);

    // 1. 严格顺序生成身上装备：
    // 主手 -> [副手(仅单手)] -> 头 -> 甲 -> 鞋 -> 包 -> 披风 -> [坐骑] -> [药] -> [食物]
    let gearRoles;
    if (chosenProfile === "solo_mists") {
      gearRoles = Math.random() < 0.42 ? ["gucci", "mid"] : ["mid", "budget"];
    } else if (chosenProfile === "solo_cd") {
      gearRoles = Math.random() < 0.5 ? ["gucci", "mid"] : ["mid"];
    } else if (chosenProfile === "solo_bz") {
      gearRoles = Math.random() < 0.28 ? ["mid", "gucci"] : ["mid", "budget"];
    } else if (chosenProfile === "ava_chest" || chosenProfile === "ava_fight") {
      gearRoles = Math.random() < 0.45 ? ["gucci", "mid", "ava_gear"] : ["mid", "ava_gear"];
    } else if (chosenProfile === "gank_bm") {
      gearRoles = Math.random() < 0.3 ? ["mid", "budget"] : ["budget"];
    } else {
      gearRoles = ["budget"];
    }

    const eqQualityCtx =
      chosenProfile === "gank_bulk" || chosenProfile === "gank_gather" ? "eq_budget" : "eq_combat";

    const eqItems = [];
    let mainHandTpl;
    if (chosenProfile === "solo_cd" && this.awakenedWeapons.length > 0 && Math.random() < 0.35) {
      mainHandTpl = pickOne(this.awakenedWeapons);
    } else if ((chosenProfile === "ava_chest" || chosenProfile === "ava_fight") && Math.random() < 0.4) {
      const avaMhs = this.avaGearPool.filter((x) => x.slot === "MainHand");
      mainHandTpl = avaMhs.length ? pickOne(avaMhs) : this.pickFromSlot("MainHand", gearRoles);
    } else if (chosenProfile === "gank_gather") {
      mainHandTpl = this.pickByIds(
        ["T6_2H_DOUBLEBLADEDSTAFF@2", "T5_2H_DOUBLEBLADEDSTAFF@1", "T6_2H_DUALSWORD@2", "T6_MAIN_RAPIER_MORGANA@2"],
        this.combatGearPool
      );
    } else {
      mainHandTpl = this.pickFromSlot("MainHand", gearRoles);
    }
    const mainHand = cloneItem(mainHandTpl, null, eqQualityCtx);
    eqItems.push(mainHand);

    if (mainHand.handedness === "1H") {
      eqItems.push(cloneItem(this.pickFromSlot("OffHand", gearRoles), null, eqQualityCtx));
    }

    if (chosenProfile === "gank_gather" && this.gatherGearPool.length > 0) {
      const gh = this.gatherGearPool.filter((x) => x.slot === "Head");
      const ga = this.gatherGearPool.filter((x) => x.slot === "Armor");
      const gs = this.gatherGearPool.filter((x) => x.slot === "Shoes");
      eqItems.push(cloneItem(gh.length ? pickOne(gh) : this.pickFromSlot("Head", ["budget", "mid"]), null, "eq_budget"));
      eqItems.push(cloneItem(ga.length ? pickOne(ga) : this.pickFromSlot("Armor", ["budget", "mid"]), null, "eq_budget"));
      eqItems.push(cloneItem(gs.length ? pickOne(gs) : this.pickFromSlot("Shoes", ["budget", "mid"]), null, "eq_budget"));
    } else {
      const pickArmorSlot = (slot) => {
        if ((chosenProfile === "ava_chest" || chosenProfile === "ava_fight") && Math.random() < 0.45) {
          const avaSlot = this.avaGearPool.filter((x) => x.slot === slot);
          if (avaSlot.length > 0) return pickOne(avaSlot);
        }
        return this.pickFromSlot(slot, gearRoles);
      };
      eqItems.push(cloneItem(pickArmorSlot("Head"), null, eqQualityCtx));
      eqItems.push(cloneItem(pickArmorSlot("Armor"), null, eqQualityCtx));
      eqItems.push(cloneItem(pickArmorSlot("Shoes"), null, eqQualityCtx));
    }

    eqItems.push(cloneItem(this.pickFromSlot("Bag", gearRoles), null, "eq_bag"));

    // 披风：迷雾/黄洞 65%~75% 带 4.2/4.3 走私者/不死/阵营披风；运货佬偏 Fort Sterling 解控防抓
    let capeTpl;
    if ((chosenProfile === "solo_mists" || chosenProfile === "solo_cd") && this.lowEnchCapes.length > 0 && Math.random() < 0.7) {
      capeTpl = pickOne(this.lowEnchCapes);
    } else if (chosenProfile.startsWith("gank_")) {
      capeTpl = this.pickByIds(
        ["T4_CAPEITEM_FW_FORTSTERLING@1", "T4_CAPEITEM_FW_FORTSTERLING@2", "T4_CAPEITEM_SMUGGLER@2"],
        this.bySlot.get("Cape")
      );
    } else if (this.lowEnchCapes.length > 0 && Math.random() < 0.35) {
      capeTpl = pickOne(this.lowEnchCapes);
    } else {
      capeTpl = this.pickFromSlot("Cape", gearRoles);
    }
    eqItems.push(cloneItem(capeTpl, null, eqQualityCtx));

    // 坐骑严格按各模式欧服击杀统计校准：
    const hasGucciGear = eqItems.some(isGucciItem);
    let mountTpl = null;
    if (chosenProfile === "solo_mists") {
      // 迷雾哪怕穿8.3也有 65% 骑 T3马/T4马/T4鹿/湿地龙/猫头鹰
      if (Math.random() < 0.65) {
        mountTpl = this.pickByIds(
          ["T3_MOUNT_HORSE", "T4_MOUNT_HORSE", "T4_MOUNT_GIANTSTAG", "T5_MOUNT_SWAMPDRAGON_FW_THETFORD", "T5_MOUNT_OWL_FW_BRECILIEN"],
          this.bySlot.get("Mount")
        );
      } else {
        mountTpl = this.pickFromSlot("Mount", hasGucciGear ? ["gucci_mount", "regular_mount"] : ["regular_mount"]);
      }
    } else if (chosenProfile === "solo_cd") {
      // 黄洞 85% 经济坐骑，15% 进洞后未骑马/无坐骑
      if (Math.random() < 0.85) {
        mountTpl = this.pickByIds(
          ["T3_MOUNT_HORSE", "T4_MOUNT_GIANTSTAG", "T5_MOUNT_SPIDER_HELL", "T5_MOUNT_OWL_FW_BRECILIEN"],
          this.bySlot.get("Mount")
        );
      }
    } else if (chosenProfile === "solo_bz") {
      // 黑区独狼绝不骑 T3 马，主打迅爪/鹿/驼鹿/装甲马/野猪
      mountTpl = this.pickByIds(
        ["T5_MOUNT_COUGAR_KEEPER@1", "T4_MOUNT_GIANTSTAG", "T6_MOUNT_GIANTSTAG_MOOSE", "T5_MOUNT_ARMORED_HORSE", "T6_MOUNT_ARMORED_HORSE", "T7_MOUNT_DIREBOAR"],
        this.bySlot.get("Mount"),
        (m) => m.id !== "T3_MOUNT_HORSE"
      );
    } else if (chosenProfile === "ava_chest" || chosenProfile === "ava_fight") {
      if (Math.random() < 0.8) {
        mountTpl = this.pickByIds(
          ["T6_MOUNT_DIREWOLF", "T6_MOUNT_DIREWOLF", "T5_MOUNT_HORSE", "T6_MOUNT_HORSE", "T5_MOUNT_COUGAR_KEEPER@1"],
          this.bySlot.get("Mount")
        );
      }
    } else if (chosenProfile === "gank_bm") {
      mountTpl = this.pickByIds(
        ["T6_MOUNT_OX", "T7_MOUNT_OX", "T8_MOUNT_OX", "UNIQUE_MOUNT_BEAR_KEEPER_ADC", "T6_MOUNT_GIANTSTAG_MOOSE", "T5_MOUNT_DIREBEAR_FW_FORTSTERLING"],
        this.bySlot.get("Mount")
      );
    } else if (chosenProfile === "gank_bulk") {
      mountTpl = this.pickByIds(
        ["T8_MOUNT_OX", "UNIQUE_MOUNT_BEAR_KEEPER_ADC", "T8_MOUNT_MAMMOTH_TRANSPORT", "T7_MOUNT_OX", "T8_MOUNT_DIREBOAR_FW_LYMHURST_ELITE"],
        this.bySlot.get("Mount")
      );
    } else {
      // gank_gather
      mountTpl = this.pickByIds(
        ["T6_MOUNT_GIANTSTAG_MOOSE", "UNIQUE_MOUNT_BEAR_KEEPER_ADC", "T7_MOUNT_DIREBOAR", "T7_MOUNT_SWAMPDRAGON", "T5_MOUNT_DIREBEAR_FW_FORTSTERLING"],
        this.bySlot.get("Mount")
      );
    }
    if (mountTpl) {
      eqItems.push(cloneItem(mountTpl, null, "mount"));
    }

    // 药水 & 食物
    if (Math.random() < 0.9) {
      let potTpl;
      if (chosenProfile === "ava_chest" || chosenProfile === "ava_fight") {
        potTpl = this.pickByIds(["T7_POTION_STONESKIN@1", "T7_POTION_REVIVE@1", "T8_POTION_TORNADO@1", "T8_POTION_COOLDOWN@1"], this.bySlot.get("Potion"));
      } else if (chosenProfile.startsWith("gank_")) {
        potTpl = this.pickByIds(["T8_POTION_CLEANSE", "T7_POTION_REVIVE", "T6_POTION_GATHER"], this.bySlot.get("Potion"));
      } else {
        potTpl = this.pickByIds(["T7_POTION_REVIVE", "T8_POTION_COOLDOWN@1", "T6_POTION_HEAL@2", "T8_POTION_LAVA", "T8_POTION_CLEANSE"], this.bySlot.get("Potion"));
      }
      eqItems.push(cloneItem(potTpl, randInt(1, 5)));
    }
    if (Math.random() < 0.86) {
      let foodTpl;
      if (chosenProfile.startsWith("gank_")) {
        const pies = (this.bySlot.get("Food") || []).filter((f) => f.id.includes("PIE"));
        foodTpl = pies.length ? pickOne(pies) : this.pickFromSlot("Food", gearRoles);
      } else if (chosenProfile === "solo_cd" || chosenProfile === "solo_mists") {
        foodTpl = this.pickByIds(["T8_MEAL_STEW_FISH@2", "T8_MEAL_STEW@2", "T7_MEAL_ROAST_FISH@2", "T7_MEAL_OMELETTE@1"], this.bySlot.get("Food"));
      } else {
        foodTpl = this.pickFromSlot("Food", gearRoles);
      }
      eqItems.push(cloneItem(foodTpl, randInt(1, 5)));
    }

    // 2. 按真实环境事件簇构造背包内容
    const invCount = Math.max(0, targetTotal - eqItems.length);
    const invItems = [];
    const equippedStackableIds = new Set(eqItems.filter((x) => x.stackable).map((x) => x.id));
    const pushCluster = (arr) => {
      for (const it of arr) {
        if (it.stackable && equippedStackableIds.has(it.id)) continue;
        pushOrMergeLootItem(invItems, it);
      }
    };

    if (chosenProfile === "solo_mists") {
      const subRoll = Math.random();
      if (subRoll < 0.45) {
        // 连杀滚雪球：1~2套缴获残装 + 少量迷雾营地符石/书
        const kits = Math.random() < 0.45 ? 2 : 1;
        for (let k = 0; k < kits; k++) {
          pushCluster(this.buildVictimGearCluster({ gearRoles: ["mid", "budget"], capeStyle: "low_ench", mountPool: "cheap", keepRange: [4, 7] }));
        }
        pushCluster(this.buildSwapCluster({ avaMode: false, equippedIds: equippedStackableIds }));
      } else if (subRoll < 0.75) {
        // 迷雾采打双修
        pushCluster(this.buildGatheringCluster({ heavy: false }));
        pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: false }));
      } else {
        // 干净单挑
        pushCluster(this.buildSwapCluster({ avaMode: false, equippedIds: equippedStackableIds }));
        pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: true }));
      }
    } else if (chosenProfile === "solo_cd") {
      if (Math.random() < 0.5) {
        // 干净单挑包 + 少量恶魔箱书/银币袋/符石
        pushCluster(this.buildSwapCluster({ avaMode: false, equippedIds: equippedStackableIds }));
        pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: false }));
      } else {
        // 连胜未回城大佬：1~2套高阶单挑缴获 + 恶魔箱
        const kits = Math.random() < 0.4 ? 2 : 1;
        for (let k = 0; k < kits; k++) {
          pushCluster(this.buildVictimGearCluster({ gearRoles: ["gucci", "mid", "awakened"], capeStyle: "low_ench", mountPool: "cheap", keepRange: [5, 7] }));
        }
        pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: true }));
      }
    } else if (chosenProfile === "solo_bz") {
      // 黑区独狼：刷野 + 开放世界开箱主打 (符石/财宝/洞察书/神器/顺手附魔资源)
      pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: true }));
      if (invItems.length + 4 < invCount) {
        pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: true }));
      }
      if (Math.random() < 0.45) {
        pushCluster(this.buildGatheringCluster({ heavy: false }));
      }
      if (Math.random() < 0.25) {
        pushCluster(this.buildVictimGearCluster({ gearRoles: ["budget", "mid"], mountPool: "bz_regular", keepRange: [3, 5] }));
      }
    } else if (chosenProfile === "ava_chest") {
      // 阿瓦隆 7v7 · 王座金箱
      pushCluster(this.buildSwapCluster({ avaMode: true, equippedIds: equippedStackableIds }));
      pushCluster(this.buildChestCluster({ bigAva: true, includeBound: false, includeGearDrop: true }));
      if (invItems.length + 4 < invCount) {
        pushCluster(this.buildChestCluster({ bigAva: true, includeBound: true, includeGearDrop: true }));
      }
    } else if (chosenProfile === "ava_fight") {
      // 阿瓦隆 7v7 · 团战缴获
      pushCluster(this.buildSwapCluster({ avaMode: true, equippedIds: equippedStackableIds }));
      const kits = randInt(2, 3);
      for (let k = 0; k < kits; k++) {
        pushCluster(this.buildVictimGearCluster({ gearRoles: ["gucci", "mid", "ava_gear"], capeStyle: "normal", mountPool: "ava", keepRange: [5, 8] }));
      }
      if (Math.random() < 0.5) {
        pushCluster(this.buildChestCluster({ bigAva: true, includeBound: false, includeGearDrop: false }));
      }
    } else if (chosenProfile === "gank_bm") {
      // 抓鸡 · 黑市军火商
      let guard = 0;
      while (invItems.length < invCount && guard < invCount * 3 + 30) {
        guard += 1;
        const r = Math.random();
        if (r < 0.65) {
          const tpl = this.pickFromList(this.combatGearPool, (g) => g.tier >= 5 && g.tier <= 8 && g.slot !== "Cape");
          pushCluster([cloneItem(tpl, 1, "inv")]);
        } else if (r < 0.9) {
          if (Math.random() < 0.7) {
            const tpl = this.pickFromList(this.combatGearPool, (g) => g.enchant >= 2 && g.tier >= 4);
            pushCluster([cloneItem(tpl, randInt(2, 14), "inv")]);
          } else {
            const art = this.pickFromList(this.chestArtefacts);
            pushCluster([cloneItem(art, randInt(10, 60))]);
          }
        } else {
          const mat = this.pickFromList(this.refinedBulkPool);
          pushCluster([cloneItem(mat, randInt(25, 120))]);
        }
      }
    } else if (chosenProfile === "gank_bulk") {
      // 抓鸡 · 大宗材料跑商 (200~999 满组成品材料 + 批发成套团战装)
      let guard = 0;
      while (invItems.length < invCount && guard < invCount * 4 + 30) {
        guard += 1;
        const r = Math.random();
        if (r < 0.74) {
          const mat = this.pickFromList(this.refinedBulkPool);
          const qty = Math.random() < 0.35 ? 999 : randInt(200, 999);
          pushCluster([cloneItem(mat, qty)]);
        } else if (r < 0.94) {
          const tpl = this.pickFromList(this.combatGearPool, (g) => g.tier >= 5 && g.enchant >= 1);
          pushCluster([cloneItem(tpl, randInt(3, 10), "inv")]);
        } else {
          const pot = this.pickFromList(this.potFoodPool);
          pushCluster([cloneItem(pot, randInt(10, 50))]);
        }
      }
    } else {
      // gank_gather: 抓鸡 · 满载大采集佬
      pushCluster(this.buildGatheringCluster({ heavy: true }));
      if (invItems.length + 6 < invCount) {
        pushCluster(this.buildGatheringCluster({ heavy: true }));
      }
      if (Math.random() < 0.7) {
        pushCluster(this.buildChestCluster({ bigAva: false, includeBound: true, includeGearDrop: false }));
      }
    }

    // 按各环境特色补足目标格数 invCount（已去重堆叠）
    let fillAttempts = 0;
    const maxFillAttempts = Math.max(40, invCount * 5);
    while (invItems.length < invCount && fillAttempts < maxFillAttempts) {
      fillAttempts += 1;
      let tpl;
      let stack = 1;
      if (chosenProfile === "solo_mists") {
        const r = Math.random();
        if (r < 0.4) {
          tpl = this.pickFromList(this.runesSoulsRelics);
          stack = randInt(3, 28);
        } else if (r < 0.78) {
          tpl = this.pickFromList(this.combatGearPool, (g) => g.role !== "gucci");
        } else {
          tpl = this.pickFromList(this.commonLootPool);
          stack = tpl.stackable ? randInt(1, 6) : 1;
        }
      } else if (chosenProfile === "solo_cd") {
        const r = Math.random();
        if (r < 0.5) {
          tpl = this.pickFromList(this.runesSoulsRelics);
          stack = randInt(4, 32);
        } else {
          tpl = this.pickFromList(this.combatGearPool, (g) => g.tier >= 5);
        }
      } else if (chosenProfile === "solo_bz") {
        const r = Math.random();
        if (r < 0.5) {
          tpl = this.pickFromList(this.runesSoulsRelics);
          stack = randInt(5, 35);
        } else if (r < 0.8) {
          tpl = this.pickFromList([...this.chestTreasures, ...this.chestArtefacts, ...this.tomesPool]);
          stack = tpl.stackable ? randInt(1, 6) : 1;
        } else {
          tpl = this.pickFromList(this.gatherRawPool);
          stack = randInt(3, 20);
        }
      } else if (chosenProfile === "ava_chest") {
        const r = Math.random();
        if (r < 0.45) {
          tpl = this.pickFromList(this.runesSoulsRelics);
          stack = randInt(25, 180);
        } else if (r < 0.8) {
          tpl = this.pickFromList([...this.chestTreasures, ...this.chestArtefacts, ...this.tradableTomes]);
          stack = tpl.stackable ? randInt(2, 12) : 1;
        } else {
          tpl = this.pickFromList(this.avaGearPool.length ? this.avaGearPool : this.combatGearPool);
        }
      } else if (chosenProfile === "ava_fight") {
        const r = Math.random();
        if (r < 0.68) {
          tpl = this.pickFromList([...this.avaGearPool, ...this.combatGearPool.filter((g) => g.tier >= 6)]);
        } else if (r < 0.86) {
          tpl = this.pickFromList(this.runesSoulsRelics);
          stack = randInt(8, 60);
        } else {
          tpl = this.pickFromList(this.potFoodPool);
          stack = randInt(2, 8);
        }
      } else if (chosenProfile === "gank_bm") {
        tpl = this.pickFromList(this.combatGearPool, (g) => g.tier >= 5);
        stack = Math.random() < 0.28 ? randInt(2, 12) : 1;
      } else if (chosenProfile === "gank_bulk") {
        tpl = this.pickFromList(this.refinedBulkPool);
        stack = randInt(150, 999);
      } else {
        // gank_gather
        tpl = this.pickFromList(Math.random() < 0.72 ? this.gatherRawPool : this.gatherJournals);
        stack = tpl.stackable ? randInt(8, 55) : 1;
      }
      if (!tpl) tpl = pickOne(this.pool);
      if (tpl.stackable && equippedStackableIds.has(tpl.id)) continue;
      pushOrMergeLootItem(invItems, cloneItem(tpl, stack));
    }

    // 3. 合并前排与后排，按真实死亡规则独立判定：只有装备碎成废品，药水/食物/资源等损毁直接消失或减数量
    const combined = [...eqItems, ...invItems];
    let items = [];
    for (const it of combined) {
      for (const rolled of applyDeathRolls(it, trashRate)) {
        pushOrMergeLootItem(items, rolled);
      }
    }

    // 4. 格数边界保障：若因消耗品全损导致不足 10 格，按对应环境池补充并去重
    const profileCap = chosenProfile.startsWith("gank_") ? 80 : 48;
    const hardCap =
      maxItemsOverride > 0 ? Math.max(10, Math.min(80, maxItemsOverride)) : profileCap;
    const targetMin = Math.max(10, minItems);

    let guard = 0;
    while (items.length < targetMin && guard < 60) {
      guard += 1;
      const fallbackList =
        chosenProfile === "gank_bulk"
          ? this.refinedBulkPool
          : chosenProfile === "gank_gather"
            ? this.gatherRawPool
            : chosenProfile === "gank_bm" || chosenProfile === "ava_fight"
              ? this.combatGearPool
              : this.commonLootPool;
      const tpl = this.pickFromList(fallbackList);
      if (tpl.stackable && equippedStackableIds.has(tpl.id)) continue;
      const extra = cloneItem(tpl, tpl.stackable ? randInt(1, Math.min(20, tpl.maxStack || 10)) : 1);
      for (const rolled of applyDeathRolls(extra, trashRate)) {
        pushOrMergeLootItem(items, rolled);
      }
    }

    if (items.length > hardCap) {
      items = items.slice(0, hardCap);
    }

    // 安全兜底：防止极小概率全部碎光变成 0 个有效目标
    if (items.length > 0 && items.every((x) => x.isTrash)) {
      const candidate = combined.find((x) => !x.isTrash) || cloneItem(this.pickFromList(this.commonLootPool));
      items[0] = candidate;
    }

    // 5. 补足 4 列整行的空位（最少显示 4x4 = 16 格）
    const totalRows = Math.max(4, Math.ceil(items.length / 4));
    const gridSlots = new Array(totalRows * 4).fill(null);
    for (let i = 0; i < items.length; i++) {
      gridSlots[i] = items[i];
    }

    return {
      mode: "pvp",
      profile: chosenProfile,
      profileLabel: LEAF_PROFILE_LABELS_ZH[chosenProfile] || "玩家战利品",
      title: pickOne(PLAYER_NAMES),
      subtitle: "",
      isPlayerLoot: true,
      totalRows,
      slots: gridSlots,
    };
  }

  generateChest({ minItems = 10, maxItemsOverride = 0 }) {
    const cap = maxItemsOverride > 0 ? Math.max(10, Math.min(48, maxItemsOverride)) : 32;
    const count = randInt(Math.max(10, Math.min(minItems, cap)), cap);
    const silverBags = this.pool.filter((x) => x.role === "pve_silverbag");
    const boundTome = this.getById("T4_SKILLBOOK_NONTRADABLE");
    const chestPools = this.pool.filter(
      (x) =>
        x.role !== "pve_silverbag" &&
        x.role !== "pve_tome" &&
        !String(x.id || "").includes("SILVERBAG") &&
        (["loot_common", "loot_rich"].includes(x.role) ||
          ["MainHand", "OffHand", "Head", "Armor", "Shoes", "Bag", "Cape", "Potion"].includes(x.slot))
    );

    const items = [];
    // PVE 宝箱第 1 格固定为银币袋子
    if (silverBags.length > 0) {
      items.push(cloneItem(pickOne(silverBags), randInt(3, 22)));
    }
    // 第 2 格一般为绑定的老手级洞察之书（最高仅 T4，不存在 T4 以上）
    if (boundTome && items.length < count && Math.random() < 0.85) {
      items.push(cloneItem(boundTome, randInt(1, 5)));
    }
    let guard = 0;
    const maxGuard = Math.max(40, count * 6);
    while (items.length < count && guard < maxGuard) {
      guard += 1;
      const tpl = pickOne(chestPools);
      pushOrMergeLootItem(items, cloneItem(tpl));
    }

    const totalRows = Math.max(4, Math.ceil(items.length / 4));
    const gridSlots = new Array(totalRows * 4).fill(null);
    for (let i = 0; i < items.length; i++) {
      gridSlots[i] = items[i];
    }

    const meta = pickOne(CHEST_NAMES);
    return {
      mode: "chest",
      profile: "chest",
      profileLabel: "PVE 宝箱",
      title: meta.name,
      titleZh: meta.name,
      titleEn: meta.nameEn,
      bonusPct: meta.bonusPct,
      subtitle: meta.bonus,
      isPlayerLoot: false,
      totalRows,
      slots: gridSlots,
    };
  }
}
