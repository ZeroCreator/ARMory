import os
import uuid
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response

from app.config import get_settings


router = APIRouter(tags=["branding"])
MAX_LOGO_SIZE = 5 * 1024 * 1024


def _company_logo_path() -> Path:
    uploads_path = Path(get_settings().local_storage_path).expanduser().resolve()
    return uploads_path / ".branding" / "company-logo"


def company_logo_url() -> str | None:
    logo_path = _company_logo_path()
    if not logo_path.is_file():
        return None
    return f"/api/branding/company-logo?v={logo_path.stat().st_mtime_ns}"


def _image_media_type(content: bytes) -> str | None:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.get("/api/branding/company-logo")
async def get_company_logo():
    logo_path = _company_logo_path()
    if not logo_path.is_file():
        raise HTTPException(status_code=404, detail="Логотип компании не загружен")
    content = logo_path.read_bytes()
    media_type = _image_media_type(content)
    if media_type is None:
        raise HTTPException(status_code=415, detail="Файл логотипа имеет неподдерживаемый формат")
    return Response(content, media_type=media_type, headers={"Cache-Control": "no-cache"})


@router.post("/api/branding/company-logo")
async def upload_company_logo(file: UploadFile = File(...)):
    content = await file.read(MAX_LOGO_SIZE + 1)
    await file.close()
    if len(content) > MAX_LOGO_SIZE:
        raise HTTPException(status_code=413, detail="Размер логотипа не должен превышать 5 МБ")
    if _image_media_type(content) is None:
        raise HTTPException(status_code=415, detail="Загрузите изображение PNG, JPEG или WebP")

    logo_path = _company_logo_path()
    temporary_path = logo_path.with_name(f".company-logo-{uuid.uuid4().hex}.tmp")
    try:
        logo_path.parent.mkdir(parents=True, exist_ok=True)
        with temporary_path.open("xb") as temporary_file:
            temporary_file.write(content)
        os.replace(temporary_path, logo_path)
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Не удалось сохранить логотип компании") from exc
    finally:
        temporary_path.unlink(missing_ok=True)

    return {"url": company_logo_url()}


@router.delete("/api/branding/company-logo", status_code=204)
async def restore_armory_logo():
    logo_path = _company_logo_path()
    try:
        logo_path.unlink(missing_ok=True)
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Не удалось восстановить логотип ARMory") from exc
    return Response(status_code=204)
