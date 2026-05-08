import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import carousell_search_url, fetch_html_basic

url = carousell_search_url("guitar")
html, err = fetch_html_basic(url)
if not html:
    print("fetch fail", err)
    sys.exit(1)

# First price p tag with context
m = re.search(
    r".{0,800}<p\b[^>]*title=[\"']S\$[\d,]+(?:\.\d+)?[\"'][^>]*>.{0,400}",
    html,
    re.DOTALL | re.IGNORECASE,
)
if m:
    snippet = m.group(0)
    snippet = re.sub(r"\s+", " ", snippet)[:1200]
    print(snippet)
else:
    print("no match")
