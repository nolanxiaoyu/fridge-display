# Fridge Display

[English](#english) · [简体中文](#简体中文) · [MIT License](LICENSE)

![Fridge Display showing sample batches and label dates](docs/inventory.png)

## English

Track groceries on an Android phone, or share a self-hosted inventory with a screen by your fridge. The idea started late on November 23, when a carton of eggs had been in the fridge for nearly a month.

- Log or edit a grocery batch on your phone. Use a separate, read-only display link on an old phone, tablet, or touch screen.
- See how long each batch has been stored, when its package date is approaching, and which storage references need a reminder.
- Tap a food card for storage guidance, recommended temperature, and nutrition per 100 g where available. You can enter nutrition from a packaged product's label, and it follows that food when you use **Buy again**.
- Use **Buy again** to re-add a recent purchase with today's date and a blank package date. Both devices use the same SQLite database.
- Common foods come with built-in references. Optionally enable DeepSeek or Doubao to fill gaps for unfamiliar foods. Results are cached by food, storage location, and condition.

### Android 1.3 · No computer required

[Download the Android test APK](https://github.com/nolanxiaoyu/fridge-display/releases/download/v1.3.0/Fridge-Display-1.3.0.apk) · Android 8+ with a current Android System WebView. Install over 1.1.1 to keep the pairing. The APK includes the web interface, food catalog, receipt recognition and Mandarin speech models.

1. Select **Use this phone** on the setup screen. If already connected, tap **Connection** first. **On phone** means your inventory is stored in the app's private IndexedDB on this phone. Closing the app or restarting the device keeps it. Clearing app data or uninstalling deletes it.
2. Tap **Receipt** to photograph a receipt or select an image. The on-device [ML Kit](https://developers.google.com/ml-kit/vision/text-recognition/v2/android) reader extracts Chinese and Latin text. Check for missing quantities, stray prices and missed lines. For best results keep the paper flat and include both the names and amounts.
3. Tap **Voice → 中文 · Offline Mandarin** and allow microphone access. Wait for the listening prompt, say “十二个鸡蛋，五个苹果，五百克猪里脊”, then tap **Done**. [Vosk](https://alphacephei.com/vosk/models) processes up to 30 seconds locally without saving the recording. The first use unpacks the model. System speech (Chinese or English) and keyboard dictation are optional alternatives that may send audio to your provider.
4. Both capture paths open an editable draft. Check names and units against the receipt or transcript. Tap **Review list** to edit quantities, locations, conditions and label dates. **Save list** adds the reviewed batches. Use at most 30 lines per save.

<img src="docs/receipt.png" alt="Receipt draft in airplane mode" width="280">

**Switching modes.** Phone and computer inventories are separate. To bring over existing data, first pair as a phone, then choose **Connection → Copy from computer** while the computer is online. It copies missing non-sample batches once, including entered nutrition, skipping IDs already present. It does not copy API keys, AI caches or later edits. To resume shared editing, choose **Connection → Reconnect**. Shared mode needs the server running. Update the desktop files to 1.3 for receipt and voice drafts in shared mode. Only pass reviewed text to a trusted paired page.

### Daily shortcuts

To update the desktop app, stop the old server with Ctrl+C, update the code in place and start it again. Preserve the data directory and local settings.

- **Add list** accepts up to 30 foods, separated by commas or newlines. Try `12 eggs, 5个苹果, 500 g Salmon`. Check each quantity, condition, location and optional label date, then save everything together. The list uses local data only. To request an AI lookup, edit an individual batch.
- **Use one** subtracts a whole item without changing the saved purchase quantity. For weights and partial amounts, edit the batch. **Finished** removes the batch. Tap **Undo** within 12 seconds to reverse the last quick action while the server is running.
- **Due soon** filters for label dates in the next three days, including today, and reference reminders due by then. **Past date** only counts past package dates. A storage reminder is a prompt to review the food. Use **All batches** to clear the date filter.
- Search with English or Chinese names from the built-in catalog. Sort by date, age or name. In **Display mode**, swipe horizontally to switch between all foods, fridge and freezer. Use full screen where supported.
- **Clear samples** removes only the demo batches. During a network interruption the last loaded inventory stays visible with an **Offline** indicator. Wait for **Synced** before making changes.

### Start on one computer

Install Node.js 24 or later and run these commands from the repository directory. The install step is needed once to enable pairing QR codes.

```sh
npm ci
npm start
```

Open the **Manage** link printed in the terminal. Select **Try sample items** to explore the dashboard, or use **Add food** to start with your own inventory. The sample batches have fictional label dates.

### Optional computer pairing

Download the Android test APK on your phone from [GitHub Releases](https://github.com/nolanxiaoyu/fridge-display/releases/tag/v1.3.0). Android may ask you to allow installation from the browser or file manager you used to open the APK.

1. On Windows, double-click **Start Fridge Display.cmd** in File Explorer. It opens the management page and reuses an existing Wi-Fi server for this inventory. On macOS or Linux, run `npm ci` once and then `npm run start:lan` in the project directory. Open the **Manage** link.
2. Connect your phone and computer to the same trusted Wi-Fi or a hotspot that allows them to communicate. Choose **Pair a device** on the computer and select its Wi-Fi address.
3. Open **Fridge Display** on your Android phone and tap **Scan pairing QR**. Take a clear photo of the **Phone** code with the phone's camera and confirm the photo. For a read-only tablet, select **Fridge screen** on the computer before photographing the code.

The app remembers the connection and reopens the inventory. Keep the computer running the server while you use the app. If it gets a new Wi-Fi address, open **Connection** in the app and scan a new code. You can also select **Choose QR image** to read a saved photo or **Use a pairing link** to paste the full link.

### Pair your phone and fridge screen

1. Run `npm run start:lan`. In `.env`, set `TIME_ZONE=Asia/Shanghai` or your own IANA time zone if the server and household use different zones.
2. Restart the server. Keep the computer and both devices on the same trusted home network, and allow the server port through the local firewall for that network if needed.
3. Open the terminal's **Manage** link on the server computer. Choose **Pair a device** and pick the server's Wi-Fi address. Open the **Phone** link on your phone and the **Fridge screen** link on the display. Changes usually appear within a few seconds.

Each link grants access to its role. Share it only with your household. The default server listens on loopback, and running it on Wi-Fi uses plain HTTP. Use a trusted private network or put an HTTPS reverse proxy in front of it for remote access. The links remain valid across restarts and stay out of the HTTP URL because their keys are in the URL fragment. The receiving browser keeps the key locally and sends it as an authorization header.

### Use your own AI provider

Set one or both providers in your local `.env`, then restart the server.

| Provider | Configuration |
| --- | --- |
| DeepSeek | `DEEPSEEK_API_KEY`. Optionally override `DEEPSEEK_MODEL`, which defaults to `deepseek-flash`. |
| Doubao / Volcengine Ark | `ARK_API_KEY` and `ARK_MODEL` using the model or endpoint ID from your Ark account. |

The add/edit form shows the configured providers and lets you skip AI. For missing data, the server sends the food name, storage location and condition to the selected provider. Quantities, dates, device links and household inventory stay on the server. Keep the keys in `.env`. They are never sent to the browser or stored in SQLite. Browsers already signed into the consumer chat apps still need developer API credentials for those providers. [DeepSeek API](https://api-docs.deepseek.com/) · [Volcengine Ark text generation](https://docs.volcengine.com/docs/ark/text-generation?lang=en)

Lookups run in the background, and the batch is usable immediately. Built-in references or cached results take precedence. If a lookup temporarily fails, open the batch and save it again to retry. AI results are marked as unverified estimates. Dates come from the package or an explicitly labeled reference reminder. AI estimates are never used to calculate a countdown. Use the manufacturer's label for packaged foods and account for the actual storage conditions. [Cold Food Storage Chart](https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts) · [USDA FoodData Central](https://fdc.nal.usda.gov/)

### Data and development

- The database lives in `data/fridge.sqlite` by default. Set `FRIDGE_DB` to override the location. Stop the server before copying the database for a backup.
- If the earlier browser prototype holds records, open the new app at the same origin and use **Import records from the prototype**. An import can be retried without creating duplicates.
- Run `npm test` for the local API and data tests. The app uses plain HTML, CSS, JavaScript, and Node's built-in SQLite driver.
- Build the Android client in Android Studio by opening `android/`, or run `./gradlew assembleDebug` from that directory with Android SDK 35 and Java 17 or later. The first build downloads the checksum-pinned Mandarin model (about 42 MB). It uses the Apache 2.0 small Chinese model 0.22. See [third-party notices](android/app/src/main/assets/licenses/Third-party.txt). The app reads QR images locally using [ZXing core](https://github.com/zxing/zxing).

## 简体中文

冰箱显示仪让你用手机记录购物清单，再从冰箱旁的屏幕查看同一份库存。这个想法来自 11 月 23 日睡前想到的一盒鸡蛋，当时它已经在冰箱里放了快一个月。

- 手机负责新增、修改和移除库存批次。旧手机、平板或触摸屏可以通过独立的只读链接显示库存。
- 看每批食品已经存放多久、距包装日期还有几天。点击卡片可查看储存时间、建议温度和每 100 克的营养资料，也可以手动录入包装上的营养数值。
- 通过 **Buy again** 快速登记常买的食品，沿用上次的名称和数量，存入日设为今天，包装日期留空。
- 手机和显示器共享 SQLite 库存。内置食品资料和 AI 查询缓存可重复使用。

### Android 1.3 独立版

[下载 Android 测试版 APK](https://github.com/nolanxiaoyu/fridge-display/releases/download/v1.3.0/Fridge-Display-1.3.0.apk)。适用于 Android 8 及以上，请保持 Android System WebView 更新。已安装 1.1.1 的用户可直接覆盖安装。

1. 在启动页点 **Use this phone**。已配对时先点 **Connection**。顶部显示 **On phone** 后，电脑关机、手机断网也能使用。库存保存在应用私有的 IndexedDB 中，重启后仍保留。卸载应用或清除应用数据会删除手机库存。
2. 点 **Receipt**，选择 **Take a photo** 拍小票，或选择 **Choose an image** 导入图片。尽量平铺小票，完整拍下商品和数量。手机本地识别中英文，请核对漏行、金额和数量。
3. 点 **Voice → 中文 · Offline Mandarin**，允许麦克风权限。首次使用需解压模型，等出现 Listening 再说“十二个鸡蛋，五个苹果，五百克猪里脊”，说完点 **Done**。离线普通话录入每次最长 30 秒，录音只在内存中处理。也可以选中英文系统语音或键盘听写，这些服务可能联网处理音频。
4. 识别结果先进入草稿。核对文字和单位，再点 **Review list** 调整数量、冷藏或冷冻、食品状态和日期，最后点 **Save list** 入库。每次最多 30 条。
5. 如果要带走现有电脑库存，先用手机编辑权限配对，在电脑服务运行时点 **Connection → Copy from computer**。只复制手机中缺少的非样例批次和手填营养数据，跳过相同 ID。手机和电脑之后各自保存，后续改动不会自动合并。需要家庭同步时点 **Connection → Reconnect** 回到共享模式。共享模式下使用识别功能需更新电脑端至 1.3，向配对页面提供文字前请先删去隐私信息。

### 日常操作

更新电脑端时，在旧服务窗口按 Ctrl+C 停止服务，在原目录更新代码，保留数据目录和本地配置，再双击 **Start Fridge Display.cmd**。

- **Add list** 可以粘贴最多 30 条食品，用逗号或换行分隔，例如 `12个鸡蛋，5个苹果，500g猪里脊`。核对数量、状态、存放位置和可选的包装日期后，点 **Save list** 整批保存。批量录入只使用本地资料，需要 AI 补充时可单独编辑该批食品。
- **Use one** 扣减一个，不改变复购数量。重量或部分用量可在详情页修改。**Finished** 移除整批，服务运行时可在 12 秒内点 **Undo** 撤销上一次快捷操作。
- **Due soon** 筛选今天至三天后的包装日期，以及这段时间内或之前已到期的储存检查提醒。**Past date** 只统计已过包装日期的食品。点 **All batches** 取消日期筛选。
- 内置食品支持中英文搜索，例如输入“鸡蛋”可以找到 Eggs。可按日期、存放时长或名称排序。**Display mode** 下左右滑动可切换全部、冷藏和冷冻，支持全屏的设备还会显示全屏按钮。
- **Clear samples** 只清除演示批次。网络中断时页面保留上一次的库存并显示 **Offline**，恢复 **Synced** 后再修改。

### 本地运行与跨设备配对

安装 Node.js 24 或更新版本，在仓库目录中先运行一次 `npm ci` 安装二维码依赖，再运行 `npm start`。打开终端显示的 **Manage** 链接。**Try sample items** 可加载带虚构日期的演示数据。

### 可选的电脑配对

在手机上从 [GitHub Releases](https://github.com/nolanxiaoyu/fridge-display/releases/tag/v1.3.0) 下载并安装测试版 APK。Android 可能会提示你允许浏览器或文件管理器安装应用。

1. Windows 在文件资源管理器里双击 **Start Fridge Display.cmd**，脚本会打开管理页，重复双击会复用已经运行的局域网服务。macOS 或 Linux 先运行一次 `npm ci`，再运行 `npm run start:lan`，打开终端中的 **Manage** 链接。
2. 让电脑和手机连到同一可信 Wi-Fi，或使用允许设备互通的手机热点。电脑点 **Pair a device**，选择电脑的 Wi-Fi 地址。
3. 手机打开 **Fridge Display**，点 **Scan pairing QR**，用手机相机拍下完整的 **Phone** 二维码并确认照片。用 Android 平板当只读显示屏时，先在电脑上切换为 **Fridge screen**，再拍二维码。

应用会记住配对，之后打开就能进入库存。使用时让电脑保持运行。若电脑的 Wi-Fi 地址变了，点 App 内的 **Connection** 重新配对。也可以点 **Choose QR image** 读已保存的二维码图片，或点 **Use a pairing link** 粘贴完整链接。

配对链接包含访问权限，请只给家人。局域网默认使用 HTTP。如果需要远程访问，请放在 HTTPS 反向代理后面。数据保存在服务器的 `data/fridge.sqlite`，备份前先停止服务。

### 接入 DeepSeek 或豆包

在本地 `.env` 中填写 `DEEPSEEK_API_KEY`，或填写火山方舟的 `ARK_API_KEY` 和 `ARK_MODEL`。可选的 `DEEPSEEK_MODEL` 默认使用 `deepseek-flash`。重启后，录入表单可以选择服务商或跳过 AI。这里使用开发者 API 密钥。应用只将当前食品的名称、存放位置和状态发送给所选服务商。 [DeepSeek API 文档](https://api-docs.deepseek.com/) · [火山方舟文本生成文档](https://docs.volcengine.com/docs/ark/text-generation?lang=en)

食品资料按名称、冷藏或冷冻、以及食品状态缓存。同样的组合再次录入时优先复用。AI 返回的内容标为未核验的估算，倒计时用包装日期，部分食材另有带出处的储存参考提醒。预包装食品请按该包装上的日期与储存条件保存。 [FoodSafety.gov 储存指南](https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts) · [USDA 营养数据库](https://fdc.nal.usda.gov/)

如果旧版原型在同一浏览器地址下已有记录，可以用 **Import records from the prototype** 导入。运行 `npm test` 可以检查接口和数据逻辑。项目按 [MIT 许可证](LICENSE) 开源。
