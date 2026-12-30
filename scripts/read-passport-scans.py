#!/usr/bin/env python3
"""Прочитать PDF паспортов маршрутов на раннере и напечатать их в журнал.

Паспорт — часто скан без текстового слоя, и распознавание через прод
(Mistral OCR) 28.12 отвечало 429 на каждый файл. Здесь тот же документ
читается без ключей: текстовый слой, если он есть, иначе tesseract; рядом
страница картинкой в base64 — чтобы сверить цифры глазами, а не верить машине.

Адреса — из маркера `.github/triggers/passport-scans.json`. Хосты закрытым
списком: маркер правится в PR, и скачивать по нему что угодно нельзя.
Не скачалось или не прочиталось — сказано поимённо, и прогон красный.

`lists` в маркере — страницы-реестры тех же сайтов: печатаются все ссылки на
PDF с подписью, чтобы «паспорта у маршрута нет» было ответом, а не догадкой.
"""
import base64
import html
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

HOSTS = {'visitkamchatka.ru', 'www.visitkamchatka.ru', 'vulcanikamchatki.ru', 'www.vulcanikamchatki.ru'}
MAX_BYTES = 40 * 1024 * 1024


def run(*cmd: str) -> str:
    return subprocess.run(cmd, check=True, capture_output=True, timeout=180).stdout.decode('utf-8', 'replace')


def fetch(url: str, pdf: bool = True) -> bytes:
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != 'https' or parts.hostname not in HOSTS:
        raise ValueError('адрес вне списка разрешённых сайтов')
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; VedarProbe/1.0)'})
    with urllib.request.urlopen(req, timeout=60) as res:
        final = urllib.parse.urlsplit(res.geturl())
        if final.scheme != 'https' or final.hostname not in HOSTS:
            raise ValueError('сайт переадресовал на чужой адрес')
        data = res.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError('файл больше 40 МБ')
    if pdf and data[:5] != b'%PDF-':
        raise ValueError('ответ не PDF')
    return data


def read(slug: str, url: str, images: bool, dpi: int, max_pages: int) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        d = pathlib.Path(tmp)
        (d / 'p.pdf').write_bytes(fetch(url))
        layer = run('pdftotext', '-layout', str(d / 'p.pdf'), '-').strip()
        has_layer = len(layer) > 400
        if has_layer:
            print(f'--- {slug}: текстовый слой\n{layer}')
        run('pdftoppm', '-r', '250', '-gray', '-l', str(max_pages), '-png', str(d / 'p.pdf'), str(d / 'o'))
        pages = sorted(d.glob('o*.png'))
        if not pages:
            raise ValueError('в PDF нет страниц')
        for i, png in enumerate(pages, 1):
            if not has_layer:
                print(f'--- {slug}: страница {i}, tesseract')
                print(run('tesseract', str(png), '-', '-l', 'rus+eng', '--psm', '4').strip())
            if images:
                out = d / f'v{i}'
                run('pdftoppm', '-r', str(dpi), '-gray', '-f', str(i), '-l', str(i), '-singlefile',
                    '-jpeg', '-jpegopt', 'quality=55', str(d / 'p.pdf'), str(out))
                b64 = base64.b64encode(out.with_suffix('.jpg').read_bytes()).decode()
                for k in range(0, len(b64), 8000):
                    print(f'@@IMG {slug} {i} {b64[k:k + 8000]}')


def plain(fragment: str) -> str:
    return ' '.join(html.unescape(re.sub(r'<[^>]*>', ' ', fragment)).split())


def read_list(url: str) -> None:
    """Строка таблицы или абзац страницы, где есть ссылка на PDF: подпись и адреса."""
    page = fetch(url, pdf=False).decode('utf-8', 'replace')
    found = 0
    for m in re.finditer(r'<a\s[^>]*href=["\']([^"\']+\.pdf[^"\']*)["\'][^>]*>(.*?)</a>', page, re.I | re.S):
        found += 1
        print(f'@@PDF {plain(page[max(0, m.start() - 700):m.start()])[-160:]} >> {plain(m.group(2))} | {m.group(1)}')
    if not found:
        raise ValueError('на странице нет ссылок на PDF')
    print(f'ссылок на PDF: {found}')


def main(path: str) -> int:
    cfg = json.loads(pathlib.Path(path).read_text(encoding='utf-8'))
    items = cfg['passports']
    failed = []
    for url in cfg.get('lists', []):
        print(f'\n===== список · {url}', flush=True)
        try:
            read_list(url)
        except Exception as e:
            failed.append(url)
            print(f'НЕ ПРОЧИТАН список {url}: {type(e).__name__}: {e}')
    for it in items:
        print(f'\n===== {it["slug"]} · {it["url"]}', flush=True)
        try:
            read(it['slug'], it['url'], bool(cfg.get('images')), int(cfg.get('dpi', 90)), int(cfg.get('maxPages', 6)))
        except Exception as e:  # отказ одного паспорта не должен скрыть остальные
            failed.append(it['slug'])
            detail = getattr(e, 'stderr', b'') or b''
            print(f'НЕ ПРОЧИТАН {it["slug"]}: {type(e).__name__}: {e} {detail.decode("utf-8", "replace")[:300]}')
    total = len(items) + len(cfg.get('lists', []))
    print(f'\nИТОГО: прочитано {total - len(failed)} из {total}; не прочитаны: {", ".join(failed) or "нет"}')
    return 1 if failed or not items else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
