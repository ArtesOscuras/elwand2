"""Chromium proxy arguments for the mandatory Elwand traffic recorder."""

import os


def chrome_proxy_args():
    proxy = os.environ.get("ELWAND_PROXY_URL", "").strip()
    if not proxy:
        return []
    args = [f"--proxy-server={proxy}"]
    spki = os.environ.get("ELWAND_PROXY_CA_SPKI", "").strip()
    if spki:
        args.append(f"--ignore-certificate-errors-spki-list={spki}")
    return args
