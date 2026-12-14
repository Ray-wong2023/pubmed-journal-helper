# 数据格式说明

扩展本身不携带完整期刊数据。数据导入向导接受三类文件，全部在浏览器本地解析。

---

## 1. JCR 导出 CSV（影响因子 / JCR 分区）

**必需字段**：期刊名、影响因子、分区（Quartile）。
**建议字段**：ISSN、eISSN、学科分类、排名。

向导会按关键词识别表头，以下三种常见格式都能直接用：

### A. 多学科列（分区表合并版常见）

```csv
Journal,ISSN,EISSN,Web of Science,IF(2025),Category_1,IF Quartile(2025)_1,IF Rank(2025)_1,Category_2,IF Quartile(2025)_2,IF Rank(2025)_2
CA-A CANCER JOURNAL FOR CLINICIANS,0007-9235,1542-4863,SCIE,685.2,ONCOLOGY,Q1,1/333,,,
NATURE,0028-0836,1476-4687,SCIE,56.1,MULTIDISCIPLINARY SCIENCES,Q1,1/140,,,
```

有多组 `Category_N / Quartile_N / Rank_N` 时，向导会取**最好的那一档**（Q1 优先）。

### B. Clarivate 平台单分区导出

```csv
Journal name,ISSN,eISSN,2024 JIF,JIF Quartile,JIF Rank,Category,Web of Science
NATURE,0028-0836,1476-4687,56.1,Q1,1/140,MULTIDISCIPLINARY SCIENCES,SCIE
```

### C. WoS 期刊指标导出

```csv
Full Journal Title,Abbreviated Journal Title,ISSN,eISSN,Total Cites,Journal Impact Factor,2024 JCI
NATURE,NATURE,0028-0836,1476-4687,1000000,56.1,20.5
```

> 说明：A 表头里的 `IF(2025)` 表示 **JCR 2025 发布版**（对应 2024 年引用数据），
> 具体年份以你导出的文件为准；向导只读数值，不推断年份。

**表头关键词**（不区分大小写）：

| 字段 | 可识别的表头 |
| --- | --- |
| 期刊名 | `Journal` `Journal name` `Full Journal Title` `刊名` `期刊名称` |
| ISSN | `ISSN` `ISSN (Print)` `Print ISSN` |
| eISSN | `EISSN` `e-ISSN` `ISSN (Online)` `Online ISSN` |
| 影响因子 | 含 `Impact Factor` / `JIF` / 以 `IF` 开头 / `影响因子` |
| 分区 | 含 `Quartile` |
| 学科 | `Category*` `学科` |
| 排名 | `Rank*` `排名` |
| 收录 | `Web of Science` `Index` `收录` |

---

## 2. 中科院分区表 CSV（分区 / Top / 综述）

**必需字段**：期刊名、大类分区（1–4）。
**建议字段**：ISSN、大类名称、Top、综述。

```csv
Journal,年份,ISSN/EISSN,Review,Open Access,Web of Science,大类,大类分区,Top
2D Materials,2026,2053-1583/2053-1583,否,否,SCIE,材料科学,3 [168/495],否
Nature,2026,0028-0836/1476-4687,否,否,SCIE,综合性期刊,1 [1/140],是
```

也支持官方导出常见的写法：

```csv
期刊名称,ISSN,大类,大类分区,Top期刊,综述期刊
Nature,0028-0836,综合性期刊,1区,是,否
```

**表头关键词**：

| 字段 | 可识别的表头 |
| --- | --- |
| 期刊名 | `Journal` `刊名` `期刊名称` `期刊` |
| ISSN | `ISSN` `ISSN/EISSN` `ISSN (Print)` |
| eISSN | `EISSN` `e-ISSN` `ISSN (Online)` |
| 年份 | `年份` `Year` `年度` |
| 分区 | `大类分区` `分区` `Block` `CAS` `中科院分区` |
| 大类 | `大类` `大类中文名` `学科大类` `Category` |
| Top | 以 `Top` 开头 / `Top期刊` / `是否Top` |
| 综述 | `Review` `综述` `综述期刊` |

**多行同刊**：带 `年份` 列且出现多个年份时，只保留**最新一年**。

`大类分区` 里的 `3 [168/495]` 这种带排名的写法会取前面的 `3`。

---

## 3. NLM `J_Entrez.txt`（期刊缩写 ↔ ISSN）

PubMed 的检索结果只显示期刊缩写（如 `Nat Commun`），没有这份映射就无法在列表页识别期刊。

下载地址（公开数据，约 10 MB）：

```
https://ftp.ncbi.nlm.nih.gov/pubmed/J_Entrez.txt
```

格式：

```
--------------------------------------------------------
JrId: 1
JournalTitle: AADE editors' journal
MedAbbr: AADE Ed J
ISSN (Print): 0160-6999
ISSN (Online): 
IsoAbbr: AADE Ed J
NlmId: 7708172
--------------------------------------------------------
```

向导读取 `JournalTitle / MedAbbr / IsoAbbr / ISSN (Print) / ISSN (Online)`。

---

## 4. 匹配规则

1. 先按 **ISSN / eISSN** 精确匹配（去掉连字符、统一大写）。
2. 再按 **刊名** 匹配，忽略大小写、标点、`&` 与 `and` 的差异、连字符与破折号。
3. 缩写只用于建立 `J_Entrez` 索引，不参与期刊主键。

所以只要 ISSN 对得上，JCR 与分区表即使刊名写法不同也能合并。

---

## 5. 常见问题

**Q：合并后「有期刊缩写」很少？**
没导入 `J_Entrez.txt`。补上后列表页才能识别期刊；否则只有在详情页（有完整刊名与 ISSN）才显示指标。

**Q：我的 CSV 是 Excel 另存的，能读吗？**
可以。支持 UTF-8 BOM、逗号 / 制表符 / 分号分隔、带引号字段。

**Q：只有影响因子，没有分区表，能用吗？**
可以。只显示 IF 与 JCR 分区，中科院分区留空。

**Q：分区表是 2024 年的，会不会和别人的 2026 对不上？**
会。分区按你导入的文件为准，这是有意为之——各单位认定口径不同。

**Q：数据会被上传吗？**
不会。解析在浏览器的扩展页面里完成，结果存 `chrome.storage.local`。

---

## 6. 合规提醒

JCR 与中科院分区表都是授权数据库：

- 请通过你所在机构已购买的渠道获取文件；
- 生成的数据只在本机使用，不要再分发给他人；
- 向他人推荐本插件时，分享本仓库，而不是分享数据文件。
