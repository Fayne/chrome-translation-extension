# 网页译中（本地 Ollama 版）

一个仿 *Read Aloud* 交互方式的 Chrome 插件：整页翻译成中文，或者选中文字后右键翻译并显示英语音标。
本插件**只包含前端**，翻译能力由你本地的 **Laravel + Herd + Ollama** 服务提供。

## 功能

- 🖱️ **右键菜单**
  - 选中文字后右键 → `翻译 "xxx" 并显示音标`：弹出小卡片，显示原文 / 中文翻译 / 音标（仅短词短语会请求音标）
  - 右键 → `翻译整个页面为中文`：提取页面纯文字（不含 HTML 标签，段落间用换行符拼接成**一整个字符串**），
    一次性发给后端翻译，翻译结果显示在**右侧翻译面板**里，不会改动原网页的 DOM 结构
  - 右键 → `显示 / 隐藏翻译面板`：翻译过一次之后，可以直接开关这个面板（不会重复请求）
- 🧩 **工具栏图标弹窗**：点击图标也可以直接翻译本页 / 切换翻译面板，还能快捷切换翻译方向（自动 / 英→中 / 中→英）
- 🔄 **中英双向翻译**：不用装两个插件，一个方向配置搞定。`auto` 模式会按原文里中/英文字符比例自动判断
- 🧠 **可选 Ollama 模型**：设置页会自动拉取本机 Ollama 已安装的模型列表，选中的模型名会作为 `model` 字段
  一起发给后端，方便你在后端按需路由到不同模型
- ⚙️ **设置页**：配置你本地 Laravel 接口地址、请求超时时间、Ollama 模型、翻译方向

## 安装（开发者模式加载）

1. 打开 Chrome，访问 `chrome://extensions`
2. 打开右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择本文件夹（`cn-translator-extension/`）
4. 安装后点击插件图标 → 「设置本地翻译接口地址」，把地址改成你 Laravel 项目实际的 URL，例如：
   `http://your-app.test/api/translate`

> 因为请求是从插件的后台 Service Worker 发出的（不是网页本身），所以**不会受到网页 CSP / 跨域限制**，
> 也不需要在 Laravel 里额外配置 CORS。

## 你需要在 Laravel 里实现的接口

**请求**（插件 → 你的服务）—— `text` 永远是**一个纯字符串**，插件不会把内容拆成数组：

```
POST /api/translate
Content-Type: application/json

{
  "text": "第一段正文...\n第二段正文...\n第三段正文...",
  "type": "page",        // "page"（整页） 或 "selection"（选词）
  "source": "en",        // "en" 或 "zh-CN"，插件根据「翻译方向」设置自动算出
  "target": "zh-CN",     // 与 source 相反
  "model": "qwen2.5:7b"  // 用户在设置页选中的 Ollama 模型名；未选择时可能不存在该字段
}
```

- `type: "page"` 时，`text` 是插件按可视段落（p / li / h1-h6 / td 等）提取出来的纯文字，
  段落之间用 `\n` 分隔，已经去除了所有 HTML 标签，也去掉了明显重复的段落。
- `type: "selection"` 时，`text` 就是用户选中的原文（一个词、一句话，或一段话）。
- `source` / `target`：翻译方向由插件设置页 / 弹窗里的「自动 / 英→中 / 中→英」决定。
  `auto` 模式下插件会按原文中中文字符与英文字母的数量对比，自行判断该往哪个方向翻。
- `model`：用户在设置页从本机 Ollama 拉取的模型列表里选的模型名，后端可以直接用它调用
  `http://localhost:11434/api/generate` 里的 `model` 参数；如果用户没选，该字段会是空字符串。

**响应**（你的服务 → 插件）—— 同样只需要返回**一个字符串**，不需要按段落拆开返回：

```json
{
  "translation": "翻译后的整段中文文字，可以是多段，用换行符分隔",
  "phonetic": null
}
```

例如 `"phonetic": "wɜːrld"`；其余情况返回 `null` 即可。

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
        $text = (string) $request->input('text', '');
        $source = (string) $request->input('source', 'en');
        $target = (string) $request->input('target', 'zh-CN');
        $model = (string) $request->input('model', '') ?: 'qwen2.5:7b'; // 插件没传就用默认模型

        if ($text === '') {
            return response()->json(['translation' => '', 'phonetic' => null]);
        }

        $targetLabel = $target === 'zh-CN' ? '简体中文' : '英文';

        $prompt = $needPhonetic
            ? "请把下面的内容从 {$source} 翻译成{$targetLabel}，并给出国际音标（IPA，不含斜杠）。"
              . "只返回 JSON，格式为 {\"translation\":\"...\",\"phonetic\":\"...\"}，不要多余文字。\n\n{$text}"
            : "请把下面的内容从 {$source} 翻译成{$targetLabel}。如果原文本身按行分了多段（用换行符分隔），"
              . "请保持同样的换行结构逐段翻译后再拼接返回，不要合并成一段。只返回翻译结果本身，不要解释、不要加引号。\n\n{$text}";

        $resp = Http::timeout(120)->post('http://localhost:11434/api/generate', [
            'model' => $model, // 直接用插件传来的模型名，用户可在设置页里切换
            'prompt' => $prompt,
            'stream' => false,
        ]);

        $raw = trim($resp->json('response', ''));

        if ($needPhonetic) {
            $parsed = json_decode($raw, true);
            return response()->json([
                'translation' => $parsed['translation'] ?? $raw,
                'phonetic' => $parsed['phonetic'] ?? null,
            ]);
        }

        return response()->json([
            'translation' => $raw,
            'phonetic' => null,
        ]);
    }
}
```

> 以上仅为参考骨架，实际 prompt、模型名、Ollama 调用方式请按你本地环境调整。
> 因为整页翻译现在是**一次性的大字符串请求**（不再分批），要注意：
> 1. Ollama 单次请求的超时时间要给够（插件默认 60 秒，可在设置页调整）；
> 2. 如果页面正文特别长，可能超出模型的上下文长度，可以在 Laravel 这一层自己按 `\n` 再切分成多段分别调用 Ollama，
>    最后按原顺序拼接成一个字符串返回给插件（插件本身不关心你后端内部是怎么处理的，只要最终返回一个 `translation` 字符串即可）。

## 目录结构

```
cn-translator-extension/
├── manifest.json      # 插件清单（Manifest V3）
├── background.js      # 右键菜单 + 统一发起 API 请求
├── content.js         # 整页文字提取 / 右侧翻译面板 / 选词翻译弹层
├── content.css        # 面板样式 & 弹层样式
├── popup.html/.js     # 工具栏图标弹窗
├── options.html/.js   # 设置页（接口地址、超时时间、Ollama 模型、翻译方向）
└── icons/             # 插件图标
```

## 可以按需调整的地方

- **整页翻译的取词范围**：`content.js` 里的 `BLOCK_TAGS` 定义了哪些标签会被当作一段来提取
  （`p`、`li`、`h1-h6` 等），如果某些网站正文用的是 `div` 直接包文字，可以按需把 `DIV` 加进去，
  但要小心避免把布局容器的文字重复提取。
- **右侧面板样式 / 宽度**：修改 `content.css` 里 `.cn-translator-sidebar` 相关样式即可。
- **音标展示规则**：目前判定“单词/短语”的逻辑是「选中文字按空格分词 ≤ 4 个词」，在 `content.js` 的
  `isLikelyWordOrShortPhrase` 里可以调整。
- **请求超时时间**：整页翻译现在是一次性大字符串请求，如果你的本地模型比较慢，
  建议在「设置」页把超时时间调大一些。
