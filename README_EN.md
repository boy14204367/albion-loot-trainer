<div align="center">

# Albion Loot Trainer

<p><a href="README.md">简体中文</a> &nbsp;|&nbsp; <b>English</b></p>

### **Train Looting Like 🎯Aim Lab**

**Albion Online `Shift + Left-Click` loot drill — realistic trash rate, native sound effects, and EU market prices auto-updated every Monday**

<br />

[![Play Online - GitHub Pages](https://img.shields.io/badge/%E2%96%B6_Play_Online-GitHub_Pages-E6B04A?style=for-the-badge&labelColor=2A1A08)](https://boy14204367.github.io/albion-loot-trainer/)
&nbsp;&nbsp;
[![Play Online - Netlify Mirror](https://img.shields.io/badge/%E2%9A%A1_Play_Online-Netlify_Mirror-00C7B7?style=for-the-badge&labelColor=0D2B29)](https://albion-loot-trainer.netlify.app/)
&nbsp;&nbsp;
[![Download Offline Bundle - Windows Zip](https://img.shields.io/badge/%E2%AC%87_Offline_Bundle-Windows_Zip-4A5568?style=for-the-badge&labelColor=1A202C)](https://github.com/boy14204367/albion-loot-trainer/releases/latest)

<p>
  <b>🌐 Play directly in your browser (no download):</b>
  <a href="https://boy14204367.github.io/albion-loot-trainer/"><b>GitHub Pages ↗</b></a>
  &nbsp;|&nbsp;
  <a href="https://albion-loot-trainer.netlify.app/"><b>Netlify Mirror (China-friendly) ↗</b></a>
  &nbsp;|&nbsp;
  <a href="https://boy14204367.github.io/albion-loot-trainer/catalog.html"><b>Full Item Catalog ↗</b></a>
</p>

<a href="https://boy14204367.github.io/albion-loot-trainer/">
  <img src="docs/preview.png" alt="Albion Loot Trainer live preview - click to play online" width="100%" />
</a>

<p><sub>▲ Click any button, link, or screenshot above to launch in your browser (desktop Chrome / Edge / Firefox recommended; click the top-right <b>EN</b> button to switch the UI to English)</sub></p>

</div>

---

## Shortcuts
| Key | Action |
|---|---|
| `Shift + Left-Click` | Quick-loot item into backpack |
| `Space` | Next loot bag |
| `R` | Reset session stats & backpack |
| `P` | Pause / Resume (freezes timer) |
| `C` | Clear backpack |
| `F` | Toggle fullscreen |
| `Esc` | Close destroy modal / Resume / Close settings |

## Run Locally (Offline Bundle)
> Do not open `index.html` directly via `file://` (browsers block local JSON fetches).

- **Windows**: Extract the `.zip` from Releases and double-click `start.bat` to launch in your browser (**no Python required** — uses Python if available, otherwise falls back to built-in Windows PowerShell).
- **macOS / Linux**: Run in the extracted folder:
  ```bash
  python3 -m http.server 8765
  ```
  Then open `http://localhost:8765/index.html`.

## Refresh EU Market Prices / Update Item Data
Offline icons and EU market price snapshots are bundled and auto-refreshed every Monday. To refresh prices manually (Python standard library only, zero third-party dependencies):
```bash
python scripts/build_assets.py --prices-only
```

## Disclaimer
This is an unofficial, fan-made, purely browser-based practice tool. It **never reads, injects, or interacts with any game client process or memory**. All item icons, names, UI textures, and audio assets belong to **Sandbox Interactive GmbH** and are used strictly for non-commercial community practice.
