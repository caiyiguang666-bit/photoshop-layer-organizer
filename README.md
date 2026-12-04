# 整理图层

用于 Adobe Photoshop 的图层整理工具。按选框筛选图层，建组后快速定位，并对选中图层批量命名。

## Windows 适配版下载

在 Photoshop 的「帮助 → 关于 Photoshop」可查看版本号。选择对应的安装包，进入文件页后点右上角的下载按钮。

| 你的 Photoshop 版本 | Windows 安装包 | 重启 Photoshop 后的入口 |
| --- | --- | --- |
| 2018、2019、2020（19.x–21.x） | [v0.10.1 扩展功能专用包](packages/Photoshop-Layer-Organizer-v0.10.1-CEP-2018-2020-Windows.zip) | 窗口 → 扩展功能 → 整理图层 |
| 2021（22.x） | [v0.14.3 增效工具专用包](packages/Photoshop-Layer-Organizer-v0.14.3-PS2021-Windows.zip) | 增效工具 → 整理图层 |
| 2022（23.x）、2023（24.x）及更高版本 | [v0.14.3 增效工具专用包](packages/Photoshop-Layer-Organizer-v0.14.3-PS2022plus-Windows.zip) | 增效工具 → 整理图层 |
| 同一台电脑装有 2021 和更新版本 | [v0.14.3 增效工具通用包](packages/Photoshop-Layer-Organizer-v0.14.3-UXP-Windows.zip) | 增效工具 → 整理图层 |

**2018–2020**　保存作品并退出 Photoshop。完整解压后双击 `Install-LayerOrganizer-CEP.cmd`。看到 `INSTALLED 0.10.1` 后重开 Photoshop。这个专用包只安装 CEP 扩展，提供多选图层、框选扫描、分组和批量命名。

**2021 及以上**　完整解压后双击 `Install-Windows.cmd`。看到 `INSTALLED 0.14.3` 后保存作品并重启 Photoshop。若同一台电脑还装有 2018–2020，可另装上面的 CEP 专用包。两个面板均可拖到工作区右侧停靠。

**多层像素预览**　v0.14.3 可在 Photoshop 提供只读图层像素接口时，按勾选合成预览。缺少该接口时，面板会提示无法预览。旧版 CEP 提供勾选清单，尚无这项像素合览功能。

## v0.14.3 增效工具用法

v0.14.0 的预览存在改变活动文档的风险，请升级后再使用预览。

- **画布框选**　可以在两个画板上分别框住多个资源。读取时按实际选区蒙版计算覆盖率，框与框之间的空隙不计入。达到每层画布内或所属画板内有效边界的 85% 即勾选，不限数量。完全在边界外的层可在 Photoshop 图层面板手动选择。剪切层按与底层相交的范围判断，缺少自身边界时可手动核对。
- **勾选预览**　框选后，所有勾选资源按画布上的位置与图层顺序一起显示。点层名可高亮一行，点「看单层」可单独检查，点「看勾选」返回合览。勾选或取消会更新合览。滚轮缩放，「适合」复位。预览只读图层像素与蒙版，读取失败会提示，复杂样式以画布为准。
- **命名**　双击层名、按 F2 或点铅笔可改名单层。在「批量命名」中输入 `yyyy-t` 选择模板，调整起始代号并核对新名称，再点「应用命名」。批量操作使用面板勾选的可改名图层。
- **文件夹与空白层**　文件夹旁的小锁保护整组及子层。框内若发现同一父级命中层之间的连续空白像素层，点击提示可审核。确认窗默认勾选候选层，可以逐层取消；点击「删除」才会写入文档。
- **建组**　至少勾选两项独立资源。确认窗说明原父级、画布蒙版和剪切依赖。拆出部分资源时保留文件夹的样式、原蒙版与混合设置。共享剪切基底仍在原位，新组用独立基底副本。越界内容保留原始像素，外层蒙版限制显示。提交后核对层级、剪切和需要验证的画布合成，无法保持外观时撤回并报告原因。

[查看 360 px 与 275 px 停靠面板效果](docs/panel-v0.14.0.png)

## 开发与发版

源码在 `LayerOrganizerUXP/`、`LayerOrganizerCEP/` 和 `LayerOrganizerJSX/`，历史版本见 [CHANGELOG.md](CHANGELOG.md)。

发布新版前更新版本号和更新日志，在 Photoshop 中验证后，用 Python 3.9 或更新版本运行下列命令。ZIP 会写到 `dist/`。

```sh
python tools/build_release.py
```

用 `python tools/build_cep_release.py --signer <ZXPSignCmd.exe>` 生成 Windows CEP 安装包。打包工具需要 `cryptography` 和 `lxml`。脚本版可用 `python tools/build_compat_release.py` 单独打包。

将对应源码提交打上 `v主版本.次版本.修订版本` 标签。把 ZIP 附到同一标签的 GitHub Release，便于下载和回退。
