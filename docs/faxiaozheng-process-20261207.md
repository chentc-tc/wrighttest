# 法小正我的办案验证记录 · 2026-12-07

在「法小正测试」项目使用「法小正测试环境」`cmx5l8ucw0018ae5gb8fy597q`。PC 禅道导出的「我的办案」及其后代模块共 787 条用例，其中父模块 10 条。完整用例以[原始导出](../../wrighttest平台/法小正-禅道测试用例.md#module-256)为准。本批按实际预跑结果记录，省级量刑规则、组合数据及未执行的步骤仍需补测。[项目认证刷新成功](https://test.zhihuizhengan.com/runs/cmxcqlam100g9p80173vuimsk)。

## 修正工作台检查项归属

| 模块目录 | 已迁移的检查项 |
| --- | --- |
| 官网 / 工作台 / 随手记 | #812 工作台案件筛选与地址输入 |
| 官网 / 工作台 / AI助手 | #823 核对问答历史入口及本次测试会话 |
| 官网 / 工作台 / 刑事资讯 | #813 搜索、打开结果与核对详情，#814 打开分享、复制链接和微信二维码，#814 游客从二维码地址阅读同一篇文章 |

批量移动后刷新目录，三处分别显示 1、1、3 项。「未分类」只剩原有的 `chentc`。

## 我的办案预跑与检查项安排

专用样本当事人为 `WT1207办案回归甲`，案由盗窃罪、海南省、一审。当前新建表单没有案件名称输入，提交后同一标签进入「WT1207办案回归甲_盗窃罪_一审」。案件名称可在详情基本信息中查看和编辑。原禅道称「犯罪事实」，当前 PC 页签名为「案件事实」。

| 用例与步骤 | 预跑观察及拟保存的路径 | 归属 |
| --- | --- | --- |
| #895 v6 步骤 6、9，#881 v8 步骤 1.2、2 | 按专用当事人及案由分别搜索并验证结果卡片。打开共享弹窗，在内部、微信、链接三个面板间切换并取消。验证入口与面板，未发出邀请。 | 我的办案 / 在办已办 |
| #710 v1 步骤 1–3 | 从专用案件详情打开案件事实，核对盗窃金额控件，切到案件信息再回到案件事实。 | 我的办案 / 犯罪事实 |
| #829 v6 基本信息编辑入口 | 专用案件基本信息打开编辑，案名回显，填写测试备注后取消，详情未显示该备注。 | 我的办案 / 基本信息 |
| #739、#737、#741 | 从我要阅卷依次切换文档管理、证据目录、阅卷笔录，验证各自的表头或空态。 | 我的办案 / 智能阅卷 |
| #831 v4 步骤 1、2.1 | 新样本打开我写文书，默认显示一审文书列表，核对授权委托书等模板及各阶段分类。 | 我的办案 / 文书生成 |

## 预跑发现

- #719 v2 步骤 2 的搜索清除存在差异。输入「盗窃罪」并回车，显示一张专用案件卡。点击输入框的清空图标后，输入框为空，列表仍保持一张。空值再按回车后恢复两张。另用无匹配关键词观察到「无数据」。
- #895 v6 步骤 2–4 已核对新建未填必填项提示、个人与单位展开字段、罪名搜索、承办阶段和海南受理地区。单位记录与协办分支尚未执行。
- #725 v1 步骤 2 在未填案号的专用样本中验证了自动案名。步骤 1 的旧版新建案名输入当前表单未提供。
- #735 v2 步骤 1–3、#719 v2 步骤 4.4、5.2、#895 v6 步骤 11。专用案件从详情点「结案归档」，确认后显示「成功结案」，按钮改为「撤销归档」。在「我的结案」看到同名当事人及盗窃罪；「我的档案」未出现待归档样本。结案后详情仍可访问，盗窃金额输入框未禁用，案件信息与文件完整只读条件待核。确认撤销后样本回到在办。
- #718 v2 步骤 1。在样本的案件事实中填写合成金额 3000。切到案件信息，刷新后回到案件事实，金额仍显示为 3,000。多案由切换分支待核。
- #723 v2 步骤 1。在合成金额输入后核对界面出现模拟刑期和「量刑详情」。多罪名分别计算、法律依据和文件下载待核。辩护、素材库及办案指引只核对了一审样本的入口展示和默认任务列表。

仍待验证的父模块分支包括 #764 详情头部展开和缩减，#735 文件只读和旧版待归档页，#725 创建时自定义案名和改案由后的名称保持，#723 多案由及下载，#720 多案由及情节增删，#719 多页、共享接收方及仅协办权限，#702 重开案件后更换细分情节，#699 最末犯罪构成项对齐及 #698 三种文档查看。子模块的大规模量刑数据、多人协办和涉及 AI 计费的动作仍需各自的数据条件及执行记录。这个批次的套件通过数只对应表中的五条自动化路径。

## 保存及复跑

5 项检查均已导入，起始 URL 为案件中心或专用办案详情。编辑器保存时遇到「Validation failed」或导航超时，随后用检查项目录的批量移动按子模块保存归属。刷新后「我的办案」为 5 项，五个对应子模块各 1 项。环境在[我的办案基础流程套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suites)运行时显式选择。

| 模块 | 已保存检查项 | 运行证据 |
| --- | --- | --- |
| 在办已办 | [#895 #881 在办搜索与三种共享入口](https://test.zhihuizhengan.com/tests/cmxcqvqk900ghp801b1gm0njt/edit) | [第一次运行](https://test.zhihuizhengan.com/runs/cmxcr35ah00gvp8012bzijrtf) |
| 犯罪事实 | [#710 案件事实与案件信息来回切换](https://test.zhihuizhengan.com/tests/cmxcqy2gs00gjp801x33dowle/edit) | [第一次运行](https://test.zhihuizhengan.com/runs/cmxcr35aj00gxp8010gdw6d1x) |
| 基本信息 | [#829 基本信息编辑回显及取消](https://test.zhihuizhengan.com/tests/cmxcqy2hj00glp80128egfg6b/edit) | [第一次运行](https://test.zhihuizhengan.com/runs/cmxcr35ak00gzp8017ggosaqf) |
| 智能阅卷 | [#739 #737 #741 文档管理证据目录和阅卷笔录入口](https://test.zhihuizhengan.com/tests/cmxcqy2j500gnp801ksa1pfd7/edit) | [第一次运行](https://test.zhihuizhengan.com/runs/cmxcr35al00h1p801hw2o557r) |
| 文书生成 | [#831 一审默认文书与阶段分类](https://test.zhihuizhengan.com/tests/cmxcqy2ne00gpp80177glno1u/edit) | [第一次运行](https://test.zhihuizhengan.com/runs/cmxcr35an00h3p801823zxjvp) |

[首轮套件复跑](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcr35ad00gtp801f6zf7y12)为 0/5 通过。五项均在第 2 步业务就绪断言失败。回放可见法小正游客首页，当轮未执行办案动作。

[项目认证再次刷新](https://test.zhihuizhengan.com/runs/cmxcr8ftj00h5p8017dgh82al)于 12:13:03 显示可用。[第二轮](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcr900m00h7p801dazucxqu)为 1/5 通过。[在办搜索与共享入口](https://test.zhihuizhengan.com/runs/cmxcr900p00h9p8013xaq837o)通过全部 22 步。四条直接从案件详情起步的检查第 2 步还未找到案件中心入口，其中案件事实的回放未加载出业务内容。按预跑路径处理，从已验证能加载的案件中心起步，等认证界面就绪后再打开对应详情地址。

## 最终套件结果

[最后一轮](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcrjx4d00hjp801sw4pyhjf)为 1/5 通过。下表引用该轮的逐项运行。

| 检查项 | 结果 | 最后执行步骤和观察 |
| --- | --- | --- |
| #895 #881 在办搜索与三种共享入口 | [通过](https://test.zhihuizhengan.com/runs/cmxcrjx4g00hlp801ffn06gs3) | 第 22 步通过。共享弹窗关闭，案件中心仍显示过滤后的专用办案。 |
| #710 案件事实与案件信息来回切换 | [失败](https://test.zhihuizhengan.com/runs/cmxcrjx4j00hnp8011clrz08e) | 第 8 步失败。执行器仍显示带加载遮罩的案件中心，找不到「案件事实」页签。 |
| #829 基本信息编辑回显及取消 | [失败](https://test.zhihuizhengan.com/runs/cmxcrjx4k00hpp801hgc2l9gy) | 第 8 步失败。执行器仍显示带加载遮罩的案件中心，找不到「基本信息」。 |
| #739 #737 #741 文档管理证据目录和阅卷笔录入口 | [失败](https://test.zhihuizhengan.com/runs/cmxcrjx4l00hrp801lgd1h0sl) | 第 2 步失败。原图显示业务页仍在加载。三个面板的定位调整未通过编辑器校验，本轮执行原保存版本。 |
| #831 一审默认文书与阶段分类 | [失败](https://test.zhihuizhengan.com/runs/cmxcrjx4m00htp801mpry6s19) | 第 8 步失败。执行器仍显示带加载遮罩的案件中心，找不到「我写文书」页签。 |

专用案件仍在在办列表，保留供套件复测。样本只含合成数据。

## 详情页地址与就绪复核

在案件中心点击专用卡片的编辑图标后，原标签仍在 `/#/notagsview/process/index`，新标签到达 [办案回归样本详情](https://fxz-test.zhihuizhengan.com/#/process/detail?processId=b77cb9c35a56426dab6eb7a1bcede5a9)。同一标签直接打开该地址时，先观察到 URL 命中和加载遮罩，随后才渲染实际案名和详情内容。案件中心列表与详情共用案名，因此上一轮以案名作为详情就绪条件，会将列表画面误判为可操作的详情。

复核 #710 时，新标签默认选中「案件信息」。在相同 URL 下依次切换「案件事实 → 案件信息 → 案件事实」，每次核对页签选中项及「盗窃金额（元）」或「基本信息」。#829 已重新打开并取消基本信息编辑。阅卷切换时逐次核对左侧选中项与右侧表头。#831 的「授权委托书」分布于不同阶段的模板中，同一时刻只应选择当前可见项。

四项失败检查使用同一验证顺序。在案件中心断言列表 URL，打开详情后精确断言地址和 `processId`，再验证详情头部案名、「案件信息」为选中状态、「基本信息」出现以及加载遮罩消失，最后执行各自的页签与业务断言。

[15:04 项目认证刷新](https://test.zhihuizhengan.com/runs/cmxcxcr4400ilp801ax3tdpud)后执行[地址及详情就绪复跑](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcxjlp400inp801jqznqu97)，结果 1/5 通过。#710、#829、阅卷组合及 #831 都通过第 8 步完整详情 URL 断言，随后在第 9 步详情头部案名就绪断言失败。已核对末步原图和 Trace After，回放仍是「法小正 - 案件中心」，原图显示加载遮罩内仍是列表。四项本轮均未执行详情交互，无法据此判定具体页签缺失。

[列表就绪后再跳转的复跑](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcxtdez00izp801yusr3bxr)结果仍为 1/5 通过。四项第 2 步和第 10 步分别通过列表 URL 和详情 URL 断言，首次失败均在第 11 步。该轮执行前后核对了四项保存的列表就绪步骤、完整详情 URL 及精确匹配开关。

| 检查项 | 运行结果 | 最后执行步骤 |
| --- | --- | --- |
| #895 #881 在办搜索与三种共享入口 | [通过](https://test.zhihuizhengan.com/runs/cmxcxtdf300j1p801a9yuweoo) | 第 22 步通过，验证共享弹窗关闭。 |
| #710 案件事实与案件信息来回切换 | [失败](https://test.zhihuizhengan.com/runs/cmxcxtdf500j3p801xmiian58) | 第 7–8 步确认列表卡片及无遮罩。第 10 步精确 URL 通过，第 11 步等详情头部案名超时。 |
| #829 基本信息编辑回显及取消 | [失败](https://test.zhihuizhengan.com/runs/cmxcxtdf700j5p801tnvok6xk) | 第 7–8 步确认列表卡片及无遮罩。第 10 步精确 URL 通过，第 11 步等详情头部案名超时。 |
| #739 #737 #741 文档管理证据目录和阅卷笔录入口 | [失败](https://test.zhihuizhengan.com/runs/cmxcxtdf800j7p801pd1fj5wa) | 第 7–8 步确认列表卡片及无遮罩。第 10 步精确 URL 通过，第 11 步等详情头部案名超时。 |
| #831 一审默认文书与阶段分类 | [失败](https://test.zhihuizhengan.com/runs/cmxcxtdf900j9p801ms9rhdqo) | 第 7–8 步确认列表卡片及无遮罩。第 10 步精确 URL 通过，第 11 步等详情头部案名超时。 |

最终轮已核对五项末步原图及 Trace After。#710、#829 和阅卷仍显示带加载遮罩的案件中心。#831 已显示详情页签与部分信息框架，所选案件的头部案名及数据仍未就绪，图中保留加载骨架。四项结论为详情就绪失败。

## 执行器加载问题的定位与修订

从 [#710 上次失败的 Trace](https://test.zhihuizhengan.com/runs/cmxcxtdf500j3p801xmiian58)核对顺序。第 9 步改到详情路由，第 10 步精确 URL 通过。随后已开始请求详情脚本。富文本编辑器脚本请求耗时约 9.2 秒，PDF 组件脚本在该 Trace 结束时未记录到完成响应。第 11 步以默认的 10 秒超时结束，案件中心和加载遮罩仍显示。人工浏览器点击会在新标签打开相同地址，可以看到案名和「案件信息」页面。两种运行的页面数据就绪时间应分别观察。

本次通过平台的 `.spec.ts` 导入带 `options.timeout` 的修订版，详情头部案名最多等 60 秒。保留完整 `processId` 地址断言，后续仍要求「案件信息」默认选中、基本信息出现并且遮罩消失。业务交互照旧自动执行，修订版均归到各自实际子模块。原检查及其运行历史保留。

[#710 单项验证](https://test.zhihuizhengan.com/runs/cmxcygbd500jfp801bsm5mzgm)通过 26/26 步。第 11 步详情案名用时 8.03 秒，第 15、19、23 步确实切换页签。末步原图和 Trace After 中可以看到真实详情页的「盗窃金额」和「减轻情节」。

[修订后的第一轮套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcyldm500jnp801x69llq6e)为 4/5 通过。[#710](https://test.zhihuizhengan.com/runs/cmxcyldm900jrp801b60r3rwj)和 [#829](https://test.zhihuizhengan.com/runs/cmxcyldma00jtp801k878b46k)并行执行时，详情页案名断言分别等待了 19.2 和 16.9 秒后通过。原来的 10 秒限制会先结束这两次运行。阅卷流程在详情加载完成并打开「我要阅卷」后，走到第 18 步的「证据目录」点击。该步 Trace After 中三个菜单节点的文本两侧各有一个空格，导致原来的首尾锚定正则匹配不到控件。修订为用可见名称的精确文本匹配，限定在阅卷菜单及对应选中卡片范围。

### 本次修订版的最终结果

[我的办案基础流程套件最终运行](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxcysg6y00jzp801ihb5oh7w)在法小正测试环境 **5/5 通过**。现有套件成员已换成四个详情就绪修订版和原来的在办搜索与共享检查。旧版四个检查及其运行历史留在原模块。

| 所属子模块 | 运行结果 | 验证内容 |
| --- | --- | --- |
| 在办已办 | [通过](https://test.zhihuizhengan.com/runs/cmxcysg7100k1p801w15al3rr) | 搜索及共享入口，打开和关闭弹窗。 |
| 犯罪事实 | [通过](https://test.zhihuizhengan.com/runs/cmxcysg7200k3p801pog6mwba) | 详情就绪后真实切换案件事实、案件信息并回到案件事实。 |
| 基本信息 | [通过](https://test.zhihuizhengan.com/runs/cmxcysg7300k5p801scvs4gw0) | 进入基本信息编辑，回显案名，填写后取消。 |
| 智能阅卷 | [通过](https://test.zhihuizhengan.com/runs/cmxcysg7500k7p801p2pli5oh) | 依次切换证据目录、阅卷笔录和文档管理，核对相应内容。 |
| 文书生成 | [通过](https://test.zhihuizhengan.com/runs/cmxcysg7600k9p801bldrrt76) | 打开我写文书，核对阶段分类和当期可见模板。 |

最终轮五项分别执行到第 22、26、24、29、27 步并通过。#710 和 #829 的详情头部案名分别在 19.4 秒和 19.7 秒后出现。已逐项核对末步原图及 Trace After，确认是无遮挡的在办列表、案件事实、基本信息、阅卷文档管理和一审文书页面。
