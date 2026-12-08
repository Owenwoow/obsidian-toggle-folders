"use strict";

const {
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  TFolder,
} = require("obsidian");

const STYLE_ELEMENT_ID = "toggle-img-folders-style";
const BODY_IMG_HIDDEN_CLASS = "toggle-img-folders-hidden";
const BODY_CUSTOM_HIDDEN_CLASS = "toggle-custom-items-hidden";
const BODY_CUSTOM_REVEALED_CLASS = "toggle-custom-items-revealed";
const LEGACY_NAV_BTN_CLASS = "toggle-folders-nav-btn";

const EYE_OFF_SVG_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9.88 9.88a3 3 0 1 0 4.24 4.24'/%3E%3Cpath d='M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68'/%3E%3Cpath d='M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61'/%3E%3Cline x1='2' x2='22' y1='2' y2='22'/%3E%3C/svg%3E\")";

const DEFAULT_SETTINGS = {
  // 通道 B：按目录名批量规则隐藏（兼容旧版 data.json 字段名）
  hidden: true,
  folderNames: ["img"],
  caseInsensitive: true,

  // 通道 A：右键点选的自定义路径隐藏
  customHidden: true,
  customHiddenItems: [],
};

function normalizePath(input) {
  return String(input || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

function normalizeFolderNames(input) {
  const rawList = Array.isArray(input)
    ? input
    : String(input || "").split(/[\r\n,，]+/);

  const seen = new Set();
  const result = [];

  for (const item of rawList) {
    const cleaned = normalizePath(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

function normalizeCustomHiddenItems(input) {
  if (!Array.isArray(input)) return [];

  const seen = new Set();
  const result = [];

  for (const raw of input) {
    let rawPath = "";
    let rawType = "";

    if (typeof raw === "string") {
      rawPath = raw;
    } else if (raw && typeof raw === "object") {
      rawPath = raw.path;
      rawType = raw.type;
    }

    const cleanedPath = normalizePath(rawPath);
    if (!cleanedPath) continue;
    if (seen.has(cleanedPath)) continue;
    seen.add(cleanedPath);

    const type =
      rawType === "folder" || rawType === "file" ? rawType : "unknown";
    result.push({ path: cleanedPath, type });
  }

  return result;
}

function escapeCssAttrValue(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\a ")
    .replace(/\r/g, "\\d ");
}

function isRootFolder(file) {
  if (!(file instanceof TFolder)) return false;
  if (typeof file.isRoot === "function") return file.isRoot();
  return normalizePath(file.path) === "";
}

function getAbstractFileType(file) {
  if (file instanceof TFolder) return "folder";
  if (file instanceof TFile) return "file";
  return "unknown";
}

function matchesFolderRule(folderPath, folderNames, caseInsensitive) {
  const normalizedTarget = normalizePath(folderPath);
  if (!normalizedTarget) return false;

  const target = caseInsensitive
    ? normalizedTarget.toLowerCase()
    : normalizedTarget;

  for (const name of folderNames) {
    const rule = caseInsensitive ? name.toLowerCase() : name;
    if (!rule) continue;
    if (target === rule || target.endsWith(`/${rule}`)) {
      return true;
    }
  }
  return false;
}

function addSettingHeading(containerEl, title) {
  const heading = new Setting(containerEl).setName(title);
  if (typeof heading.setHeading === "function") {
    heading.setHeading();
  } else if (heading.settingEl && heading.settingEl.classList) {
    heading.settingEl.classList.add("setting-item-heading");
  }
  return heading;
}

class ToggleImgFoldersPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    // 清理旧版可能残留的目录栏顶部按钮
    document
      .querySelectorAll(`.${LEGACY_NAV_BTN_CLASS}`)
      .forEach((el) => el.remove());

    this.styleEl = null;
    this.ensureStyleElement();
    this.refreshStyles();
    this.applyVisibilityClasses();

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, source) => {
        if (source !== "file-explorer-context-menu") return;
        this.handleSingleFileMenu(menu, file);
      })
    );

    this.registerEvent(
      this.app.workspace.on("files-menu", (menu, files, source) => {
        if (source !== "file-explorer-context-menu") return;
        this.handleMultiFilesMenu(menu, files);
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.handleVaultRename(file, oldPath);
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.handleVaultDelete(file);
      })
    );

    this.addCommand({
      id: "toggle-custom-hidden-items",
      name: "切换显示/隐藏自定义隐藏项",
      callback: async () => {
        await this.toggleCustomVisibility();
      },
    });

    this.addCommand({
      id: "toggle-img-folders-visibility",
      name: "切换显示/隐藏 img 规则文件夹",
      callback: async () => {
        await this.toggleRuleVisibility();
      },
    });

    this.addSettingTab(new ToggleImgFoldersSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      this.reconcileUnknownItemTypes();
    });
  }

  onunload() {
    document.body.removeClass(BODY_IMG_HIDDEN_CLASS);
    document.body.removeClass(BODY_CUSTOM_HIDDEN_CLASS);
    document.body.removeClass(BODY_CUSTOM_REVEALED_CLASS);

    if (this.styleEl) {
      this.styleEl.remove();
      this.styleEl = null;
    } else {
      const existing = document.getElementById(STYLE_ELEMENT_ID);
      if (existing) existing.remove();
    }
  }

  async loadSettings() {
    const saved = await this.loadData();
    const merged = Object.assign({}, DEFAULT_SETTINGS, saved || {});

    merged.hidden = Boolean(merged.hidden);
    merged.caseInsensitive = Boolean(merged.caseInsensitive);
    merged.folderNames = normalizeFolderNames(merged.folderNames);
    if (merged.folderNames.length === 0) {
      merged.folderNames = [...DEFAULT_SETTINGS.folderNames];
    }

    merged.customHiddenItems = normalizeCustomHiddenItems(
      merged.customHiddenItems
    );
    merged.customHidden =
      merged.customHiddenItems.length === 0
        ? true
        : Boolean(merged.customHidden);

    this.settings = merged;
  }

  async saveSettings() {
    this.settings.folderNames = normalizeFolderNames(this.settings.folderNames);
    this.settings.customHiddenItems = normalizeCustomHiddenItems(
      this.settings.customHiddenItems
    );
    if (this.settings.customHiddenItems.length === 0) {
      this.settings.customHidden = true;
    }

    await this.saveData(this.settings);
    this.refreshStyles();
    this.applyVisibilityClasses();
  }

  getTargetLabel() {
    const names = this.settings.folderNames;
    if (names.length === 1) return names[0];
    if (names.length === 0) return "img";
    return "指定";
  }

  isCustomHiddenPath(filePath) {
    const target = normalizePath(filePath);
    if (!target) return false;
    return this.settings.customHiddenItems.some((item) => item.path === target);
  }

  matchesRuleFolder(folderPath) {
    return matchesFolderRule(
      folderPath,
      this.settings.folderNames,
      this.settings.caseInsensitive
    );
  }

  reconcileUnknownItemTypes() {
    let changed = false;
    for (const item of this.settings.customHiddenItems) {
      if (item.type !== "unknown") continue;
      const abstractFile = this.app.vault.getAbstractFileByPath(item.path);
      if (!abstractFile) continue;
      const detected = getAbstractFileType(abstractFile);
      if (detected !== "unknown") {
        item.type = detected;
        changed = true;
      }
    }
    if (changed) {
      this.saveSettings().catch((err) =>
        console.error("[toggle-img-folders] 保存类型修复失败：", err)
      );
    }
  }

  handleSingleFileMenu(menu, file) {
    if (!file) return;

    // 空白处右键（根节点）→ 同时提供通道 A（自定义隐藏）与通道 B（img 规则隐藏）两个独立开关
    if (isRootFolder(file)) {
      const count = this.settings.customHiddenItems.length;
      menu.addItem((item) => {
        if (count === 0) {
          item
            .setTitle("自定义隐藏（暂无隐藏项）")
            .setIcon("eye-off")
            .setSection("view");
          if (typeof item.setDisabled === "function") {
            item.setDisabled(true);
          } else {
            item.onClick(() => {
              new Notice(
                "暂无自定义隐藏项，可在目录树右键任意文件或文件夹进行隐藏。",
                2500
              );
            });
          }
          return;
        }

        const isCustomHidden = this.settings.customHidden;
        item
          .setTitle(
            isCustomHidden
              ? `显示自定义隐藏项（${count}）`
              : `隐藏自定义隐藏项（${count}）`
          )
          .setIcon(isCustomHidden ? "eye" : "eye-off")
          .setSection("view")
          .onClick(async () => {
            await this.toggleCustomVisibility();
          });
      });

      const targetLabel = this.getTargetLabel();
      const isRuleHidden = this.settings.hidden;
      menu.addItem((item) => {
        item
          .setTitle(
            isRuleHidden
              ? `显示 ${targetLabel} 文件夹`
              : `隐藏 ${targetLabel} 文件夹`
          )
          .setIcon(isRuleHidden ? "image" : "image-off")
          .setSection("view")
          .onClick(async () => {
            await this.toggleRuleVisibility();
          });
      });
      return;
    }

    // 单个文件或普通文件夹右键 → 控制该项加入/移出自定义隐藏清单
    if (!(file instanceof TFile) && !(file instanceof TFolder)) return;

    const isFolder = file instanceof TFolder;
    const kindLabel = isFolder ? "文件夹" : "文件";
    const inCustomList = this.isCustomHiddenPath(file.path);

    menu.addItem((item) => {
      if (inCustomList) {
        item
          .setTitle(`取消隐藏此${kindLabel}`)
          .setIcon("eye")
          .setSection("view")
          .onClick(async () => {
            await this.removeCustomHiddenItems([file]);
          });
      } else {
        const title = this.settings.customHidden
          ? `隐藏此${kindLabel}`
          : "加入隐藏清单";
        item
          .setTitle(title)
          .setIcon("eye-off")
          .setSection("view")
          .onClick(async () => {
            await this.addCustomHiddenItems([file]);
          });
      }
    });
  }

  handleMultiFilesMenu(menu, files) {
    if (!Array.isArray(files) || files.length === 0) return;

    const targets = files.filter(
      (file) =>
        (file instanceof TFile || file instanceof TFolder) &&
        !isRootFolder(file)
    );
    if (targets.length === 0) return;

    const visibleTargets = [];
    const hiddenTargets = [];

    for (const file of targets) {
      if (this.isCustomHiddenPath(file.path)) {
        hiddenTargets.push(file);
      } else {
        visibleTargets.push(file);
      }
    }

    if (visibleTargets.length > 0) {
      menu.addItem((item) => {
        const title = this.settings.customHidden
          ? `隐藏选中的 ${visibleTargets.length} 项`
          : `将选中的 ${visibleTargets.length} 项加入隐藏清单`;
        item
          .setTitle(title)
          .setIcon("eye-off")
          .setSection("view")
          .onClick(async () => {
            await this.addCustomHiddenItems(visibleTargets);
          });
      });
    }

    if (hiddenTargets.length > 0) {
      menu.addItem((item) => {
        item
          .setTitle(`取消隐藏选中的 ${hiddenTargets.length} 项`)
          .setIcon("eye")
          .setSection("view")
          .onClick(async () => {
            await this.removeCustomHiddenItems(hiddenTargets);
          });
      });
    }
  }

  async addCustomHiddenItems(files) {
    const existing = new Set(
      this.settings.customHiddenItems.map((item) => item.path)
    );
    const addedFiles = [];

    for (const file of files) {
      if (!file || isRootFolder(file)) continue;
      const cleanedPath = normalizePath(file.path);
      if (!cleanedPath || existing.has(cleanedPath)) continue;
      existing.add(cleanedPath);
      this.settings.customHiddenItems.push({
        path: cleanedPath,
        type: getAbstractFileType(file),
      });
      addedFiles.push(file);
    }

    if (addedFiles.length === 0) return;

    await this.saveSettings();

    const isActivelyHiding = this.settings.customHidden;
    if (addedFiles.length === 1) {
      const target = addedFiles[0];
      const isFolder = target instanceof TFolder;
      const kindLabel = isFolder ? "文件夹" : "文件";
      const alsoRuleMatched =
        isFolder && this.matchesRuleFolder(target.path);

      if (isActivelyHiding) {
        const suffix = alsoRuleMatched
          ? `（该目录同时也受 ${this.getTargetLabel()} 规则管理）`
          : "";
        new Notice(`已隐藏${kindLabel}：${target.name}${suffix}`, 2200);
      } else {
        new Notice(
          `已将「${target.name}」加入隐藏清单（当前为临时显示状态，可随时右键空白处收起）`,
          2600
        );
      }
      return;
    }

    if (isActivelyHiding) {
      new Notice(`已隐藏 ${addedFiles.length} 个项目`, 2200);
    } else {
      new Notice(
        `已将 ${addedFiles.length} 个项目加入隐藏清单（当前为临时显示状态）`,
        2600
      );
    }
  }

  async removeCustomHiddenItems(files) {
    const toRemove = new Set(
      files.map((file) => normalizePath(file && file.path)).filter(Boolean)
    );
    if (toRemove.size === 0) return;

    const beforeCount = this.settings.customHiddenItems.length;
    this.settings.customHiddenItems = this.settings.customHiddenItems.filter(
      (item) => !toRemove.has(item.path)
    );
    const removedCount = beforeCount - this.settings.customHiddenItems.length;
    if (removedCount === 0) return;

    if (this.settings.customHiddenItems.length === 0) {
      this.settings.customHidden = true;
    }

    await this.saveSettings();

    if (removedCount === 1 && files.length === 1) {
      const target = files[0];
      const isFolder = target instanceof TFolder;
      const kindLabel = isFolder ? "文件夹" : "文件";
      const alsoRuleMatched =
        isFolder && this.matchesRuleFolder(target.path);
      const suffix = alsoRuleMatched
        ? `（提示：该目录仍受 ${this.getTargetLabel()} 规则控制）`
        : "";
      new Notice(`已取消隐藏${kindLabel}：${target.name}${suffix}`, 2200);
      return;
    }

    new Notice(`已取消隐藏 ${removedCount} 个项目`, 2200);
  }

  async removeCustomHiddenPath(targetPath) {
    const cleaned = normalizePath(targetPath);
    if (!cleaned) return false;

    const beforeCount = this.settings.customHiddenItems.length;
    this.settings.customHiddenItems = this.settings.customHiddenItems.filter(
      (item) => item.path !== cleaned
    );
    if (this.settings.customHiddenItems.length === beforeCount) return false;

    if (this.settings.customHiddenItems.length === 0) {
      this.settings.customHidden = true;
    }

    await this.saveSettings();
    return true;
  }

  async clearCustomHiddenItems() {
    if (this.settings.customHiddenItems.length === 0) return;
    const count = this.settings.customHiddenItems.length;
    this.settings.customHiddenItems = [];
    this.settings.customHidden = true;
    await this.saveSettings();
    new Notice(`已清空 ${count} 个自定义隐藏项`, 2000);
  }

  async pruneMissingCustomHiddenItems() {
    const beforeCount = this.settings.customHiddenItems.length;
    this.settings.customHiddenItems = this.settings.customHiddenItems.filter(
      (item) => this.app.vault.getAbstractFileByPath(item.path) !== null
    );
    const removedCount = beforeCount - this.settings.customHiddenItems.length;
    if (removedCount === 0) return 0;

    if (this.settings.customHiddenItems.length === 0) {
      this.settings.customHidden = true;
    }

    await this.saveSettings();
    new Notice(`已清理 ${removedCount} 条失效隐藏路径`, 2000);
    return removedCount;
  }

  handleVaultRename(file, oldPath) {
    const oldNormalized = normalizePath(oldPath);
    const newNormalized = normalizePath(file && file.path);
    if (!oldNormalized || !newNormalized || oldNormalized === newNormalized) {
      return;
    }

    const oldPrefix = `${oldNormalized}/`;
    let changed = false;

    const updated = this.settings.customHiddenItems.map((item) => {
      if (item.path === oldNormalized) {
        changed = true;
        const detectedType = getAbstractFileType(file);
        return {
          path: newNormalized,
          type: detectedType !== "unknown" ? detectedType : item.type,
        };
      }
      if (item.path.startsWith(oldPrefix)) {
        changed = true;
        return {
          path: `${newNormalized}${item.path.slice(oldNormalized.length)}`,
          type: item.type,
        };
      }
      return item;
    });

    if (!changed) return;

    this.settings.customHiddenItems = normalizeCustomHiddenItems(updated);
    this.saveSettings().catch((err) =>
      console.error("[toggle-img-folders] 同步重命名路径失败：", err)
    );
  }

  handleVaultDelete(file) {
    const targetPath = normalizePath(file && file.path);
    if (!targetPath) return;

    const isFolder = file instanceof TFolder;
    const prefix = `${targetPath}/`;
    const beforeCount = this.settings.customHiddenItems.length;

    this.settings.customHiddenItems = this.settings.customHiddenItems.filter(
      (item) => {
        if (item.path === targetPath) return false;
        if (isFolder && item.path.startsWith(prefix)) return false;
        return true;
      }
    );

    if (this.settings.customHiddenItems.length === beforeCount) return;

    if (this.settings.customHiddenItems.length === 0) {
      this.settings.customHidden = true;
    }

    this.saveSettings().catch((err) =>
      console.error("[toggle-img-folders] 同步删除路径失败：", err)
    );
  }

  async toggleCustomVisibility() {
    const count = this.settings.customHiddenItems.length;
    if (count === 0) {
      if (!this.settings.customHidden) {
        this.settings.customHidden = true;
        await this.saveSettings();
      }
      new Notice(
        "暂无自定义隐藏项，可在目录树右键任意文件或文件夹进行隐藏。",
        2500
      );
      return;
    }

    this.settings.customHidden = !this.settings.customHidden;
    await this.saveSettings();

    new Notice(
      this.settings.customHidden
        ? `已隐藏 ${count} 个自定义项`
        : `已临时显示 ${count} 个自定义隐藏项`,
      2000
    );
  }

  async toggleRuleVisibility() {
    this.settings.hidden = !this.settings.hidden;
    await this.saveSettings();
    const label = this.getTargetLabel();
    new Notice(
      this.settings.hidden
        ? `已隐藏 ${label} 文件夹`
        : `已显示 ${label} 文件夹`,
      2000
    );
  }

  // 保留旧方法名，避免外部调用或热重载兼容问题
  async toggleVisibility() {
    return this.toggleRuleVisibility();
  }

  ensureStyleElement() {
    let el = document.getElementById(STYLE_ELEMENT_ID);
    if (!el) {
      el = document.createElement("style");
      el.id = STYLE_ELEMENT_ID;
      document.head.appendChild(el);
    }
    this.styleEl = el;
  }

  buildStyleCss() {
    const cssBlocks = [];

    // 1. 通道 B：按目录名规则隐藏（默认 img）
    const names = normalizeFolderNames(this.settings.folderNames);
    if (names.length > 0) {
      const flag = this.settings.caseInsensitive ? " i" : "";
      const ruleSelectors = [];

      for (const name of names) {
        const escaped = escapeCssAttrValue(name);
        ruleSelectors.push(
          `body.${BODY_IMG_HIDDEN_CLASS} .nav-folder:has(> .nav-folder-title[data-path="${escaped}"${flag}])`
        );
        ruleSelectors.push(
          `body.${BODY_IMG_HIDDEN_CLASS} .nav-folder:has(> .nav-folder-title[data-path$="/${escaped}"${flag}])`
        );
      }

      cssBlocks.push(
        `${ruleSelectors.join(",\n")} {\n  display: none !important;\n}`
      );
    }

    // 2. 通道 A：自定义路径隐藏（隐藏态 & 临时显示视觉标记态）
    const customItems = normalizeCustomHiddenItems(
      this.settings.customHiddenItems
    );
    if (customItems.length > 0) {
      const hideSelectors = [];
      const revealTitleSelectors = [];
      const revealHoverSelectors = [];
      const revealIconSelectors = [];

      for (const item of customItems) {
        const escaped = escapeCssAttrValue(item.path);

        if (item.type === "folder" || item.type === "unknown") {
          hideSelectors.push(
            `body.${BODY_CUSTOM_HIDDEN_CLASS} .nav-folder:has(> .nav-folder-title[data-path="${escaped}"])`
          );
          revealTitleSelectors.push(
            `body.${BODY_CUSTOM_REVEALED_CLASS} .nav-folder-title[data-path="${escaped}"]`
          );
          revealHoverSelectors.push(
            `body.${BODY_CUSTOM_REVEALED_CLASS} .nav-folder-title[data-path="${escaped}"]:hover`
          );
          revealIconSelectors.push(
            `body.${BODY_CUSTOM_REVEALED_CLASS} .nav-folder-title[data-path="${escaped}"]::after`
          );
        }

        if (item.type === "file" || item.type === "unknown") {
          hideSelectors.push(
            `body.${BODY_CUSTOM_HIDDEN_CLASS} .nav-file:has(> .nav-file-title[data-path="${escaped}"])`
          );
          revealTitleSelectors.push(
            `body.${BODY_CUSTOM_REVEALED_CLASS} .nav-file-title[data-path="${escaped}"]`
          );
          revealHoverSelectors.push(
            `body.${BODY_CUSTOM_REVEALED_CLASS} .nav-file-title[data-path="${escaped}"]:hover`
          );
          revealIconSelectors.push(
            `body.${BODY_CUSTOM_REVEALED_CLASS} .nav-file-title[data-path="${escaped}"]::after`
          );
        }
      }

      if (hideSelectors.length > 0) {
        cssBlocks.push(
          `${hideSelectors.join(",\n")} {\n  display: none !important;\n}`
        );
      }

      if (revealTitleSelectors.length > 0) {
        cssBlocks.push(
          `${revealTitleSelectors.join(",\n")} {\n  opacity: 0.58;\n  transition: opacity 0.15s ease;\n}`
        );
        cssBlocks.push(
          `${revealHoverSelectors.join(",\n")} {\n  opacity: 0.85;\n}`
        );
        cssBlocks.push(
          `${revealIconSelectors.join(",\n")} {\n` +
            `  content: "";\n` +
            `  display: inline-block;\n` +
            `  flex: 0 0 20px;\n` +
            `  width: 20px;\n` +
            `  height: 14px;\n` +
            `  margin-left: auto;\n` +
            `  background-color: var(--text-muted);\n` +
            `  -webkit-mask-image: ${EYE_OFF_SVG_DATA_URI};\n` +
            `  mask-image: ${EYE_OFF_SVG_DATA_URI};\n` +
            `  -webkit-mask-repeat: no-repeat;\n` +
            `  mask-repeat: no-repeat;\n` +
            `  -webkit-mask-position: right center;\n` +
            `  mask-position: right center;\n` +
            `  -webkit-mask-size: 14px 14px;\n` +
            `  mask-size: 14px 14px;\n` +
            `  pointer-events: none;\n` +
            `}`
        );
      }
    }

    // 3. 设置页列表样式
    cssBlocks.push(
      `.toggle-folders-empty-hint {\n` +
        `  color: var(--text-muted);\n` +
        `  font-size: var(--font-ui-small);\n` +
        `  margin: 0 0 16px 0;\n` +
        `}\n` +
        `.toggle-folders-item-meta {\n` +
        `  display: inline-flex;\n` +
        `  align-items: center;\n` +
        `  gap: 6px;\n` +
        `}\n` +
        `.toggle-folders-badge {\n` +
        `  font-size: var(--font-ui-smaller);\n` +
        `  padding: 1px 6px;\n` +
        `  border-radius: 4px;\n` +
        `  background: var(--background-modifier-hover);\n` +
        `  color: var(--text-muted);\n` +
        `}\n` +
        `.toggle-folders-badge-warn {\n` +
        `  color: var(--text-warning);\n` +
        `}`
    );

    return `${cssBlocks.join("\n\n")}\n`;
  }

  refreshStyles() {
    this.ensureStyleElement();
    this.styleEl.textContent = this.buildStyleCss();
  }

  applyVisibilityClasses() {
    const hasCustomItems = this.settings.customHiddenItems.length > 0;
    const customHidden = Boolean(this.settings.customHidden);

    document.body.toggleClass(
      BODY_IMG_HIDDEN_CLASS,
      Boolean(this.settings.hidden)
    );
    document.body.toggleClass(
      BODY_CUSTOM_HIDDEN_CLASS,
      customHidden && hasCustomItems
    );
    document.body.toggleClass(
      BODY_CUSTOM_REVEALED_CLASS,
      !customHidden && hasCustomItems
    );
  }
}

class ToggleImgFoldersSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    // ---------- 通道 A：自定义隐藏 ----------
    addSettingHeading(containerEl, "自定义隐藏（右键点选）");

    const customItems = this.plugin.settings.customHiddenItems;
    const missingCount = customItems.filter(
      (item) => this.app.vault.getAbstractFileByPath(item.path) === null
    ).length;

    new Setting(containerEl)
      .setName("隐藏自定义项目")
      .setDesc(
        "控制是否隐藏下方通过右键添加的文件与文件夹（与目录空白处右键及命令面板同步）。"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.customHidden)
          .setDisabled(customItems.length === 0)
          .onChange(async (value) => {
            this.plugin.settings.customHidden = value;
            await this.plugin.saveSettings();
          })
      );

    const listHeader = new Setting(containerEl)
      .setName(`已添加的隐藏项（${customItems.length}）`)
      .setDesc(
        "在左侧目录树右键任意文件或文件夹可添加；临时显示状态下会以半透明和小眼睛标记显示，可右键移出清单。"
      );

    if (missingCount > 0) {
      listHeader.addButton((btn) =>
        btn
          .setButtonText(`清理失效路径（${missingCount}）`)
          .onClick(async () => {
            await this.plugin.pruneMissingCustomHiddenItems();
            this.display();
          })
      );
    }

    if (customItems.length > 0) {
      listHeader.addButton((btn) =>
        btn
          .setButtonText("清空全部")
          .setWarning()
          .onClick(async () => {
            await this.plugin.clearCustomHiddenItems();
            this.display();
          })
      );
    }

    if (customItems.length === 0) {
      const hintEl = containerEl.createEl("p", {
        text: "暂无自定义隐藏项。可在左侧目录树中右键任意文件或文件夹选择「隐藏」。",
        cls: "toggle-folders-empty-hint",
      });
      hintEl.setAttr("aria-live", "polite");
    } else {
      for (const item of customItems) {
        const exists =
          this.app.vault.getAbstractFileByPath(item.path) !== null;
        const typeLabel =
          item.type === "folder"
            ? "文件夹"
            : item.type === "file"
              ? "文件"
              : "项目";

        const row = new Setting(containerEl).setName(item.path);
        const descFrag = document.createDocumentFragment();
        const meta = document.createElement("span");
        meta.className = "toggle-folders-item-meta";

        const typeBadge = document.createElement("span");
        typeBadge.className = "toggle-folders-badge";
        typeBadge.textContent = typeLabel;
        meta.appendChild(typeBadge);

        if (
          item.type === "folder" &&
          this.plugin.matchesRuleFolder(item.path)
        ) {
          const ruleBadge = document.createElement("span");
          ruleBadge.className = "toggle-folders-badge";
          ruleBadge.textContent = `同时命中 ${this.plugin.getTargetLabel()} 规则`;
          meta.appendChild(ruleBadge);
        }

        if (!exists) {
          const warnBadge = document.createElement("span");
          warnBadge.className =
            "toggle-folders-badge toggle-folders-badge-warn";
          warnBadge.textContent = "路径不存在";
          meta.appendChild(warnBadge);
        }

        descFrag.appendChild(meta);
        row.setDesc(descFrag);

        row.addButton((btn) =>
          btn.setButtonText("取消隐藏").onClick(async () => {
            await this.plugin.removeCustomHiddenPath(item.path);
            this.display();
          })
        );
      }
    }

    // ---------- 通道 B：按目录名规则隐藏（img） ----------
    addSettingHeading(containerEl, "规则目录隐藏（默认 img）");

    new Setting(containerEl)
      .setName("隐藏规则目标文件夹")
      .setDesc(
        "与自定义隐藏完全独立：开启后全局隐藏下方按名称匹配的文件夹（与目录空白处右键及命令面板同步）。"
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.hidden).onChange(async (value) => {
          this.plugin.settings.hidden = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("目标文件夹名称")
      .setDesc(
        "需要按名称批量隐藏的文件夹名，默认 img；支持用换行或逗号分隔多个名称。"
      )
      .addTextArea((text) => {
        text
          .setPlaceholder("img")
          .setValue(this.plugin.settings.folderNames.join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.folderNames = normalizeFolderNames(value);
            await this.plugin.saveSettings();
          });
        text.inputEl.rows = 3;
        text.inputEl.style.width = "100%";
      });

    new Setting(containerEl)
      .setName("忽略名称大小写")
      .setDesc("开启后同时匹配 img、IMG 等不同大小写形式。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.caseInsensitive)
          .onChange(async (value) => {
            this.plugin.settings.caseInsensitive = value;
            await this.plugin.saveSettings();
          })
      );
  }
}

ToggleImgFoldersPlugin._internal = {
  STYLE_ELEMENT_ID,
  BODY_IMG_HIDDEN_CLASS,
  BODY_CUSTOM_HIDDEN_CLASS,
  BODY_CUSTOM_REVEALED_CLASS,
  LEGACY_NAV_BTN_CLASS,
  DEFAULT_SETTINGS,
  normalizePath,
  normalizeFolderNames,
  normalizeCustomHiddenItems,
  escapeCssAttrValue,
  isRootFolder,
  matchesFolderRule,
};

module.exports = ToggleImgFoldersPlugin;
