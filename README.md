# PubMed 期刊助手

在 PubMed 页面上直接显示 **影响因子 / JCR 分区 / 中科院分区 / Top / 综述 / 预警** 的浏览器扩展。
完全本地运行，不需要登录，不上传任何数据。

> 独立实现，与 ScholarScope 等商业插件无关联；界面按同一套信息布局重新设计，代码为本仓库自有。
> **不内置完整期刊数据**——JCR 与中科院分区表都是授权数据库，请用向导导入你所在机构已授权的文件。

![检索结果](docs/shot-search.png)

## 功能

| 功能 | 说明 |
| --- | --- |
| 列表页徽章 | 每条检索结果下方显示 `IF 18.1` `JCR Q1` `中科院 1区` `Top` `综述` `预警`，按分区着色 |
| 详情页面板 | 期刊全名、影响因子、JCR 学科与排名、中科院大类、WoS 收录、预警原因 |
| 排序 | 影响因子 ↑↓、JCR 分区、中科院分区、最新发表 |
| 筛选 | IF 下限、仅 Top、排除预警，实时显示「显示 X / Y 条」 |
| 全文链接 | 自定义模板（`{doi}` `{pmid}` `{title}`），一键跳转机构全文入口 |
| 笔记 | 收藏、标签、备注，正文选中文字高亮 |
| 文献库 | 独立管理页：搜索、标签过滤、编辑、导出 JSON / Markdown |
| 数据导入 | 向导式导入 JCR / 分区表 / NLM 文件，浏览器内合并；也支持 CSV 补丁与 JSON |
| 外观 | 经典 / 柔和 / 单色三套配色，标准 / 紧凑两种密度 |

<p align="center">
  <img src="docs/shot-article.png" width="640" alt="详情页面板">
</p>

## 安装

Chrome / Edge（Chromium 内核 94+）：

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），开启右上角「开发者模式」。
2. 「加载已解压的扩展程序」→ 选择本项目的 `extension` 文件夹（或 Release 里解压后的目录）。
3. 首次安装会自动打开数据导入向导。

> Firefox 不支持：本扩展使用 MV3 service worker。

## 第一次使用：导入数据

扩展内置约 60 本示例期刊，其余会显示「未收录」。要得到完整覆盖，请导入自己的数据：

1. **设置 → 数据导入向导**（或安装后自动打开）。
2. 选择文件：
   - **JCR 导出 CSV**：影响因子与分区（必需，除非你只要中科院分区）
   - **中科院分区表 CSV**：大类分区 / Top / 综述
   - **NLM `J_Entrez.txt`**：期刊缩写 ↔ ISSN，用于列表页识别（可选但强烈建议）
3. 点「开始合并」→ 确认统计 → 「保存并启用」。

所有解析都在浏览器里完成，文件不会离开本机。详见 [DATA.md](DATA.md)。

![数据导入向导](docs/shot-setup.png)

## 数据从哪来

| 文件 | 内容 | 获取方式 |
| --- | --- | --- |
| JCR 导出 CSV | 影响因子、JCR 分区、学科排名、WoS 索引 | 机构订阅的 Journal Citation Reports 平台，检索后导出 CSV |
| 中科院分区表 CSV | 大类/小类分区、Top、综述 | 分区表官网或校内镜像，导出为 CSV |
| `J_Entrez.txt` | 期刊缩写、ISSN、刊名 | 公开数据：<https://ftp.ncbi.nlm.nih.gov/pubmed/J_Entrez.txt> |

表头不必完全一致：向导会按关键词识别（期刊名 / ISSN / IF / JIF / Quartile / 大类分区 / Top / Review …），
支持逗号、制表符、分号分隔。完整字段说明见 [DATA.md](DATA.md)。

## 更新数据

- **整表更新**：再跑一次数据导入向导，覆盖即可。
- **只改几本期刊**：设置 → 数据管理 → 导入 CSV 补丁。

  ```csv
  journal,issn,if,jcr,cas,top,review,warn,wos
  NATURE COMMUNICATIONS,2041-1723,18.1,Q1,1,1,0,,SCIE
  ```

- **恢复示例数据**：设置 → 数据管理 → 恢复内置数据。

## 隐私

- 期刊数据、设置、笔记全部保存在浏览器本地（`chrome.storage.local`）。
- 唯一的联网功能是「引用数」（调用 NIH iCite 公共 API），**默认关闭**，可在弹窗或设置里打开。
- 没有账号、没有统计、没有远程配置。

## 项目结构

```
extension/              可直接加载的扩展
  data/sample-journals.json   示例期刊（约 60 本）
  src/
    common/             util.js（解析/规范化）、settings.js、merge.js（数据合并）
    background/         sw.js + db.js（索引与查询）
    content/            pubmed.js / pubmed.css（页面注入）
    popup/              弹窗
    options/            设置与数据管理
    setup/              数据导入向导
    notes/              文献库
tools/build_data.py     维护者用：把原始 CSV 合并成完整库
tools/make_sample.py    维护者用：从完整库生成示例
tools/package.py        打包 dist/（--public 排除完整库）
_test/                  Playwright 端到端测试 + 单元测试 + PubMed DOM 夹具
```

## 测试

```bash
cd _test
npm i playwright
node unit.js     # 引用解析、规范化、库查询、数据合并
node e2e.js      # 真实 Chromium 加载扩展，拦截 pubmed 域名返回本地夹具
```

端到端测试覆盖：徽章内容与位置、排序、筛选、详情面板、笔记保存、高亮、CSV 补丁导入、
数据导入向导、设置页、弹窗，并输出 `shot-*.png`。

CI 示例见 `ci/tests.yml.example`（复制到 `.github/workflows/` 即可启用）。

## 已知限制

- 只作用于 `https://pubmed.ncbi.nlm.nih.gov/*`。
- 排序与筛选仅针对当前已加载的结果页，翻页由 PubMed 服务器控制。
- 列表页依赖期刊缩写识别；没有导入 `J_Entrez.txt` 时识别率会明显下降。
- 中科院分区按你导入的年份为准；不同单位认定口径可能不同。

## 许可与免责

- 代码：[MIT](LICENSE)。
- 期刊数据**不在**本许可范围内，也不随仓库分发；由使用者自行准备，版权归原权利人
  （影响因子为科睿唯安 Clarivate 注册商标；中科院分区表版权归中国科学院文献情报中心）。
- 本项目仅供个人科研阅读辅助，请勿用于商业用途或再分发数据。

---

### English

A local-only Chrome/Edge extension that annotates PubMed results with journal impact factor,
JCR quartile, CAS block, Top/review/warning flags, plus sorting, filtering, full-text link
templates and a small notes manager.

No journal database is bundled (JCR and the CAS partition table are licensed compilations).
A first-run wizard merges CSV exports you provide, entirely in the browser.

Install: `chrome://extensions` → Developer mode → Load unpacked → select `extension/`.

License: MIT for code; data is excluded.
