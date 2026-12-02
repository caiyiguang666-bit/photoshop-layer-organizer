# 整理图层

用于 Adobe Photoshop 的图层整理工具。检查建议分组，建组后快速定位，并对选中图层批量命名。

## 选择版本

- **Photoshop 2018–2023 兼容测试**　[v0.9.1 Windows 安装包](packages/Photoshop-Layer-Organizer-v0.9.1-CEP-2018-2023-Windows.zip) 支持默认全选、逐层筛选和空白像素层删除确认。2018 的扩展菜单入口仍待本机确认。见 [CEP 安装和使用说明](LayerOrganizerCEP/README-CEP.md)。
- **Photoshop 2023（24.5 起）**：可使用 [v0.7.0 UXP 停靠面板](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/releases/tag/v0.7.0)。按下方的 UXP 安装步骤操作。

## 安装 UXP 面板

需要 Windows 和 Photoshop 24.5 或更新版本。C 盘安装包默认识别 Photoshop 2023 的标准安装路径。如果 Photoshop 位于 C 盘的其他位置，可以把 `Photoshop.exe` 拖到安装器上。

1. 在 GitHub 的 Releases 中下载最新版 Windows C 盘 ZIP。
2. 保存 PSD 并退出 Photoshop。解压 ZIP，双击其中的 `Install-LayerOrganizer-*-C-Drive.cmd`。
3. 看到 `INSTALLED` 后重开 Photoshop，从「增效工具 → 整理图层」打开面板。

安装器将插件写入当前用户的 UXP 目录。升级时会更新同一个插件。路径为 `%APPDATA%\Adobe\UXP\Plugins\External\LayerOrganizerUXP`。

## 使用 UXP 面板

- **整理**　扫描整张图、选中图层，或按画布上的矩形选区整理。检查建议组后再应用。
- **定位**　建组后点「定位新组」，在 Photoshop 图层面板中选中该组。
- **命名**　展开分组操作下方的「批量命名」。规范命名支持 `wwmm_icon02` 和 `role_tab_A1` 等编号格式，自由命名可逐层编辑。确认预览后再应用。
- **滚动**　鼠标滚轮和右侧滚动条都可以翻动整个面板。

## 开发与发版

源码在 `LayerOrganizerUXP/`、`LayerOrganizerCEP/` 和 `LayerOrganizerJSX/`，历史版本见 [CHANGELOG.md](CHANGELOG.md)。

发布新版前更新版本号和更新日志，在 Photoshop 中验证后，用 Python 3.9 或更新版本运行下列命令。ZIP 会写到 `dist/`。

```sh
python tools/build_release.py
```

用 `python tools/build_cep_release.py --signer <ZXPSignCmd.exe>` 生成 Windows CEP 安装包。打包工具需要 `cryptography` 和 `lxml`。脚本版可用 `python tools/build_compat_release.py` 单独打包。

将对应源码提交打上 `v主版本.次版本.修订版本` 标签。把 ZIP 附到同一标签的 GitHub Release，便于下载和回退。
