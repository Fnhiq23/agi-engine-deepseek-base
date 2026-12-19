# Security

## No credentials in this repository

This repository is public. It must never contain API keys, tokens, passwords, private keys, customer data or supplier pricing.

Every push is scanned by `.github/security/secret_gate.py` (see `.github/workflows/secret-gate.yml`). A push that adds a credential-like string fails the check.

## Reporting

If you find a leaked credential, a security issue, or content that should not be public, open a private security advisory on this repository, or email **gewu.quote@zohomail.com** with the subject `SECURITY`.

Please do not open a public issue for a live credential.
