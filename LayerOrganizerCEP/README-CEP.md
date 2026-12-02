# 整理图层 v0.9.0 · CEP 扩展

面向 Windows 版 Photoshop 2018–2023。安装后从「窗口 → 扩展功能 → 整理图层」打开。可拖动面板标题将它停靠到工作区。

## 安装

1. 保存 PSD，并退出 Photoshop。
2. 完整解压 ZIP，双击 `Install-LayerOrganizer-CEP.cmd`。
3. 等到安装器显示 `INSTALLED 0.9.0`，再重开 Photoshop。2023 的部分语言版本将入口显示为「扩展功能（旧版）」。

扩展安装在当前用户的 `%APPDATA%\Adobe\CEP\extensions`。包内的 `LayerOrganizerCEP.zxp` 含 Adobe 工具生成的签名。

## 使用

- 扫描整图、图层面板中的选中层，或画布上的矩形选区。
- 查看建议组及成员，填写组名，应用后可定位新组。
- 展开批量命名，读取选中图层，预览规范命名或自由命名后再应用。
- 整理结果和命名预览随面板一起滚动。

包内也附有修正后的 `LayerOrganizer-2018-2023.jsx`。通过「文件 → 脚本 → 浏览」即可运行。脚本的列表采用兼容旧版 Photoshop 的单行预览。
