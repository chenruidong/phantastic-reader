[English](README.md) | 简体中文

# Phantastic

一款面向心盲症读者（无法在脑海中浮现画面）的本地电子书阅读器。它会在正文旁为视觉描写配图——支持平视与俯视两种视角——并随你的阅读进度生成截至当前页的人物页与地点地图。

书库始终保存在你的 Mac 本机，仅你自己的设备可访问；绘图调用你已登录的命令行工具（`claude`、`codex` 或 `agy`）。目前为早期版本，仅在个人设备上使用过。

## 示例

以下均为 Mac 应用实机截图，节选自 1900 年公版[《绿野仙踪》](https://www.gutenberg.org/ebooks/55)（*The Wonderful Wizard of Oz*）第八章“致命的罂粟花田”。不必离开当前段落，即可按需查看场景画面、人物信息或空间位置：

![第八章罂粟花田段落旁的平视插图，多萝西穿着原著中的银鞋与同伴置身大片绯红罂粟中](examples/poppy-field.png)

*为这一段配图：正文旁呈现大片绯红罂粟，忠于鲍姆原著（银鞋，而非电影版的红宝石鞋）。*

![同一段落切换为俯视视角后的插图](examples/poppy-field-above.png)

*切换俯视（From above）：点击图片角落开关即可查看同一场景的俯视图。*

![第八章阅读界面上打开的铁皮人人物页，仅包含第五至第八章的原著引文与画家补全细节](examples/tin-woodman.png)

*查看这个人物：铁皮人（Tin Woodman）仅基于第五至第八章已出场内容生成，区分原著原句与画家自行补全的细节。*

![第八章阅读界面上打开的奥兹国地点地图，展示河流、罂粟花田与通往翡翠城的道路](examples/places-map.png)

*查看我们身在何处：展示河流、罂粟花田与通往翡翠城的道路——实线表示原著写明了方位，虚线表示原著相连但未写明方向。*

## 安装

需要 macOS 15 或更高版本，通过 [Homebrew](https://brew.sh) 安装：

```bash
brew install --cask chenruidong/tap/phantastic
```

从**应用程序（Applications）**打开 **Phantastic** 并添加书籍即可开始阅读。绘图需要已登录的命令行工具（`claude`、`codex` 或 `agy`——会忽略环境变量中的 API 密钥）。

- `brew upgrade --cask phantastic` —— 升级版本（会等待正在绘制的图片完成）。
- `brew uninstall --cask phantastic` —— 卸载应用，书籍与图片保留在 `~/Library/Application Support/Phantastic`（加 `--zap` 会一并移至废纸篓）。

iPhone 与 iPad 应用请[从源码构建](apps/README.md)。

## 在其他设备上阅读

使用 `helper/install.sh` 会自动配置。若使用 Homebrew 版 Mac 应用，请在已登录 [Tailscale](https://tailscale.com) 的 Mac 上执行：

1. 在 `~/Library/Application Support/Phantastic/settings.json` 中写入你的 Tailscale 账号与主机名：
   `{"owner": "someone@example.com", "hosts": "mac.example.ts.net:10000"}`
2. 重启后台服务：`launchctl kickstart -k gui/$(id -u)/com.chenruidong.PhantasticReader.helper`
3. 向你的 tailnet 开放访问：`tailscale serve --bg --https=10000 http://127.0.0.1:8893`

随后在其他设备上打开 `https://mac.example.ts.net:10000`，仅允许该账号访问。

## 从源码运行

需要 Node.js 与 Python 3（helper 无需安装 npm 依赖，也无需构建步骤）。仅构建 [Swift 应用](apps/README.md)时需要 Xcode（需 macOS 15+ / iOS 与 iPadOS 18+）。

```bash
cp helper/site/private.example.js helper/site/private.js   # 可选：不配图的书单与页面快捷入口
cp apps/local.xcconfig.example apps/local.xcconfig         # 可选：App 签名团队与 helper 地址

PORT=8899 DATA=/tmp/reader-data node helper/helper.mjs     # 仅本机测试，访问 http://localhost:8899
helper/install.sh                                          # 后台常驻并开放到 tailnet（`remove` 撤销）
apps/scripts/test.sh                                       # 使用模拟 helper 运行 Swift 应用测试
```

> `helper/install.sh` 会将唯一的后台服务指向运行命令所在的目录；若替换已有安装，请先迁移 `helper/data/`。

## 设置与数据

- **书库位置：**源码运行位于 `helper/data/`，Homebrew 应用位于 `~/Library/Application Support/Phantastic/Library`（均不纳入 Git）。切勿提交个人书籍或绘制图片。
- **配置文件：**`~/Library/Application Support/Phantastic/settings.json` 支持 `port`、`owner`、`hosts` 与 `lookup`（详见 `helper/helper.mjs` 顶部注释）；`Library/private.js` 可配置永不配图的书目。
- **地图来源：**内置地球地图；其他真实星球及内置列表外的地球地名仅按名称（绝不发送书稿正文）向 Wikidata / 公开地图查询，虚构世界则自动绘制主题底图。设置 `LOOKUP=off` 可关闭外部查询。

## 目录结构

```
helper/
  helper.mjs       HTTP 服务、鉴权与命令行绘图调度
  work.mjs         按阅读进度在后台排队配图
  worlds.mjs       真实世界地图查询（`worlds/` 内置地球数据）
  soften.js        对图片局部进行柔化模糊处理
  install.sh       LaunchAgent 与 Tailscale Serve 配置脚本
  site/            网页阅读器（图库、Drawings、People、Places）
apps/              iPhone、iPad 与 Mac 统一 Swift 应用（离线缓存与朗读；见 apps/README.md）
```

## 致谢

Logo 设计：Vivien Gu。地点地图与人物页灵感来自 [Mira](https://github.com/liuyuze2005/mira)。地图与地名数据来自 Natural Earth、NASA、USGS Astrogeology、IAU 行星地名表与 Wikidata（详见 [NOTICE](NOTICE)）。

## 许可协议

Copyright 2026 Ruidong Chen. 基于 [Apache License 2.0](LICENSE) 开源，另见 [NOTICE](NOTICE)。
