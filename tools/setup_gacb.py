#!/usr/bin/env python3
"""Write src/config.json with a git-as-backend-central (gacb) share for the private data repo.

The real fine-grained token never ends up in this repo: it is handed to gacb once (over HTTPS) to hold encrypted,
and the site ships only a share id + secret that lets gacb act within the granted permission on that one repo.
Anyone who opens the site's JS can use that share (Mode 1, "open"): keep the repo for this data only.

Usage:
  uv run tools/setup_gacb.py --repo https://github.com/<owner>/<private-repo>.git
                              [--endpoint https://git-as-backend-central.barton-fna.workers.dev]

Needs a fine-grained token limited to that one repo with "Contents: Read and write", and the repo must already have a
`main` branch (a README is enough). Read from AFVALCAFE_TOKEN or a hidden prompt; never printed.
Also: the gacb Worker's ALLOWED_ORIGINS must include https://afvalcafe.github.io.
"""
import argparse
import getpass
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

CONFIG = Path(__file__).resolve().parent.parent / "src" / "config.json"
DEFAULT_ENDPOINT = "https://git-as-backend-central.barton-fna.workers.dev"


def create_share(endpoint, repo_url, token):
    req = urllib.request.Request(
        f"{endpoint}/shares",
        method="POST",
        data=json.dumps({
            "repoUrl": repo_url,
            "hostToken": token,
            "permission": "rw",
            "ownerId": "afvalcafe-storage-owner",
            "mode": "open",
        }).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "afvalcafe-setup", "Origin": "https://afvalcafe.github.io"},
    )
    try:
        with urllib.request.urlopen(req) as res:
            return json.load(res)
    except urllib.error.HTTPError as e:
        sys.exit(f"gacb rejected the request ({e.code}): {e.read().decode(errors='replace')}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", required=True, metavar="URL")
    ap.add_argument("--endpoint", default=DEFAULT_ENDPOINT, metavar="URL")
    args = ap.parse_args()
    token = (os.environ.get("AFVALCAFE_TOKEN") or getpass.getpass("Fine-grained token: ")).strip()
    if not token:
        sys.exit("No token.")
    share = create_share(args.endpoint, args.repo, token)
    CONFIG.write_text(json.dumps({"gacb": {"endpoint": args.endpoint, "shareId": share["shareId"], "secret": share["secret"]}}) + "\n")
    print(f"Wrote {CONFIG}. Commit and push it.")


if __name__ == "__main__":
    main()
