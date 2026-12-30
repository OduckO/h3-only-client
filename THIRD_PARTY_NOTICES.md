# 原生组件再分发说明

本项目 TypeScript 代码适用根目录的 MIT 许可。`.node` 文件是第三方组件的编译产物，再分发时须保留各组件的许可文本。

CI 的原生构建配置只选择 HTTP/3 所需的 node-libcurl、curl、OpenSSL、ngtcp2 和 nghttp3。Windows 使用 vcpkg 的 `http3`、`openssl` 特性，不启用默认特性；vcpkg 和 addon 都使用静态 C++ 运行库，并拒绝 MSVCP/VCRUNTIME/CONCRT DLL 导入。macOS 只允许系统动态库，Linux 记录 ELF 依赖及符号版本。Unix 显式禁用 IDN、LDAP、SSH、GSASL 和额外压缩依赖。

- node-libcurl、ngtcp2、nghttp3 适用各自的 MIT 文本；curl 使用 curl 许可；OpenSSL 使用 Apache-2.0。
- 每个平台的 `licenses/<target>/` 保留 node-libcurl 的 LICENSE、实际依赖源码中的 COPYING/LICENSE/NOTICE，Windows 则保留 vcpkg 安装树中的 copyright。
- `licenses/<target>/source.json` 记录本次正式版本、源码提交和依赖版本。再分发义务以实际许可文件为准。
- CI 只上传构建制品，不自动发布。发布前须确认六个平台的许可文件完整、实际链接组件符合预期，以及所有平台验收通过。

本机暂存的上游官方参考件来自上游构建，含上述精简构建之外的组件，目前仅用于本地回归。其额外组件与再分发材料尚未完成验收；即使安装回归通过，发布前仍须完成第三方许可验收。
