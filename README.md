# 网页译中（本地 Ollama 版）

一个仿 *Read Aloud* 交互方式的 Chrome 插件：整页翻译成中文，或者选中文字后右键翻译并显示英语音标。
本插件**只包含前端**，翻译能力由你本地的 **Laravel + Herd + Ollama** 服务提供。

## 功能

- 🖱️ **右键菜单**
  - 选中文字后右键 → `翻译 "xxx" 并显示音标`：弹出小卡片，显示原文 / 中文翻译 / 音标（仅短词短语会请求音标）
  - 右键 → `翻译整个页面为中文`：把页面正文逐段翻译，译文以蓝色小方块插入在原文下方（类似沉浸式翻译的双语对照效果）
  - 右键 → `切换显示 / 隐藏原文`：只看译文
- 🧩 **工具栏图标弹窗**：点击图标也可以直接翻译本页 / 切换原文显示
- ⚙️ **设置页**：配置你本地 Laravel 接口地址、批量大小、并发数、超时时间

## 安装（开发者模式加载）

1. 打开 Chrome，访问 `chrome://extensions`
2. 打开右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择本文件夹（`cn-translator-extension/`）
4. 安装后点击插件图标 → 「设置本地翻译接口地址」，把地址改成你 Laravel 项目实际的 URL，例如：
   `http://your-app.test/api/translate`

> 因为请求是从插件的后台 Service Worker 发出的（不是网页本身），所以**不会受到网页 CSP / 跨域限制**，
> 也不需要在 Laravel 里额外配置 CORS。

## 你需要在 Laravel 里实现的接口

**请求**（插件 → 你的服务）：

```
POST /api/translate
Content-Type: application/json

{
  "items": [
    { "text": "Hello world" },
    { "text": "Another sentence to translate." }
  ],
  "type": "page",       // "page"（整页批量） 或 "selection"（选词）
  "needPhonetic": false, // 只有选中的是单词/短语时才会是 true
  "target": "zh-CN"
}
```

**响应**（你的服务 → 插件），`results` 顺序必须和请求的 `items` 一一对应：

```json
{
  "results": [
    {
      "text": "Hello world",
      "translation": "你好，世界",
      "phonetic": null
    },
    {
      "text": "Another sentence to translate.",
      "translation": "另一句待翻译的句子。",
      "phonetic": null
    }
  ]
}
```

当 `needPhonetic: true` 且原文是单词/短语时，`phonetic` 应返回国际音标（不带斜杠即可，插件会自动加上 `/ /`），例如 `"phonetic": "wɜːrld"`。

### Laravel 路由 + 控制器参考骨架

```php
// routes/api.php
Route::post('/translate', [TranslateController::class, 'translate']);
```

```php
// app/Http/Controllers/TranslateController.php
namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;

class TranslateController extends Controller
{
    public function translate(Request $request)
    {
        $items = $request->input('items', []);
        $needPhonetic = $request->boolean('needPhonetic');

        $results = [];
        foreach ($items as $item) {
            $text = $item['text'] ?? '';
            if ($text === '') {
                $results[] = ['text' => $text, 'translation' => '', 'phonetic' => null];
                continue;
            }

            $prompt = $needPhonetic
                ? "请把下面的英文翻译成中文，并给出国际音标（IPA，不含斜杠）。"
                  . "只返回 JSON，格式为 {\"translation\":\"...\",\"phonetic\":\"...\"}，不要多余文字。\n\n{$text}"
                : "请把下面的内容翻译成简体中文，只返回翻译结果本身，不要解释、不要引号。\n\n{$text}";

            $resp = Http::timeout(30)->post('http://localhost:11434/api/generate', [
                'model' => 'qwen2.5:7b', // 换成你本地拉取的模型
                'prompt' => $prompt,
                'stream' => false,
            ]);

            $raw = trim($resp->json('response', ''));

            if ($needPhonetic) {
                $parsed = json_decode($raw, true);
                $results[] = [
                    'text' => $text,
                    'translation' => $parsed['translation'] ?? $raw,
                    'phonetic' => $parsed['phonetic'] ?? null,
                ];
            } else {
                $results[] = [
                    'text' => $text,
                    'translation' => $raw,
                    'phonetic' => null,
                ];
            }
        }

        return response()->json(['results' => $results]);
    }
}
```

> 以上仅为参考骨架，实际 prompt、模型名、Ollama 调用方式请按你本地环境调整。
> 整页翻译时一次请求可能包含多段文本（默认 20 段/批），建议在 Laravel 里用 `foreach` 循环调用 Ollama，
> 或者把 prompt 设计成一次性返回一个 JSON 数组，减少请求次数。

## 目录结构

```
cn-translator-extension/
├── manifest.json      # 插件清单（Manifest V3）
├── background.js      # 右键菜单 + 统一发起 API 请求
├── content.js          # 整页翻译 / 选词翻译 / 音标弹层
├── content.css         # 译文样式 & 弹层样式
├── popup.html/.js      # 工具栏图标弹窗
├── options.html/.js    # 设置页（接口地址、批量大小、并发数）
└── icons/               # 插件图标
```

## 可以按需调整的地方

- **整页翻译的取词范围**：`content.js` 里的 `BLOCK_TAGS` 定义了哪些标签会被当作一段来翻译（`p`、`li`、`h1-h6` 等），
  如果某些网站正文用的是 `div` 直接包文字，可以按需把 `DIV` 加进去，但要小心避免重复翻译布局容器。
- **并发数 / 批量大小**：本地跑 Ollama 建议 `concurrency=1`，避免同时发多个请求把模型挤爆；
  如果你的 Laravel 后端做了排队 / 只用 CPU，也建议保守一些。
- **译文样式**：修改 `content.css` 里 `.cn-translator-inserted` 即可改变译文的颜色、字体等。
- **音标展示规则**：目前判定“单词/短语”的逻辑是「选中文字按空格分词 ≤ 4 个词」，在 `content.js` 的
  `isLikelyWordOrShortPhrase` 里可以调整。
