/**
 * 内核引导：必须在 core.module.mjs 之前执行。
 * ESM 静态 import 顺序保证：api.mjs 先 import 本模块（安装 DOM 桩），
 * 再 import core.module.mjs（内核顶层代码可安全访问 document/window 等）。
 * 解决 Cloudflare 打包后动态 import('./core.module.mjs') 解析到 /bundle/ 路径失败的问题。
 */
import { installStubs } from './browser-stubs.mjs';
installStubs(globalThis);
