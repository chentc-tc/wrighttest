# 法小正测试进度勾选表

进度快照更新于 2026-12-08（北京时间）。模块、层级和用例数采用禅道导出，链接指向仓库内的对应模块。自动化统计沿用已核实的当前检查结果。 [禅道模块索引](./法小正-禅道测试用例/README.md) · [WrightTest 检查项目录](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/checks) · [验证记录索引](../faxiaozheng-check-verification.zh-CN.md)

检查项打勾表示该条列出的范围已通过或已人工验证。模块的勾选只代表本模块已纳入的自动化检查全部通过，各子模块单独统计。未勾选条目注明失败、前置阻塞或待验证。一个禅道用例可对应多个检查项，人工补测、历史版本和试验副本不计入自动化通过数。

12 月 8 日按规范复核了 #895 专用项之外的 42 个已保存检查，直接映射 21 条禅道用例、165 个主步骤。修订前配置完整 10 步、部分覆盖 43 步、缺失 112 步。按源步骤登记了分支、配置和缺口。 [逐步覆盖审计](../faxiaozheng-step-coverage-audit.zh-CN.md)

同日修订并复测了工作台和资讯点击跳转、会员购买入口、在办样本、卷宗操作及文书检查。下表保留原批次统计，当前模块结果见各节。 [缺口修订记录](../faxiaozheng-step-coverage-audit.zh-CN.md#2026-12-08-缺口修订记录)

## 进度总览

**38 个自动化检查项中，33 项有通过证据，5 项尚未通过。**

| 禅道父模块 | 本模块及子模块通过数 | 状态说明 |
| --- | ---: | --- |
| [官网](#官网) | 3/3 | 首页、会员和关于我们各通过一项。 |
| [登录页](#登录页) | 1/1 | 现有登录认证检查通过，其余三个用例待测。 |
| [工作台](#工作台) | 13/15 | 主模块 8/10 有通过证据，随手记、AI助手和刑事资讯独立复跑 5/5。 |
| [我的谈案](#我的谈案) | 5/5 | 基础流程通过，其余用例和分支待补。 |
| [我的办案](#我的办案) | 11/14 | 原批次统计。修订后的基础套件同轮 6/6，#831 一审已通过 14 份正文检查，空态提示文案仍有差异。 |

## 官网

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-267)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #886 首页登录入口与功能轮播。 [检查项](https://test.zhihuizhengan.com/tests/cmx5kwama000gae5gnyf8os5e/edit)
- [ ] 原步骤 3–5 仍缺自动轮播、悬停暂停、图片内容和核心优势、合作律所图的自动化验证。 [逐步审计](../faxiaozheng-step-coverage-audit.zh-CN.md#case-886)

### 官网 / 会员

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-268)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #891 套餐与购买入口。 [检查项](https://test.zhihuizhengan.com/tests/cmx5kwan5000iae5g3glza4uw/edit)
- [x] #891 已实际点击「立即购买」，核对手机号和短信验证码登录弹窗以及取消关闭，14 步通过。续费、首次购买及购买后跳转待具备相应测试条件。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe6094v0019o7015y60xt6r)

### 官网 / 关于我们

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-269)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #892 主要内容展示。 [检查项](https://test.zhihuizhengan.com/tests/cmx5kwanw000kae5go6luhp8y/edit)

## 登录页

[禅道用例（本模块 4 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-266)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #887 账号登录与可复用登录状态。 [认证运行](https://test.zhihuizhengan.com/runs/cmxcydete00jbp801q61t6d2s)

- [ ] #939 购买、#889 账号注册、#888 忘记密码待验证。

## 工作台

主模块按各检查项的通过记录勾选。最近主套件整组运行 4/10，部分检查在登录后引导或弹窗处中断。子模块独立复跑 5/5。 [工作台主套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxd25oqr00ndp8019te8ddg7) · [工作台子模块套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxd23fhm00mzp801onlcb74x) · [逐项验证记录](../faxiaozheng-workbench-20261207.md)

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-249)

- [ ] 本模块自动化检查 **8/10 有通过证据**。
  - [x] #893 工作台问候栏、当前账号与标语。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd25oqz00nfp801bz2h14w0)
  - [x] #893 四类数量、新建卡片、已有档案与结案上限。实际点「查看更多」并在新标签核对档案管理地址、标题和分页，40 步通过。 [修订后单项运行](https://test.zhihuizhengan.com/runs/cmxe7m82e003xo701ddx3ontn)
  - [ ] #893 快捷操作侧栏。现有侧栏显示「利息」「律师费」「诉讼费」，仍缺「新建案件」「新建日程」。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd25or300nhp801ew4ebifa)
  - [x] #893 消息展开、收起、未读数及「更多」。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd25or400njp8010ml13m8i)
  - [x] #893 工作台刑事资讯及「更多」。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd25or600nlp801fch2h66o)
  - [ ] #893 谈案空态与新建表单。已有 1 条原有谈案，测试环境席位已满，暂时无法新建零谈案账号。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd25or700nnp801bplj3oae)
  - [x] #893 办案卡片、更多菜单及分享取消。修复双卡片定位歧义后 21 步通过。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd25ora00npp801bjsrhch8)
  - [x] #893 结案卡片、空目录预览及「去编辑」。独立复跑 25 步通过。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd2iuu400ojp801u6x7gbja)
  - [x] #893 日程空态、新增取消及「更多」。独立复跑 21 步通过。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd2gsxs00ofp801yxsqirn0)
  - [x] #893 新建办案表单与新建谈案跳转。独立复跑 19 步通过。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd2iv7r00olp80134cmtito)

- [x] 人工补测 · 四类案件计数与案件中心对照，专用谈案转办与删除，长备注和长案由省略，窄屏快捷按钮换行。
- [ ] 产品差异 · 12 条档案全部显示且无「查看更多」，6 条日程只显示 5 条，红色日程标签显示蓝点，谈案卡片悬浮为绿框。当前账号已有档案，空档案分支待用专用账号复跑。
- [x] 新建谈案、日程更多、消息更多、资讯更多已实际点开新标签并核对目标地址和标题。工作台办案卡片换为当前在办样本，21 步通过。 [新标签修订及运行](../faxiaozheng-step-coverage-audit.zh-CN.md#2026-12-08-缺口修订记录) · [卡片运行](https://test.zhihuizhengan.com/runs/cmxe6qmvr001fo701gh4sh0qh)
- [x] #893 刑事资讯 Copy 无套件或定时引用，已按授权清理。

### 工作台 / 随手记

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-270)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #812 案件筛选与地址输入入口。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd23fhp00n1p801zyv2tbej)

- [x] 人工补测 · 专用笔记新增、编辑和删除，关联案件筛选与时间回显，面板最多显示 20 条，「查看全部」显示 21 条。
- [ ] 搜索「海口人民公园」仍持续加载且未返回候选，地址选择、修改和移除待验证。

### 工作台 / AI助手

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-272)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #823 问答历史入口与测试会话。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd23fhu00n7p8010x8l8zym)

- [ ] 停止生成、重新生成和积分不足等分支待验证。

### 工作台 / 刑事资讯

[禅道用例（本模块 2 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-237)

- [x] 本模块自动化检查 **3/3 通过**。
  - [x] #813 搜索、实际点击文章并在新标签页核对文章 ID、来源和原文链接。Chromium 15/15 步通过。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe76ge10031o701h1qgbgfm)
  - [x] #814 打开分享、复制链接及微信二维码。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd23fht00n5p801wb2cc2s6)
  - [x] #814 游客通过二维码地址阅读同一篇文章。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd23fhv00n9p801i1m8q9r1)

- [x] 人工补测 · 热榜阅读量抽样对照，榜首和相关资讯跳转，点赞、收藏、关注切换及恢复。
- [ ] 微信真机扫码等分享分支待验证。

## 我的谈案

本批基础流程覆盖五项检查。 [套件运行](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmx8s3lp10015p80141fyfwzb) · [逐项验证记录](../faxiaozheng-discuss-20261204.md)

[禅道用例（本模块 2 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-273)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #1498 基本信息五字段与取消 [运行记录](https://test.zhihuizhengan.com/runs/cmx8s3lp30017p8011553d9id)

- [ ] #898 谈案列表页暂无独立检查项。其余分支及部分 Trace After 证据见逐项记录。

### 我的谈案 / 谈案PPT

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-331)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #1526 模板示例与已保存列表空态 [运行记录](https://test.zhihuizhengan.com/runs/cmx8s3lp6001bp80141bmacyq)

### 我的谈案 / 我要量刑

[禅道用例（本模块 3 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-360)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #1499 单条量刑的对比提示 [运行记录](https://test.zhihuizhengan.com/runs/cmx8s3lp40019p801v1f72ttl)

- [ ] #1500 数罪并罚、#967 预测报告暂无独立检查项。

### 我的谈案 / AI问答

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-361)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #1505 四类推荐问题切换 [运行记录](https://test.zhihuizhengan.com/runs/cmx8s3lp7001dp801zra46jes)

### 我的谈案 / 我要会见

[禅道用例（本模块 2 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-362)

- [x] 本模块自动化检查 **1/1 通过**。
  - [x] #1509 会见文书、10 问要求及生成笔录入口 [运行记录](https://test.zhihuizhengan.com/runs/cmx8s3lp8001fp801yv99diuk)

- [ ] #1512 会见笔录暂无独立检查项。

## 我的办案

2026-12-08 13:27 的 Chromium 独立套件覆盖父模块及八个子模块的代表路径，同一轮 **10/10 项、223/223 步通过**。新增 9 项，目录共 29 项。已逐步登记 32 条禅道用例、286 个主步骤和未验收分支。 [本轮套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxe9c72s005ro7019zi1bc0r) · [我的办案逐步覆盖](../faxiaozheng-my-cases-coverage.zh-CN.md)

基础流程加入 #739 真实文件检查后，在同一轮 Chromium 独立执行中 6/6 通过。#710 的禅道归属是「我的办案」父模块。平台保存目录为「我的办案 / 犯罪事实」。 [修订后套件运行](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxe6y1xt002lo701919gzc6q) · [逐项验证记录](../faxiaozheng-process-20261207.md)

[禅道用例（本模块 10 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-256)

- [x] #764 实际点击案件头部展开与收起，核对元信息显隐。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c72w005to701e81458mh)
- [x] 父模块的 #710 有通过证据，平台归入犯罪事实。
  - [x] #710 实际切换「案件事实 → 案件信息 → 案件事实」 [运行记录](https://test.zhihuizhengan.com/runs/cmxcysg7200k3p801pog6mwba)

- [x] 人工补测 · 专用案件新建、搜索、结案和撤销结案。
- [ ] 产品差异 · 清空搜索后列表需再按回车才恢复，结案后盗窃金额输入框仍可编辑。父模块其他分支见逐项记录。

### 我的办案 / 在办已办

[禅道用例（本模块 2 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-263)

- [x] #895 / #881 按当事人、案由搜索并实际切换三种共享入口。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c73j0069o701b9g6w5rx)
  - [ ] #895 v6 在办案件列表页 2026-12-08 11:27 Chromium 独立套件同一轮 6/6 项、261/261 步通过。卡片和编辑各实际点击并核对新标签中的同一案件。创建日期、协办、罪名购买状态、案由颜色与布局、地区默认值及邀请收发仍有待补或待确认子项。 [本次套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxe51k17000lo7019gatvoqs) · [逐项覆盖与运行证据](../faxiaozheng-895-coverage.zh-CN.md#2026-12-08-1127-chromium-独立套件完整复跑)

- [ ] 多人协办、邀请接收和协办权限等分支待验证。

### 我的办案 / 智能阅卷

[禅道用例（本模块 9 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-255)

- [x] 本模块 3 项已有通过证据。
  - [x] #739 / #737 / #741 切换文档管理、证据目录与阅卷笔录。 [同轮运行](https://test.zhihuizhengan.com/runs/cmxe6y1yd002to7019y6rq4ph)
  - [x] #739 搜索空结果与命中、点击真实 PDF 并核对对应案件和卷宗详情。 [同轮运行](https://test.zhihuizhengan.com/runs/cmxe6y1yp002xo701i0z2sti2)
  - [x] #738 点开合成卷宗，首次点击标记后核对证据类型提示并取消。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c73f0065o7014c7lu4er)

- [x] 人工补测 · 用独立虚构案件实际上传两份测试 PDF，将临时 PDF 重命名并删除后复核保留文件。
- [ ] #739 点击下载后打开内网地址的 `welcome.jsp`，未取得 PDF。#737 无目录样本上传后仍显示「共 0 条」。#737、#741 其他筛选、编辑、导出及页码跳转分支继续待补。 [逐步审计与本次修订](../faxiaozheng-step-coverage-audit.zh-CN.md#2026-12-08-缺口修订记录)

### 我的办案 / 犯罪事实

[禅道用例（本模块 2 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-262)

- [x] #718 实际编辑案件事实金额、切换页签、刷新回读并恢复样本值。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c730005xo701litlhp9h)
- [ ] #718 多案由切换和 #830 其他分支待补测。

### 我的办案 / 基本信息

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-261)

- [x] 本模块 2 项已有通过证据。
  - [x] #829 进入编辑、核对回显并取消 [运行记录](https://test.zhihuizhengan.com/runs/cmxcysg7300k5p801scvs4gw0)
  - [x] #829 实际修改备注、保存、重新打开并核对保存结果。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c73h0067o701qosvj1us)
- [x] 套件引用保留版。#829 已改用在办样本，实际点卡片和编辑按钮，核对回显与取消。未引用的重复旧项已按授权清理。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe6r5xw001no701j6y9po2f)
- [ ] 备注以外的字段回读、当事人、阶段及办理人员操作待补。 [逐步覆盖](../faxiaozheng-my-cases-coverage.zh-CN.md#case-829)

### 我的办案 / 文书生成

[禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-235)

- [ ] #831「我写文书」v4 共 15 个主步骤。去重后的十项独立套件同轮 8/10，六阶段共 54 份模板均有实际点击和正文断言证据。 [十项套件](https://test.zhihuizhengan.com/projects/cmx5kq3jk000cae5g2e5k3jn6/suite-runs/cmxe7ahzo0037o701nburxb13) · [逐项验证记录](../faxiaozheng-process-20261207.md#2026-12-08-逐步覆盖修订复跑)
  - [x] 序号 1 八个文书选项。 [运行记录](https://test.zhihuizhengan.com/runs/cmxd3b9go00p7p80104hddr8s)
  - [x] 序号 2.1 无文书时默认选中案件阶段。序号 2.2 有文书时默认选中「已生成」。 [无文书运行](https://test.zhihuizhengan.com/runs/cmxd3b9gq00p9p801h2o6jrz3) · [有文书运行](https://test.zhihuizhengan.com/runs/cmxe9c73b0063o701eghr0h3x)
  - [ ] 序号 3 双框查询通过，当前原图显示「暂无相关搜索结果」，依禅道要求断言「暂无相关搜索内容」失败。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe7ai0l003do701d8i2ocjz) · [空态原图](https://test.zhihuizhengan.com/runs/cmxe7ai0l003do701d8i2ocjz/artifacts/screenshot/28)
  - [x] 序号 5、6.3 实际点击 AI 辩护词入口，跟随新标签并核对提示文字。位置及生成分支另见逐项验证记录。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe6vrxt0025o701wqj04suj)
  - [x] 序号 7–12 六阶段模板目录，实际切换各阶段并核对选中项、模板名称和数量。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe6vrxu0027o701ce8axes0)
  - [x] 序号 7 侦查，实际切换至侦查后等待目标卡片，13/13 份文书实际点击并核对正文。 [修订后单项运行](https://test.zhihuizhengan.com/runs/cmxe78z8h0033o701zufvhgbx)
  - [x] 序号 8 审查起诉，11/11 份文书实际点击并通过正文断言。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe6vrxw002bo7016oehvk53)
  - [x] 序号 9 一审，14/14 份文书实际点击并通过正文断言。 [修订后运行](https://test.zhihuizhengan.com/runs/cmxe6vrxx002do701jve07qes)
  - [x] 序号 10 二审，实际切换至二审后等待模板，11/11 份文书实际点击并通过正文断言。本次单项 67/67 步通过。 [修订后单项运行](https://test.zhihuizhengan.com/runs/cmxe7lhpx003vo701h4tg663x)
  - [x] 序号 11 和 12，执行 2/2、申诉 3/3 份文书实际点击并通过正文断言。 [修订后单项运行](https://test.zhihuizhengan.com/runs/cmxe6xe3u002jo701buliot2j)
  - [x] 已生成文书实际点开编辑，刷新后核对保存的正文和具名副本。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c73b0063o701eghr0h3x)
  - [ ] 另存副本正文一致性、删除和下载分支待补。 [逐步覆盖](../faxiaozheng-my-cases-coverage.zh-CN.md#case-831)

### 我的办案 / 量刑模拟

- [ ] 通用流程与省级用例待纳入。 [禅道用例（本模块 24 条）](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/00-%E9%80%9A%E7%94%A8.md#module-260)

<details>
<summary>量刑模拟子模块</summary>

- [ ] [通用罪名](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/00-%E9%80%9A%E7%94%A8.md#module-316) · 30 条。
- [ ] [通用公式与内容](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/00-%E9%80%9A%E7%94%A8.md#module-346) · 3 条。
- [ ] [海南](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/06-%E5%8D%8E%E5%8D%97.md#module-314) · 24 条。
- [ ] [浙江](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/03-%E4%B8%8A%E6%B5%B7%E6%B1%9F%E8%8B%8F%E6%B5%99%E6%B1%9F.md#module-315) · 18 条。
- [ ] [北京](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/01-%E5%8D%8E%E5%8C%97.md#module-317) · 26 条。
- [ ] [陕西](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/09-%E9%99%95%E8%A5%BF%E7%94%98%E8%82%83%E5%AE%81%E5%A4%8F.md#module-318) · 23 条。
- [ ] [福建](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/04-%E5%AE%89%E5%BE%BD%E7%A6%8F%E5%BB%BA%E6%B1%9F%E8%A5%BF%E5%B1%B1%E4%B8%9C.md#module-319) · 20 条。
- [ ] [四川](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/07-%E5%9B%9B%E5%B7%9D%E9%87%8D%E5%BA%86.md#module-320) · 22 条。
- [ ] [安徽](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/04-%E5%AE%89%E5%BE%BD%E7%A6%8F%E5%BB%BA%E6%B1%9F%E8%A5%BF%E5%B1%B1%E4%B8%9C.md#module-329) · 23 条。
- [ ] [上海](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/03-%E4%B8%8A%E6%B5%B7%E6%B1%9F%E8%8B%8F%E6%B5%99%E6%B1%9F.md#module-334) · 23 条。
- [ ] [云南](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/08-%E4%BA%91%E5%8D%97%E8%B4%B5%E5%B7%9E%E8%A5%BF%E8%97%8F.md#module-335) · 23 条。
- [ ] [天津](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/01-%E5%8D%8E%E5%8C%97.md#module-336) · 22 条。
- [ ] [广东](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/06-%E5%8D%8E%E5%8D%97.md#module-337) · 23 条。
- [ ] [新疆](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/10-%E9%9D%92%E6%B5%B7%E6%96%B0%E7%96%86.md#module-338) · 23 条。
- [ ] [江西](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/04-%E5%AE%89%E5%BE%BD%E7%A6%8F%E5%BB%BA%E6%B1%9F%E8%A5%BF%E5%B1%B1%E4%B8%9C.md#module-339) · 23 条。
- [ ] [湖北](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/05-%E5%8D%8E%E4%B8%AD.md#module-340) · 23 条。
- [ ] [青海](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/10-%E9%9D%92%E6%B5%B7%E6%96%B0%E7%96%86.md#module-341) · 23 条。
- [ ] [辽宁](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/02-%E4%B8%9C%E5%8C%97.md#module-342) · 23 条。
- [ ] [宁夏](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/09-%E9%99%95%E8%A5%BF%E7%94%98%E8%82%83%E5%AE%81%E5%A4%8F.md#module-343) · 23 条。
- [ ] [甘肃](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/09-%E9%99%95%E8%A5%BF%E7%94%98%E8%82%83%E5%AE%81%E5%A4%8F.md#module-344) · 23 条。
- [ ] [山东](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/04-%E5%AE%89%E5%BE%BD%E7%A6%8F%E5%BB%BA%E6%B1%9F%E8%A5%BF%E5%B1%B1%E4%B8%9C.md#module-347) · 23 条。
- [ ] [吉林](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/02-%E4%B8%9C%E5%8C%97.md#module-348) · 22 条。
- [ ] [湖南](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/05-%E5%8D%8E%E4%B8%AD.md#module-349) · 23 条。
- [ ] [广西](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/06-%E5%8D%8E%E5%8D%97.md#module-350) · 23 条。
- [ ] [河南](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/05-%E5%8D%8E%E4%B8%AD.md#module-351) · 23 条。
- [ ] [西藏](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/08-%E4%BA%91%E5%8D%97%E8%B4%B5%E5%B7%9E%E8%A5%BF%E8%97%8F.md#module-352) · 23 条。
- [ ] [河北](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/01-%E5%8D%8E%E5%8C%97.md#module-353) · 20 条。
- [ ] [山西](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/01-%E5%8D%8E%E5%8C%97.md#module-354) · 23 条。
- [ ] [贵州](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/08-%E4%BA%91%E5%8D%97%E8%B4%B5%E5%B7%9E%E8%A5%BF%E8%97%8F.md#module-355) · 21 条。
- [ ] [重庆](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/07-%E5%9B%9B%E5%B7%9D%E9%87%8D%E5%BA%86.md#module-356) · 20 条。
- [ ] [内蒙古](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/01-%E5%8D%8E%E5%8C%97.md#module-357) · 23 条。
- [ ] [黑龙江](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/02-%E4%B8%9C%E5%8C%97.md#module-358) · 23 条。
- [ ] [江苏](./法小正-禅道测试用例/%E9%87%8F%E5%88%91%E6%A8%A1%E6%8B%9F/03-%E4%B8%8A%E6%B5%B7%E6%B1%9F%E8%8B%8F%E6%B5%99%E6%B1%9F.md#module-359) · 23 条。

</details>

### 我的办案 / 辩护策略

- [x] #724 实际点开罪轻辩护，核对案件罪名、目标页和犯罪事实字段。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c72z005vo701r5ytydqu)
- [ ] 轻罪选择、多案由、细则和推荐规则等分支待补。 [禅道用例（本模块 4 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-248)

### 我的办案 / 办案指引

- [x] #833 实际输入任务名并搜索，核对目标任务组和任务。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c73k006bo701woipa0gb)
- [x] #834 实际打开任务、勾选并恢复检查项、筛选只看评论。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c7370061o701tiz72yu7)
- [ ] 任务组拖拽、跨账号负责人通知、附件和其余操作待补。 [禅道用例（本模块 2 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-259)

### 我的办案 / 素材库

- [x] #839 实际从无罪辩护进入素材库，核对备忘录归属的分类与内容。 [本轮运行](https://test.zhihuizhengan.com/runs/cmxe9c731005zo701mh8rrwkw)
- [ ] 其他辩护策略和案由的素材分类、引用状态回写、删除和生成辩护词待补。 [禅道用例（本模块 1 条）](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-247)

## 其他禅道模块

以下模块尚无本表记录的独立验收结果。从工作台验证过的入口和联动已列在工作台对应条目。

- [ ] [结案/档案](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-254) · 5 条。
- [ ] [法律检索](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-236) · 4 条。
- [ ] [案例检索](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-245) · 4 条。
- [ ] [实用工具](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-241) · 9 条。
- [ ] [日程管理](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-253) · 2 条。
- [ ] [消息中心](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-251) · 2 条。
- [ ] [系统模块](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-238) · 4 条。
  - [ ] [个人中心](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-239) · 2 条。
  - [ ] [系统设置](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-240) · 4 条。
  - [ ] [问题反馈](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-252) · 1 条。
  - [ ] [订购服务](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-242) · 9 条。
  - [ ] [客服](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-271) · 1 条。
- [ ] [知识库](./法小正-禅道测试用例/01-Web%E4%B8%9A%E5%8A%A1.md#module-264) · 1 条。
- [ ] 版本更新测试用
  - [ ] [3.2.5](./法小正-禅道测试用例/05-%E7%89%88%E6%9C%AC%E5%9B%9E%E5%BD%92.md#module-328) · 12 条。
  - [ ] [3.2.5.5](./法小正-禅道测试用例/05-%E7%89%88%E6%9C%AC%E5%9B%9E%E5%BD%92.md#module-330) · 19 条。
  - [ ] [3.2.7](./法小正-禅道测试用例/05-%E7%89%88%E6%9C%AC%E5%9B%9E%E5%BD%92.md#module-333) · 3 条。
- [ ] 法小正AI
  - [ ] [法小正AI](./法小正-禅道测试用例/02-%E6%B3%95%E5%B0%8F%E6%AD%A3AI.md#module-364) · 1 条。
  - [ ] [法律研究](./法小正-禅道测试用例/02-%E6%B3%95%E5%B0%8F%E6%AD%A3AI.md#module-365) · 3 条。
  - [ ] [智能阅卷](./法小正-禅道测试用例/02-%E6%B3%95%E5%B0%8F%E6%AD%A3AI.md#module-367) · 4 条。
  - [ ] [文书制作](./法小正-禅道测试用例/02-%E6%B3%95%E5%B0%8F%E6%AD%A3AI.md#module-369) · 1 条。
  - [ ] [案件](./法小正-禅道测试用例/02-%E6%B3%95%E5%B0%8F%E6%AD%A3AI.md#module-370) · 2 条。
  - [ ] [通用组件](./法小正-禅道测试用例/02-%E6%B3%95%E5%B0%8F%E6%AD%A3AI.md#module-371) · 3 条。
- [ ] 小程序
  - [ ] [登录/注册](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-274) · 1 条。
  - [ ] [工作台](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-275) · 3 条。
    - [ ] [日程管理](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-283) · 1 条。
    - [ ] [消息提醒](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-284) · 1 条。
    - [ ] [AI助手](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-285) · 1 条。
  - [ ] 用户中心
    - [ ] [系统管理](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-286) · 1 条。
    - [ ] [账号设置](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-287) · 1 条。
    - [ ] [问题反馈](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-288) · 1 条。
    - [ ] [订购服务](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-289) · 1 条。
    - [ ] [邀请](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-290) · 1 条。
    - [ ] [客服](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-291) · 1 条。
  - [ ] [案件中心](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-277) · 1 条。
    - [ ] [在办已办](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-293) · 2 条。
    - [ ] [基本信息](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-294) · 1 条。
    - [ ] [阅卷系统](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-295) · 1 条。
    - [ ] [犯罪事实](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-296) · 1 条。
    - [ ] [开始辩护](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-298) · 1 条。
    - [ ] [办案指引](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-300) · 2 条。
  - [ ] 检索
    - [ ] [法律检索](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-301) · 2 条。
    - [ ] [案例检索](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-302) · 2 条。
  - [ ] [法律资讯](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-281) · 1 条。
  - [ ] [实用工具](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-282) · 7 条。
  - [ ] [未分配模块](./法小正-禅道测试用例/03-%E5%B0%8F%E7%A8%8B%E5%BA%8F.md#module-branch-30) · 2 条。
- [ ] 运营平台
  - [ ] [数据分析](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-303) · 2 条。
  - [ ] [客户管理](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-304) · 4 条。
  - [ ] [套餐管理](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-305) · 4 条。
  - [ ] [优惠券管理](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-306) · 2 条。
  - [ ] [订单查询](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-307) · 2 条。
  - [ ] [意见反馈](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-308) · 1 条。
  - [ ] [短信发送](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-309) · 1 条。
  - [ ] [帮助中心](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-310) · 2 条。
  - [ ] [法律法规](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-311) · 3 条。
  - [ ] [开具发票](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-312) · 1 条。
  - [ ] [代理管理](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-313) · 1 条。
  - [ ] [PPT模板](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-326) · 1 条。
  - [ ] [未分配模块](./法小正-禅道测试用例/04-%E8%BF%90%E8%90%A5%E5%B9%B3%E5%8F%B0.md#module-branch-31) · 1 条。
- [ ] [未分配模块](./法小正-禅道测试用例/06-%E6%9C%AA%E5%88%86%E9%85%8D%E4%B8%8E%E5%88%91%E6%9C%9F%E6%B5%8B%E8%AF%95.md#module-branch-0) · 30 条。
- [ ] 刑期测试
  - [ ] [未分配模块](./法小正-禅道测试用例/06-%E6%9C%AA%E5%88%86%E9%85%8D%E4%B8%8E%E5%88%91%E6%9C%9F%E6%B5%8B%E8%AF%95.md#module-branch-32) · 5 条。

## WrightTest 历史版本与未分类试验项

- 4 个历史版办案检查及其运行记录保留在平台，当前套件使用已通过的修订版。 [办案修订记录](../faxiaozheng-process-20261207.md#本次修订版的最终结果)
- 工作台四类案件旧综合检查无套件和定时引用，已按授权删除该项及 18 次历史运行。主套件沿用四类案件展示检查与独立谈案空态检查。
- [ ] 未分类 · chentc，尚未运行（与禅道「未分配模块」分开记录）。 [检查项](https://test.zhihuizhengan.com/tests/cmx787c9n0001aeyo2ax2l6mc/edit)


