# 整理图层

用于 Adobe Photoshop 的图层整理工具。检查建议分组，建组后快速定位，并对选中图层批量命名。

## Windows 右侧停靠面板 v0.10.1

[下载跨版本安装包](packages/Photoshop-Layer-Organizer-v0.10.1-Windows.zip)。完整解压后双击 Install-Windows.cmd。看到最后的 INSTALLED 0.10.1 后，保存工作并重启 Photoshop。安装器将插件写入 C 盘当前用户的 Adobe 目录，可以供多个 Photoshop 版本使用。

| Photoshop | 第一次打开 |
| --- | --- |
| CC 2018–2020（19.x–21.x） | 窗口 → 扩展功能 → 整理图层 |
| 2021（22.x） | 增效工具 → 整理图层，加载 UXP API 1 面板 |
| 2022 起（23.x 起，包括 2023 的 24.0 和 24.5） | 增效工具 → 整理图层，加载 UXP API 2 面板 |

**固定到右侧图标栏**　按住「整理图层」面板标签，拖到右侧竖栏，看到蓝色高亮时松开。点击停靠栏顶部双箭头收起，以后单击整理图层图标即可展开。可以通过「窗口 → 工作区 → 新建工作区」保存位置，每个 Photoshop 版本首次使用时各停靠一次。

「按框选整理」后点「选中框内图层」，会选中边界与当前选框有面积重叠的每个内容层。支持部分框住、隐藏层、剪贴层和跨组选择。插件不设命中层数上限。完全锁定的文件夹及其子层会跳过。建议建组仍单独检查堆叠与覆盖关系。

「多选图层」默认勾选全部可选图层。点文件夹名称旁的小锁可将文件夹和子层排除，再次点击可解锁。扫描到空白像素层时，可以保留，也可以先勾选再删除。执行删除前会重新检查文档、图层内容和锁定状态。早期 UXP 版本使用图层位置框预览，提供 Imaging 接口的版本还能显示合成缩略图。

Adobe 官方资料：[增效工具从 22.0 引入](https://helpx.adobe.com/cn/photoshop/kb/plugins.html) · [UXP 两种 API](https://developer.adobe.com/photoshop/uxp/2022/guides/uxp-guide/uxp-misc/manifest-v4/photoshop-manifest/) · [面板停靠方法](https://helpx.adobe.com/cn/photoshop/desktop/get-started/learn-the-basics/dock-undock-panels.html)。

## 使用 UXP 面板

- **整理**　扫描整张图、选中图层，或按画布上的矩形选区整理。检查建议组后再应用。
- **定位**　建组后点「定位新组」，在 Photoshop 图层面板中选中该组。
- **命名**　展开分组操作下方的「批量命名」。规范命名支持 `wwmm_icon02` 和 `role_tab_A1` 等编号格式，自由命名可逐层编辑。确认预览后再应用。
- **滚动**　鼠标滚轮和右侧滚动条都可以翻动整个面板。

## 开发与发版

源码在 `LayerOrganizerUXP/`、`LayerOrganizerCEP/` 和 `LayerOrganizerJSX/`，历史版本见 [CHANGELOG.md](CHANGELOG.md)。

发布新版前更新版本号和更新日志，在 Photoshop 中验证后，用 Python 3.9 或更新版本运行下列命令。ZIP 会写到 `dist/`。

```sh
python tools/build_cep_release.py --signer <ZXPSignCmd.exe>
python tools/build_release.py
```

用 `python tools/build_cep_release.py --signer <ZXPSignCmd.exe>` 生成 Windows CEP 安装包。打包工具需要 `cryptography` 和 `lxml`。脚本版可用 `python tools/build_compat_release.py` 单独打包。

将对应源码提交打上 `v主版本.次版本.修订版本` 标签。把 ZIP 附到同一标签的 GitHub Release，便于下载和回退。
