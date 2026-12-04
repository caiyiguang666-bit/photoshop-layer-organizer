# 整理图层

用于 Adobe Photoshop 的图层整理工具。按选框筛选图层，建组后快速定位，并对选中图层批量命名。

## v0.13.3 · Photoshop 2021 及以上 Windows 版

| 安装包 | 适用版本 |
| --- | --- |
| [通用安装包](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/Photoshop-Layer-Organizer-v0.13.3-UXP-Windows.zip) | Photoshop 2021 和 2022 及以上，可在一台电脑并存 |
| [Photoshop 2021 专用包](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/Photoshop-Layer-Organizer-v0.13.3-PS2021-Windows.zip) | 22.x |
| [Photoshop 2022 及以上专用包](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/Photoshop-Layer-Organizer-v0.13.3-PS2022plus-Windows.zip) | 23.0 起 |

三个包任选一个，完整解压并双击 `Install-Windows.cmd`。看到 `INSTALLED 0.13.3` 后，保存作品并重启 Photoshop，从「增效工具 → 整理图层」打开。将面板标签拖至右侧栏的蓝色高亮处即可停靠。

- **画布框选**　可以在两个画板上分别框住多个资源。读取时按实际选区蒙版计算覆盖率，框与框之间的空隙不计入。达到每层画布内或所属画板内有效边界的 85% 即勾选，不限数量。完全在边界外的层可在 Photoshop 图层面板手动选择。剪切层按与底层相交的范围判断，缺少自身边界时可手动核对。
- **勾选与预览**　勾选、全选和文件夹折叠在侧板内完成。支持读取图层像素时，停止连续点击后自动合成普通资源。复杂图层或旧版 Photoshop 可点「更新预览」生成完整透明合成；标有「上次预览」的图片对应先前的勾选。滚轮缩放，拖动平移，点「适合」复位。
- **命名**　双击层名、按 F2 或点铅笔可改名单层。在「批量命名」中输入 `yyyy-t` 选择模板，调整起始代号并核对新名称，再点「应用命名」。批量操作使用面板勾选的可改名图层。
- **文件夹与空白层**　文件夹旁的小锁保护整组及子层。框内若发现同一父级命中层之间的连续空白像素层，点击提示可审核。确认窗默认勾选候选层，可以逐层取消；点击「删除」才会写入文档。
- **建组**　勾选想合并到同一文件夹的图层，点击「创建分组」填写组名，可同时锁定。跨父级时会移至共同父级，可选择带入剪切关联层。创建后可在 PS 中定位，已锁定的组可先解锁。

Photoshop 2018–2020 可使用之前的 [v0.10.1 Windows 兼容包](packages/Photoshop-Layer-Organizer-v0.10.1-Windows.zip)，从「窗口 → 扩展功能」进入。

## 开发与发版

源码在 `LayerOrganizerUXP/`、`LayerOrganizerCEP/` 和 `LayerOrganizerJSX/`，历史版本见 [CHANGELOG.md](CHANGELOG.md)。

发布新版前更新版本号和更新日志，在 Photoshop 中验证后，用 Python 3.9 或更新版本运行下列命令。ZIP 会写到 `dist/`。

```sh
python tools/build_release.py
```

用 `python tools/build_cep_release.py --signer <ZXPSignCmd.exe>` 生成 Windows CEP 安装包。打包工具需要 `cryptography` 和 `lxml`。脚本版可用 `python tools/build_compat_release.py` 单独打包。

将对应源码提交打上 `v主版本.次版本.修订版本` 标签。把 ZIP 附到同一标签的 GitHub Release，便于下载和回退。
