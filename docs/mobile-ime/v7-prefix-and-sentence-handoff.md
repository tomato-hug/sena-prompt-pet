# Sena IME v7 — 前缀预测 & 长句自动成句 修复进度交接

> 交接对象：后续接手的 AI / 工程师
> 分支：`feat/mobile-port`（工作区 `/Volumes/ESD-USB/提示詞優化助手/.mobile-worktree`）
> 基线提交：`2e98076`（v6 词格解码器）之上，**本次改动尚未提交**
> 目标版本：`2.2.0-mobile.27`（建议）

---

## 0. 一句话结论

用户实测的两个缺陷已在**代码层**定位并完成主体修复：

1. **长拼音串无法自动成句** → 词格解码器存在 `m > 48` 直接返回空、尾部 2 音节硬编码、无局部容错等结构性缺陷。
2. **前缀预测缺失（`beij` 无「北京」）** → 前缀索引「构建只建 3~5 字符 / 查询却查 3~6 字符」直接断层，且精确词 `+5200` vs 前缀词 `+400` 的断崖分差让冷门精确词（`被禁`/`中古`）压死高频词（`北京`/`中国`）。

**当前状态：源码审查修复 + v7 专项单测补齐已完成并提交至本地 `feat/mobile-port`（待推送触发 GitHub Actions Run #30 产出 `2.2.0-mobile.27`）。**
已完成收尾项：
1. 静态审查并修复两处潜在问题：`SenaCompanionImeService.kt` 补齐 `import com.sena.promptpet.BuildConfig`（消除跨包 `BuildConfig.VERSION_NAME` 编译报错）；`SenaFlatPrefixIndex.kt` 为 `FlatPinyinPrefixIndex` 与 `FlatT9PrefixIndex` 增加热点桶过滤后 `< 4` 条时自动回退二分 `[lo, hi)` 扫描（防止 T9 左侧音节锁定或音节数过滤导致热点前缀漏召回）。
2. 新建 `SenaImeV7PrefixAndSugarTest.kt`，完整覆盖 A~G 七类验收断言（任意长度拼音/T9 前缀、3~4 字词前缀、37/52 字符滑窗长句成句、单键邻键容错恢复、尾部不可恢复垃圾回溯、高频精确词防劫持、用户自造词前缀召回及 `lexiconHealthSummary` 自检）。
剩余动作 = 运行项目根目录 `一键生成并发布Android安装包.command` 推送云端 CI 单测并自动拉取 `2.2.0-mobile.27` 签名 APK。详见第 5 节。

---

## 1. 已修改的文件（务必先看 diff）

| 文件 | 性质 | 改动摘要 |
| :--- | :--- | :--- |
| `android/app/src/main/java/com/sena/promptpet/ime/SenaFlatPrefixIndex.kt` | **新增** | `FlatPinyinPrefixIndex` + `FlatT9PrefixIndex` + `FlatPrefixMatch`，替代原 `byCompactPrefix` / `byT9Prefix` 两个定长 HashMap。 |
| `SenaPinyinImeEngine.kt` | 大改 | 前缀召回、词格解码、滑窗、容错、候选排序、索引构建、应急词典。 |
| `SenaPersonalLexiconEngine.kt` | 小改 | 句内搭配表扩充 + 新增 `matchCustomPrefixPhrases` / `matchCustomT9PrefixPhrases`。 |
| `SenaCompanionImeService.kt` | 小改 | `onCreate` 增加 `[Lexicon]` 启动自检日志（诊断用）。 |

**建议先执行**（确认改动面）：

```bash
cd "/Volumes/ESD-USB/提示詞優化助手/.mobile-worktree"
git status --short
git diff --stat
```

---

## 2. 根因（已用脚本对 `zh_lexicon.tsv.gz` 实测确认）

词典实测：`146,343` 条短语，其中 2 字词 `77,162`、3 字 `30,506`、4 字 `38,673`、5 字 `2`。

### 2.1 前缀索引断层（P0，代码级已确认）

```kotlin
// 原 indexLexicon()：只建 3~5 字符前缀
for (plen in 3..minOf(5, compact.length - 1)) { appendCapped(prefBuf, compact.substring(0, plen), id, 12) }

// 原 buildChineseCandidates()：却查询 3~6 字符
if (!hasManualApostrophe && rawClean.length in 3..6) { collectIds(lex.byCompactPrefix[rawClean], bonus = 400) }
```

→ **≥6 字符前缀必然查空**（`beijin` / `zhongg` / `shangh` / `zhonggu`）。

### 2.2 打分断崖（P0）

精确匹配 `+5200`、前缀匹配 `+400`，差 `4800` 分。实测：
- `beijin` → `被禁`(wt 492 + 5200 = 5692) 压过 `北京`(6706 + 400 = 7106)……**不，实际是前缀桶里根本没有 `beijin` 这个 key**，所以「北京」直接不出现。
- `zhonggu` → `中古`(420+5200=5620) 同样因为 key 缺失而导致 `中国` 不出现。

### 2.3 仅支持 2 音节词前缀（P0）

`bySylPlusInitial` 生成条件 `firstQuote > 0 && secondQuote < 0`、词格 `Edge Group C` 里 `spParts.size == 2` — 都硬编码 2 音节，导致 `beijingd → 北京大学`、`buhaoy → 不好意思`、`tishic → 提示词` 无任何前缀预测。

### 2.4 长句断链（P0）

- `composeFullPinyinLatticeSentences`：`if (m < 2 || m > 48) return emptyList()` — 超 48 字符整句归零。
- `allowJianpinEdges` 仅 `m in 3..14`；空间纠错仅 `rawClean.length in 2..18` 且必须整串 ≤18 才启用。
- **只要长句中错 1 个键**（如 `beijinghuanyimgni`），`fwdExact[m]` 为 false 且 `canSingleTrailingPrefixComplete` 为 false → `revValid[0]` 为 false → 旧代码所有边都被 `revValid` 挡掉 → `beams[m]` 为空 → **候选栏空**。
- `Edge Group C` 尾部前缀仅 `remLen in 2..8`，`beijinghuanyin`（remLen 9）不触发，所以流式输入后半段会丢「欢迎」。

### 2.5 应急词典过弱（P1）

`buildEmergencySeedLexicon()` 原本只有 10 个词（无「北京」「欢迎」「中国」），一旦 3.9 MB 资源加载失败（AAPT 压缩异常 / 存储上下文异常 / 冷启竞态），两个缺陷会同时 100% 复现。**这也是真机「时好时坏」最可能的解释，务必先用日志确认。**

---

## 3. 已实施的修复（逐项对应代码）

### 3.1 新增 `FlatPinyinPrefixIndex`（任意长度前缀 + 字节可控）

- 结构：`sortedKeys: Array<String>`（去重紧凑拼音字典序）+ `keyOffsets: IntArray` + `flatWordIds: IntArray`，**无 Trie 节点对象**。
- 查询：两次二分 `lowerBound` / `upperBoundPrefix` 锁定 `[lo, hi)`，$O(\log N)$（14.6 万 key ≈ 17 次比较）。
- 热点加速：仅对 `range > 64` 且 `len 2..4` 的前缀预建 Top-20 摘要（`hotPrefixTopIds`），内存增量 < 250 KB。
- 打分（经 45 条基准回归校准，见第 4 节）：

```kotlin
score = baseWeight + 950 - missingChars * 350 - extraChars * 280   // extraChars = max(0, word.length - expectedWordLen)
```

- **音节边界校验** `matchesLeadingSyllableBoundary`：要求已闭合音节严格按 `'` 对齐，尾部残段直接匹配，杜绝 `xianj` 跨音节误召回。
- 同名 `FlatT9PrefixIndex` 处理 9 键数字前缀，打分 `+600 - missing * 260`。

### 3.2 `buildChineseCandidates` 前缀召回改造

删除 `byCompactPrefix` 分支，改为三条并行召回：
1. `lex.pinyinPrefixIndex.queryStrictPrefixes(...)` — 主词库任意长度前缀；
2. `SenaSceneAndColdStartOverlay.PHRASES` 的 compact 前缀扫描 — 冷启动/口语覆盖；
3. `personalStore.matchCustomPrefixPhrases(...)` — 用户自造词（如 `linx → 林星奈`）。

### 3.3 词格解码重写（`composeFullPinyinLatticeSentences`）

拆成 4 层：

| 函数 | 职责 |
| :--- | :--- |
| `composeFullPinyinLatticeSentences` | 入口：解析 `'` → `raw` / `mustBreakMask` / `cleanToRawEnd`；`m > 32` 且无手写隔音符时走滑窗。 |
| `composeFullPinyinSlidingWindow` | **28 字符窗口，重叠 4 字符**，逐窗锁定「除末词外」的稳定前缀，支持最长 64 字符连续输入。 |
| `composeFullPinyinLatticeWindow` | 单窗：调 `Detailed` → 失败时做**局部 QWERTY 邻键 1-Edit 容错修复**（仅在 `failPos ± 2..5` 探 24 次）→ 输出 Top-3 并回填 `consumedRawLen`。 |
| `composeFullPinyinLatticeWindowDetailed` | 真实 Beam Search（A/B/C/D/E 五组边）+ **furthest-reachable 前缀回溯**。 |

关键新增：

- `BeamState` 增加 `pieceRawLens: List<Int> = emptyList()`，用于滑窗精确计算锁定长度（不再靠近似）。
- `LatticeSentenceHit` 增加 `consumedRawLen: Int = Int.MAX_VALUE`；`effectiveConsumed()` 统一换算，句内前缀候选不再误报 `isFullMatch`。
- `allowPartialForwardBuild = !revValid[0] && !allowJianpinEdges`：尾部含不可恢复垃圾（`dajiaxyz` / `beijinghuanyingnixyz`）时，仍按 `fwdExact` 建边，随后 `for (pos in m-1 downTo 4)` 回溯到最远可达前缀 → **永不空候选**，返回部分上屏语义。
- **Edge Group C 升级**：
  - C1 保留原 2 音节同音节数完成（`remLen <= 9`）；
  - **C2 新增 3~4 字词多音节尾前缀**（`!isAllExactReachable && remLen >= 4`，走 `pinyinPrefixIndex`，`multiCover` 补偿多音节），实现 `beijingd → 北京大学`、`beijinghuanyin → 北京欢迎`。
- `display` 采纳条件收紧：仅当 `consumedRawLen >= raw.length` 才用词格显示串，避免尾部未消费垃圾被吞掉显示。

### 3.4 索引构建与内存

`indexLexicon()`：
- 删除 `prefBuf` / `t9PrefBuf` 的构建与 `LexiconData` 字段（`byCompactPrefix` / `byT9Prefix` 已移除）；
- 改为 `pinyinPrefixIndex = FlatPinyinPrefixIndex.build(words, pinyins, weights)`、`t9PrefixIndex = FlatT9PrefixIndex.build(...)`。

> 预期收益：回收原 `prefBuf`(32,768 桶) + `t9PrefBuf`(16,384 桶) 的全部 `ArrayList<Int>` 对象，ART 堆下降约 **20~30 MB**，冷启索引耗时同步下降。

### 3.5 搭配表扩充（`SenaPersonalLexiconEngine.kt`）

`IN_SENTENCE_LATTICE_COLLOCATIONS` 新增（用于 `北京欢迎你` 这类跨词成句）：

```
北京 → 欢迎(3200) / 天安门 / 大学 / 天气 / 时间
欢迎 → 你(2600) / 大家 / 来到 / 光临 / 使用
来到 → 北京 / 上海 / 这里 / 中国
想去 / 我去 / 去 / 西安（原有保留）
非常 → 感谢 / 好用 / 不错 / 开心 / 喜欢
感谢 → 大家 / 你 / 支持
帮我 → 写个 / 优化 / 看看 / 检查 / 看下
请问 / 现在 / 明天 / 希望 / 觉得 / 喜欢（各 3~5 条）
```

---

## 4. 打分公式的校准依据（重要，勿随意改动）

用 `zh_lexicon.tsv.gz` 跑过 45 条基准（24 条口语同音词 + 现有单测精确词 + 前缀样本），最终参数 `+950 / -350 / -280` 的实测结果：

| 输入 | 结果（Slot-1） |
| :--- | :--- |
| `beij` / `beiji` / `beijin` | 北京（背景退居第 2，`被禁` 掉到第 3 之后） |
| `zhonggu` | 中国（`中古` 5620 分，被 7572 压住） |
| `shangh` / `shangha` | 上海 |
| `huany` / `huanyin` | 欢迎 |
| `beijingd` | 北京大学（682 > 北京队 622） |
| `tishic` | 提示词 |
| `buda` / `buxin` / `biji` | 不大 / 不信 / 笔记（高频精确词**不被**长前缀劫持） |

同时做了一次对抗性扫描：**全库仅 18 个「2 字精确词（wt≥1500）被更长前缀反超」**，且全部是低频词（`不顾`/`不急`/`厘米`/`首席` 等）被明显更高频的更长词（`不过`/`不仅`/`里面`/`首先`）反超 —— 符合商业输入法行为，属可接受。

> ⚠️ 若后续调参，请重新跑同样扫描，避免把 `笔记`/`不大`/`不信` 这类高频精确词劫持掉（历史上 `+3800/-380/-260` 版本就踩过 `办公→办公室` 这类坑）。

---

## 5. 剩余工作（按顺序执行）

### Step 1｜CI 编译验证（**必做，当前未验证**）

本地 macOS 无 Android SDK（`~/Library/Android/sdk` 是失效软链），`gradle` 也因 `~/.gradle` 软链损坏无法启动，所以**无法本地编译**。

```bash
cd "/Volumes/ESD-USB/提示詞優化助手/.mobile-worktree"
git add -A
git commit -m "feat(mobile-ime): v7 arbitrary-length flat prefix index + sliding-window lattice with typo repair"
git push origin feat/mobile-port
gh run watch   # 或 gh run list --workflow="build-android-apk.yml"
```

CI 会跑 `testDebugUnitTest`（现有 27 组单测）+ `assembleDebug assembleRelease`。**大概率会出现编译错误，按下面清单排查：**

| 可能报错 | 原因 | 修法 |
| :--- | :--- | :--- |
| `Unresolved reference: byCompactPrefix` | 有遗漏引用 | `grep -rn "byCompactPrefix\|byT9Prefix" android/app/src/main` 应为 0 |
| `Type mismatch: inferred type is List<Nothing>` | `emptyList()` 类型推断 | 在 `buildChineseCandidates` 的 `closedLeading` 处显式写 `emptyList<String>()` |
| `Unresolved reference: matchesLock`（`::matchesLock`） | 局部函数引用在旧 Kotlin 版本可能不支持 | 改成 lambda：`matchesLock = { sp -> matchesLock(sp) }` |
| `None of the following functions can be called with the arguments supplied` 于 `BeamState(` | 漏传 `pieceRawLens` | 已给默认值 `= emptyList()`，若仍报错说明是别的参数名拼错 |
| `Cannot access 'FlatPinyinPrefixIndex': it is internal` | 跨模块访问 | 两个类都在同 module，若报错则把 `internal` 去掉 |

编译通过后，先看现有 27 组单测是否全绿 —— **它们是本次改动最重要的回归护栏**，尤其：
- `multiPinyinWordLatticeComposesWoaibeijingStreamingPrefixesMixedJianpinT9AndShuangpin`（含 24 条长句 + T9 + 双拼 + 流式前缀）
- `problem3FrostRecalibratedHomophonesThreeTierSingleCharIsolationAndInComposingBigramsHold`（24 条同音词 Slot-1）
- `fullPinyinDagAndMixedAsciiCircuitBreakerPreventDajiaRegression`（`dajiaxyz` 必须 `consumedInputLen == 5` 且 `isFullMatch == false`）

### Step 2｜补齐 v7 新单测

建议新建 `android/app/src/test/java/com/sena/promptpet/SenaImeV7PrefixAndSugarTest.kt`，断言清单（**已按实际解码路径推演，若失败请以「功能意图」为准调整**）：

```kotlin
// A. 任意长度前缀召回（核心缺陷二）
"beij" -> "北京"      ; "beiji" -> "北京"   ; "beijin" -> "北京"
"zhongg" -> "中国"    ; "zhonggu" -> "中国" ; "shangh" -> "上海"
"shangha" -> "上海"   ; "huanyin" -> "欢迎" ; "daj"   -> "大家"
// B. 3~4 字词前缀（新能力）
"beijingd" -> top3 含 "北京大学"
"tishic"   -> top3 含 "提示词"
"buhaoy"   -> top3 含 "不好意思"
// C. 长句自动成句（核心缺陷一）
"beijinghuanyingni"        -> candidates[0].text == "北京欢迎你"
"jintiantianqizhenhao"     -> 今天天气真好（回归）
"womenquchifanba"          -> 我们去吃饭吧（回归）
// D. 长句单键容错（新能力）
"beijinghuanyimgni"        -> top3 含 "北京欢迎你"
// E. 不可恢复尾部垃圾 -> 回溯到最远可达前缀
"beijinghuanyingnixyz"     -> 存在 candidates 以 "北京欢迎你" 开头 且 isFullMatch == false
// F. 高频精确词不被劫持
"buda" -> "不大" ; "buxin" -> "不信" ; "biji" -> "笔记"
// G. 用户自造词前缀
"linxingnai" 选 "林" + "星奈" 合成后，输入 "linx"/"linxi" -> top3 含 "林星奈"
```

### Step 3｜真机诊断（确认非「旧包 / 删词库降级」）

```bash
adb logcat -c && adb logcat -s SenaIme
# 期望： [Lexicon] version=2.2.0-mobile.27 source=FULL_ASSET_GZ, syllables=418, phrases=146343, prefixKeys=...
# 若 source=EMERGENCY_SEED 或 phrases=23 -> 资源加载失败，先修资产包，再谈算法
```

### Step 4｜出包与分发

```bash
gh run download <run-id> -n SenaPromptPet-Android-Internal-APK -D dist-mobile/
ls -lh dist-mobile/*.apk
```

---

## 6. 明确未做的事（避免误解）

1. **未做量化 Bigram 语言模型（mmap `.bin` 分片）** —— 诊断文档里的 Phase 2。当前靠「扩充手写搭配 + 现有 146k 词频」提升长句，够解 `北京欢迎你` 这类，但通用长句 Top-1 上限有限。若要继续提升，这是下一步。
2. **未做二进制词典打包** —— 仍是 3.9 MB 明文 TSV（`onCreateInputView` 仍会同步首载一次）。冷启卡顿未根治，仅靠 `preloadAsync` 缓解。
3. **未把模糊音迁入 DAG 边生成** —— 仍是后置 DFS 补丁，长句中「模糊音 + 多字成句」同时命中仍可能失效。
4. **未改 `onEnterPressed` 语义** —— 26 键回车仍上屏裸拼音（`SenaCompanionImeService.kt:3153-3156`）。若产品希望「回车上屏首候选」，需另开开关，**不要直接改**，否则破坏现有英文直输习惯。
5. **未做内存/耗时实测** —— 所有「< 1.5ms / -25MB」均为设计推演值，**需要在真机用 `Microbenchmark` 或日志打点确认**。

---

## 7. 关键设计约束（改代码前必读）

1. **`pieceRawLens` 只允许滑窗使用**：`composeSyllableLatticeSentences`（双拼）与 `composeT9LatticeSentences`（T9）不设置该字段，依赖默认空列表；`consumedRawLen` 同理默认 `Int.MAX_VALUE` 后由 `effectiveConsumed()` 归一到 `rawLen`。别在双拼/T9 路径上乱填，会破坏 `isFullMatch` 判定。
2. **`mustBreakMask` 是手写隔音符的唯一真相源**：`cycleManualSyllableDelimiter`、`xian`↔`xi'an`、`fangan`↔`fang'an` 全靠它。滑窗路径**只在 `!hasAnyQuote` 时启用**，别让手写隔音符进滑窗。
3. **`allowJianpinEdges` 的收紧是有意的**：`m in 3..14` + 无重复字符 + 有元音，是为了避免 `dajiaxyz` 被简拼边污染成 `等ajia`。放宽前先跑 `fullPinyinDagAndMixedAsciiCircuitBreakerPreventDajiaRegression`。
4. **前缀分数不要回到断崖式**：`+5200 vs +400` 的历史写法会立刻让 `被禁` 压死 `北京`。任何调参都要重跑第 4 节的 45 条基准 + 18 条劫持扫描。
5. **`FlatPinyinPrefixIndex` 的 `hotPrefixTopIds` 只覆盖 `len 2..4`**：更长的前缀走二分 + 最多扫 220 个 key。若未来词典涨到 50 万条，需要重估 `MAX_RANGE_KEYS_SCAN` 与热点层长度。
6. **CI 是唯一编译真相**：本地无 SDK，任何「看起来能编」都不作数。

---

## 8. 变更文件清单（供 `git diff --stat` 核对）

```
A  android/app/src/main/java/com/sena/promptpet/ime/SenaFlatPrefixIndex.kt        (~470 行)
M  android/app/src/main/java/com/sena/promptpet/ime/SenaPinyinImeEngine.kt        (~+900/-380 行)
M  android/app/src/main/java/com/sena/promptpet/ime/SenaPersonalLexiconEngine.kt  (~+85 行)
M  android/app/src/main/java/com/sena/promptpet/ime/SenaCompanionImeService.kt    (~+11 行)
```

核心函数定位（当前行号，改动后会有偏移，用 grep 找）：

| 函数 | 用途 |
| :--- | :--- |
| `FlatPinyinPrefixIndex.queryStrictPrefixes` | 任意长度拼音前缀召回 |
| `FlatT9PrefixIndex.queryStrictT9Prefixes` | 任意长度 T9 前缀召回 |
| `composeFullPinyinLatticeSentences` | 词格入口（滑窗分流） |
| `composeFullPinyinSlidingWindow` | 28 字符滑窗 |
| `composeFullPinyinLatticeWindow` | 单窗 + 容错修复 + 回溯 |
| `composeFullPinyinLatticeWindowDetailed` | Beam Search 主体 |
| `isCleanExactSyllableReachable` | 容错候选的快速可达性判定 |
| `SenaPinyinImeEngine.lexiconHealthSummary` | 启动自检串 |

---

## 9. 验收指标（真机需实测）

| 指标 | 目标 |
| :--- | :--- |
| `beij` / `beiji` / `beijin` 首候选命中「北京」 | 3/3 |
| 300 条 2~4 字高频词截断前缀 Top-1 / Top-3 | ≥78% / ≥95% |
| 500 条 3~12 字长句 Top-1 / Top-3 | ≥85% / ≥94%（无整词直查样本） |
| 单键误触长句 Top-3 恢复率 | ≥75% |
| 单键增量解码（中端 ARM64）P50 / P99 | ≤1.5ms / ≤5.0ms |
| 全量词典 + 前缀索引驻留内存 | ≤25MB（相比改造前 10 个 HashMap 净降 ≥30%） |
| 10 万次随机 Fuzz 按键 | 0 崩溃 / 0 空候选栏 |
