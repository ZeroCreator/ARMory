import os
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.testclient import TestClient

from app.routers import alexandrite, backup


def test_alexandrite_search_controls_match_script_and_restore_root():
    project_root = Path(__file__).resolve().parents[1]
    template = (project_root / "app" / "templates" / "alexandrite.html").read_text(encoding="utf-8")
    script = (project_root / "app" / "static" / "js" / "alexandrite.js").read_text(encoding="utf-8")

    control_ids = (
        "alexandrite-search-name-form",
        "alexandrite-search-name-input",
        "alexandrite-search-content-form",
        "alexandrite-search-content-input",
    )
    assert all(f'id="{control_id}"' in template for control_id in control_ids)
    assert all(control_id in script for control_id in control_ids)
    assert "alexandrite-search-mode" not in script
    assert "localStorage.setItem('alexandrite_root', root)" in script
    assert "const saved = localStorage.getItem('alexandrite_root')" in script


class FakeYandexDisk:
    def __init__(self, files=None):
        self.files = files or []
        self.uploaded = []

    def list_files(self, remote_path):
        return self.files

    def ensure_folders(self, remote_path):
        return True

    def upload_file(self, local_path, remote_path, overwrite=True):
        self.uploaded.append((Path(local_path).read_bytes(), remote_path, overwrite))
        return True


def test_alexandrite_tree_loads_each_directory_on_demand(tmp_path, monkeypatch):
    root = tmp_path / "vault"
    nested = root / "nested"
    deep = nested / "deep"
    leaf = root / "leaf"
    deep.mkdir(parents=True)
    leaf.mkdir()
    (root / "root.md").write_text("root", encoding="utf-8")
    (nested / "note.md").write_text("note", encoding="utf-8")
    (deep / "deep.md").write_text("deep", encoding="utf-8")
    (leaf / "leaf.md").write_text("leaf", encoding="utf-8")

    scanned_directories = []
    counted_directories = []
    original_iterdir = Path.iterdir
    original_scandir = alexandrite.os.scandir

    def track_iterdir(path):
        scanned_directories.append(path.resolve())
        return original_iterdir(path)

    def track_scandir(path):
        counted_directories.append(Path(path).resolve())
        return original_scandir(path)

    monkeypatch.setattr(Path, "iterdir", track_iterdir)
    monkeypatch.setattr(alexandrite.os, "scandir", track_scandir)
    app = FastAPI()
    app.include_router(alexandrite.router)

    with TestClient(app) as client:
        root_response = client.get(
            "/api/alexandrite/tree",
            params={"root": str(root)},
        )

        assert root_response.status_code == 200
        assert root_response.json()["tree"] == [
            {
                "name": "leaf",
                "path": "leaf",
                "type": "directory",
                "file_count": 1,
            },
            {"name": "nested", "path": "nested", "type": "directory"},
            {"name": "root.md", "path": "root.md", "type": "file", "size": 4},
        ]
        assert scanned_directories == [root.resolve()]
        assert set(counted_directories) == {root.resolve(), leaf.resolve(), nested.resolve()}
        assert deep.resolve() not in counted_directories

        scanned_directories.clear()
        counted_directories.clear()
        nested_response = client.get(
            "/api/alexandrite/tree",
            params={"root": str(root), "path": "nested"},
        )

        assert nested_response.status_code == 200
        assert nested_response.json()["tree"] == [
            {
                "name": "deep",
                "path": "nested/deep",
                "type": "directory",
                "file_count": 1,
            },
            {
                "name": "note.md",
                "path": "nested/note.md",
                "type": "file",
                "size": 4,
            },
        ]
        assert scanned_directories == [nested.resolve()]
        assert set(counted_directories) == {nested.resolve(), deep.resolve()}

        invalid_path_response = client.get(
            "/api/alexandrite/tree",
            params={"root": str(root), "path": "../outside"},
        )

    assert invalid_path_response.status_code == 400


def test_alexandrite_search_matches_names_and_text_within_scope(tmp_path):
    root = tmp_path / "vault"
    scope = root / "notes"
    nested = scope / "nested"
    nested.mkdir(parents=True)
    (scope / "Report notes.txt").write_text("x" * 8190 + "needle", encoding="utf-8")
    (nested / "daily.md").write_text("A NEEDLE appears here", encoding="utf-8")
    (scope / "image.png").write_bytes(b"needle")
    (root / "outside.md").write_text("needle", encoding="utf-8")

    app = FastAPI()
    app.include_router(alexandrite.router)

    with TestClient(app) as client:
        name_response = client.get(
            "/api/alexandrite/search",
            params={
                "root": str(root),
                "path": "notes",
                "query": "report",
                "mode": "name",
            },
        )
        content_response = client.get(
            "/api/alexandrite/search",
            params={
                "root": str(root),
                "path": "notes",
                "query": "needle",
                "mode": "content",
            },
        )
        root_response = client.get(
            "/api/alexandrite/search",
            params={
                "root": str(root),
                "query": "needle",
                "mode": "content",
            },
        )
        invalid_path_response = client.get(
            "/api/alexandrite/search",
            params={
                "root": str(root),
                "path": "../outside",
                "query": "needle",
                "mode": "content",
            },
        )

    assert name_response.status_code == 200
    assert [item["path"] for item in name_response.json()["results"]] == [
        "notes/Report notes.txt",
    ]
    assert content_response.status_code == 200
    assert [item["path"] for item in content_response.json()["results"]] == [
        "notes/nested/daily.md",
        "notes/Report notes.txt",
    ]
    assert root_response.status_code == 200
    assert [item["path"] for item in root_response.json()["results"]] == [
        "notes/nested/daily.md",
        "notes/Report notes.txt",
        "outside.md",
    ]
    assert invalid_path_response.status_code == 400


@pytest.mark.asyncio
async def test_alexandrite_archive_can_be_created_locally(tmp_path, monkeypatch):
    source = tmp_path / "alexandrite"
    source.mkdir()
    (source / "note.md").write_text("note", encoding="utf-8")
    local_backups = tmp_path / "backups"
    monkeypatch.setattr(backup.settings, "alexandrite_vault_path", str(source))
    monkeypatch.setattr(backup, "LOCAL_BACKUPS", local_backups)
    monkeypatch.setattr(backup, "_get_yandex", lambda: None)

    result = await backup.create_alexandrite_archive({"backup_target": "local"})

    assert result["target"] == "local"
    assert result["local_saved"] is True
    assert result["yandex_saved"] is False
    assert (local_backups / result["archive"]).is_file()


@pytest.mark.asyncio
async def test_alexandrite_archive_can_be_created_in_both_storages(tmp_path, monkeypatch):
    source = tmp_path / "alexandrite"
    source.mkdir()
    (source / "note.md").write_text("note", encoding="utf-8")
    local_backups = tmp_path / "backups"
    yandex = FakeYandexDisk()
    monkeypatch.setattr(backup.settings, "alexandrite_vault_path", str(source))
    monkeypatch.setattr(backup, "LOCAL_BACKUPS", local_backups)
    monkeypatch.setattr(backup, "_get_yandex", lambda: yandex)

    result = await backup.create_alexandrite_archive({"backup_target": "both"})

    assert result["target"] == "both"
    assert result["local_saved"] is True
    assert result["yandex_saved"] is True
    assert (local_backups / result["archive"]).is_file()
    assert yandex.uploaded[0][1] == f"{backup.REMOTE_ALEXANDRITE_BACKUPS}/{result['archive']}"


@pytest.mark.asyncio
async def test_alexandrite_archives_are_sorted_from_early_to_late(tmp_path, monkeypatch):
    local_backups = tmp_path / "backups"
    local_backups.mkdir()
    old_local = local_backups / "alexandrite_backup_20260101_000000.tar.gz"
    new_local = local_backups / "alexandrite_backup_20260103_000000.tar.gz"
    old_local.write_bytes(b"old")
    new_local.write_bytes(b"new")
    old_timestamp = datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp()
    new_timestamp = datetime(2026, 1, 3, tzinfo=timezone.utc).timestamp()
    os.utime(old_local, (old_timestamp, old_timestamp))
    os.utime(new_local, (new_timestamp, new_timestamp))
    yandex = FakeYandexDisk([
        {
            "type": "file",
            "name": "alexandrite_backup_20260102_000000.tar.gz",
            "size": 4,
            "modified": "2026-01-02T00:00:00Z",
        }
    ])
    monkeypatch.setattr(backup, "LOCAL_BACKUPS", local_backups)
    monkeypatch.setattr(backup, "_get_yandex", lambda: yandex)

    result = await backup.list_alexandrite_archives()

    assert [item["name"] for item in result["archives"]] == [
        old_local.name,
        "alexandrite_backup_20260102_000000.tar.gz",
        new_local.name,
    ]
    assert all(item["source"] in {"local", "yandex"} for item in result["archives"])


@pytest.mark.asyncio
async def test_local_alexandrite_archive_download_returns_file_response(tmp_path, monkeypatch):
    local_backups = tmp_path / "backups"
    local_backups.mkdir()
    archive_name = "alexandrite_backup_20260104_000000.tar.gz"
    (local_backups / archive_name).write_bytes(b"archive")
    monkeypatch.setattr(backup, "LOCAL_BACKUPS", local_backups)

    response = await backup.download_alexandrite_archive(archive_name, "local")

    assert isinstance(response, FileResponse)
    assert response.path == local_backups / archive_name
