from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]


class PageAssetsParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "script" and attributes.get("src"):
            self.assets.append(("script", attributes["src"]))
        elif tag == "link" and "stylesheet" in attributes.get("rel", "").split():
            self.assets.append(("style", attributes["href"]))


def test_application_templates_load_styles_and_scripts_from_static_files():
    template_files = (ROOT / "app" / "templates").rglob("*.html")
    referenced_assets = []
    for template_path in template_files:
        parser = PageAssetsParser()
        parser.feed(template_path.read_text(encoding="utf-8"))
        referenced_assets.extend(parser.assets)

    assert referenced_assets
    stylesheet_paths = []
    for kind, asset in referenced_assets:
        parsed = urlsplit(asset)
        assert parsed.scheme == "" and parsed.netloc == "", asset
        assert parsed.path.startswith("/static/"), asset
        local_path = ROOT / "app" / "static" / parsed.path.removeprefix("/static/")
        assert local_path.is_file(), asset
        if kind == "style":
            stylesheet_paths.append(local_path)

    landing_styles = (ROOT / "armory-landing" / "styles.css").read_text(encoding="utf-8")
    assert "@import url('/static/vendor/fonts/fonts.css')" in landing_styles
    stylesheet_paths.append(ROOT / "armory-landing" / "styles.css")

    for stylesheet_path in stylesheet_paths:
        stylesheet = stylesheet_path.read_text(encoding="utf-8")
        for reference in re.findall(r"url\(\s*['\"]?([^)'\"]+)", stylesheet):
            if reference.startswith(("data:", "#")):
                continue
            parsed = urlsplit(reference)
            assert parsed.scheme == "" and parsed.netloc == "", reference
            if parsed.path.startswith("/static/"):
                dependency_path = ROOT / "app" / "static" / parsed.path.removeprefix("/static/")
            elif parsed.path.startswith("/landing/"):
                dependency_path = ROOT / "armory-landing" / parsed.path.removeprefix("/landing/")
            else:
                dependency_path = stylesheet_path.parent / parsed.path
            assert dependency_path.is_file(), reference
