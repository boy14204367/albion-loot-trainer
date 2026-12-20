<div align="center">

# 阿尔比恩舔包模拟器 (Albion Loot Trainer)

<p><b>简体中文</b> &nbsp;|&nbsp; <a href="README_EN.md">English</a></p>

### **像练 🎯Aim Lab 一样练习舔包**

**《阿尔比恩 OL》`Shift + 左键` 拾取练习、真实碎率、原版音效，每周一自动更新物品价格**

<br />

[![立即在线游玩 - Netlify 国内直连](https://img.shields.io/badge/%E2%9A%A1_%E7%AB%8B%E5%8D%B3%E5%9C%A8%E7%BA%BF%E6%B8%B8%E7%8E%A9-Netlify_%E5%9B%BD%E5%86%85%E5%85%8D%E7%BF%BB%E5%A2%99%E7%9B%B4%E8%BF%9E-00C7B7?style=for-the-badge&labelColor=0D2B29)](https://albion-loot-trainer.netlify.app/)
&nbsp;&nbsp;
[![立即在线游玩 - GitHub Pages](https://img.shields.io/badge/%E2%96%B6_%E7%AB%8B%E5%8D%B3%E5%9C%A8%E7%BA%BF%E6%B8%B8%E7%8E%A9-GitHub_Pages_%E5%9B%BD%E9%99%85%E7%BA%BF-E6B04A?style=for-the-badge&labelColor=2A1A08)](https://boy14204367.github.io/albion-loot-trainer/)
&nbsp;&nbsp;
[![下载离线版 - Windows 双击即玩](https://img.shields.io/badge/%E2%AC%87_%E4%B8%8B%E8%BD%BD%E7%A6%BB%E7%BA%BF%E5%8C%85-Windows_%E5%85%8D%E8%A3%85%E5%8D%B3%E7%8E%A9-4A5568?style=for-the-badge&labelColor=1A202C)](https://github.com/boy14204367/albion-loot-trainer/releases/latest)

<p>
 <b>🌐 免下载点开浏览器即刻开练：</b>
 <a href="https://albion-loot-trainer.netlify.app/"><b>国内免翻墙直连 (Netlify) ↗</b></a>
 &nbsp;｜&nbsp;
 <a href="https://boy14204367.github.io/albion-loot-trainer/"><b>GitHub Pages 国际主线 ↗</b></a>
 &nbsp;｜&nbsp;
 <a href="https://albion-loot-trainer.netlify.app/catalog.html"><b>全物品图鉴库 ↗</b></a>
</p>

<a href="https://albion-loot-trainer.netlify.app/">
 <img src="docs/preview.png" alt="阿尔比恩舔包模拟器实机界面 - 点击立即在线开练" width="100%" />
</a>

<p><sub>▲ 点击上方按钮、网址或游戏实机画面即可直接进入网页版开练（推荐桌面端 Chrome / Edge / Firefox）</sub></p>

</div>

---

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
