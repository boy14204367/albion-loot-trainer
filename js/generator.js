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

export class LootGenerator {
  constructor(poolItems) {
    this.pool = poolItems;
    this.byId = new Map(poolItems.map((it) => [it.id, it]));
    this.bySlot = new Map();
    for (const it of poolItems) {
      if (!this.bySlot.has(it.slot)) this.bySlot.set(it.slot, []);
      this.bySlot.get(it.slot).push(it);
    }
  }

  getById(id) {
    return this.byId.get(id) || null;
  }

  pickFromSlot(slot, allowedRoles = null) {
    const list = this.bySlot.get(slot) || [];
    if (!allowedRoles || allowedRoles.length === 0) return pickOne(list);
    const filtered = list.filter((x) => allowedRoles.includes(x.role));
    return filtered.length > 0 ? pickOne(filtered) : pickOne(list);
  }

  chooseProfile(profileSetting) {
    if (profileSetting === "group_5v5") return "group_7v7";
    if (profileSetting && profileSetting !== "mixed") return profileSetting;
    const r = Math.random();
    if (r < 0.38) return "solo_1v1";
    if (r < 0.68) return "group_7v7";
    if (r < 0.88) return "hauler_budget";
    return "hauler_gucci";
  }

  generate({ mode = "pvp", profile = "mixed", trashRate = 0.4, minItems = 10, maxItemsOverride = 0 }) {
    if (mode === "chest") {
      return this.generateChest({ minItems, maxItemsOverride });
    }
    return this.generatePvp({ profile, trashRate, minItems, maxItemsOverride });
  }

  generatePvp({ profile = "mixed", trashRate = 0.4, minItems = 10, maxItemsOverride = 0 }) {
    const chosenProfile = this.chooseProfile(profile);

    // 确定目标总格数（独狼 10~28 格；7v7 最高 44 格；运货佬最高 80 格=20 行）
    let targetTotal;
    if (chosenProfile === "solo_1v1") {
      targetTotal = randInt(Math.max(10, minItems), 28);
    } else if (chosenProfile === "group_7v7") {
      targetTotal = randInt(Math.max(16, minItems), 44);
    } else if (chosenProfile === "hauler_budget") {
      targetTotal = randInt(32, 80);
    } else {
      targetTotal = randInt(44, 80);
    }
    if (maxItemsOverride > 0) {
      const cap = Math.max(10, Math.min(80, maxItemsOverride));
      targetTotal = Math.min(targetTotal, cap);
      if (chosenProfile.startsWith("hauler")) {
        targetTotal = Math.max(Math.min(32, cap), targetTotal);
      }
    }
    targetTotal = Math.max(10, targetTotal);

    // 1. 严格顺序生成身上装备：
    // 主手 -> [副手(仅单手)] -> 头 -> 甲 -> 鞋 -> 包 -> 披风 -> 坐骑 -> 药 -> 食物
    let gearRoles;
    if (chosenProfile === "solo_1v1") {
      gearRoles = Math.random() < 0.72 ? ["mid", "budget"] : ["mid", "gucci"];
    } else if (chosenProfile === "group_7v7") {
      gearRoles = Math.random() < 0.4 ? ["gucci", "mid"] : ["mid"];
    } else if (chosenProfile === "hauler_budget") {
      gearRoles = ["budget"];
    } else {
      gearRoles = ["gucci"];
    }

    const eqQualityCtx = chosenProfile === "hauler_budget" ? "eq_budget" : "eq_combat";

    const eqItems = [];
    const mainHand = cloneItem(this.pickFromSlot("MainHand", gearRoles), null, eqQualityCtx);
    eqItems.push(mainHand);

    if (mainHand.handedness === "1H") {
      eqItems.push(cloneItem(this.pickFromSlot("OffHand", gearRoles), null, eqQualityCtx));
    }

    eqItems.push(cloneItem(this.pickFromSlot("Head", gearRoles), null, eqQualityCtx));
    eqItems.push(cloneItem(this.pickFromSlot("Armor", gearRoles), null, eqQualityCtx));
    eqItems.push(cloneItem(this.pickFromSlot("Shoes", gearRoles), null, eqQualityCtx));
    eqItems.push(cloneItem(this.pickFromSlot("Bag", gearRoles), null, "eq_bag"));
    eqItems.push(cloneItem(this.pickFromSlot("Cape", gearRoles), null, eqQualityCtx));

    // 坐骑严格耦合规则：
    // - 运货佬用高负重坐骑（土豪运货用 T8 顶级负重）
    // - 身上有 7.3/7.4/8.1~8.4 高奢装备 -> 强制带 T7/T8 高阶坐骑
    // - 其余常规用 T3~T6 坐骑
    const hasGucciGear = eqItems.some(isGucciItem);
    let mountTemplate;
    if (chosenProfile === "hauler_budget") {
      mountTemplate = this.pickFromSlot("Mount", ["hauler_mount"]);
    } else if (chosenProfile === "hauler_gucci") {
      mountTemplate = this.pickFromSlot("Mount", ["hauler_mount_gucci"]);
    } else if (hasGucciGear) {
      mountTemplate = this.pickFromSlot("Mount", ["gucci_mount"]);
    } else {
      mountTemplate = this.pickFromSlot("Mount", ["regular_mount"]);
    }
    eqItems.push(cloneItem(mountTemplate, null, "mount"));

    // 药水 & 食物
    if (Math.random() < 0.88) {
      const pot = cloneItem(this.pickFromSlot("Potion", gearRoles), randInt(1, 5));
      eqItems.push(pot);
    }
    if (Math.random() < 0.84) {
      let foodTpl;
      if (chosenProfile.startsWith("hauler")) {
        const pies = (this.bySlot.get("Food") || []).filter((f) => f.id.includes("PIE"));
        foodTpl = pies.length ? pickOne(pies) : this.pickFromSlot("Food", gearRoles);
      } else {
        foodTpl = this.pickFromSlot("Food", gearRoles);
      }
      eqItems.push(cloneItem(foodTpl, randInt(1, 5)));
    }

    // 2. 补充后排背包物品至 targetTotal
    const invCount = Math.max(0, targetTotal - eqItems.length);
    const invItems = [];

    const excludePveOnly = (it) =>
      it.role !== "pve_silverbag" &&
      it.role !== "pve_tome" &&
      !String(it.id || "").includes("SILVERBAG");
    const gearLootPool = this.pool.filter(
      (x) => ["MainHand", "OffHand", "Head", "Armor", "Shoes", "Bag", "Cape"].includes(x.slot) && excludePveOnly(x)
    );
    const commonLootPool = this.pool.filter(
      (x) => ["loot_common", "loot_rich", "loot_bulk"].includes(x.role) && excludePveOnly(x)
    );
    const richLootPool = this.pool.filter(
      (x) => (x.role === "loot_rich" || (x.role === "gucci" && x.slot !== "Mount")) && excludePveOnly(x)
    );
    const bulkPool = this.pool.filter((x) => x.role === "loot_bulk" && excludePveOnly(x));
    const potFoodPool = this.pool.filter((x) => x.slot === "Potion" || x.slot === "Food");

    for (let i = 0; i < invCount; i++) {
      let tpl;
      let stack = null;

      if (chosenProfile === "solo_1v1") {
        const r = Math.random();
        if (r < 0.25) tpl = pickOne(potFoodPool);
        else if (r < 0.72) tpl = pickOne(commonLootPool);
        else tpl = pickOne(gearLootPool.filter((g) => g.role !== "gucci"));
      } else if (chosenProfile === "group_7v7") {
        const r = Math.random();
        if (r < 0.5) tpl = pickOne(gearLootPool);
        else if (r < 0.75) tpl = pickOne(commonLootPool);
        else if (r < 0.9) tpl = pickOne(potFoodPool);
        else tpl = pickOne(this.bySlot.get("Mount").filter((m) => m.role === "regular_mount"));
      } else if (chosenProfile === "hauler_budget") {
        // 平民运货佬：大量黑市成堆装备 + 精炼条/木板/皮革/布料，价值较高
        const r = Math.random();
        if (r < 0.58) {
          tpl = pickOne(gearLootPool.filter((g) => g.tier >= 4 && g.tier <= 6));
          stack = randInt(3, 28);
        } else if (r < 0.9) {
          tpl = pickOne(bulkPool);
          stack = randInt(15, 65);
        } else {
          tpl = pickOne(commonLootPool);
        }
      } else {
        // 土豪运货佬：极高价值，高阶附魔装备堆、高阶资源、高阶神器/宝藏
        const r = Math.random();
        if (r < 0.52) {
          tpl = pickOne(gearLootPool.filter((g) => g.role === "gucci" || g.tier >= 7));
          stack = randInt(2, 16);
        } else if (r < 0.85) {
          tpl = pickOne(richLootPool);
          stack = tpl.stackable ? randInt(8, 35) : randInt(1, 5);
        } else {
          tpl = pickOne(bulkPool);
          stack = randInt(25, 80);
        }
      }

      if (!tpl) tpl = pickOne(this.pool);
      invItems.push(cloneItem(tpl, stack));
    }

    // 3. 合并前排与后排，按真实死亡规则独立判定：只有装备碎成废品，药水/食物/资源等损毁直接消失或减数量
    const combined = [...eqItems, ...invItems];
    let items = [];
    for (const it of combined) {
      items.push(...applyDeathRolls(it, trashRate));
    }

    // 4. 格数边界保障：若因药水/食物全损导致不足 10 格，从背包池补充；若成堆装备拆成两格导致超出上限，按上限截断
    const profileCap = chosenProfile.startsWith("hauler") ? 80 : 48;
    const hardCap =
      maxItemsOverride > 0 ? Math.max(10, Math.min(80, maxItemsOverride)) : profileCap;
    const targetMin = Math.max(10, minItems);

    let guard = 0;
    while (items.length < targetMin && guard < 40) {
      guard += 1;
      const tpl = pickOne(
        chosenProfile === "hauler_gucci"
          ? richLootPool
          : chosenProfile === "hauler_budget"
            ? bulkPool
            : commonLootPool
      ) || pickOne(this.pool);
      const extra = cloneItem(tpl, tpl.stackable ? randInt(1, Math.min(20, tpl.maxStack || 10)) : 1);
      items.push(...applyDeathRolls(extra, trashRate));
    }

    if (items.length > hardCap) {
      items = items.slice(0, hardCap);
    }

    // 安全兜底：防止极小概率全部碎光变成 0 个有效目标
    if (items.length > 0 && items.every((x) => x.isTrash)) {
      const candidate = combined.find((x) => !x.isTrash) || cloneItem(pickOne(commonLootPool));
      items[0] = candidate;
    }

    // 4. 补足 4 列整行的空位（最少显示 4x4 = 16 格）
    const totalRows = Math.max(4, Math.ceil(items.length / 4));
    const gridSlots = new Array(totalRows * 4).fill(null);
    for (let i = 0; i < items.length; i++) {
      gridSlots[i] = items[i];
    }

    const profileLabelMap = {
      solo_1v1: "1v1 独狼",
      group_7v7: "7v7 / 小规模",
      hauler_budget: "（抓鸡）平民运货佬",
      hauler_gucci: "（抓鸡）土豪运货佬",
    };

    return {
      mode: "pvp",
      profile: chosenProfile,
      profileLabel: profileLabelMap[chosenProfile] || "玩家战利品",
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
    while (items.length < count) {
      const tpl = pickOne(chestPools);
      items.push(cloneItem(tpl));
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
