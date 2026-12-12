# 起造 · 校园工坊交付智能体

上传 STL，告诉起造哪几件要先拿去试装、还有多少时间和预算。它会读取学校打印服务公布的接单条件，并调用 PrusaSlicer 比较排盘。机器晚开或中途停机时，可以按已验收件数重新安排。打印和正式下单由工坊及学校原有服务完成。

**[直接试用起造（HTTPS）](https://120.26.65.45:80/)**。请保留地址中的端口号。2026-12-12 在正式入口用桌面及 390 像素宽移动视口完成原版上传、对话、误传同版拦截、新版上传与重新排程。实际交我办内嵌入口仍需专区上架后核对。

**队友从这里开始**：[决赛评分与工作计划](docs/finals.md) · [工坊调研与对照试验](docs/pilot.md) · [给队友 AI 的评审任务](docs/review.md)

## 无需准备文件的试装体验

打开网页，点“用试装框开始”。服务会读取实际 STL、测量中心开口，再比较同一台设备满盘加工与先试一件的工期。改动插片宽度也可以检查间隙。点击“向智能体反馈试装失败”，待模型选中换版工具后，载入 11 mm 新版或选择自己的文件。确认余盘状态并重排。若试装成功，点“试装通过，登记首件”，填入已花费用和剩余时间后计算余件。

上传自己的文件时，勾选“只先打一件，试装通过再开余盘”才会限制首盘。开启后采用同机顺序排盘，预留试装和换盘时间，界面提供人工确认步骤。样机估时假定设备可继续使用。需要重新排队时请更新设备等待时间。起造没有替工坊停机或下单的权限。

## 本机运行

安装 Python 3.10 或更高版本，以及 [PrusaSlicer](https://github.com/prusa3d/PrusaSlicer/releases/tag/version_2.9.4)。在仓库根目录打开 PowerShell，把第一行换成本机可执行文件的位置。

```powershell
$env:QIZAO_SLICER = 'C:\Program Files\Prusa3D\PrusaSlicer\prusa-slicer-console.exe'
python -X utf8 -m qizao.server
```

浏览器打开 http://127.0.0.1:8796/ 。可以直接上传自己的 STL。仓库里也有一个[可下载的示例支架](qizao/quick-site/dist/showcase-stand.stl)。校内模型可用时运行 `qizao/start-sjtu.ps1`；其他兼容服务在服务端设置 `QIZAO_MODEL_URL`（完整聊天接口）、`QIZAO_MODEL_NAME`、`QIZAO_MODEL_KEY`。无凭据时可以独立验证切片和排程。密钥由操作者在运行环境提供。

## 从一个任务读懂代码

1. [前端](qizao/web/app.js)采集模型文件、需求和确认动作。[智能体后端](qizao/server.py)负责解析需求、选择工具和生成供用户确认的调整。
2. [切片和排程](qizao/engine.py)测量不同盘型，比较首批期限、总交期和预算。[校园数据接入](qizao/campus.py)读取公开地点的队列、材料和开放时间。地点级排队数量不足以确定单台机器还有多久可用。
3. [样例设备参数](qizao/resources.example.json)用于演示。工程版与[浏览器回放版](qizao/quick-site/dist)共存；后者使用样盘记录。实际模型调用和任意文件切片请从工程版入口验证。

## 复核

在仓库根目录运行。第一项需要先启动服务，其余三项可以单独执行。

```text
python -X utf8 -m qizao.check_demo
python -X utf8 -m qizao.check_agent
python -X utf8 -m qizao.check_campus
node qizao/quick-site/check.mjs
```

2026-12-03 在 Windows 上复跑：29 个 HTTP 场景通过；9 个智能体场景使用测试模型端点和真实切片器通过；校园测试读到上游响应；浏览器回放逻辑测试通过。相同演示设备条件下，一组分盘方案把预计首批交付从第 166 分钟提前至第 116 分钟。[本次运行记录](qizao/demo-evidence.json)

仓库提供 [Dockerfile](qizao/Dockerfile)。交我办专区上架、手机端验收、实际工坊交付和生产环境模型调用各自需要独立验证。

## 复现首件试装失败与换版

[原版 STL，9 mm 开口](examples/fit/frame-opening-9mm.stl) · [新版 STL，11 mm 开口](examples/fit/frame-opening-11mm.stl)。两个自制试装框外形都是 28 × 22 × 4 mm，用于模拟宽 10 mm 的插片，未进行实物打印。

1. 上传原版，设置 6 件、60 元、全量期限 360 分钟。选中只先打一件，试装预留 15 分钟，首批选 1 件。点击“运行切片并比较”。
2. 在工坊智能体中输入“第一件试装尺寸不对，剩下五件还没开工，我要上传新版重新排”，点“让智能体分析”。
3. 上传新版，选择“只打原单余下 5 件”，填写首件实际花费和剩余时间。若仍需分批取件，填新版首批期限。确认工坊余盘尚未开打，点击重新切片。
4. 核对新路线并导出 JSON。首件计入已花费用、合格件数为零。若任务仍须交齐六个合格件，可改选补打首件。系统会拒绝相同文件，并记录新旧文件的 SHA-256。

浏览器测试使用 Playwright 和 Edge，也可设置 BROWSER_CHANNEL=chrome。桌面脚本需要配置模型的服务。手机视口脚本也支持本地手动模式。实际模型请求会消耗服务端配额。公开样件测试需先按 [fixtures.json](examples/fit/fixtures.json) 的 URL 将五个文件保存到同一目录（下例为 fixtures），程序校验每份文件的 SHA-256。

```powershell
$site = 'http://127.0.0.1:8796/'
node examples/fit/check-visitor.cjs $site
node examples/fit/check-browser.cjs $site
python -X utf8 examples/fit/check-live.py $site './fixtures'
```

两版几何比较按归一化后的三角顶点计算。仅改文件头、顶点顺序或整体平移会被拦下，重新划分三角面可能改变指纹。中心开口沿 X 向，在包围盒 Y 中线、Z 高度 25%、50%、75% 处分别求交，要求每条射线都有四个方向交替的交点，选内侧两点间距的最小采样值。仅适合朝向一致、开口居中的模型。偏心孔、斜孔、复杂多腔和实际打印公差须另行复核。
