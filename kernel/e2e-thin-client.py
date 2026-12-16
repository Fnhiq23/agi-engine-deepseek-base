#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""薄客户端浏览器 E2E：验证 app-thin.html 零核心算法、纯交互、经 API 拿结果、Key 不出浏览器。
前置：node kernel/serve-local.mjs 8787 正在运行。
用法: python3 kernel/e2e-thin-client.py
"""
import asyncio, os
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE = "file://" + os.path.join(ROOT, "sdk", "app-thin.html") + "?base=http://localhost:8787"
res = []
def chk(name, cond, detail=""):
    ok = bool(cond); res.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ((" | " + str(detail)[:150]) if detail else ""))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True, args=["--no-sandbox"])
        pg = await b.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        # 监控上行请求：不能含 apiKey/token/secret（Key 不出浏览器）
        outbound = []
        async def on_req(req):
            if req.method == "POST" and req.url.startswith("http"):
                outbound.append((req.url, (req.post_data or "")[:500]))
        pg.on("request", lambda r: asyncio.create_task(on_req(r)) if r.method=="POST" and r.url.startswith("http") else None)

        await pg.goto(PAGE, wait_until="load", timeout=30000)
        await pg.wait_for_timeout(1500)

        # S1 页面零核心算法对象（源码层面）
        has_algo = await pg.evaluate("() => typeof CortexBrain !== 'undefined' || typeof ReasoningEngine !== 'undefined'")
        chk("S1 浏览器无核心算法对象", not has_algo)

        # S2 能力清单（连后端成功）
        cap = await pg.inner_text("#cap")
        chk("S2 能力清单来自后端", "内核" in cap and ("13/13" in cap or "就绪" in cap), cap[:120])

        # S3 发消息 → brain/run → 展示六阶段
        await pg.fill("#q", "知识检索与推理测试")
        await pg.click("#send")
        await pg.wait_for_timeout(2500)
        chat = await pg.inner_text("#chat")
        chk("S3 对话结果来自服务端", "服务端计算中" not in chat and len(chat) > 20, chat[:100])
        chk("S3b 展示六阶段认知链", all(s in chat for s in ["perceive","route","neural","hyper","recurse","verify"]), chat[:160])

        # S4 boundary 诚实声明展示
        chk("S4 展示诚实边界", "诚实边界" in chat and "非 AGI" in chat, "boundary in chat")

        # S5 生存红线扫描端点
        await pg.fill("#scanText", "普通产品描述")
        await pg.click("#scanBtn")
        await pg.wait_for_timeout(800)
        scan = await pg.inner_text("#scanOut")
        chk("S5 guard/scan 端点可用", "脱敏后" in scan, scan[:100])

        # S6 Key 不出浏览器：上行请求不含凭据字段
        bad = [(u, body) for u, body in outbound if any(k in body.lower() for k in ["apikey","api_key","\"token\"","secret","authorization"])]
        chk("S6 上行请求无凭据字段", not bad, bad[:2])
        chk("S6b 确有上行 API 调用", len(outbound) >= 2, f"{len(outbound)} POST 请求")

        # S7 无运行时异常
        chk("S7 零 pageerror", not errs, errs[:3])

        await b.close()
    ok = all(res)
    print(f"\n=== {sum(res)}/{len(res)} PASS ===")
    raise SystemExit(0 if ok else 1)

asyncio.run(main())
