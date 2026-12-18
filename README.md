# UTA · 日语歌曲学习官网

[访问官网](https://meilawiet.github.io/Japanese-song-learning-website/) · [下载与安装](https://meilawiet.github.io/Japanese-song-learning-website/#download) · [全部版本](https://github.com/meilawiet/Japanese-song-learning-website/releases)

此分支只用于 GitHub Pages。官网提供 Windows 和安卓端的功能介绍、界面截图、单句试听、安装指引、常见问题和桃歌推荐。

- Windows 10 / 11 x64 用户下载完整 ZIP，解压后运行 UTA.exe。
- Android 7.0 及以上用户下载 APK，按手机系统提示安装。
- 学习时请自行导入有权使用的音频和歌词。官网展示的《花の塔》由さユり演唱，应用不内置该歌曲。桃歌截图来自[桃歌官网](https://kronosoceanus.github.io/momo_uta/)。

## 维护网站

在本地直接打开 index.html 预览。GitHub Pages 从 gh-pages 分支根目录发布，无需构建。线上页面分别从本项目的 GitHub Releases 查找 Windows 完整包和安卓 APK，跳过预发布版本和补丁。网络不可用时沿用 HTML 中的下载地址。更新默认版本时请同时核对首页与下载区的链接、版本号、文件大小和系统要求。

截图预览直接内嵌在 HTML，原尺寸 WebP 在进入视口或打开大图时按需载入。下载失败会重试两次，期间始终保留预览。更换截图时请同步更新 img 的 src 预览和 data-full 高清图地址。旧 PNG 保留给缓存中的旧版页面使用。
