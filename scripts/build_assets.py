# -*- coding: utf-8 -*-
"""
Albion Online 拾取训练器 & 全物品图鉴资源构建脚本
功能：
1. 拷贝原生 WAV 音效到 assets/audio/
2. 裁切 T2~T8 废品红叉图标到 assets/trash/
3. 从 ao-bin-dumps formatted/items.json 清洗全量基础物品库 -> data/albion-items-catalog.json & .csv
4. 并发预下载高频实战物品图标到 assets/items/ 并生成 data/loot-pool.json
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import re
import shutil
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS_AUDIO = ROOT / "assets" / "audio"
ASSETS_TRASH = ROOT / "assets" / "trash"
ASSETS_ITEMS = ROOT / "assets" / "items"
ASSETS_UI = ROOT / "assets" / "ui"
DATA_DIR = ROOT / "data"
CACHE_DIR = ROOT / ".cache"
CACHE_ITEMS = CACHE_DIR / "ao_formatted_items.json"

AO_ITEMS_URL = "https://raw.githubusercontent.com/ao-data/ao-bin-dumps/master/formatted/items.json"
RENDER_BASE = "https://render.albiononline.com/v1/item"
AODP_BASE = "https://europe.albion-online-data.com/api/v2/stats"


def ensure_dirs() -> None:
    for d in (ASSETS_AUDIO, ASSETS_TRASH, ASSETS_ITEMS, ASSETS_UI, DATA_DIR):
        d.mkdir(parents=True, exist_ok=True)


def copy_audio(raw_dir: Path) -> None:
    mapping = {
        "uploaded_media_1797646288869.wav": "pickup_place.wav",
        "uploaded_media_1_1797651221716.wav": "drag_start.wav",
        "uploaded_media_0_1797651221716.wav": "destroy.wav",
    }
    for src_name, dst_name in mapping.items():
        src = raw_dir / src_name
        dst = ASSETS_AUDIO / dst_name
        if not src.exists():
            raise FileNotFoundError(f"Missing audio source: {src}")
        shutil.copy2(src, dst)
        print(f"[Audio] {dst_name}: {dst.stat().st_size:,} bytes")


def crop_trash_icons(raw_dir: Path) -> None:
    import numpy as np
    from PIL import Image, ImageFilter

    src = raw_dir / "media_1797651425774_3621fc1f.png"
    if not src.exists():
        raise FileNotFoundError(f"Missing trash sprite sheet: {src}")
    im_arr = np.array(Image.open(src).convert("RGBA"))
    sheet_h, sheet_w = im_arr.shape[:2]

    layout = [
        (0, 0, "T2_TRASH.png"),
        (0, 1, "T3_TRASH.png"),
        (0, 2, "T4_TRASH.png"),
        (0, 3, "T5_TRASH.png"),
        (1, 0, "T6_TRASH.png"),
        (1, 1, "T7_TRASH.png"),
        (1, 2, "T8_TRASH.png"),
    ]

    for row, col, fname in layout:
        x0 = max(0, 7 + col * 106)
        x1 = min(sheet_w, x0 + 103)
        y0 = 6 + row * 106
        y1 = min(sheet_h, y0 + 98)
        win = im_arr[y0:y1, x0:x1].copy()
        wh, ww = win.shape[:2]

        r = win[:, :, 0].astype(np.int32)
        g = win[:, :, 1].astype(np.int32)
        b = win[:, :, 2].astype(np.int32)
        is_red_x = (r > 160) & ((r - g) > 75)
        is_warm_bg = ((r - b) > 13) & (~is_red_x)

        bg_mask = np.zeros((wh, ww), dtype=bool)
        q = deque()
        for xx in range(ww):
            for yy in (0, wh - 1):
                if is_warm_bg[yy, xx] and not bg_mask[yy, xx]:
                    bg_mask[yy, xx] = True
                    q.append((yy, xx))
        for yy in range(wh):
            for xx in (0, ww - 1):
                if is_warm_bg[yy, xx] and not bg_mask[yy, xx]:
                    bg_mask[yy, xx] = True
                    q.append((yy, xx))

        while q:
            cy, cx = q.popleft()
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < wh and 0 <= nx < ww and not bg_mask[ny, nx] and is_warm_bg[ny, nx]:
                    bg_mask[ny, nx] = True
                    q.append((ny, nx))

        win[bg_mask, 3] = 0

        # 紧邻透明背景的 1px 边缘做去暖色晕处理
        padded = np.pad(bg_mask, 1, mode="constant", constant_values=True)
        adj_bg = (
            padded[:-2, 1:-1] | padded[2:, 1:-1] | padded[1:-1, :-2] | padded[1:-1, 2:]
        ) & (~bg_mask)
        edge_warm = adj_bg & ((r - b) > 6) & (~is_red_x)
        ey, ex = np.where(edge_warm)
        for yy, xx in zip(ey, ex):
            lum = int(0.45 * win[yy, xx, 2] + 0.55 * win[yy, xx, 1])
            win[yy, xx, 0] = min(int(win[yy, xx, 0]), lum + 4)
            win[yy, xx, 1] = min(int(win[yy, xx, 1]), lum + 2)
            win[yy, xx, 3] = 150

        # 提取从左上圆环外凸处开始的 98x92 主体框体并缩放到 91x89 居中对齐到 110x110 画布 (7, 8)
        lx1 = max(0, (9 + col * 106) - x0)
        ly1 = max(0, (8 + row * 106) - y0)
        lx2 = min(ww, lx1 + 98)
        ly2 = min(wh, ly1 + 92)
        tight = Image.fromarray(win[ly1:ly2, lx1:lx2], mode="RGBA").resize(
            (91, 89), Image.Resampling.LANCZOS
        )

        canvas = Image.new("RGBA", (110, 110), (0, 0, 0, 0))
        canvas.paste(tight, (7, 8), tight)

        # 生成与官方 render 图标一致的柔和底部投影
        alpha_band = canvas.split()[3]
        shadow_alpha = alpha_band.filter(ImageFilter.GaussianBlur(radius=2.0)).point(
            lambda p: int(p * 0.42)
        )
        shadow = Image.new("RGBA", (110, 110), (0, 0, 0, 0))
        shadow_layer = Image.new("RGBA", (110, 110), (0, 0, 0, 255))
        shadow_layer.putalpha(shadow_alpha)
        shadow.paste(shadow_layer, (2, 2))

        final_im = Image.alpha_composite(shadow, canvas)
        final_im.save(ASSETS_TRASH / fname)
    print("[Trash] Refined cutout T2_TRASH.png .. T8_TRASH.png (110x110 aligned)")


def extract_empty_slots(raw_dir: Path) -> None:
    import numpy as np
    from PIL import Image

    shot_path = raw_dir / "media_1797654564755_42dd72c6.png"
    if not shot_path.exists():
        raise FileNotFoundError(f"Missing screenshot: {shot_path}")
    shot = np.array(Image.open(shot_path).convert("RGB")).astype(float)

    def make_overlay(y1: int, y2: int, x1: int, x2: int, gap_x1: int, gap_x2: int) -> Image.Image:
        sub = shot[y1:y2, x1:x2]
        gl = shot[y1:y2, gap_x1:gap_x1 + 3].mean(axis=1, keepdims=True)
        gr = shot[y1:y2, gap_x2:gap_x2 + 3].mean(axis=1, keepdims=True)
        gap = 0.5 * (gl + gr)
        delta = sub - gap
        lum_d = 0.299 * delta[:, :, 0] + 0.587 * delta[:, :, 1] + 0.114 * delta[:, :, 2]
        mag = np.linalg.norm(delta, axis=2)
        rgba = np.zeros((sub.shape[0], sub.shape[1], 4), dtype=np.uint8)
        neg = lum_d < 0
        a_neg = np.clip((-lum_d) * 5.4 + mag * 1.4, 0, 210).astype(np.uint8)
        a_pos = np.clip(lum_d * 4.5, 0, 130).astype(np.uint8)
        rgba[neg, 0] = 74
        rgba[neg, 1] = 42
        rgba[neg, 2] = 18
        rgba[neg, 3] = a_neg[neg]
        rgba[~neg, 0] = 255
        rgba[~neg, 1] = 238
        rgba[~neg, 2] = 214
        rgba[~neg, 3] = a_pos[~neg]
        rgba[:1, :, 3] = 0
        rgba[-1:, :, 3] = 0
        rgba[:, :1, 3] = 0
        rgba[:, -1:, 3] = 0
        return Image.fromarray(rgba, mode="RGBA")

    # 拾取框第 3 行空 X 槽 (避开上方投影，精准左右锯齿边界)
    loot_slot = make_overlay(642, 718, 991, 1068, 987, 1070)
    loot_slot.save(ASSETS_UI / "slot_empty_loot.png")

    # 背包栏第 3 行无 X 缺口空槽
    bp_slot = make_overlay(763, 843, 1702, 1784, 1697, 1787)
    bp_slot.save(ASSETS_UI / "slot_empty_bp.png")
    print("[UI] Extracted slot_empty_loot.png & slot_empty_bp.png")


def load_raw_items(refresh: bool = False) -> list[dict]:
    if refresh or not CACHE_ITEMS.exists():
        CACHE_ITEMS.parent.mkdir(parents=True, exist_ok=True)
        print("[Items] Downloading ao-bin-dumps formatted/items.json ...")
        req = urllib.request.Request(AO_ITEMS_URL, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=45) as resp:
            CACHE_ITEMS.write_bytes(resp.read())
    with open(CACHE_ITEMS, "r", encoding="utf-8") as f:
        return json.load(f)


WEAPON_FAMILY_DESC = [
    ("SWORD", "剑类武器：兼顾机动、流血/叠层爆发与减伤突进，适合单挑、抓人与小规模团战。"),
    ("CLAYMORE", "大剑武器：高单体突进爆发与击飞打断，常用于小规模抓单与单挑。"),
    ("DUALSWORD", "双剑武器：高频位移斩击与免疫打断，适合游走输出与追击。"),
    ("SCIMITAR", "弯刀武器：高额单体爆发或群体破防伤害，兼顾近战输出。"),
    ("AXE", "斧类武器：擅长持续流血叠加、群体撕裂与吸血续航，常用于单刷、团战与黑市货。"),
    ("HALBERD", "战戟武器：中远距离大范围顺劈与致死重伤，适合小规模团战压血线。"),
    ("MACE", "锤类武器：强力硬控、沉默、跳砸击飞与群体破甲，团队核心前排/抓人控场。"),
    ("HAMMER", "重锤武器：超长硬控昏迷与区域封锁，常见于抓人与大型团战控制。"),
    ("SPEAR", "长矛武器：中距离拉扯风筝、穿刺破盾与灵活位移，1v1 迷雾与野战万金油。"),
    ("DAGGER", "匕首类武器：极高单体爆发、流血/叠层斩杀与隐身脱战，黑区 Gank 与单挑利器。"),
    ("DUALSICKLE", "冥使匕首：双镰斩击叠层刷新大招位移爆发，1v1 迷雾与腐蚀地下城顶级收割武器。"),
    ("CLAWPAIR", "双爪武器：超长定身束缚与连续撕扯，Gank 抓人核心锁头武器。"),
    ("QUARTERSTAFF", "铁头棍武器：高机动追击、击退控制与位移，常用于抓人拦截与跑路逃生装。"),
    ("DOUBLEBLADEDSTAFF", "双刃棍：极强机动性与连续击飞减速，抓人与运货逃生高频首选。"),
    ("KNUCKLES", "拳套武器：高机动连段爆发与击退位移，常见于迷雾单挑与高速追杀。"),
    ("BOW", "弓箭武器：远程物理持续风筝或群体箭雨输出，适合野外拉扯与团战。"),
    ("CROSSBOW", "弩类武器：高爆发穿透射击与破甲/沉默技能，兼顾抓人秒杀与副本速刷。"),
    ("FIRESTAFF", "火焰法杖：高额范围灼烧与瞬间火球爆发，团战和刷怪主力法系输出。"),
    ("FROSTSTAFF", "冰霜法杖：大范围减速冰冻与强力追击风筝，小规模野战与抓人强控法师。"),
    ("CURSEDSTAFF", "诅咒法杖：叠毒持续掉血、减疗破甲与延迟爆破，单挑压制力极强。"),
    ("ARCANESTAFF", "奥术法杖：群体护盾、加速、静默与驱散净化，团队核心辅助/功能法杖。"),
    ("HOLYSTAFF", "神圣法杖：强力直接单体/群体抬血治疗，小规模与团战核心奶妈武器。"),
    ("NATURESTAFF", "自然法杖：持续恢复 HoT 与团队免伤抬血，野外游击和单刷续航首选。"),
    ("SHAPESHIFTER", "变形者法杖：双形态切换（狼人/树人/傀儡/火龙等），兼具爆发与团控。"),
]


def classify_item(base_id: str, raw_desc_zh: str) -> tuple[str, str, str, bool, str]:
    """返回 (categoryZh, slot, handedness, stackable, purposeZh)"""
    u = base_id.upper()
    desc = re.sub(r"\s+", " ", (raw_desc_zh or "")).strip()

    if "ARTEFACT" in u:
        return ("神器材料", "Material", "", True, desc if len(desc) > 6 else "制造对应派系神器装备所需的专属锻造组件。")
    elif "_2H_TOOL_" in u or u.startswith("T") and "_TOOL_" in u:
        return ("采集工具", "Tool", "2H", False, desc if len(desc) > 6 else "用于采集对应等阶原料资源并提升采集产出。")
    if "_MAIN_" in u:
        slot, hand, cat = "MainHand", "1H", "主手武器(单手)"
    elif "_2H_" in u:
        slot, hand, cat = "MainHand", "2H", "主手武器(双手)"
    elif "_OFF_" in u:
        return ("副手物品", "OffHand", "1H", False, "副手装备：搭配单手武器提供额外冷却缩减、攻击速度、格挡抗性或法力续航。")
    elif "_HEAD_" in u:
        mat = "板甲" if "_PLATE_" in u else ("皮甲" if "_LEATHER_" in u else ("布甲" if "_CLOTH_" in u else "采集"))
        return ("头盔", "Head", "", False, f"{mat}头盔防具：提供头盔主动防御/功能技能与基础属性加成。")
    elif "_ARMOR_" in u:
        mat = "板甲" if "_PLATE_" in u else ("皮甲" if "_LEATHER_" in u else ("布甲" if "_CLOTH_" in u else "采集"))
        extra = "偏重控制与高坦度" if mat == "板甲" else ("攻防均衡与隐身/反伤功能" if mat == "皮甲" else "高额伤害/治疗加成与护盾")
        return ("护甲", "Armor", "", False, f"{mat}护甲防具：{extra}，决定战斗核心定位。")
    elif "_SHOES_" in u:
        mat = "板甲" if "_PLATE_" in u else ("皮甲" if "_LEATHER_" in u else ("布甲" if "_CLOTH_" in u else "采集"))
        return ("鞋子", "Shoes", "", False, f"{mat}鞋子防具：提供疾跑、闪烁或加速位移与负重/恢复被动。")
    elif re.search(r"_BAG($|_)", u) or "INSIGHTSAT" in u:
        return ("背包", "Bag", "", False, "装备于背包槽位，显著提升角色最大负重上限（洞悉背包可额外转换洞察点）。")
    elif "_CAPE" in u:
        return ("披风", "Cape", "", False, desc if len(desc) > 6 else "提供能量恢复与特殊派系/怪物被动技能。")
    elif "_MOUNT_" in u or "UNIQUE_MOUNT_" in u:
        return ("坐骑", "Mount", "", False, desc if len(desc) > 6 else "骑乘以大幅提升移动速度或运输负重。")
    elif "_POTION_" in u:
        return ("药水", "Potion", "", True, desc if len(desc) > 6 else "战斗消耗品：提供回血、减伤、隐身、冷却或巨化免疫等效果。")
    elif "_MEAL_" in u:
        return ("食物", "Food", "", True, desc if len(desc) > 6 else "长效食物消耗品：提供伤害、冷却、负重或采集收益加成。")
    elif any(k in u for k in ("_RUNE", "_SOUL", "_RELIC", "_SHARD_AVALON")):
        return ("符石与遗物", "Material", "", True, desc if len(desc) > 6 else "用于神器熔铸与装备附魔提升阶数流光。")
    elif any(k in u for k in ("_ORE", "_WOOD", "_HIDE", "_FIBER", "_ROCK", "_METALBAR", "_PLANKS", "_LEATHER", "_CLOTH", "_STONEBLOCK")):
        return ("资源与材料", "Material", "", True, desc if len(desc) > 6 else "采集原料或精炼加工材料，用于制造装备、工具与建筑。")
    elif any(k in u for k in ("SKILLBOOK", "SILVERBAG", "TREASURE_", "LUXURY", "GVGTOKEN")):
        return ("宝藏与书袋", "Loot", "", True, desc if len(desc) > 6 else "直接开启获得银币、声望，或出售给黑市/NPC 换取银币。")
    elif "_FISH" in u or "FISH_" in u:
        return ("鱼类水产", "Material", "", True, desc if len(desc) > 6 else "渔获产物：可直接食用、切碎制酱或烹饪高阶料理。")
    elif "_JOURNAL" in u:
        return ("劳工日志", "Material", "", True, desc if len(desc) > 6 else "携带采集/制造/战斗时吸满声望，交给岛屿劳工换取资源回报。")
    elif "_FARM_" in u or "SEED" in u:
        return ("农业养殖", "Material", "", True, desc if len(desc) > 6 else "岛屿农田/牧场种植与动物幼崽育成材料。")
    elif "FURNITURE" in u or "PLAYERISLAND" in u:
        return ("家具与建筑", "Other", "", True, desc if len(desc) > 6 else "可放置于个人岛屿或公会领地的建筑家具道具。")
    elif "SKIN_" in u or "VANITY" in u:
        return ("外观皮肤", "Other", "", False, desc if len(desc) > 6 else "解锁账号角色或坐骑外观幻化皮肤。")
    else:
        return ("其他道具", "Other", "", True, desc if len(desc) > 4 else "游戏内功能道具或特殊活动/任务物品。")

    # 主手武器补全中文用途
    if desc and desc not in ("装备物品", "装备物品。"):
        return (cat, slot, hand, False, desc)
    for key, text in WEAPON_FAMILY_DESC:
        if key in u:
            return (cat, slot, hand, False, text)
    return (cat, slot, hand, False, f"{cat}：在战斗中提供武器 Q/W/E 主动技能与对应攻击属性。")


CATALOG_EXCLUDED_SUBSTRS = (
    "PROTOTYPE", "DEBUG", "_TEST", "TEST_", "DUMMY", "DEPRECATED",
    "VANITY", "_UNLOCK_", "UNIQUE_UNLOCK", "UNIQUE_AVATAR", "AVATARRING",
    "UNIQUE_LOOTCHEST", "UNIQUE_LOOTBAG", "TELLAFRIEND", "QUESTITEM",
    "_NO_MAIN_HAND", "_NO_OFF_HAND", "_NO_HEAD", "_NO_ARMOR", "_NO_SHOES", "_NO_CAPE",
    "SKIN_", "_SKIN", "UNIQUE_SKILLBOOK", "UNIQUE_SILVERBAG",
    "UNIQUE_CONSUMABLE_EVENT", "UNIQUE_GVGTOKEN", "UNIQUE_HIDEOUT",
    "TUTORIAL", "DEV_", "EVENT_TOKEN", "_FOUNDER_", "_STARTERPACK_",
    "UNIQUE_INTERNAL_", "GAMEMASTER", "ALTAR_OF_CHEATING", "RUBBERBANDING",
    "UNIQUE_ROTTEN_", "UNIQUE_HEAD_XMAS", "UNIQUE_TOKEN_",
    "UNIQUE_FOCUSPOTION_", "UNIQUE_REPAIRPOWDER_",
)


def is_real_catalog_item(base_id: str, name_zh_raw: str, name_en_raw: str) -> bool:
    u = base_id.upper()
    if not name_zh_raw.strip() and not name_en_raw.strip():
        return False
    if any(k in u for k in CATALOG_EXCLUDED_SUBSTRS):
        return False
    if re.match(r"^T[5-8]_SKILLBOOK_(NONTRADABLE|STANDARD)$", u):
        return False
    if "_SKILLBOOK_GATHER_" in u and u.endswith("_NONTRADABLE"):
        return False
    return True


def build_catalog(raw_items: list[dict]) -> tuple[list[dict], dict[str, dict]]:
    grouped: dict[str, dict] = {}
    by_exact_id: dict[str, dict] = {}

    for it in raw_items:
        uid = it.get("UniqueName")
        if not uid:
            continue
        by_exact_id[uid] = it
        if "@" in uid:
            base_id, enc_str = uid.split("@", 1)
            try:
                enc = int(enc_str)
            except ValueError:
                enc = 0
        else:
            base_id, enc = uid, 0

        ln = it.get("LocalizedNames") or {}
        ld = it.get("LocalizedDescriptions") or {}
        raw_zh = (ln.get("ZH-CN") or "").strip()
        raw_en = (ln.get("EN-US") or "").strip()
        if not is_real_catalog_item(base_id, raw_zh, raw_en):
            continue
        name_zh = (raw_zh or raw_en or base_id).strip()
        name_en = (raw_en or base_id).strip()
        desc_zh = (ld.get("ZH-CN") or ld.get("EN-US") or "").strip()

        if base_id not in grouped:
            m = re.match(r"^T(\d+)_", base_id)
            tier = int(m.group(1)) if m else 0
            cat, slot, hand, stackable, purpose_zh = classify_item(base_id, desc_zh)
            grouped[base_id] = {
                "id": base_id,
                "tier": tier,
                "category": cat,
                "slot": slot,
                "handedness": hand,
                "stackable": stackable,
                "nameZh": name_zh,
                "nameEn": name_en,
                "purposeZh": purpose_zh,
                "enchants": set(),
                "iconUrl": f"{RENDER_BASE}/{base_id}.png?size=96&quality=1",
            }
        grouped[base_id]["enchants"].add(enc)
        # 优先使用 @0 的名称和描述
        if enc == 0 and ln.get("ZH-CN"):
            grouped[base_id]["nameZh"] = ln["ZH-CN"].strip()

    catalog = []
    for entry in grouped.values():
        entry["enchants"] = sorted(entry["enchants"])
        catalog.append(entry)

    catalog.sort(key=lambda x: (x["category"], x["tier"], x["id"]))

    json_path = DATA_DIR / "albion-items-catalog.json"
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))

    csv_path = DATA_DIR / "albion-items-catalog.csv"
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["ID", "等阶", "分类", "装备槽", "单双手", "可堆叠", "中文名", "英文名", "支持附魔", "基本用途", "图标URL"])
        for x in catalog:
            writer.writerow([
                x["id"],
                f"T{x['tier']}" if x["tier"] else "-",
                x["category"],
                x["slot"],
                x["handedness"],
                "是" if x["stackable"] else "否",
                x["nameZh"],
                x["nameEn"],
                ",".join(f".{e}" for e in x["enchants"]),
                x["purposeZh"],
                x["iconUrl"],
            ])

    print(f"[Catalog] Built {len(catalog)} base items -> {json_path.name} & {csv_path.name}")
    return catalog, by_exact_id


# 精选高频实战物品池（覆盖 1v1 / 5v5 / 平民运货 / 土豪运货 / PVE 宝箱）
# 元组格式：(id, roleTag, estValueUnit, defaultMaxStack)
# roleTag: budget | mid | gucci | hauler_mount | regular_mount | gucci_mount | loot_common | loot_rich | loot_bulk
POOL_SPECS: list[tuple[str, str, int, int]] = [
    # === 单手主手 (1H MainHand) ===
    ("T5_MAIN_SWORD@1", "budget", 42000, 1),
    ("T6_MAIN_SWORD@2", "mid", 210000, 1),
    ("T7_MAIN_SWORD@3", "gucci", 1450000, 1),
    ("T8_MAIN_SWORD@2", "gucci", 1800000, 1),
    ("T6_MAIN_AXE@2", "mid", 185000, 1),
    ("T7_MAIN_AXE@1", "mid", 240000, 1),
    ("T8_MAIN_AXE@2", "gucci", 1650000, 1),
    ("T6_MAIN_DAGGER@3", "mid", 520000, 1),
    ("T7_MAIN_DAGGER@3", "gucci", 1350000, 1),
    ("T8_MAIN_DAGGER@1", "gucci", 720000, 1),
    ("T6_MAIN_SPEAR@2", "mid", 175000, 1),
    ("T7_MAIN_SPEAR@1", "mid", 220000, 1),
    ("T8_MAIN_SPEAR@2", "gucci", 1550000, 1),
    ("T6_MAIN_FROSTSTAFF@2", "mid", 190000, 1),
    ("T7_MAIN_FROSTSTAFF@3", "gucci", 1680000, 1),
    ("T8_MAIN_FROSTSTAFF@1", "gucci", 840000, 1),
    ("T6_MAIN_FIRESTAFF@2", "mid", 180000, 1),
    ("T8_MAIN_FIRESTAFF@1", "gucci", 760000, 1),
    ("T6_MAIN_CURSEDSTAFF@2", "mid", 170000, 1),
    ("T7_MAIN_CURSEDSTAFF@1", "mid", 210000, 1),
    ("T6_MAIN_HOLYSTAFF@2", "mid", 185000, 1),
    ("T7_MAIN_HOLYSTAFF@1", "mid", 250000, 1),
    ("T6_MAIN_NATURESTAFF@2", "mid", 175000, 1),
    ("T6_MAIN_ARCANESTAFF@2", "mid", 195000, 1),
    ("T5_MAIN_1HCROSSBOW@1", "budget", 48000, 1),
    ("T6_MAIN_1HCROSSBOW@2", "mid", 205000, 1),
    ("T6_MAIN_MACE@2", "mid", 195000, 1),
    ("T7_MAIN_ROCKMACE_KEEPER@3", "gucci", 1900000, 1),
    ("T6_MAIN_RAPIER_MORGANA@2", "mid", 460000, 1),
    ("T7_MAIN_SCIMITAR_MORGANA@3", "gucci", 2200000, 1),
    ("T7_MAIN_SPEAR_KEEPER@2", "mid", 680000, 1),
    ("T4_MAIN_AXE", "budget", 12000, 1),
    ("T5_MAIN_SWORD", "budget", 24000, 1),

    # === 副手 (OffHand) ===
    ("T4_OFF_SHIELD", "budget", 9000, 1),
    ("T6_OFF_SHIELD@2", "mid", 85000, 1),
    ("T7_OFF_SHIELD@3", "gucci", 620000, 1),
    ("T8_OFF_SHIELD@1", "gucci", 340000, 1),
    ("T5_OFF_TORCH@1", "budget", 18000, 1),
    ("T6_OFF_TORCH@2", "mid", 92000, 1),
    ("T7_OFF_TORCH@3", "gucci", 580000, 1),
    ("T8_OFF_TORCH@2", "gucci", 890000, 1),
    ("T6_OFF_HORN_KEEPER@2", "mid", 260000, 1),
    ("T7_OFF_HORN_KEEPER@3", "gucci", 1350000, 1),
    ("T8_OFF_HORN_KEEPER@1", "gucci", 680000, 1),
    ("T6_OFF_BOOK@2", "mid", 82000, 1),
    ("T7_OFF_ORB_MORGANA@2", "mid", 340000, 1),
    ("T8_OFF_TOTEM_KEEPER@1", "gucci", 540000, 1),
    ("T6_OFF_CENSER_AVALON@2", "mid", 420000, 1),
    ("T7_OFF_SPIKEDSHIELD_MORGANA@3", "gucci", 1850000, 1),

    # === 双手主手 (2H MainHand) ===
    ("T4_2H_DOUBLEBLADEDSTAFF", "budget", 26000, 1),
    ("T5_2H_DOUBLEBLADEDSTAFF@1", "budget", 65000, 1),
    ("T6_2H_DOUBLEBLADEDSTAFF@2", "mid", 290000, 1),
    ("T8_2H_DOUBLEBLADEDSTAFF@2", "gucci", 2400000, 1),
    ("T5_2H_DUALSWORD", "budget", 38000, 1),
    ("T6_2H_DUALSWORD@2", "mid", 240000, 1),
    ("T7_2H_DUALSWORD@2", "mid", 520000, 1),
    ("T8_2H_DUALSWORD@2", "gucci", 2100000, 1),
    ("T6_2H_CLAYMORE@2", "mid", 230000, 1),
    ("T7_2H_CLAYMORE@3", "gucci", 1550000, 1),
    ("T6_2H_CLAWPAIR@2", "mid", 260000, 1),
    ("T6_2H_DAGGERPAIR@3", "mid", 680000, 1),
    ("T7_2H_DAGGERPAIR@3", "gucci", 1600000, 1),
    ("T8_2H_DAGGERPAIR@1", "gucci", 920000, 1),
    ("T4_2H_DUALAXE_KEEPER@4", "gucci", 1900000, 1),
    ("T6_2H_DUALAXE_KEEPER@3", "mid", 880000, 1),
    ("T8_2H_HALBERD@1", "gucci", 950000, 1),
    ("T5_2H_BOW", "budget", 29000, 1),
    ("T6_2H_BOW@2", "mid", 210000, 1),
    ("T7_2H_WARBOW@2", "mid", 460000, 1),
    ("T8_2H_LONGBOW@1", "gucci", 780000, 1),
    ("T6_2H_BOW_HELL@2", "mid", 560000, 1),
    ("T6_2H_CROSSBOW@2", "mid", 220000, 1),
    ("T7_2H_REPEATINGCROSSBOW_UNDEAD@2", "mid", 640000, 1),
    ("T4_2H_KNUCKLES_AVALON@3", "mid", 690000, 1),
    ("T6_2H_KNUCKLES_AVALON@3", "gucci", 2300000, 1),
    ("T7_2H_KNUCKLES_SET2@2", "mid", 580000, 1),
    ("T8_2H_KNUCKLES_SET1@1", "gucci", 980000, 1),
    ("T6_2H_FIRESTAFF_HELL@2", "mid", 540000, 1),
    ("T7_2H_INFERNOSTAFF@2", "mid", 480000, 1),
    ("T6_2H_GLACIALSTAFF@2", "mid", 320000, 1),
    ("T6_2H_CURSEDSTAFF_MORGANA@2", "mid", 520000, 1),
    ("T7_2H_HOLYSTAFF_UNDEAD@2", "mid", 640000, 1),
    ("T6_2H_NATURESTAFF_KEEPER@2", "mid", 490000, 1),
    ("T6_2H_SHAPESHIFTER_MORGANA@2", "mid", 1150000, 1),
    ("T7_2H_SHAPESHIFTER_AVALON@3", "gucci", 3400000, 1),
    ("T8_2H_DUALSICKLE_UNDEAD@3", "gucci", 3200000, 1),
    ("T8_2H_HAMMER@3", "gucci", 2600000, 1),
    ("T8_2H_DUALAXE_KEEPER@3", "gucci", 3400000, 1),

    # === 头盔 (Head) ===
    ("T4_HEAD_PLATE_SET1", "budget", 8500, 1),
    ("T5_HEAD_PLATE_SET1@1", "budget", 26000, 1),
    ("T6_HEAD_PLATE_SET1@2", "mid", 120000, 1),
    ("T7_HEAD_PLATE_SET2@2", "mid", 260000, 1),
    ("T8_HEAD_PLATE_SET1@1", "gucci", 520000, 1),
    ("T6_HEAD_PLATE_AVALON@2", "mid", 410000, 1),
    ("T7_HEAD_PLATE_HELL@3", "gucci", 1450000, 1),
    ("T8_HEAD_PLATE_KEEPER@1", "gucci", 780000, 1),
    ("T5_HEAD_LEATHER_SET2@1", "budget", 32000, 1),
    ("T6_HEAD_LEATHER_SET2@2", "mid", 130000, 1),
    ("T7_HEAD_LEATHER_SET3@2", "mid", 280000, 1),
    ("T8_HEAD_LEATHER_SET2@1", "gucci", 540000, 1),
    ("T6_HEAD_LEATHER_ROYAL@2", "mid", 250000, 1),
    ("T7_HEAD_LEATHER_MORGANA@2", "mid", 390000, 1),
    ("T8_HEAD_LEATHER_HELL@2", "gucci", 1520000, 1),
    ("T6_HEAD_CLOTH_SET1@2", "mid", 115000, 1),
    ("T7_HEAD_CLOTH_SET2@2", "mid", 240000, 1),
    ("T8_HEAD_CLOTH_SET3@1", "gucci", 490000, 1),
    ("T6_HEAD_CLOTH_ROYAL@2", "mid", 245000, 1),
    ("T7_HEAD_CLOTH_AVALON@3", "gucci", 1680000, 1),
    ("T8_HEAD_LEATHER_MORGANA@3", "gucci", 1350000, 1),
    ("T8_HEAD_LEATHER_AVALON@3", "gucci", 1650000, 1),
    ("T8_HEAD_CLOTH_HELL@3", "gucci", 1750000, 1),

    # === 护甲 (Armor) ===
    ("T4_ARMOR_PLATE_SET1", "budget", 14000, 1),
    ("T5_ARMOR_PLATE_SET1@1", "budget", 42000, 1),
    ("T6_ARMOR_PLATE_SET2@2", "mid", 195000, 1),
    ("T8_ARMOR_PLATE_SET1@1", "gucci", 780000, 1),
    ("T6_ARMOR_PLATE_KEEPER@2", "mid", 460000, 1),
    ("T7_ARMOR_PLATE_AVALON@3", "gucci", 1950000, 1),
    ("T8_ARMOR_PLATE_HELL@2", "gucci", 1720000, 1),
    ("T5_ARMOR_LEATHER_SET1@1", "budget", 44000, 1),
    ("T6_ARMOR_LEATHER_SET3@3", "mid", 560000, 1),
    ("T7_ARMOR_LEATHER_SET3@2", "mid", 440000, 1),
    ("T8_ARMOR_LEATHER_SET3@1", "gucci", 840000, 1),
    ("T6_ARMOR_LEATHER_HELL@2", "mid", 420000, 1),
    ("T7_ARMOR_LEATHER_MORGANA@2", "mid", 620000, 1),
    ("T8_ARMOR_LEATHER_AVALON@2", "gucci", 2150000, 1),
    ("T6_ARMOR_CLOTH_SET2@2", "mid", 185000, 1),
    ("T7_ARMOR_CLOTH_SET2@3", "gucci", 1120000, 1),
    ("T8_ARMOR_CLOTH_SET1@1", "gucci", 760000, 1),
    ("T6_ARMOR_CLOTH_HELL@3", "mid", 780000, 1),
    ("T7_ARMOR_CLOTH_ROYAL@2", "mid", 560000, 1),
    ("T8_ARMOR_CLOTH_AVALON@2", "gucci", 2050000, 1),
    ("T8_ARMOR_LEATHER_SET1@3", "gucci", 1650000, 1),
    ("T8_ARMOR_PLATE_KEEPER@3", "gucci", 2400000, 1),
    ("T8_ARMOR_LEATHER_SET3@3", "gucci", 1680000, 1),

    # === 鞋子 (Shoes) ===
    ("T4_SHOES_PLATE_SET1", "budget", 8500, 1),
    ("T5_SHOES_PLATE_SET1@1", "budget", 26000, 1),
    ("T6_SHOES_PLATE_SET1@2", "mid", 118000, 1),
    ("T7_SHOES_PLATE_SET2@2", "mid", 255000, 1),
    ("T8_SHOES_PLATE_SET1@1", "gucci", 510000, 1),
    ("T7_SHOES_PLATE_ROYAL@2", "mid", 380000, 1),
    ("T5_SHOES_LEATHER_SET2@1", "budget", 28000, 1),
    ("T6_SHOES_LEATHER_SET2@2", "mid", 125000, 1),
    ("T7_SHOES_LEATHER_HELL@3", "gucci", 1280000, 1),
    ("T8_SHOES_LEATHER_SET3@1", "gucci", 520000, 1),
    ("T8_SHOES_LEATHER_ROYAL@1", "gucci", 640000, 1),
    ("T6_SHOES_CLOTH_SET2@2", "mid", 112000, 1),
    ("T7_SHOES_CLOTH_ROYAL@2", "mid", 360000, 1),
    ("T8_SHOES_CLOTH_HELL@2", "gucci", 1320000, 1),
    ("T6_SHOES_CLOTH_MORGANA@2", "mid", 285000, 1),
    ("T8_SHOES_CLOTH_AVALON@3", "gucci", 1550000, 1),
    ("T8_SHOES_CLOTH_HELL@3", "gucci", 1650000, 1),
    ("T8_SHOES_CLOTH_ROYAL@3", "gucci", 1720000, 1),

    # === 背包 (Bag) ===
    ("T4_BAG", "budget", 12000, 1),
    ("T5_BAG@1", "budget", 36000, 1),
    ("T6_BAG@2", "mid", 145000, 1),
    ("T7_BAG", "mid", 115000, 1),
    ("T7_BAG@2", "mid", 360000, 1),
    ("T8_BAG@1", "gucci", 560000, 1),
    ("T8_BAG@3", "gucci", 1680000, 1),

    # === 披风 (Cape) ===
    ("T4_CAPEITEM_FW_FORTSTERLING@1", "budget", 78000, 1),
    ("T5_CAPEITEM_FW_MARTLOCK@2", "mid", 185000, 1),
    ("T6_CAPEITEM_FW_THETFORD@2", "mid", 260000, 1),
    ("T6_CAPEITEM_FW_LYMHURST@2", "mid", 250000, 1),
    ("T6_CAPEITEM_FW_BRIDGEWATCH@1", "mid", 170000, 1),
    ("T6_CAPEITEM_FW_CAERLEON@2", "mid", 275000, 1),
    ("T6_CAPEITEM_UNDEAD@2", "mid", 410000, 1),
    ("T7_CAPEITEM_UNDEAD@3", "gucci", 1180000, 1),
    ("T8_CAPEITEM_UNDEAD@1", "gucci", 790000, 1),
    ("T6_CAPEITEM_MORGANA@2", "mid", 340000, 1),
    ("T7_CAPEITEM_HERETIC@2", "mid", 390000, 1),
    ("T8_CAPEITEM_AVALON@2", "gucci", 1420000, 1),
    ("T7_CAPEITEM_SMUGGLER@1", "mid", 460000, 1),
    ("T8_CAPEITEM_SMUGGLER@3", "gucci", 2200000, 1),
    ("T8_CAPEITEM_FW_BRIDGEWATCH@3", "gucci", 1850000, 1),

    # === 常规坐骑 T3~T6 ===
    ("T3_MOUNT_HORSE", "regular_mount", 11000, 1),
    ("T4_MOUNT_HORSE", "regular_mount", 26000, 1),
    ("T5_MOUNT_HORSE", "regular_mount", 55000, 1),
    ("T6_MOUNT_HORSE", "regular_mount", 115000, 1),
    ("T4_MOUNT_GIANTSTAG", "regular_mount", 68000, 1),
    ("T5_MOUNT_ARMORED_HORSE", "regular_mount", 92000, 1),
    ("T6_MOUNT_ARMORED_HORSE", "regular_mount", 210000, 1),
    ("T5_MOUNT_SWAMPDRAGON_FW_THETFORD", "regular_mount", 320000, 1),
    ("T5_MOUNT_GREYWOLF_FW_CAERLEON", "regular_mount", 360000, 1),
    ("T5_MOUNT_COUGAR_KEEPER@1", "regular_mount", 420000, 1),

    # === 高阶战斗/跑路坐骑 T7~T8（7.3/7.4/8.1~8.4 配） ===
    ("T7_MOUNT_ARMORED_HORSE", "gucci_mount", 460000, 1),
    ("T8_MOUNT_ARMORED_HORSE", "gucci_mount", 850000, 1),
    ("T8_MOUNT_HORSE", "gucci_mount", 520000, 1),
    ("T7_MOUNT_SWAMPDRAGON", "gucci_mount", 720000, 1),
    ("T7_MOUNT_DIREBOAR", "gucci_mount", 640000, 1),
    ("T8_MOUNT_COUGAR_KEEPER@1", "gucci_mount", 1650000, 1),
    ("UNIQUE_MOUNT_MORGANA_RAVEN_ADC", "gucci_mount", 1950000, 1),
    ("T8_MOUNT_DIREBOAR_FW_LYMHURST_ELITE", "gucci_mount", 1450000, 1),

    # === 运货高负重坐骑 ===
    ("T5_MOUNT_OX", "hauler_mount", 58000, 1),
    ("T6_MOUNT_OX", "hauler_mount", 125000, 1),
    ("T7_MOUNT_OX", "hauler_mount", 280000, 1),
    ("T8_MOUNT_OX", "hauler_mount_gucci", 680000, 1),
    ("T6_MOUNT_GIANTSTAG_MOOSE", "hauler_mount", 310000, 1),
    ("T6_MOUNT_FROSTRAM_ADC", "hauler_mount", 480000, 1),
    ("T5_MOUNT_DIREBEAR_FW_FORTSTERLING", "hauler_mount", 420000, 1),
    ("T5_MOUNT_RAM_FW_MARTLOCK", "hauler_mount", 390000, 1),
    ("T8_MOUNT_DIREBOAR_FW_LYMHURST_ELITE", "hauler_mount_gucci", 1450000, 1),
    ("T8_MOUNT_MAMMOTH_TRANSPORT", "hauler_mount_gucci", 240000000, 1),

    # === 药水 (Potion) ===
    ("T6_POTION_HEAL@1", "mid", 8500, 10),
    ("T6_POTION_HEAL@2", "mid", 18000, 10),
    ("T7_POTION_REVIVE", "mid", 16000, 8),
    ("T7_POTION_REVIVE@1", "gucci", 42000, 8),
    ("T8_POTION_CLEANSE", "mid", 28000, 6),
    ("T8_POTION_COOLDOWN@1", "gucci", 48000, 10),
    ("T7_POTION_STONESKIN@1", "gucci", 36000, 8),
    ("T5_POTION_SLOWFIELD", "budget", 4500, 6),
    ("T8_POTION_TORNADO@1", "gucci", 55000, 5),
    ("T6_POTION_HEAL@3", "gucci", 45000, 10),
    ("T8_POTION_TORNADO", "gucci", 35000, 5),
    ("T8_POTION_COOLDOWN@3", "gucci", 58000, 10),

    # === 食物 (Food) ===
    ("T7_MEAL_ROAST_FISH@1", "mid", 12000, 8),
    ("T7_MEAL_PIE", "budget", 6500, 8),
    ("T7_MEAL_PIE@1", "mid", 19000, 8),
    ("T8_MEAL_STEW@1", "mid", 18000, 8),
    ("T8_MEAL_STEW@2", "gucci", 52000, 8),
    ("T7_MEAL_OMELETTE@1", "mid", 16000, 8),
    ("T7_MEAL_OMELETTE_AVALON@2", "gucci", 78000, 6),
    ("T8_MEAL_SANDWICH@1", "mid", 19000, 6),
    ("T8_MEAL_STEW_FISH@3", "gucci", 145000, 10),
    ("T8_MEAL_SANDWICH_AVALON@3", "gucci", 135000, 10),
    ("T8_MEAL_STEW@3", "gucci", 85000, 10),

    # === 战利品 / 符石 / 资源 / 宝藏 / 工具 / 神器 ===
    ("T4_RUNE", "loot_common", 140, 45),
    ("T5_RUNE", "loot_common", 420, 40),
    ("T6_RUNE", "loot_common", 1100, 35),
    ("T7_RUNE", "loot_rich", 2900, 30),
    ("T8_RUNE", "loot_rich", 8500, 25),
    ("T4_SOUL", "loot_common", 580, 30),
    ("T5_SOUL", "loot_common", 1500, 25),
    ("T6_SOUL", "loot_rich", 3900, 22),
    ("T7_SOUL", "loot_rich", 9800, 18),
    ("T8_SOUL", "loot_rich", 28000, 14),
    ("T4_RELIC", "loot_common", 2400, 20),
    ("T5_RELIC", "loot_rich", 6800, 16),
    ("T6_RELIC", "loot_rich", 18500, 14),
    ("T7_RELIC", "loot_rich", 46000, 12),
    ("T8_RELIC", "loot_rich", 125000, 10),

    ("T5_METALBAR", "loot_bulk", 2800, 60),
    ("T6_METALBAR", "loot_bulk", 6500, 50),
    ("T7_METALBAR_LEVEL1@1", "loot_bulk", 32000, 40),
    ("T8_METALBAR_LEVEL1@1", "loot_rich", 95000, 30),
    ("T5_PLANKS", "loot_bulk", 2400, 60),
    ("T6_PLANKS", "loot_bulk", 5800, 50),
    ("T7_PLANKS_LEVEL1@1", "loot_bulk", 29000, 40),
    ("T6_LEATHER", "loot_bulk", 6200, 50),
    ("T7_LEATHER_LEVEL1@1", "loot_bulk", 31000, 40),
    ("T6_CLOTH", "loot_bulk", 6000, 50),
    ("T7_CLOTH_LEVEL1@1", "loot_bulk", 30000, 40),
    ("T5_HIDE", "loot_bulk", 1600, 40),
    ("T6_HIDE_LEVEL1@1", "loot_bulk", 11000, 30),
    ("T7_HIDE_LEVEL2@2", "loot_rich", 68000, 20),
    ("T6_ORE_LEVEL1@1", "loot_bulk", 12000, 30),
    ("T7_FIBER_LEVEL1@1", "loot_bulk", 24000, 25),

    ("T7_2H_TOOL_KNIFE", "loot_common", 115000, 1),
    ("T7_2H_TOOL_SICKLE", "loot_common", 110000, 1),
    ("T8_2H_TOOL_PICK", "loot_rich", 390000, 1),
    ("T7_2H_TOOL_AXE", "loot_common", 115000, 1),

    ("T4_SKILLBOOK_STANDARD", "loot_common", 19000, 12),
    ("T4_SKILLBOOK_NONTRADABLE", "pve_tome", 0, 6),
    ("T6_SKILLBOOK_GATHER_FIBER", "loot_rich", 42000, 8),
    ("T1_SILVERBAG_NONTRADABLE", "pve_silverbag", 0, 25),
    ("T2_SILVERBAG_NONTRADABLE", "pve_silverbag", 0, 20),
    ("T4_SILVERBAG_NONTRADABLE", "pve_silverbag", 0, 15),
    ("T6_SILVERBAG_NONTRADABLE", "pve_silverbag", 0, 10),
    ("TREASURE_CEREMONIAL_RARITY2", "loot_common", 24000, 8),
    ("TREASURE_CEREMONIAL_RARITY3", "loot_rich", 85000, 6),
    ("TREASURE_KNOWLEDGE_RARITY2", "loot_common", 22000, 6),
    ("TREASURE_SILVERWARE_RARITY3", "loot_rich", 78000, 6),
    ("T5_ARTEFACT_2H_AXE_AVALON", "loot_rich", 210000, 3),
    ("T7_ARTEFACT_HEAD_PLATE_AVALON", "loot_rich", 880000, 2),
    ("T8_ARTEFACT_ARMOR_LEATHER_AVALON", "loot_rich", 1650000, 2),

    # === 国民低阶高附魔披风 (迷雾/黄洞/黑区/7v7 第一高频) ===
    ("T4_CAPEITEM_SMUGGLER@2", "cape_low_ench", 185000, 1),
    ("T4_CAPEITEM_SMUGGLER@3", "cape_low_ench", 480000, 1),
    ("T4_CAPEITEM_UNDEAD@2", "cape_low_ench", 195000, 1),
    ("T4_CAPEITEM_UNDEAD@3", "cape_low_ench", 510000, 1),
    ("T4_CAPEITEM_FW_MARTLOCK@2", "cape_low_ench", 145000, 1),
    ("T4_CAPEITEM_FW_LYMHURST@2", "cape_low_ench", 150000, 1),
    ("T4_CAPEITEM_FW_THETFORD@2", "cape_low_ench", 145000, 1),
    ("T4_CAPEITEM_FW_CAERLEON@3", "cape_low_ench", 390000, 1),
    ("T4_CAPEITEM_FW_FORTSTERLING@2", "cape_low_ench", 155000, 1),
    ("T4_CAPEITEM_AVALON@2", "cape_low_ench", 210000, 1),

    # === 缺失高频坐骑 (阿瓦隆恐狼 / 抓鸡灰熊 / 黄洞迷雾经济坐骑) ===
    ("T6_MOUNT_DIREWOLF", "ava_mount", 420000, 1),
    ("UNIQUE_MOUNT_BEAR_KEEPER_ADC", "hauler_mount", 650000, 1),
    ("T5_MOUNT_SPIDER_HELL", "regular_mount", 260000, 1),
    ("T5_MOUNT_OWL_FW_BRECILIEN", "regular_mount", 290000, 1),
    ("T2_MOUNT_MULE", "budget_mount", 4500, 1),

    # === 黄洞 / 迷雾 .4 觉醒单挑武器 ===
    ("T4_2H_WARBOW@4", "awakened", 1150000, 1),
    ("T4_2H_DUALSWORD@4", "awakened", 1250000, 1),
    ("T4_2H_BOW_CRYSTAL@4", "awakened", 1850000, 1),
    ("T5_2H_DOUBLEBLADEDSTAFF_CRYSTAL@4", "awakened", 2450000, 1),
    ("T6_MAIN_CURSEDSTAFF_AVALON@4", "awakened", 3800000, 1),

    # === 阿瓦隆 7v7 高频团战装与切装 ===
    ("T7_2H_POLEHAMMER@2", "ava_gear", 620000, 1),
    ("T6_MAIN_HOLYSTAFF_MORGANA@2", "ava_gear", 560000, 1),
    ("T6_2H_SHAPESHIFTER_SET1@2", "ava_gear", 780000, 1),
    ("T5_ARMOR_CLOTH_AVALON@3", "ava_gear", 890000, 1),
    ("T6_ARMOR_CLOTH_FEY@3", "ava_gear", 1450000, 1),
    ("T6_HEAD_CLOTH_FEY@3", "ava_gear", 920000, 1),
    ("T4_ARMOR_LEATHER_ROYAL@2", "ava_gear", 185000, 1),
    ("T6_ARMOR_PLATE_KEEPER@3", "ava_gear", 1350000, 1),

    # === 阿瓦隆 / 抓鸡 / 黄洞特色药水与食物 ===
    ("T3_POTION_MOB_RESET@2", "ava_consumable", 8500, 10),
    ("T5_POTION_MOB_RESET", "ava_consumable", 6500, 10),
    ("T8_POTION_LAVA", "mid", 22000, 8),
    ("T6_POTION_GATHER", "gather_consumable", 14000, 8),
    ("T7_MEAL_ROAST_FISH@2", "mid", 38000, 8),
    ("T8_MEAL_STEW_FISH@2", "gucci", 68000, 8),
    ("T7_FISH_FRESHWATER_ALL_COMMON", "budget", 9500, 10),

    # === 满载采集佬 / 迷雾采打双修 (工装 + 工具 + 劳工日志 + 高附魔原矿/木/皮/纤/石) ===
    ("T8_ARMOR_GATHERER_ORE", "gather_gear", 520000, 1),
    ("T8_ARMOR_GATHERER_HIDE", "gather_gear", 540000, 1),
    ("T8_HEAD_GATHERER_HIDE", "gather_gear", 280000, 1),
    ("T8_SHOES_GATHERER_HIDE", "gather_gear", 270000, 1),
    ("T5_2H_TOOL_PICK_AVALON", "gather_tool", 145000, 1),
    ("T6_2H_TOOL_HAMMER", "gather_tool", 42000, 1),
    ("T8_2H_TOOL_AXE", "gather_tool", 360000, 1),
    ("T8_2H_TOOL_KNIFE", "gather_tool", 380000, 1),
    ("T5_JOURNAL_ORE_EMPTY", "gather_journal", 4500, 10),
    ("T6_JOURNAL_ORE_FULL", "gather_journal", 52000, 10),
    ("T6_JOURNAL_HIDE_EMPTY", "gather_journal", 8500, 10),
    ("T6_JOURNAL_HIDE_FULL", "gather_journal", 64000, 10),
    ("T6_JOURNAL_WOOD_EMPTY", "gather_journal", 8500, 10),
    ("T6_JOURNAL_WOOD_FULL", "gather_journal", 54000, 10),
    ("T4_ORE_LEVEL3@3", "gather_raw", 4800, 45),
    ("T6_ORE_LEVEL2@2", "gather_raw", 22000, 35),
    ("T5_WOOD_LEVEL2@2", "gather_raw", 9200, 40),
    ("T7_WOOD_LEVEL1@1", "gather_raw", 18000, 35),
    ("T5_HIDE_LEVEL2@2", "gather_raw", 11000, 40),
    ("T5_FIBER_LEVEL2@2", "gather_raw", 9800, 40),
    ("T6_ROCK_LEVEL2@2", "gather_raw", 16000, 35),
    ("T6_LEATHER_LEVEL3@3", "loot_rich", 145000, 30),

    # === 开箱 / 王座 / 恶魔箱专属财宝、神器与绑定书 ===
    ("T3_SKILLBOOK_NONTRADABLE", "pve_tome", 0, 12),
    ("TREASURE_DECORATIVE_RARITY2", "chest_treasure", 18000, 8),
    ("TREASURE_RITUAL_RARITY2", "chest_treasure", 22000, 8),
    ("TREASURE_TRIBAL_RARITY3", "chest_treasure", 78000, 6),
    ("TREASURE_KNOWLEDGE_RARITY3", "chest_treasure", 82000, 6),
    ("T6_ARTEFACT_2H_SHAPESHIFTER_HELL", "chest_artefact", 190000, 8),
    ("T7_ARTEFACT_MAIN_NATURESTAFF_KEEPER", "chest_artefact", 140000, 6),
    ("T6_ARTEFACT_ARMOR_CLOTH_FEY", "chest_artefact", 240000, 6),
]


QUALITY_SLOTS = {
    "MainHand", "OffHand", "Head", "Armor", "Shoes", "Bag", "Cape", "Mount", "Tool"
}


def download_one(item_id: str, quality: int, dst: Path, force_overwrite: bool = False) -> bool:
    if not force_overwrite and dst.exists() and dst.stat().st_size > 800:
        return True
    url = f"{RENDER_BASE}/{item_id}.png?size=110&quality={quality}"
    for _ in range(3):
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                data = r.read()
            if len(data) >= 500:
                dst.write_bytes(data)
                return True
        except Exception:
            pass
    return False


def fetch_eu_market_values(item_ids: list[str]) -> tuple[dict[str, dict[int, int]], int]:
    """从 AODP 欧服一次性拉取 28 天成交量加权均价 + 实时挂单中位数，返回 ({item_id: {quality: price}}, 命中件数)"""
    tradable = [iid for iid in item_ids if "NONTRADABLE" not in iid]
    by_iq: dict[tuple[str, int], list[tuple[int, float]]] = {}
    spot_iq: dict[tuple[str, int], list[int]] = {}
    headers = {"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"}
    locs = "Brecilien,Bridgewatch,Caerleon,FortSterling,Lymhurst,Martlock,Thetford,BlackMarket"

    def get_json_gz(url: str):
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=25) as r:
                    raw = r.read()
                    if r.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
                        raw = gzip.decompress(raw)
                    return json.loads(raw.decode("utf-8"))
            except urllib.error.HTTPError as he:
                if he.code == 429 and attempt < 2:
                    time.sleep(6 * (attempt + 1))
                    continue
                raise
        return []

    batch_size = 125
    for i in range(0, len(tradable), batch_size):
        batch = tradable[i : i + batch_size]
        joined = urllib.parse.quote(",".join(batch), safe=",")

        # 1. 主数据源: 28 天成交历史 (最接近游戏内 EMV)
        h_url = f"{AODP_BASE}/history/{joined}.json?time-scale=24"
        try:
            h_data = get_json_gz(h_url)
            for entry in h_data:
                iid = entry.get("item_id")
                q = int(entry.get("quality") or 1)
                for pt in entry.get("data") or []:
                    ap = float(pt.get("avg_price") or 0)
                    cnt = int(pt.get("item_count") or 0)
                    if ap > 0 and cnt > 0 and ap < 900_000_000:
                        by_iq.setdefault((iid, q), []).append((cnt, ap))
        except Exception as exc:
            print(f"  [WARN] AODP history batch {i} err: {exc}")

        time.sleep(3.0)

        # 2. 补充数据源: 各城当前卖单
        p_url = f"{AODP_BASE}/prices/{joined}.json?locations={locs}"
        try:
            p_data = get_json_gz(p_url)
            for row in p_data:
                iid = row.get("item_id")
                q = int(row.get("quality") or 1)
                sp = int(row.get("sell_price_min") or 0)
                if 0 < sp < 900_000_000:
                    spot_iq.setdefault((iid, q), []).append(sp)
        except Exception as exc:
            print(f"  [WARN] AODP prices batch {i} err: {exc}")

        if i + batch_size < len(tradable):
            time.sleep(3.0)

    # 聚合每个 (item_id, quality) 的干净均价
    out: dict[str, dict[int, int]] = {}
    for iid in item_ids:
        if "NONTRADABLE" in iid:
            out[iid] = {1: 0}
            continue
        q_map: dict[int, int] = {}
        for q in (1, 2, 3, 4, 5):
            pts = by_iq.get((iid, q))
            if pts:
                prices_only = [p for _, p in pts]
                med = statistics.median(prices_only)
                clean = [(c, p) for c, p in pts if med * 0.12 <= p <= med * 8.0]
                if not clean:
                    clean = pts
                tot_c = sum(c for c, _ in clean)
                tot_v = sum(c * p for c, p in clean)
                if tot_c > 0:
                    q_map[q] = max(1, round(tot_v / tot_c))
                    continue
            s_list = spot_iq.get((iid, q))
            if s_list:
                q_map[q] = max(1, round(statistics.median(s_list)))
        if q_map:
            out[iid] = q_map

    hit_cnt = sum(1 for iid in tradable if iid in out)
    print(f"[Market] AODP Europe matched {hit_cnt}/{len(tradable)} tradable items ({100*hit_cnt/max(1,len(tradable)):.1f}%)")
    for sample_id in ("T4_RUNE", "T6_SOUL", "T7_POTION_REVIVE", "T7_MEAL_PIE", "T8_MOUNT_OX", "T8_2H_DOUBLEBLADEDSTAFF@2", "T4_SILVERBAG_NONTRADABLE"):
        print(f"  sample {sample_id:28s} -> {out.get(sample_id)}")
    return out, hit_cnt


def build_loot_pool(catalog_list: list[dict], by_exact_id: dict[str, dict]) -> None:
    cat_by_id = {c["id"]: c for c in catalog_list}
    dedup: dict[str, tuple[str, str, int, int]] = {}
    for spec in POOL_SPECS:
        dedup[spec[0]] = spec

    specs = list(dedup.values())
    tasks: list[tuple[str, int, Path, bool]] = []
    meta_by_id: dict[str, dict] = {}

    for iid, role, est_val, max_stack in specs:
        base_id = iid.split("@")[0]
        cat_info = cat_by_id.get(base_id, {})
        slot = cat_info.get("slot", "Loot")
        has_quality = slot in QUALITY_SLOTS
        safe_base = iid.replace("@", "_e")

        if has_quality:
            legacy = ASSETS_ITEMS / f"{safe_base}.png"
            q2_dst = ASSETS_ITEMS / f"{safe_base}_q2.png"
            if legacy.exists():
                if not q2_dst.exists() and legacy.stat().st_size > 800:
                    legacy.replace(q2_dst)
                else:
                    legacy.unlink(missing_ok=True)
            for q in (1, 2, 3, 4, 5):
                tasks.append((iid, q, ASSETS_ITEMS / f"{safe_base}_q{q}.png", False))
        else:
            # 无品质物品（药水/食物/符石/材料/宝藏）必须以 quality=1 强制覆盖旧的 q2 缓存
            tasks.append((iid, 1, ASSETS_ITEMS / f"{safe_base}.png", True))

        meta_by_id[iid] = {
            "role": role,
            "est_val": est_val,
            "max_stack": max_stack,
            "base_id": base_id,
            "slot": slot,
            "has_quality": has_quality,
            "safe_base": safe_base,
            "cat_info": cat_info,
        }

    print(f"[Pool] Downloading/verifying {len(tasks)} icon files from render.albiononline.com ...")
    ok_map: dict[tuple[str, int], bool] = {}
    with ThreadPoolExecutor(max_workers=12) as ex:
        fut_map = {ex.submit(download_one, iid, q, dst, fw): (iid, q) for iid, q, dst, fw in tasks}
        for fut in as_completed(fut_map):
            ok_map[fut_map[fut]] = fut.result()

    failed_cnt = sum(1 for v in ok_map.values() if not v)
    print(f"[Pool] Icon tasks finished: {len(ok_map) - failed_cnt}/{len(ok_map)} succeeded (failed={failed_cnt})")

    eu_prices, _ = fetch_eu_market_values([sp[0] for sp in specs])

    pool = []
    ok_items = 0
    for iid, role, est_val, max_stack in specs:
        m_info = meta_by_id[iid]
        base_id = m_info["base_id"]
        ench = int(iid.split("@")[1]) if "@" in iid else 0
        raw = by_exact_id.get(iid) or by_exact_id.get(base_id) or {}
        cat_info = m_info["cat_info"]
        ln = raw.get("LocalizedNames") or {}
        name_zh = (ln.get("ZH-CN") or cat_info.get("nameZh") or iid).strip()
        name_zh_display = re.sub(r"\s*\.\d+$", "", name_zh).strip()

        m = re.match(r"^T(\d+)_", base_id)
        tier = int(m.group(1)) if m else cat_info.get("tier", 4)
        safe_base = m_info["safe_base"]
        raw_qmap = eu_prices.get(iid, {})

        if m_info["has_quality"]:
            q_icons = {}
            for q in (1, 2, 3, 4, 5):
                if ok_map.get((iid, q)):
                    q_icons[str(q)] = f"assets/items/{safe_base}_q{q}.png"
                else:
                    q_icons[str(q)] = f"{RENDER_BASE}/{iid}.png?size=110&quality={q}"
            if not any(ok_map.get((iid, q)) for q in (1, 2, 3, 4, 5)):
                print(f"  [WARN] All quality icons failed for {iid}")
                continue

            # 回填 q1..q5 真实价格
            q_vals: dict[str, int] = {}
            if raw_qmap:
                avail_qs = sorted(raw_qmap.keys())
                for q in (1, 2, 3, 4):
                    if q in raw_qmap:
                        q_vals[str(q)] = raw_qmap[q]
                    else:
                        nearest = min(avail_qs, key=lambda x: abs(x - q))
                        q_vals[str(q)] = raw_qmap[nearest]
                if 5 in raw_qmap:
                    q_vals["5"] = raw_qmap[5]
                else:
                    q_vals["5"] = round(q_vals["4"] * 2.2)
            else:
                q_vals = {
                    "1": est_val,
                    "2": round(est_val * 1.03),
                    "3": round(est_val * 1.08),
                    "4": round(est_val * 1.18),
                    "5": round(est_val * 1.85),
                }

            ok_items += 1
            pool.append({
                "id": iid,
                "baseId": base_id,
                "tier": tier if tier else 4,
                "enchant": ench,
                "nameZh": name_zh_display,
                "nameEn": cat_info.get("nameEn", iid),
                "category": cat_info.get("category", "道具"),
                "slot": m_info["slot"],
                "handedness": cat_info.get("handedness", ""),
                "stackable": bool(cat_info.get("stackable", max_stack > 1)),
                "maxStack": max_stack,
                "estValue": q_vals["1"],
                "qualityValues": q_vals,
                "role": role,
                "hasQuality": True,
                "qualityIcons": q_icons,
                "localIcon": q_icons["1"],
                "cdnIcon": f"{RENDER_BASE}/{iid}.png?size=110&quality=1",
            })
        else:
            if not ok_map.get((iid, 1)):
                print(f"  [WARN] Failed icon: {iid}")
                continue
            if "NONTRADABLE" in iid:
                real_val = 0
            elif raw_qmap:
                real_val = raw_qmap.get(1) or next(iter(raw_qmap.values()))
            else:
                real_val = est_val
            ok_items += 1
            pool.append({
                "id": iid,
                "baseId": base_id,
                "tier": tier if tier else 4,
                "enchant": ench,
                "nameZh": name_zh_display,
                "nameEn": cat_info.get("nameEn", iid),
                "category": cat_info.get("category", "道具"),
                "slot": m_info["slot"],
                "handedness": cat_info.get("handedness", ""),
                "stackable": bool(cat_info.get("stackable", max_stack > 1)),
                "maxStack": max_stack,
                "estValue": real_val,
                "role": role,
                "hasQuality": False,
                "localIcon": f"assets/items/{safe_base}.png",
                "cdnIcon": f"{RENDER_BASE}/{iid}.png?size=110&quality=1",
            })

    out_path = DATA_DIR / "loot-pool.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(pool, f, ensure_ascii=False, indent=2)
    print(f"[Pool] Saved {ok_items}/{len(specs)} items -> {out_path}")


def refresh_prices_only() -> None:
    """仅刷新现有 data/loot-pool.json 的欧服 AODP 估值（零第三方依赖，适用于 GitHub Actions 定时任务）"""
    pool_path = DATA_DIR / "loot-pool.json"
    if not pool_path.exists():
        raise FileNotFoundError(f"Missing loot pool: {pool_path}")
    pool = json.loads(pool_path.read_text(encoding="utf-8"))
    eu_prices, _ = fetch_eu_market_values([it["id"] for it in pool])

    updated = 0
    for it in pool:
        iid = it["id"]
        raw_qmap = eu_prices.get(iid)
        if not raw_qmap:
            continue
        if it.get("hasQuality"):
            avail_qs = sorted(raw_qmap.keys())
            q_vals: dict[str, int] = {}
            for q in (1, 2, 3, 4):
                if q in raw_qmap:
                    q_vals[str(q)] = raw_qmap[q]
                else:
                    nearest = min(avail_qs, key=lambda x: abs(x - q))
                    q_vals[str(q)] = raw_qmap[nearest]
            q_vals["5"] = raw_qmap[5] if 5 in raw_qmap else round(q_vals["4"] * 2.2)
            it["qualityValues"] = q_vals
            it["estValue"] = q_vals["1"]
            updated += 1
        else:
            if "NONTRADABLE" in iid:
                it["estValue"] = 0
            else:
                it["estValue"] = raw_qmap.get(1) or next(iter(raw_qmap.values()))
            updated += 1

    with open(pool_path, "w", encoding="utf-8") as f:
        json.dump(pool, f, ensure_ascii=False, indent=2)
    print(f"[Market] Updated {updated}/{len(pool)} items in {pool_path}")


def extend_pool_incremental() -> None:
    """增量扩充 data/loot-pool.json：仅拉取新增 POOL_SPECS 的图标与欧服实价，保留现有项。"""
    cat_path = DATA_DIR / "albion-items-catalog.json"
    pool_path = DATA_DIR / "loot-pool.json"
    if not cat_path.exists() or not pool_path.exists():
        raise FileNotFoundError("Missing catalog or loot-pool json")

    catalog_list = json.loads(cat_path.read_text(encoding="utf-8"))
    cat_by_id = {c["id"]: c for c in catalog_list}
    existing_pool = json.loads(pool_path.read_text(encoding="utf-8"))
    existing_by_id = {it["id"]: it for it in existing_pool}

    dedup: dict[str, tuple[str, str, int, int]] = {}
    for spec in POOL_SPECS:
        dedup[spec[0]] = spec

    new_specs: list[tuple[str, str, int, int]] = []
    for iid, role, est_val, max_stack in dedup.values():
        if iid in existing_by_id:
            existing_by_id[iid]["role"] = role
            existing_by_id[iid]["maxStack"] = max_stack
        else:
            new_specs.append((iid, role, est_val, max_stack))

    if not new_specs:
        with open(pool_path, "w", encoding="utf-8") as f:
            json.dump(existing_pool, f, ensure_ascii=False, indent=2)
        print(f"[Extend] No new items to download; updated roles across {len(existing_pool)} items.")
        return

    tasks: list[tuple[str, int, Path, bool]] = []
    meta_by_id: dict[str, dict] = {}
    for iid, role, est_val, max_stack in new_specs:
        base_id = iid.split("@")[0]
        cat_info = cat_by_id.get(base_id, {})
        slot = cat_info.get("slot", "Loot")
        has_quality = slot in QUALITY_SLOTS
        safe_base = iid.replace("@", "_e")
        if has_quality:
            for q in (1, 2, 3, 4, 5):
                tasks.append((iid, q, ASSETS_ITEMS / f"{safe_base}_q{q}.png", False))
        else:
            tasks.append((iid, 1, ASSETS_ITEMS / f"{safe_base}.png", True))
        meta_by_id[iid] = {
            "role": role,
            "est_val": est_val,
            "max_stack": max_stack,
            "base_id": base_id,
            "slot": slot,
            "has_quality": has_quality,
            "safe_base": safe_base,
            "cat_info": cat_info,
        }

    print(f"[Extend] Downloading {len(tasks)} icons for {len(new_specs)} new items ...")
    ok_map: dict[tuple[str, int], bool] = {}
    with ThreadPoolExecutor(max_workers=12) as ex:
        fut_map = {ex.submit(download_one, iid, q, dst, fw): (iid, q) for iid, q, dst, fw in tasks}
        for fut in as_completed(fut_map):
            ok_map[fut_map[fut]] = fut.result()

    failed_cnt = sum(1 for v in ok_map.values() if not v)
    print(f"[Extend] Icons: {len(ok_map) - failed_cnt}/{len(ok_map)} succeeded (failed={failed_cnt})")

    eu_prices, _ = fetch_eu_market_values([sp[0] for sp in new_specs])

    added = 0
    for iid, role, est_val, max_stack in new_specs:
        m_info = meta_by_id[iid]
        base_id = m_info["base_id"]
        ench = int(iid.split("@")[1]) if "@" in iid else 0
        cat_info = m_info["cat_info"]
        raw_zh = (cat_info.get("nameZh") or iid).strip()
        name_zh_display = re.sub(r"\s*\.\d+$", "", raw_zh).strip()
        m = re.match(r"^T(\d+)_", base_id)
        tier = int(m.group(1)) if m else cat_info.get("tier", 4)
        safe_base = m_info["safe_base"]
        raw_qmap = eu_prices.get(iid, {})

        if m_info["has_quality"]:
            q_icons = {}
            for q in (1, 2, 3, 4, 5):
                if ok_map.get((iid, q)):
                    q_icons[str(q)] = f"assets/items/{safe_base}_q{q}.png"
                else:
                    q_icons[str(q)] = f"{RENDER_BASE}/{iid}.png?size=110&quality={q}"
            if not any(ok_map.get((iid, q)) for q in (1, 2, 3, 4, 5)):
                print(f"  [WARN] All quality icons failed for {iid}")
                continue
            q_vals: dict[str, int] = {}
            if raw_qmap:
                avail_qs = sorted(raw_qmap.keys())
                for q in (1, 2, 3, 4):
                    if q in raw_qmap:
                        q_vals[str(q)] = raw_qmap[q]
                    else:
                        nearest = min(avail_qs, key=lambda x: abs(x - q))
                        q_vals[str(q)] = raw_qmap[nearest]
                q_vals["5"] = raw_qmap[5] if 5 in raw_qmap else round(q_vals["4"] * 2.2)
            else:
                q_vals = {
                    "1": est_val,
                    "2": round(est_val * 1.03),
                    "3": round(est_val * 1.08),
                    "4": round(est_val * 1.18),
                    "5": round(est_val * 1.85),
                }
            existing_pool.append({
                "id": iid,
                "baseId": base_id,
                "tier": tier if tier else 4,
                "enchant": ench,
                "nameZh": name_zh_display,
                "nameEn": cat_info.get("nameEn", iid),
                "category": cat_info.get("category", "道具"),
                "slot": m_info["slot"],
                "handedness": cat_info.get("handedness", ""),
                "stackable": bool(cat_info.get("stackable", max_stack > 1)),
                "maxStack": max_stack,
                "estValue": q_vals["1"],
                "qualityValues": q_vals,
                "role": role,
                "hasQuality": True,
                "qualityIcons": q_icons,
                "localIcon": q_icons.get("1") or next(iter(q_icons.values())),
                "cdnIcon": f"{RENDER_BASE}/{iid}.png?size=110&quality=1",
            })
            added += 1
        else:
            if not ok_map.get((iid, 1)):
                print(f"  [WARN] Failed icon: {iid}")
                continue
            if "NONTRADABLE" in iid:
                real_val = 0
            elif raw_qmap:
                real_val = raw_qmap.get(1) or next(iter(raw_qmap.values()))
            else:
                real_val = est_val
            existing_pool.append({
                "id": iid,
                "baseId": base_id,
                "tier": tier if tier else 4,
                "enchant": ench,
                "nameZh": name_zh_display,
                "nameEn": cat_info.get("nameEn", iid),
                "category": cat_info.get("category", "道具"),
                "slot": m_info["slot"],
                "handedness": cat_info.get("handedness", ""),
                "stackable": bool(cat_info.get("stackable", max_stack > 1)),
                "maxStack": max_stack,
                "estValue": real_val,
                "role": role,
                "hasQuality": False,
                "localIcon": f"assets/items/{safe_base}.png",
                "cdnIcon": f"{RENDER_BASE}/{iid}.png?size=110&quality=1",
            })
            added += 1

    with open(pool_path, "w", encoding="utf-8") as f:
        json.dump(existing_pool, f, ensure_ascii=False, indent=2)
    print(f"[Extend] Added {added}/{len(new_specs)} items. Total loot-pool size: {len(existing_pool)}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build assets, catalog, and EU market prices for Albion Loot Trainer.")
    parser.add_argument(
        "--raw-assets-dir",
        type=Path,
        default=None,
        help="Optional directory with raw WAV/screenshot/trash sprite sources (requires numpy & Pillow).",
    )
    parser.add_argument(
        "--prices-only",
        action="store_true",
        help="Only refresh EU market values in data/loot-pool.json (stdlib only, no icon/catalog rebuild).",
    )
    parser.add_argument(
        "--extend-pool",
        action="store_true",
        help="Incrementally add new POOL_SPECS items, icons, and EU market prices into data/loot-pool.json.",
    )
    parser.add_argument(
        "--refresh-items",
        action="store_true",
        help="Force re-download of ao-bin-dumps formatted/items.json into .cache/.",
    )
    args = parser.parse_args()

    ensure_dirs()
    if args.prices_only:
        refresh_prices_only()
        print("[Done] Market prices refreshed.")
        return
    if args.extend_pool:
        extend_pool_incremental()
        print("[Done] Pool extended.")
        return

    if args.raw_assets_dir is not None:
        copy_audio(args.raw_assets_dir)
        crop_trash_icons(args.raw_assets_dir)
        extract_empty_slots(args.raw_assets_dir)
    else:
        print("[Assets] Skipping raw audio/UI/trash extraction (already bundled in assets/).")

    raw_items = load_raw_items(refresh=args.refresh_items)
    catalog_list, by_exact_id = build_catalog(raw_items)
    build_loot_pool(catalog_list, by_exact_id)
    print("[Done] All assets & data built successfully.")


if __name__ == "__main__":
    main()
