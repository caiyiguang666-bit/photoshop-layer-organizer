# 小葵花插件

用于 Adobe Photoshop 的图层整理工具。按选框筛选图层，建组后快速定位，并对选中图层批量命名。

## Windows 一键安装（Photoshop 2021 及以上）

[下载单文件安装器 Install-XiaoKuiHua-Windows.cmd](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/Install-XiaoKuiHua-Windows.cmd)

下载后双击，等待窗口显示结果。安装器从 Windows 注册记录、快捷方式、正在运行的进程和本机磁盘查找 Photoshop.exe。自定义深层目录和同一年版的不同副本按完整路径列出。磁盘文件较多时查找可能需要几分钟。

PS 2021 使用 v0.17.4，PS 2022 和 2023 共用 v0.18.2。检测到两类宿主时分别安装两包。同一账户下通过 Adobe 安装代理注册，缺少代理且没有受管插件索引时写入用户 UXP 目录。已打开的 Photoshop 请保存作品并重新启动，从「增效工具 → 小葵花插件」打开。

已用三块模拟磁盘、四个安装目录（含两个同版副本）复测识别、版本匹配和安装异常。Windows Photoshop 实机菜单载入待验证。

## Windows 自动搜寻 Photoshop 安装路径

[下载多版本自动识别安装器（ZIP）](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/XiaoKuiHua-AutoDetect-Windows.zip)

解压后，在 Photoshop 的「文件 → 脚本 → 浏览」打开 `XiaoKuiHua-AutoDetect-Windows.jsx`。安装器列出检测到的 Photoshop 版本、Photoshop.exe 路径和当前运行版本。自定义目录漏检时可点「补充查找目录…」。核对后点「安装检测到的版本」，完成后保存文档并重启 Photoshop。

PS 2021 安装 v0.17.4 兼容包；PS 2022 和 2023 共用 v0.18.2。多版本共存与非 C 盘安装已做模拟测试，Windows 实机验收待完成。

## v0.18.2 暂存空间优化 · Photoshop 2022 及以上验收版

[下载 v0.18.2 增效工具（CCX）](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/XiaoKuiHua-v0.18.2-PS2022plus.ccx) · [源码与测试](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/tree/design-v0.18.2)

原样预览可直接读取已确认属于所选图层的画布区域。渐变映射本地导入按需创建临时文件，旧版取色使用合成副本。同一文档历史状态下再次核对同一嵌套时复用核对结果。需隔离重叠内容或首次核对嵌套时仍可能复制文档。

安装包已解包进行模拟宿主回归测试。Windows Photoshop 2023 实际暂存盘峰值待测。

## v0.18.1 交互优化验收版 · Photoshop 2022 及以上

[下载小葵花插件 v0.18.1（.ccx）](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/XiaoKuiHua-v0.18.1-PS2022plus.ccx) · [本版源码和回归测试](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/tree/design-v0.18.1)

双击 CCX，在 Creative Cloud 中选择本地安装。打开 Photoshop 的「增效工具 → 小葵花插件」。

双击名称可在原行改名，长按名称约 300 毫秒可拖入同画板的其他文件夹。复杂样式的近似预览旁可点「原样预览」，让 Photoshop 使用临时副本核对。渐变映射页会显示实际参考图缩略图、色带和创建的调整层名称。

安装包已解包复核，并通过模拟宿主的框选、拖拽、改名及渐变映射回归测试。Windows Creative Cloud 安装与 Photoshop 实机视觉验收待完成。

## v0.18.0 渐变映射测试版 · Windows Photoshop 2022 及以上

[下载 v0.18.0 Windows 测试包](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/refs/heads/main/packages/Photoshop-Layer-Organizer-v0.18.0-PS2022plus-Windows.zip)

完整解压后双击 `Install-Windows.cmd`。看到 `INSTALLED 0.18.0` 后，保存文档并重启 Photoshop。打开「增效工具 → 小葵花插件」，第三个页签是「渐变映射」。选择目标 PSD 后，可用「本地导入」选择 PNG 或 JPEG，生成可编辑的渐变映射调整层。

如 Photoshop 系统信息已显示「小葵花插件 (已载入) 0.18.0.0」，本机已载入这个版本。下方保留先前的 v0.17.7 框选验收包。

## v0.17.7 框选漏选修正 · Windows Photoshop 2022 及以上验收版

框选会排除关闭可见性的图层、隐藏组的子层和已确认被完全遮挡的资源。宿主无法读取像素或无法确认遮挡时，保留达到选区覆盖条件的图层，并显示「遮挡未确认」。可通过复选框调整名单。

[下载 v0.17.7 Windows 验收包](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/raw/design-v0.17.7/packages/Photoshop-Layer-Organizer-v0.17.7-PS2022plus-Windows.zip) · [交互稿核对表](https://github.com/caiyiguang666-bit/photoshop-layer-organizer/blob/design-v0.17.5/docs/design-review-v0.17.5.md)

完整解压后运行 `Install-Windows.cmd`，看到 `INSTALLED 0.17.7` 后重启 Photoshop。模拟双画板「等级」区域的回归测试中，像素可读、接口缺失和读取报错三种条件下均勾选了 7/7 个正常资源。像素可读时，预览排除了关闭眼睛、完全被盖住和另一画板的对照层。Windows Photoshop 2023 的原 PSD 实机验收仍待完成。

下面的安装说明和操作入口对应 v0.17.4 及更早版本。

## Windows 适配版下载

在 Photoshop 的「帮助 → 关于 Photoshop」可查看版本号。选择对应的安装包，进入文件页后点右上角的下载按钮。

| 你的 Photoshop 版本 | Windows 安装包 | 重启 Photoshop 后的入口 |
| --- | --- | --- |
| 2018、2019、2020（19.x–21.x） | [v0.10.1 扩展功能专用包](packages/Photoshop-Layer-Organizer-v0.10.1-CEP-2018-2020-Windows.zip) | 窗口 → 扩展功能 → 整理图层 |
| 2021（22.x） | [v0.17.4 增效工具专用包](packages/Photoshop-Layer-Organizer-v0.17.4-PS2021-Windows.zip) | 增效工具 → 小葵花插件 |
| 2022（23.x）、2023（24.x）及更高版本 | [v0.17.4 增效工具专用包](packages/Photoshop-Layer-Organizer-v0.17.4-PS2022plus-Windows.zip) | 增效工具 → 小葵花插件 |
| 同一台电脑装有 2021 和更新版本 | [v0.17.4 增效工具通用包](packages/Photoshop-Layer-Organizer-v0.17.4-UXP-Windows.zip) | 增效工具 → 小葵花插件 |

**2018–2020**　保存作品并退出 Photoshop。完整解压后双击 `Install-LayerOrganizer-CEP.cmd`。看到 `INSTALLED 0.10.1` 后重开 Photoshop。这个专用包只安装 CEP 扩展，提供多选图层、框选扫描、分组和批量命名。

**2021 及以上**　完整解压后双击 `Install-Windows.cmd`。看到 `INSTALLED 0.17.4` 后保存作品并重启 Photoshop。若同一台电脑还装有 2018–2020，可另装上面的 CEP 专用包。两个面板均可拖到工作区右侧停靠。

**多层像素预览**　自动预览只读取当前文档。复杂效果与其他图层重叠时会标记近似。需要精确外观时，点「核对原样式」在临时副本中读取 Photoshop 合成。旧宿主缺少像素读取接口时，面板会说明原因。

## v0.17.4 增效工具用法

清洁检查遍历整份文档，包含画板、隐藏组和折叠组里的候选。复核页展示受保护项和未读出边界的项目。

界面按三栏高保真图采用深灰底、薄荷绿勾选、行内改名和四宫格清洁入口。整理与清洁分别保留同一文档内的选择及滚动位置。

- **跨组勾选**　点左侧复选框设置起点，再按住 Shift 点末尾复选框，按起点的勾选或取消状态处理区间。组头显示已选数和可选数，点击可补齐或取消本次框内的合格子项，包括折叠分支。组头和顶部全选都保留 Shift 起点。待核对剪切层可单项手选，计入已勾选数量，批量补勾或清空时保留原状态。点击文件夹图标可自定义颜色，按文档和组 ID 保存。要改变 Photoshop 色标，另勾「同步到 PS」并选择宿主色。
- **检查当前文档**　从四个方块分别复核空白图层、空文件夹、嵌套和元数据。嵌套须在副本中核对画面与结构，成功后才可确认。PS 2021 的嵌套精简仅供检查。嵌套页并排显示调整前后的路径，核对通过后勾选确认，才可移除外层。
- **元数据副本**　对已保存的 PSD／PSB 逐项核对编辑日志、作者、说明和关键词，另存同格式副本并显示实际字节数。大文件在宿主提供分块读写接口时逐块核对图层和像素数据。受保护、带限定信息或有 IPTC 镜像的字段仅供检查。

- **画布框选**　可以在两个画板上分别框住多个资源。读取时按实际选区蒙版计算覆盖率，框与框之间的空隙不计入。达到每层画布内或所属画板内有效边界的 85% 即勾选，不限数量。完全在边界外的层可在 Photoshop 图层面板手动选择。剪切层按与底层相交的范围判断，缺少自身边界时可手动核对。
- **勾选与定位**　单击图层或文件夹名称显示绿框。点未勾选名称时只保留列表焦点。勾选和 Shift 连选仍在复选框上操作，仅锁定透明像素的图层也可勾选。双击名称可修改未锁定的图层或父组名。预览内滚轮缩放，按住鼠标拖动画面，「适合」恢复居中。
- **移动资源**　在资源名上按住约 300 毫秒，移动至少 7 像素，拖入同画板文件夹。也可单击资源名，再点「移入文件夹」选择完整路径。长按拖动时，未显示的可用文件夹会出现在列表末尾。按 Esc 可取消。插件在提交前核对依赖，移动后回读结果。
- **命名**　双击层名或按 F2 可改名单层。也可单击名称，点「改名」，然后回车或点「保存」。在「批量命名」中输入 `yyyy-t` 选择模板，调整起始代号并核对新名称，再点「应用命名」。批量操作使用面板勾选的可改名图层。
- **文件夹与空白层**　文件夹名右侧的开锁图标可锁定整组。确认后显示金色闭锁，子层取消勾选并置灰。解锁后可重新勾选，单独加锁的子层继续受保护。框内若发现同一父级命中层之间的连续空白像素层，点击提示可审核。确认窗默认勾选候选层，可以逐层取消；点击「删除」才会写入文档。
- **建组与色标**　确认窗列出将打组的同级散层，以及原位保留的已有组。「保留文件夹打组」可包含框外子层，请核对确认名单。新组可设色、锁定；点已有组旁的色标可改色或清除。越界资源保留在可编辑的画布蒙版内。
- **旧版选区读取**　缺少只读选区蒙版接口的宿主需要能确认的矩形。可在面板打开后用「新选区」、零羽化拖出矩形。无法核对形状时，预览区会提示并提供重试入口。

[查看新版清洁列表与空文件夹复核页（模拟文档）](docs/clean-v0.17.2.png)

[查看文件夹锁定前后对照图（模拟文档）](docs/folder-lock-v0.17.1.png)

[查看 275 px 与 360 px 面板验收图（模拟文档）](docs/panel-v0.17.0.png)

## 开发与发版

源码在 `LayerOrganizerUXP/`、`LayerOrganizerCEP/` 和 `LayerOrganizerJSX/`，历史版本见 [CHANGELOG.md](CHANGELOG.md)。

发布新版前更新版本号和更新日志，在 Photoshop 中验证后，用 Python 3.9 或更新版本运行下列命令。ZIP 会写到 `dist/`。

```sh
python tools/build_release.py
```

用 `python tools/build_cep_release.py --signer <ZXPSignCmd.exe>` 生成 Windows CEP 安装包。打包工具需要 `cryptography` 和 `lxml`。脚本版可用 `python tools/build_compat_release.py` 单独打包。

将对应源码提交打上 `v主版本.次版本.修订版本` 标签。把 ZIP 附到同一标签的 GitHub Release，便于下载和回退。
