import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import fetch_html_basic, mercari_search_url

url = mercari_search_url("guitar")
html, err = fetch_html_basic(url)
if not html:
    print("fetch fail", err)
    sys.exit(1)

m = re.search(
    r".{0,400}/us/item/m\d+.{0,400}",
    html,
    re.DOTALL | re.IGNORECASE,
)
if m:
    snippet = m.group(0)
    snippet = re.sub(r"\s+", " ", snippet)[:1200]
    print(snippet)
else:
    print("no item link match (may be Cloudflare challenge HTML)")
