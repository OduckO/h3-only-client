# 原生组件再分发说明

本项目 TypeScript 代码适用根目录的 MIT 许可。`.node` 文件是第三方组件的编译产物，再分发时须保留各组件的许可文本。

原生扩展使用 node-libcurl 和 node-addon-api，HTTP/3 由 curl、OpenSSL、ngtcp2、nghttp3 和 nghttp3 内嵌的 sfparse 提供。Windows 的 vcpkg 构建还包含 zlib，并编入 node-gyp 的延迟加载钩子。

- node-libcurl、node-addon-api、ngtcp2、nghttp3、sfparse 和 node-gyp 各有独立的 MIT 许可和版权声明。curl 使用 curl 许可，OpenSSL 使用 Apache-2.0，zlib 使用 zlib 许可。
- 完整离线包包含全部 `licenses/<target>/`。npm 平台包只附对应目标的许可目录，主包不含原生扩展。Unix 依赖的许可文本来自源码树；Windows 保留 vcpkg 安装的 `copyright`，另附构建树中的 `sfparse.COPYING`。
- `source.json` 记录 node-libcurl 的正式版本、源码提交及构建指定的 curl、ngtcp2、nghttp3 版本，不代表进程加载的全部组件版本。Windows 使用 vcpkg 的 curl 正式 Git 标签归档，Unix 使用发行 tarball。

再分发单个平台的 `.node` 时，请保留对应的许可目录和声明。
