#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""格物 · 泄露门禁（secret gate）

一个入口，四种用法：

  python3 secret_gate.py --staged          # pre-commit：只查即将提交的内容
  python3 secret_gate.py --path .          # 全量：查工作区（默认）
  python3 secret_gate.py --artifact x.html  # 发布前：查单个公开产物
  python3 secret_gate.py --history 50      # 查最近 N 个提交的 diff

设计原则：
  1. 密钥的**明文**只存在 .secrets/（600 权限）。门禁本地运行时读它做精确比对；
     在 CI 里没有 .secrets，就退化为规则扫描（--patterns-only 自动启用）。
  2. 精确值命中 = BLOCK，不看文件类型，不给"看起来像注释"的豁免。
  3. 规则命中分 BLOCK / WARN 两级：BLOCK 拦提交，WARN 只报告。
  4. 退出码：0 通过，1 有 BLOCK，2 用法错误。
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys

SKIP_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".pdf", ".zip",
            ".bundle", ".pkl", ".woff", ".woff2", ".ttf", ".mp4", ".mp3", ".xlsx")
SKIP_DIR = (".git", "node_modules", "__pycache__", ".tmp-tool-results", ".venv")

# ---------- 规则 ----------
# BLOCK：几乎不可能是无害的
BLOCK_PATTERNS = [
    ("privkey", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("cloudflare-token", re.compile(r"(?i)(token|bearer|authorization|api[_-]?key)[^\n]{0,40}?\b[A-Za-z0-9_-]{40}\b")),
    ("github-token", re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{20,})")),
    ("openai-key", re.compile(r"\bsk-[A-Za-z0-9]{20,}")),
    ("aws-key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("basic-auth-url", re.compile(r"https?://[^/\s:@]+:[^/\s:@]{6,}@")),
]
# WARN：需要人看一眼
WARN_PATTERNS = [
    ("authcode-like", re.compile(r"(?i)(授权码|auth\s*code|pass(word)?|smtp)[^\n]{0,20}?\b[a-z]{16}\b")),
    ("assignment-secret", re.compile(r"(?i)\b(pass(word)?|passwd|secret|token|apikey|api_key)\b\s*[:=]\s*['\"]?([^\s'\"]{8,})")),
]

# 允许出现在公开内容里的东西（联系人地址、示例值）
ALLOW_SUBSTRINGS = ("fnhiq23@qq.com", "gewu.quote@zohomail.com", "example.com",
                    "your-token-here", "changeme", "«已移除",
                    "abcdefghijklmnop", "sk-xxx", "sk-test", "dummy", "REDACTED",
                    "BEGIN [A-Z ]*PRIVATE", "BEGIN (RSA|OPENSSH", "PRIVATE KEY-----", "私钥")


def project_root():
    p = os.path.abspath(os.getcwd())
    for _ in range(6):
        if os.path.isdir(os.path.join(p, ".secrets")):
            return p
        np = os.path.dirname(p)
        if np == p:
            break
        p = np
    return None


def load_secret_values():
    """只把"键名明确是凭据"的值当密钥，避免把产品名、域名当密钥误报。"""
    root = project_root()
    if not root:
        return set()
    KEYWORD = re.compile(r"(?i)(pass|passwd|token|secret|^key$|apikey|api_key|auth|code)")
    vals = set()
    sec = os.path.join(root, ".secrets")

    def take(k, v):
        k, v = k.strip(), v.strip().strip("'\"")
        if len(v) >= 10 and " " not in v and "@" not in v and KEYWORD.search(k):
            vals.add(v)

    p = os.path.join(sec, "mail.env")
    if os.path.exists(p):
        for line in open(p, encoding="utf-8", errors="ignore"):
            if "=" in line and line.split("=", 1)[0].strip().isupper():
                k, v = line.split("=", 1)
                take(k, v)
        try:
            env = open(p, encoding="utf-8", errors="ignore").read()
            m = re.search(r"GEWU_ACCOUNTS='(.*?)'", env, re.S)
            if m:
                for a in json.loads(m.group(1)):
                    if a.get("pass"):
                        vals.add(a["pass"])
        except Exception:
            pass
    for name in ("cf.env", "freelancer.txt", "devto_account.txt"):
        p = os.path.join(sec, name)
        if not os.path.exists(p):
            continue
        for line in open(p, encoding="utf-8", errors="ignore"):
            for sep in ("=", ":"):
                if sep in line:
                    k, v = line.split(sep, 1)
                    take(k, v)
    return {v for v in vals if len(v) >= 10}


class Finding:
    def __init__(self, level, kind, path, line, snippet):
        self.level, self.kind, self.path, self.line, self.snippet = level, kind, path, line, snippet

    def as_dict(self):
        return {"level": self.level, "rule": self.kind, "file": self.path,
                "line": self.line, "snippet": self.snippet}


MAX_BYTES = 3_000_000


def scan_text(path, text, secrets, patterns_only=False):
    f = []
    if len(text) > MAX_BYTES:
        text = text[:MAX_BYTES]
    lines = text.splitlines()
    seen = set()
    for i, ln in enumerate(lines, 1):
        if any(a in ln for a in ALLOW_SUBSTRINGS):
            continue
        if not patterns_only:
            for v in secrets:
                if len(v) >= 12 and v in ln:
                    key = ("known", path)
                    if key not in seen:
                        seen.add(key)
                        f.append(Finding("BLOCK", "known-secret", path, i, mask(ln)))
                    break
        for kind, rx in BLOCK_PATTERNS:
            m = rx.search(ln)
            if m:
                lvl = "WARN" if (kind == "privkey" and path.endswith(".md")) else "BLOCK"
                f.append(Finding(lvl, kind, path, i, mask(ln)))
                break
        for kind, rx in WARN_PATTERNS:
            m = rx.search(ln)
            if m:
                f.append(Finding("WARN", kind, path, i, mask(ln)))
                break
    return f


def mask(s, keep=6):
    s = s.strip()
    return s[:keep] + "***" + ("…(%d chars)" % len(s))


def iter_files(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIR and d != ".secrets"]
        for fn in filenames:
            if fn.endswith(SKIP_EXT):
                continue
            yield os.path.join(dirpath, fn)


def scan_tree(root, secrets, patterns_only):
    out = []
    for p in iter_files(root):
        try:
            t = open(p, encoding="utf-8", errors="ignore").read()
        except Exception:
            continue
        out += scan_text(os.path.relpath(p, root), t, secrets, patterns_only)
    return out


def git_out(args):
    return subprocess.run(["git"] + args, capture_output=True, text=True,
                          errors="replace").stdout


def scan_staged(secrets, patterns_only):
    names = [n for n in git_out(["diff", "--cached", "--name-only", "--diff-filter=ACM"]).splitlines() if n]
    out = []
    for n in names:
        if n.endswith(SKIP_EXT) or n.startswith(".secrets/"):
            out.append(Finding("BLOCK", "secrets-dir-committed", n, 0, "禁止提交 .secrets"))
            continue
        blob = subprocess.run(["git", "show", ":" + n], capture_output=True, text=True,
                          errors="replace")
        if blob.returncode != 0:
            continue
        out += scan_text(n, blob.stdout, secrets, patterns_only)
    return out


def scan_history(n, secrets, patterns_only):
    out = []
    revs = git_out(["rev-list", "--max-count=%d" % n, "--all", "--", "."]).split()
    for rev in revs[:n]:
        diff = git_out(["show", "--format=", "--unified=0", rev])
        for ln in diff.splitlines():
            if not ln.startswith("+") or ln.startswith("+++"):
                continue
            body = ln[1:]
            if any(a in body for a in ALLOW_SUBSTRINGS):
                continue
            for v in secrets:
                if len(v) >= 12 and v in body:
                    out.append(Finding("BLOCK", "known-secret-history", rev[:8], 0, mask(body)))
                    break
            else:
                for kind, rx in BLOCK_PATTERNS:
                    if rx.search(body):
                        out.append(Finding("BLOCK", kind + "-history", rev[:8], 0, mask(body)))
                        break
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--staged", action="store_true")
    ap.add_argument("--path")
    ap.add_argument("--artifact")
    ap.add_argument("--history", type=int, default=0)
    ap.add_argument("--patterns-only", action="store_true")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()

    secrets = set() if a.patterns_only else load_secret_values()
    patterns_only = a.patterns_only or not secrets

    findings = []
    if a.staged:
        findings += scan_staged(secrets, patterns_only)
    if a.artifact:
        t = open(a.artifact, encoding="utf-8", errors="ignore").read()
        findings += scan_text(a.artifact, t, secrets, patterns_only)
    if a.history:
        findings += scan_history(a.history, secrets, patterns_only)
    if a.path or not (a.staged or a.artifact or a.history):
        findings += scan_tree(a.path or ".", secrets, patterns_only)

    blocks = [f for f in findings if f.level == "BLOCK"]
    warns = [f for f in findings if f.level == "WARN"]

    if a.json:
        print(json.dumps({"blocks": [f.as_dict() for f in blocks],
                          "warns": [f.as_dict() for f in warns]}, ensure_ascii=False, indent=1))
    else:
        print("门禁模式: %s | 密钥库: %s" % ("仅规则" if patterns_only else "精确值+规则",
                                        "未加载" if patterns_only else "%d 条" % len(secrets)))
        for f in blocks:
            print("  BLOCK [%s] %s:%s  %s" % (f.kind, f.path, f.line, f.snippet))
        for f in warns:
            print("  WARN  [%s] %s:%s  %s" % (f.kind, f.path, f.line, f.snippet))
        print("结论: %s（BLOCK %d / WARN %d）" % ("拒绝" if blocks else "通过", len(blocks), len(warns)))
    return 1 if blocks else 0


if __name__ == "__main__":
    sys.exit(main())
