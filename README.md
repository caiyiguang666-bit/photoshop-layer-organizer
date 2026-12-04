# 整理图层

用于 Adobe Photoshop 的图层整理工具。按选框筛选图层，建组后快速定位，并对选中图层批量命名。

## v0.12.0 · Photoshop 2021 起的增效工具

[下载 Windows 安装包](packages/Photoshop-Layer-Organizer-v0.12.0-UXP-Windows.zip)。解压完整 ZIP，双击 Install-Windows.cmd。看到 INSTALLED 0.12.0 后，保存作品并重启 Photoshop，在「增效工具 → 整理图层」打开面板。Photoshop 2021（22.x）加载 API 1，2022 起加载 API 2。

- **框选与预览**　在画布建立矩形选区，点「读取画布框选」。按每层有效边界计算，覆盖至少 85% 的层全部默认勾选，不设数量上限。点名称预览位置，点复选框筛选，「在 PS 中选中」提交勾选清单。
- **剪切关系**　有边界的剪切层按与底层的交集判断。缺少独立范围且底层命中时显示「待核对」，可手动勾选。完整连续的剪切链可一起建组。
- **保护与审核**　文件夹旁的小锁保护整棵子树。空白像素层默认保留，逐项勾选后才能删除。仅提示同一父级两个命中层之间的连续空白层。
- **命名与停靠**　在「批量命名」输入前缀（如 yyyy-t），方向键切换，Enter 选用。调整起始代号后，点击「应用命名」写入整批名称。将面板标题拖到右侧栏，蓝色高亮出现后松手即可停靠。早期版本可用比例画布和边界预览。

[图层整理](docs/panel-v0.12.0.png) · [前缀联想](docs/naming-v0.12.0.png) · [命名预览](docs/names-preview-v0.12.0.png)。

Photoshop 2018–2020 可使用之前的 [v0.10.1 Windows 兼容包](packages/Photoshop-Layer-Organizer-v0.10.1-Windows.zip)，从「窗口 → 扩展功能」进入。

## 开发与发版

源码在 `LayerOrganizerUXP/`、`LayerOrganizerCEP/` 和 `LayerOrganizerJSX/`，历史版本见 [CHANGELOG.md](CHANGELOG.md)。

发布新版前更新版本号和更新日志，在 Photoshop 中验证后，用 Python 3.9 或更新版本运行下列命令。ZIP 会写到 `dist/`。

```sh
python tools/build_release.py
```

用 `python tools/build_cep_release.py --signer <ZXPSignCmd.exe>` 生成 Windows CEP 安装包。打包工具需要 `cryptography` 和 `lxml`。脚本版可用 `python tools/build_compat_release.py` 单独打包。

将对应源码提交打上 `v主版本.次版本.修订版本` 标签。把 ZIP 附到同一标签的 GitHub Release，便于下载和回退。
