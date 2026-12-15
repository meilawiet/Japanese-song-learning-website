# 当前跨端快照基线

范围仅限跨端 WebDAV 快照。不要把桌面专用的本机导出通道与跨端通道混用。

- 依次写入 UTF-8 标记 UTA-CLOUD-BACKUP 加 LF、4 字节小端头长度、UTF-8 JSON 头、学习核心、可选头像。长度按字节计。外层 version=3，catalog.version=2，歌曲在 catalog.songs，coreSize 与 avatarSize 必须与实际一致。
- 核心标记 UTA-LEARNING-BACKUP 加 LF，同样使用 4 字节小端长度和 JSON。跨端核心 version=1，songs 为空数组。音频单独保存并按需下载。拒绝损坏或不支持的格式，不把错误当作空库。
- 默认导歌按歌曲 ID 追加，本地已有歌曲和进度保留。不同 ID 的同曲目前仍有重复风险。只添加新歌与整份恢复是不同操作。
- [完整格式与字段说明](https://github.com/meilawiet/Japanese-song-learning-website/blob/08a893eee46955964708f8a4d3b398471bef8bba/docs/UTA_CROSS_PLATFORM_DATA_PROTOCOL.md)

## 代码入口

安卓 android-dev 的 src/lib/webDav.js 负责传输，cloudBackup.js 读写快照，cloudSongBackup.js 校验目录，cloudSongImport.js 的 planCloudSongImport 计算新增歌曲。调度见 src/components/WebDavAutoSync.jsx。

Windows-exe 的 src/lib/desktopCrossPlatform.js 负责 listCrossPlatformSnapshots、uploadCrossPlatformSnapshot、previewCrossPlatformSnapshot、restoreCrossPlatformSnapshot。src/lib/desktopCloudSongImport.js 的 newCloudSongs 和 mergeNewCloudSongLearning 处理增量导歌。src/lib/cloudAudioCatalog.js 处理音频及偏好，desktop/webDav.cjs 处理桌面传输。

[安卓源码](https://github.com/meilawiet/Japanese-song-learning-website/tree/android-dev/src/lib) · [Windows 源码](https://github.com/meilawiet/Japanese-song-learning-website/tree/Windows-exe/src/lib)
