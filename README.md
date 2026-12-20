<div align="center">

# 阿尔比恩抢包模拟器 (Albion Loot Trainer)

### **像练 🎯 Aim Lab 一样练习舔包**

**1:1 复刻《阿尔比恩 OL》`Shift + 左键` 极速拾取、20px 防滑手拖动判定、真实死亡碎率、原生音效与欧服市价**

<br />

[![立即在线游玩 - Netlify 国内直连](https://img.shields.io/badge/%E2%9A%A1_%E7%AB%8B%E5%8D%B3%E5%9C%A8%E7%BA%BF%E6%B8%B8%E7%8E%A9-Netlify_%E5%9B%BD%E5%86%85%E5%85%8D%E7%BF%BB%E5%A2%99%E7%9B%B4%E8%BF%9E-00C7B7?style=for-the-badge&labelColor=0D2B29)](https://albion-loot-trainer.netlify.app/)
&nbsp;&nbsp;
[![立即在线游玩 - GitHub Pages](https://img.shields.io/badge/%E2%96%B6_%E7%AB%8B%E5%8D%B3%E5%9C%A8%E7%BA%BF%E6%B8%B8%E7%8E%A9-GitHub_Pages_%E5%9B%BD%E9%99%85%E7%BA%BF-E6B04A?style=for-the-badge&labelColor=2A1A08)](https://boy14204367.github.io/albion-loot-trainer/)
&nbsp;&nbsp;
[![下载离线版 - Windows 双击即玩](https://img.shields.io/badge/%E2%AC%87_%E4%B8%8B%E8%BD%BD%E7%A6%BB%E7%BA%BF%E5%8C%85-Windows_%E5%85%8D%E8%A3%85%E5%8D%B3%E7%8E%A9-4A5568?style=for-the-badge&labelColor=1A202C)](https://github.com/boy14204367/albion-loot-trainer/releases/latest)

<p>
  <b>🌐 免下载点开浏览器即刻开练：</b>
  <a href="https://albion-loot-trainer.netlify.app/"><b>⚡ 国内免翻墙直连 (Netlify) ↗</b></a>
  &nbsp;｜&nbsp;
  <a href="https://boy14204367.github.io/albion-loot-trainer/"><b>▶ GitHub Pages 国际主线 ↗</b></a>
  &nbsp;｜&nbsp;
  <a href="https://albion-loot-trainer.netlify.app/catalog.html"><b>📖 全物品图鉴库 ↗</b></a>
</p>

<a href="https://albion-loot-trainer.netlify.app/">
  <img src="docs/preview.png" alt="阿尔比恩抢包模拟器实机界面 - 点击立即在线开练" width="100%" />
</a>

<p><sub>▲ 点击上方按钮、网址或游戏实机画面即可直接进入网页版开练（推荐桌面端 Chrome / Edge / Firefox）</sub></p>

</div>

---

## 核心特性
- **精确 20px 圆形拖动判定**：基于 1080p 60fps 实机录屏四方向逐帧校准，按住左键微移超过 `20px`（支持 `4~28px` 校准与 HUD 缩放联动）即触发拖动，未超阈值松手判定为快速拾取；滑手误拖时可显示红色位移矢量与偏移像素/按压耗时。
- **还原游戏内交互与音效**：
  - `Shift + 左键单击` 快速拾取入包，原格留空不补位；
  - 拖入背包指定格落位/互换/合并，拖回拾取框内弹回原位，拖到框外弹出高仿销毁确认窗；
  - 内置游戏原生拾取/落位、触发拖动、确认销毁三套 WAV 音效；
  - 背包严格 4×12 = 48 格上限，满包拒收并弹出提示；
  - 复刻游戏内单次滚轮约 2 格行距（`176px`）的阻尼平滑滚动动画，并修复 Windows 下按住 `Shift + 滚轮` 变横向滚动的问题。
- **真实 PVP 尸体包与 PVE 宝箱双模式**：
  - **抢包 (PVP)**：严格按 `主手 → [单手副手] → 头 → 甲 → 鞋 → 包 → 披风 → 坐骑 → 药水 → 食物 → 背包` 排列；仅装备类按独立 40% 概率碎成对应等阶红叉废品，药水/食物/材料损毁不产废品；支持 `1v1 独狼`、`7v7 / 小规模`、`（抓鸡）平民运货佬`、`（抓鸡）土豪运货佬`（运货最高扩展至 20 行 / 80 格）及三套对应的右侧 `8.3` 银边固定配装；
  - **抢箱子 (PVE)**：无废品全清，支持“全部拿取”；
  - **多元品质边框 & 欧服真实估值**：基于 Albion Online Data Project 欧服成交历史生成分品质估算市价（装备 `q1~q5`、金边 1%，消耗品无品质边框）。
- **全物品图鉴库 (`catalog.html`)**：内置 6,333 种基础物品的中英文名、分类、单双手属性与用途检索，支持 `.0~.4` 附魔与 `q1~q5` 品质预览及 CSV 导出。

## 快捷键
| 按键 | 功能 |
|---|---|
| `Shift + 左键单击` | 快速拾取物品入背包 |
| `Space` | 立即换下一包 |
| `R` | 重置本轮统计与背包 |
| `P` | 暂停 / 继续（冻结计时） |
| `C` | 清空右侧背包 |
| `F` | 切换全屏 |
| `Esc` | 关闭销毁弹窗 / 恢复暂停 / 关闭设置 |

## 本地运行方式（离线包）
> 请勿直接双击 `index.html`（浏览器 `file://` 协议会拦截本地 JSON 加载）。

- **Windows**：解压压缩包后直接双击 `start.bat` 即可自动打开浏览器（**无需安装 Python**；有 Python 时优先用 Python，未安装时自动切换 Windows 内置 PowerShell 本地服务）。
- **macOS / Linux**：在解压目录终端执行：
  ```bash
  python3 -m http.server 8765
  ```
  然后浏览器访问 `http://localhost:8765/index.html`。

## 刷新欧服物价 / 更新物品数据
项目已自带完整的离线图标与物价快照，日常使用无需运行脚本。如需手动刷新欧服最新估值（纯 Python 标准库，无需安装第三方依赖）：
```bash
python scripts/build_assets.py --prices-only
```

## 免责声明
本项目为非官方粉丝向纯前端网页练习工具，**不读取、不注入、不接触任何游戏客户端进程或内存**。游戏物品图标、名称、UI 纹理及音频素材版权均归 **Sandbox Interactive GmbH** 所有，仅用于社区非商业学习与操作练习。
