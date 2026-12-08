# Toggle Folders

把暂时用不到的文件和文件夹从 Obsidian 左侧目录树收起来。既可以逐项选择，也可以按名称统一隐藏各级笔记下的 `img` 等附件目录。

## 功能

| 场景 | 操作 |
| --- | --- |
| 想收起指定文件或文件夹 | 在目录树中右键使用「隐藏此文件」或「隐藏此文件夹」，也可多选后一起隐藏。 |
| 想隐藏各处同名的附件目录 | 在插件设置的「目标文件夹名称」中每行填入一个名称，可设置是否忽略大小写。 |
| 想临时找回隐藏项 | 使用目录树空白处的右键菜单，或从命令面板分别切换自定义隐藏项和规则文件夹的可见性。 |

两种隐藏方式各自有开关。隐藏仅作用于文件目录树，文件和文件夹仍留在原位置，图片嵌入与相对路径继续可用。

## 手动安装

插件清单要求 Obsidian 1.1.0 或更新版本。插件 ID 为 `toggle-img-folders`。

1. 从 [GitHub Releases](https://github.com/Owenwoow/obsidian-toggle-folders/releases/latest) 下载 `toggle-img-folders-*.zip`。
2. 解压到库的 `.obsidian/plugins/` 下。确认 `toggle-img-folders` 目录内包含 `manifest.json` 和 `main.js`。
3. 重载 Obsidian，在「设置 → 第三方插件」中启用 Toggle Folders。

从 `Toggle Img Folders` 更新时，覆盖原目录中的安装文件并保留 `data.json`，原有目录名规则会继续使用。

## 开发与反馈

`main.js` 可直接加载，语法检查运行 `node --check main.js`。在 [Issues](https://github.com/Owenwoow/obsidian-toggle-folders/issues) 反馈时，请附上插件版本、Obsidian 版本和复现步骤。
