# 安全远程暴露

底座默认只监听本机（`0.0.0.0:8000` 是容器内）。要让公网 App 访问，必须安全暴露。**切勿把裸 8000 端口直接映射到公网**——无鉴权会被滥用算力。

## 方案 A：Cloudflare Tunnel（推荐，无需公网 IP）

```bash
# 安装 cloudflared 后，一条命令把本地 8000 暴露为 https 域名
cloudflared tunnel --url http://127.0.0.1:8000
```

得到一个 `https://xxx.trycloudflare.com` 地址（临时）或配置固定 Tunnel（稳定）。App 端点填：
`https://你的隧道域名/v1/chat/completions`

优点：自带 HTTPS、隐藏源 IP、抗扫描。稳定生产建议配 named tunnel + 域名。

## 方案 B：反向代理 + HTTPS + Basic Auth

Nginx 前置，加 TLS 和 Basic Auth，再映射到公网。要点：

```nginx
location /v1/ {
    auth_basic "DeepSeek Base";
    auth_basic_user_file /etc/nginx/.htpasswd;
    proxy_pass http://127.0.0.1:8000;
    proxy_read_timeout 300s;   # 长文生成要放宽超时
    proxy_buffering off;       # 流式响应不要缓冲
}
```

App 自定义通道目前用 Bearer Key，若用 Basic Auth 需在你的代理层兼容（或改用 API Key 网关如 TinyProxy/LiteLLM）。

## 方案 C：frp / 内网穿透

有自建服务器时用 frp 映射，服务端加 TLS，客户端只暴露给固定来源。

## 访问控制建议

- 优先局域网/VPN 内使用（App 与底座在同一内网时最安全）。
- 公网暴露务必加鉴权 + 限流（如 LiteLLM 前置做 Key 管理）。
- 记录访问日志，定期审计。
- 模型服务本身不鉴权，鉴权交给前置层。
