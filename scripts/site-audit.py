#!/usr/bin/env python3
"""
Аудит чужого сайта с раннера GitHub — ТОЛЬКО ЧТЕНИЕ (GET и HEAD).

Зачем отдельно от крон-роута partner-site-audit: тот ходит с прода и
зашит на один хост (SSRF-довод), а здесь раннер, хост берётся из маркера
.github/triggers/site-audit.json, и нужен не снимок страниц, а разбор:
вход (редиректы, TLS, заголовки), robots и sitemap, обход до N страниц с
метаданными, битые внутренние ссылки, тонкие страницы, картинки без alt.
Lighthouse запускает сам workflow следующим шагом — здесь только стандартная
библиотека Python, чтобы прогон не зависел от установки пакетов.

Вежливость: один запрос за раз, пауза между запросами, свой User-Agent с
адресом платформы — владелец сайта видит в логах, кто приходил.

Вывод: markdown в stdout (его workflow кладёт в сводку и в check-run) и
JSON в файл --json для разбора машиной. Страницы для Lighthouse — в файл
--lh-pages (главная и две самые ссылаемые внутренние).

Перепись sitemap (--sitemap-census N, 13.10): обход по ссылкам видит 60
страниц, а у vedarai.ru их в sitemap около девятисот, и дефекты там
массовые — по шаблону на сотни карточек (аудит 29.09, Н1–Н14). Перепись
проходит каждый адрес sitemap без перехода по редиректу и считает по
разделам: код, title, description, H1, canonical и ГДЕ он стоит (Google
читает canonical только из <head>, а Next 15 стримит метаданные в <body>
всем ботам не из htmlLimitedBots), сколько meta robots (два разных —
Яндекс выбирает разрешающий), soft-404, og:image.

--ua googlebot|yandex — смотреть страницы глазами бота. Только для
vedarai.ru: представляться чужим краулером на чужом сайте нельзя.
"""
from __future__ import annotations

import argparse
import html
import json
import math
import os
import re
import socket
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, deque
from datetime import datetime, timezone
from html.parser import HTMLParser

UA = 'Mozilla/5.0 (compatible; VedarSiteAudit/1.0; +https://vedarai.ru)'
TIMEOUT = 20
# Пауза между запросами; переменная окружения — только для теста скрипта на локальном сервере.
PAUSE = float(os.environ.get('SITE_AUDIT_PAUSE', '0.4'))
# Длина <title> целиком, с названием сайта. Тот же предел, что TITLE_LIMIT в
# lib/seo/title-fit (аудит 01.10): инструмент, строже правила проекта, звал на
# правку 13 заголовков, которые правило считает нормальными (прогон 5).
TITLE_LIMIT = 65
# Сколько страниц-продолжений списков (?page=N) перепись обходит как источники
# ссылок, больше — нет: у самого длинного списка Ведара их меньше двадцати.
PAGED_CAP = 200
# Адреса с параметрами, на которые ведут ссылки вместо самого адреса sitemap
# (/planning?mode=trail при /planning, 14.10): сколько вариантов одной страницы
# перепись открывает, чтобы прочитать их canonical, и сколько всего. Открываются
# только варианты страниц без единой прямой ссылки, самые частые первыми.
VARIANTS_PER_URL = 3
VARIANTS_TOTAL = 60

# Заголовки ботов — ТОЛЬКО для нашего домена (см. шапку). Строки — те, что
# боты присылают сами; по ним Next решает, отдавать ли метаданные в <head>.
BOT_UA = {
    'googlebot': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) '
                 'Chrome/120.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'yandex': 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
}
OWN_HOSTS = {'vedarai.ru'}
LOOPBACK = {'127.0.0.1', 'localhost'}
CURRENT_UA = UA


# ─── сеть ───────────────────────────────────────────────────────────────────

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: N802
        return None


OPENER_NOREDIR = urllib.request.build_opener(NoRedirect)


def fetch(url: str, method: str = 'GET', follow: bool = True, max_hops: int = 6) -> dict:
    """Один запрос с ручной цепочкой редиректов. Никогда не бросает."""
    chain: list[tuple[str, int]] = []
    cur = url
    t0 = time.monotonic()
    for _ in range(max_hops):
        req = urllib.request.Request(cur, method=method, headers={
            'User-Agent': CURRENT_UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
            'Accept-Encoding': 'gzip, deflate', 'Accept-Language': 'ru,en;q=0.5',
        })
        try:
            with OPENER_NOREDIR.open(req, timeout=TIMEOUT) as r:
                code = r.status
                hdrs = {k.lower(): v for k, v in r.headers.items()}
                body = b'' if method == 'HEAD' else r.read(3_000_000)
        except urllib.error.HTTPError as e:
            code = e.code
            hdrs = {k.lower(): v for k, v in e.headers.items()}
            try:
                body = b'' if method == 'HEAD' else e.read(3_000_000)
            except Exception:
                body = b''
        except Exception as e:  # DNS, TLS, таймаут, сброс
            return {'url': url, 'final': cur, 'code': 0, 'error': f'{type(e).__name__}: {str(e)[:160]}',
                    'chain': chain, 'headers': {}, 'body': b'', 'ms': int((time.monotonic() - t0) * 1000)}
        chain.append((cur, code))
        if follow and code in (301, 302, 303, 307, 308) and hdrs.get('location'):
            cur = urllib.parse.urljoin(cur, hdrs['location'])
            continue
        if hdrs.get('content-encoding', '').lower() == 'gzip' and body:
            import gzip
            try:
                body = gzip.decompress(body)
            except Exception:
                pass
        return {'url': url, 'final': cur, 'code': code, 'error': None, 'chain': chain,
                'headers': hdrs, 'body': body, 'ms': int((time.monotonic() - t0) * 1000)}
    return {'url': url, 'final': cur, 'code': 0, 'error': 'слишком длинная цепочка редиректов',
            'chain': chain, 'headers': {}, 'body': b'', 'ms': int((time.monotonic() - t0) * 1000)}


def cert_info(host: str) -> dict:
    try:
        ctx = ssl.create_default_context()
        with socket.create_connection((host, 443), timeout=TIMEOUT) as s:
            with ctx.wrap_socket(s, server_hostname=host) as ss:
                c = ss.getpeercert()
                exp = datetime.strptime(c['notAfter'], '%b %d %H:%M:%S %Y %Z').replace(tzinfo=timezone.utc)
                sans = [v for k, v in c.get('subjectAltName', []) if k == 'DNS']
                issuer = dict(x[0] for x in c.get('issuer', ()))
                return {'ok': True, 'expires': exp.isoformat(), 'days_left': (exp - datetime.now(timezone.utc)).days,
                        'issuer': issuer.get('organizationName') or issuer.get('commonName'), 'sans': sans,
                        'tls': ss.version()}
    except Exception as e:
        return {'ok': False, 'error': f'{type(e).__name__}: {str(e)[:160]}'}


# ─── разбор HTML ────────────────────────────────────────────────────────────

class Page(HTMLParser):
    def __init__(self, base: str):
        super().__init__(convert_charrefs=True)
        self.base = base
        self.title = ''
        self._in_title = False
        self.meta: dict[str, str] = {}
        self.og: dict[str, str] = {}
        self.canonical: str | None = None
        self.lang: str | None = None
        self.viewport = False
        self.h1: list[str] = []
        self.h2 = 0
        self._in_h: str | None = None
        self.links: list[str] = []
        self.imgs = 0
        self.imgs_no_alt = 0     # атрибута alt нет вовсе — дефект
        self.imgs_empty_alt = 0  # alt="" — декоративная картинка рядом с подписью, так и надо (WCAG)
        self.scripts = 0
        self.jsonld: list[str] = []
        self._in_jsonld = False
        self._jsonld_buf = ''
        self.jsonld_blocks: list[str] = []   # текст каждого <script type="application/ld+json">
        self.http_assets = 0
        self.hreflang = 0
        self.favicon = False
        self._skip = 0
        self.words = 0
        self.forms = 0
        self.iframes = 0
        # Где стоит метаданное: Google берёт canonical только из <head>.
        self._in_head = False
        self._svg = 0                                   # <title> внутри <svg> — подпись картинки, не страницы
        self.titles: list[list] = []                    # [текст, в <head>]
        self.descs: list[tuple[str, bool]] = []         # (content, в <head>)
        self.canonicals: list[tuple[str, bool]] = []   # (адрес, в <head>)
        self.robots_metas: list[tuple[str, bool]] = []  # (content, в <head>)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'head':
            self._in_head = True
        elif tag == 'body':
            self._in_head = False
        if tag == 'html' and a.get('lang'):
            self.lang = a['lang']
        elif tag == 'title' and not self._svg:
            self._in_title = True
            self.titles.append(['', self._in_head])
        elif tag == 'meta':
            name = (a.get('name') or '').lower()
            prop = (a.get('property') or '').lower()
            content = a.get('content') or ''
            if name in ('description', 'robots', 'viewport', 'yandex-verification', 'google-site-verification', 'generator'):
                self.meta[name] = content
                if name == 'viewport':
                    self.viewport = True
            if name == 'robots':
                self.robots_metas.append((content, self._in_head))
            if name == 'description':
                self.descs.append((content, self._in_head))
            if prop.startswith('og:'):
                self.og[prop[3:]] = content
        elif tag == 'link':
            rel = (a.get('rel') or '').lower()
            if 'canonical' in rel:
                self.canonical = urllib.parse.urljoin(self.base, a.get('href') or '')
                self.canonicals.append((self.canonical, self._in_head))
            if 'alternate' in rel and a.get('hreflang'):
                self.hreflang += 1
            if 'icon' in rel:
                self.favicon = True
            if (a.get('href') or '').startswith('http://'):
                self.http_assets += 1
        elif tag in ('h1', 'h2'):
            self._in_h = tag
            if tag == 'h1':
                self.h1.append('')
            else:
                self.h2 += 1
        elif tag == 'a' and a.get('href'):
            self.links.append(urllib.parse.urljoin(self.base, a['href']))
        elif tag == 'img':
            self.imgs += 1
            if 'alt' not in a:
                self.imgs_no_alt += 1
            elif not (a.get('alt') or '').strip():
                self.imgs_empty_alt += 1
            if (a.get('src') or '').startswith('http://'):
                self.http_assets += 1
        elif tag == 'script':
            self.scripts += 1
            self._skip += 1
            if (a.get('type') or '').lower() == 'application/ld+json':
                self._in_jsonld = True
            if (a.get('src') or '').startswith('http://'):
                self.http_assets += 1
        elif tag in ('style', 'noscript', 'svg'):
            self._skip += 1
            if tag == 'svg':
                self._svg += 1
        elif tag == 'form':
            self.forms += 1
        elif tag == 'iframe':
            self.iframes += 1

    def handle_endtag(self, tag):
        if tag == 'head':
            self._in_head = False
        if tag == 'title':
            self._in_title = False
        elif tag in ('h1', 'h2'):
            self._in_h = None
        elif tag in ('script', 'style', 'noscript', 'svg'):
            self._skip = max(0, self._skip - 1)
            if tag == 'script':
                if self._in_jsonld:
                    self.jsonld_blocks.append(self._jsonld_buf)
                    self._jsonld_buf = ''
                self._in_jsonld = False
            if tag == 'svg':
                self._svg = max(0, self._svg - 1)

    def handle_data(self, data):
        if self._in_title:
            if len(self.titles) == 1:
                self.title += data
            self.titles[-1][0] += data
        elif self._in_jsonld:
            self._jsonld_buf += data
            for m in re.finditer(r'"@type"\s*:\s*"([^"]+)"', data):
                self.jsonld.append(m.group(1))
        elif self._skip == 0:
            if self._in_h == 'h1' and self.h1:
                self.h1[-1] += data
            self.words += len(re.findall(r'[A-Za-zА-Яа-яЁё0-9]{2,}', data))


def same_host(url: str, hosts: set[str]) -> bool:
    try:
        return urllib.parse.urlsplit(url).hostname in hosts
    except Exception:
        return False


def norm(url: str) -> str:
    p = urllib.parse.urlsplit(url)
    path = p.path or '/'
    return urllib.parse.urlunsplit((p.scheme, p.netloc.lower(), path, p.query, ''))


def bare(url: str) -> str:
    """Тот же адрес без параметров запроса."""
    p = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((p.scheme, p.netloc.lower(), p.path or '/', '', ''))


def canonical_elsewhere(final: str, canonical: str) -> bool:
    """canonical обходимой страницы ведёт на ДРУГУЮ страницу — находка.

    Не находка — адрес с параметрами, чей canonical — тот же путь без них: так
    склеивают варианты одной страницы (/planning?mode=trail → /planning, режим
    читается в браузере, серверный HTML один). Прогон 7 (14.10) назвал это
    «серьёзным». Исключение из исключения — продолжения списков: у ?page=N своё
    содержимое, и склейка с первой страницей прячет его от поиска.
    """
    if not canonical or norm(canonical) == norm(final):
        return False
    query = urllib.parse.parse_qs(urllib.parse.urlsplit(final).query, keep_blank_values=True)
    return not (query and 'page' not in query and norm(canonical) == bare(final))


# ─── аудит ──────────────────────────────────────────────────────────────────

def audit(host: str, max_pages: int, link_checks: int, scheme: str = 'https') -> dict:
    # scheme=http — только для локальной проверки самого скрипта; на сайтах всегда https.
    base = f'{scheme}://{host}'
    bare = host.split(':')[0]
    hosts = {bare, f'www.{bare}'}
    out: dict = {'host': host, 'at': datetime.now(timezone.utc).isoformat(), 'entry': [], 'issues': []}

    # 1. Вход: четыре написания адреса и несуществующая страница.
    variants = (f'http://{host}/', f'http://www.{host}/', f'https://www.{host}/', f'{base}/') if scheme == 'https' else (f'{base}/',)
    for u in variants:
        r = fetch(u)
        out['entry'].append({'url': u, 'code': r['code'], 'final': r['final'], 'error': r['error'],
                             'chain': [f'{c} {x}' for x, c in r['chain']], 'ms': r['ms']})
        time.sleep(PAUSE)
    r404 = fetch(f'{base}/vedar-audit-net-takoy-stranicy-{int(time.time())}/')
    out['not_found'] = {'code': r404['code'], 'final': r404['final'], 'error': r404['error']}
    out['cert'] = cert_info(host.split(':')[0]) if scheme == 'https' else {'ok': False, 'error': 'без TLS (локальная проверка)'}

    # 2. Заголовки главной.
    home = fetch(f'{base}/')
    h = home['headers']
    out['headers'] = {
        'server': h.get('server'), 'content_encoding': h.get('content-encoding'),
        'hsts': h.get('strict-transport-security'), 'csp': bool(h.get('content-security-policy')),
        'x_content_type_options': h.get('x-content-type-options'), 'x_frame_options': h.get('x-frame-options'),
        'referrer_policy': h.get('referrer-policy'), 'cache_control': h.get('cache-control'),
        'content_type': h.get('content-type'),
    }

    # 3. robots.txt и sitemap.
    rb = fetch(f'{base}/robots.txt')
    rtxt = rb['body'].decode('utf-8', 'replace') if rb['code'] == 200 else ''
    sitemaps = re.findall(r'(?im)^\s*sitemap:\s*(\S+)', rtxt)
    out['robots'] = {'code': rb['code'], 'disallow': re.findall(r'(?im)^\s*disallow:\s*(\S*)', rtxt)[:30],
                     'sitemaps': sitemaps, 'has_host_directive': bool(re.search(r'(?im)^\s*host:', rtxt)),
                     'blocks_all': bool(re.search(r'(?im)^\s*disallow:\s*/\s*$', rtxt))}
    sm_urls: list[str] = []
    sm_report: list[dict] = []
    for sm in (sitemaps or [f'{base}/sitemap.xml'])[:5]:
        r = fetch(sm)
        txt = r['body'].decode('utf-8', 'replace') if r['code'] == 200 else ''
        locs = [html.unescape(x) for x in re.findall(r'<loc>\s*([^<\s]+)\s*</loc>', txt)]
        is_index = '<sitemapindex' in txt
        sm_report.append({'url': sm, 'code': r['code'], 'urls': len(locs), 'index': is_index,
                          'lastmod': len(re.findall(r'<lastmod>', txt))})
        if is_index:
            for child in locs[:5]:
                rc = fetch(child)
                ctxt = rc['body'].decode('utf-8', 'replace') if rc['code'] == 200 else ''
                clocs = [html.unescape(x) for x in re.findall(r'<loc>\s*([^<\s]+)\s*</loc>', ctxt)]
                sm_report.append({'url': child, 'code': rc['code'], 'urls': len(clocs), 'index': False,
                                  'lastmod': len(re.findall(r'<lastmod>', ctxt))})
                sm_urls += clocs
                time.sleep(PAUSE)
        else:
            sm_urls += locs
        time.sleep(PAUSE)
    out['sitemaps'] = sm_report
    out['sitemap_urls_total'] = len(sm_urls)
    out['sitemap_urls'] = sm_urls

    # 4. Обход.
    start = norm(home['final'] if home['code'] == 200 and same_host(home['final'], hosts) else f'{base}/')
    queue: deque[str] = deque([start])
    seen: set[str] = {start}
    pages: list[dict] = []
    inbound: Counter = Counter()
    all_internal: set[str] = set()
    while queue and len(pages) < max_pages:
        u = queue.popleft()
        r = fetch(u)
        ct = r['headers'].get('content-type', '')
        page = {'url': u, 'code': r['code'], 'ms': r['ms'], 'bytes': len(r['body']), 'final': r['final'], 'error': r['error']}
        if r['code'] == 200 and 'html' in ct and r['body']:
            p = Page(r['final'])
            try:
                p.feed(r['body'].decode('utf-8', 'replace'))
            except Exception as e:
                page['parse_error'] = str(e)[:120]
            page.update({
                'title': html.unescape(p.title.strip())[:200], 'description': p.meta.get('description', '')[:400],
                'robots_meta': p.meta.get('robots', ''), 'canonical': p.canonical, 'lang': p.lang, 'viewport': p.viewport,
                'h1': [html.unescape(x.strip())[:120] for x in p.h1], 'h2': p.h2, 'words': p.words,
                'imgs': p.imgs, 'imgs_no_alt': p.imgs_no_alt, 'scripts': p.scripts, 'jsonld': p.jsonld[:8],
                'og': {k: p.og[k][:120] for k in ('title', 'description', 'image') if k in p.og},
                'http_assets': p.http_assets, 'hreflang': p.hreflang, 'favicon': p.favicon,
                'forms': p.forms, 'iframes': p.iframes, 'generator': p.meta.get('generator', ''),
                'verification': {k: bool(p.meta.get(k)) for k in ('yandex-verification', 'google-site-verification')},
            })
            internal = 0
            external = 0
            for l in p.links:
                if l.startswith(('mailto:', 'tel:', 'javascript:', '#')):
                    continue
                if same_host(l, hosts):
                    internal += 1
                    n = norm(l)
                    if re.search(r'\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)$', urllib.parse.urlsplit(n).path, re.I):
                        continue
                    all_internal.add(n)
                    inbound[n] += 1
                    if n not in seen:
                        seen.add(n)
                        queue.append(n)
                else:
                    external += 1
            page['links_internal'] = internal
            page['links_external'] = external
        pages.append(page)
        time.sleep(PAUSE)
    out['pages'] = pages
    out['crawl'] = {'visited': len(pages), 'discovered': len(seen), 'queue_left': len(queue), 'max_pages': max_pages}

    # 5. Битые внутренние ссылки — те, до которых обход не дошёл, HEAD.
    visited = {p['url'] for p in pages}
    broken: list[dict] = []
    checked = 0
    for u in sorted(all_internal - visited, key=lambda x: -inbound[x]):
        if checked >= link_checks:
            break
        r = fetch(u, method='HEAD')
        if r['code'] in (405, 403, 0) and not r['error']:
            r = fetch(u)
        checked += 1
        if r['code'] >= 400 or r['code'] == 0:
            broken.append({'url': u, 'code': r['code'], 'inbound': inbound[u], 'error': r['error']})
        time.sleep(PAUSE / 2)
    for p in pages:
        if p['code'] >= 400 or p['code'] == 0:
            broken.append({'url': p['url'], 'code': p['code'], 'inbound': inbound[p['url']], 'error': p.get('error')})
    out['broken_links'] = broken
    out['link_checks'] = checked

    # 6. Находки.
    ok_pages = [p for p in pages if p['code'] == 200 and 'title' in p]
    titles = Counter(p['title'] for p in ok_pages)
    descs = Counter(p['description'] for p in ok_pages if p['description'])
    iss = out['issues']

    def add(sev: str, what: str, urls: list[str]) -> None:
        if urls:
            iss.append({'severity': sev, 'what': what, 'count': len(urls), 'urls': urls[:12]})

    add('high', 'страница без <title>', [p['url'] for p in ok_pages if not p['title']])
    add('medium', 'одинаковый <title> на нескольких страницах', [f'«{t[:60]}» × {n}' for t, n in titles.items() if n > 1 and t])
    add('low', f'<title> длиннее {TITLE_LIMIT} знаков (в выдаче обрежется)', [p['url'] for p in ok_pages if len(p['title']) > TITLE_LIMIT])
    add('high', 'нет meta description', [p['url'] for p in ok_pages if not p['description']])
    add('medium', 'одинаковый description на нескольких страницах', [f'«{d[:60]}» × {n}' for d, n in descs.items() if n > 1])
    add('low', 'description короче 70 или длиннее 160 знаков', [p['url'] for p in ok_pages if p['description'] and not (70 <= len(p['description']) <= 160)])
    add('high', 'нет H1', [p['url'] for p in ok_pages if not p['h1']])
    add('medium', 'больше одного H1', [p['url'] for p in ok_pages if len(p['h1']) > 1])
    add('medium', 'нет canonical', [p['url'] for p in ok_pages if not p['canonical']])
    add('high', 'canonical указывает на другой адрес', [f"{p['url']} -> {p['canonical']}" for p in ok_pages if canonical_elsewhere(p['final'], p['canonical'])])
    add('high', 'noindex в meta robots', [p['url'] for p in ok_pages if 'noindex' in p['robots_meta'].lower()])
    add('medium', 'тонкая страница (меньше 150 слов)', [f"{p['url']} ({p['words']} слов)" for p in ok_pages if p['words'] < 150])
    add('medium', 'картинки без alt', [f"{p['url']} ({p['imgs_no_alt']} из {p['imgs']})" for p in ok_pages if p['imgs_no_alt'] > 0])
    add('high', 'смешанный контент: http:// ресурсы на https-странице', [f"{p['url']} ({p['http_assets']})" for p in ok_pages if p['http_assets'] > 0 and p['final'].startswith('https://')])
    add('high', 'нет viewport (не мобильная вёрстка)', [p['url'] for p in ok_pages if not p['viewport']])
    add('low', 'нет lang у <html>', [p['url'] for p in ok_pages if not p['lang']])
    add('low', 'нет Open Graph (og:title/og:image) — ссылка в мессенджере без превью', [p['url'] for p in ok_pages if 'title' not in p['og'] or 'image' not in p['og']])
    add('low', 'нет структурированных данных (JSON-LD)', [p['url'] for p in ok_pages if not p['jsonld']])
    add('medium', 'медленный ответ (дольше 2 с)', [f"{p['url']} ({p['ms']} мс)" for p in pages if p['ms'] > 2000])
    add('medium', 'тяжёлая страница HTML (больше 1 МБ)', [f"{p['url']} ({p['bytes'] // 1024} КБ)" for p in pages if p['bytes'] > 1_000_000])
    add('high', 'битые внутренние ссылки', [f"{b['url']} -> {b['code'] or b['error']}" for b in broken])
    if out['not_found']['code'] == 200:
        iss.append({'severity': 'high', 'what': 'несуществующая страница отвечает 200 (soft-404)', 'count': 1, 'urls': [out['not_found']['final']]})
    if out['robots']['code'] != 200:
        iss.append({'severity': 'medium', 'what': f"robots.txt отвечает {out['robots']['code']}", 'count': 1, 'urls': [f'{base}/robots.txt']})
    if out['robots']['blocks_all']:
        iss.append({'severity': 'high', 'what': 'robots.txt закрывает весь сайт (Disallow: /)', 'count': 1, 'urls': [f'{base}/robots.txt']})
    if not any(s['code'] == 200 and s['urls'] > 0 for s in sm_report):
        iss.append({'severity': 'medium', 'what': 'sitemap не найден или пуст', 'count': 1, 'urls': [s['url'] for s in sm_report]})
    if not sitemaps:
        iss.append({'severity': 'low', 'what': 'robots.txt не называет Sitemap:', 'count': 1, 'urls': [f'{base}/robots.txt']})
    if not out['cert'].get('ok'):
        iss.append({'severity': 'high', 'what': f"TLS: {out['cert'].get('error')}", 'count': 1, 'urls': [base]})
    elif out['cert']['days_left'] < 14:
        iss.append({'severity': 'high', 'what': f"сертификат истекает через {out['cert']['days_left']} дн.", 'count': 1, 'urls': [base]})
    elif f'www.{host}' not in out['cert']['sans'] and not any(s.startswith('*.') for s in out['cert']['sans']):
        # Сертификат основного домена www может и не покрывать: по SNI сервер
        # отдаёт для www свой. Судит сам вход по https://www. — находка, только
        # если он не прошёл проверку TLS (прогон 5 на vedarai.ru назвал ложную).
        www = next((e for e in out['entry'] if e['url'] == f'https://www.{host}/'), None)
        if www and www['code'] == 0 and re.search(r'ssl|certificate|hostname', www['error'] or '', re.I):
            iss.append({'severity': 'medium', 'what': 'сертификат не покрывает www', 'count': 1, 'urls': [f'https://www.{host}/']})
    for e in out['entry']:
        if e['code'] == 0:
            iss.append({'severity': 'high', 'what': f"адрес не отвечает: {e['error']}", 'count': 1, 'urls': [e['url']]})
        elif not e['final'].startswith('https://'):
            iss.append({'severity': 'high', 'what': 'адрес не уводит на https', 'count': 1, 'urls': [e['url']]})
    finals = {e['final'] for e in out['entry'] if e['code'] and e['code'] < 400}
    if len(finals) > 1:
        iss.append({'severity': 'medium', 'what': 'разные написания адреса ведут на разные конечные адреса (нет единого канона)', 'count': len(finals), 'urls': sorted(finals)})
    if not out['headers']['hsts']:
        iss.append({'severity': 'low', 'what': 'нет заголовка HSTS', 'count': 1, 'urls': [base]})
    if not out['headers']['content_encoding']:
        iss.append({'severity': 'medium', 'what': 'HTML отдаётся без сжатия (нет Content-Encoding)', 'count': 1, 'urls': [base]})
    if not out['headers']['x_content_type_options']:
        iss.append({'severity': 'low', 'what': 'нет X-Content-Type-Options', 'count': 1, 'urls': [base]})
    order = {'high': 0, 'medium': 1, 'low': 2}
    iss.sort(key=lambda x: (order[x['severity']], -x['count']))

    # Страницы для Lighthouse: главная и две самые ссылаемые.
    top = [u for u, _ in inbound.most_common(12) if u != start and any(p['url'] == u and p['code'] == 200 for p in pages)][:2]
    out['lighthouse_pages'] = [start] + top
    return out


# ─── перепись sitemap ───────────────────────────────────────────────────────

UUID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', re.I)
SOFT404_RE = re.compile(r'не найден|не найдена|страница не существует|not found|\b404\b', re.I)


def section_of(url: str) -> str:
    """Раздел по первому сегменту пути; uuid-адрес — отдельный раздел (двойники slug-адресов)."""
    parts = [p for p in urllib.parse.urlsplit(url).path.split('/') if p]
    if not parts:
        return '/'
    sec = f'/{parts[0]}'
    if len(parts) > 1:
        sec += '/{uuid}' if UUID_RE.match(parts[1]) else '/*'
    return sec


def cut_mid_word(desc: str) -> bool:
    """Описание оборвано посреди слова: кончается буквой или цифрой без точки/многоточия."""
    d = desc.strip()
    return len(d) >= 100 and bool(re.search(r'[A-Za-zА-Яа-яЁё0-9]$', d))


JUNK_RE = re.compile(r'\bundefined\b|\bNaN\b|\[object Object\]')


def jsonld_problems(blocks: list[str]) -> list[str]:
    """Ошибки разметки, из-за которых поисковик не строит расширенный сниппет.

    Только то, что ломает разметку наверняка: не разбирается как JSON;
    рейтинг без отзывов; предложение без цены или валюты; хлебные крошки без
    адреса или позиции; относительный адрес картинки или ссылки; мусор из
    шаблона (undefined, NaN, [object Object]). Вкус и «рекомендуемые» поля —
    не находка.
    """
    out: list[str] = []

    def add(p: str) -> None:
        if p not in out:
            out.append(p)

    def walk(node: object) -> None:
        if isinstance(node, list):
            for x in node:
                walk(x)
            return
        if not isinstance(node, dict):
            return
        t = node.get('@type')
        types = set(t if isinstance(t, list) else [t])
        if 'AggregateRating' in types:
            cnt = node.get('reviewCount', node.get('ratingCount'))
            try:
                ok = cnt is not None and float(cnt) > 0 and node.get('ratingValue') not in (None, '')
            except (TypeError, ValueError):
                ok = False
            if not ok:
                add('рейтинг без отзывов или без оценки')
        if 'Offer' in types and (node.get('price') in (None, '') or not node.get('priceCurrency')):
            add('Offer без price/priceCurrency')
        if 'AggregateOffer' in types and (node.get('lowPrice') in (None, '') or not node.get('priceCurrency')):
            add('AggregateOffer без lowPrice/priceCurrency')
        if 'BreadcrumbList' in types:
            items = node.get('itemListElement') or []
            items = items if isinstance(items, list) else [items]
            for i, it in enumerate(items):
                if not isinstance(it, dict) or it.get('position') in (None, '') or not it.get('name'):
                    add('крошка без позиции или имени')
                elif i < len(items) - 1 and not it.get('item'):
                    add('крошка без адреса')
        for k in ('image', 'logo', 'url', 'item'):
            v = node.get(k)
            vals = v if isinstance(v, list) else [v]
            for x in vals:
                if isinstance(x, str) and x.startswith('/') and not x.startswith('//'):
                    add(f'относительный адрес в «{k}»')
        for k, v in node.items():
            if isinstance(v, str) and JUNK_RE.search(v):
                add('мусор из шаблона (undefined/NaN/[object Object])')
            elif isinstance(v, (dict, list)):
                walk(v)

    for b in blocks:
        try:
            walk(json.loads(b))
        except ValueError:
            add('JSON-LD не разбирается')
    return out


def page_of(link: str, base: str) -> bool:
    """Страница-продолжение того же списка: тот же хост и путь, а в запросе только page=N (N ≥ 2).
    Фильтры в запросе — другой список, не продолжение этого."""
    a, b = urllib.parse.urlsplit(link), urllib.parse.urlsplit(base)
    if (a.scheme, a.netloc.lower(), a.path or '/') != (b.scheme, b.netloc.lower(), b.path or '/'):
        return False
    q = urllib.parse.parse_qs(a.query, keep_blank_values=True)
    return list(q) == ['page'] and len(q['page']) == 1 and q['page'][0].isdigit() and int(q['page'][0]) >= 2


def census(urls: list[str], limit: int, og_checks: int = 80) -> dict:
    """Каждый адрес sitemap — без перехода по редиректу: адрес в sitemap обязан отвечать сам."""
    rows: list[dict] = []
    # Темп ниже лимита сайта (100 запросов в минуту с адреса, middleware.ts):
    # перепись меряет страницы, а не ограничитель. 429 — ждать и повторить раз,
    # но число таких ответов называть: бот поисковика упрётся в тот же лимит.
    interval = PAUSE * 2
    limited = 0
    for u in urls[:limit]:
        t_start = time.monotonic()
        r = fetch(u, follow=False)
        if r['code'] == 429:
            limited += 1
            ra = r['headers'].get('retry-after', '')
            time.sleep(min(60.0, float(ra)) if ra.isdigit() else 30.0 if PAUSE else 0)
            r = fetch(u, follow=False)
        row: dict = {'url': u, 'section': section_of(u), 'code': r['code'], 'ms': r['ms'], 'error': r['error']}
        if r['code'] in (301, 302, 303, 307, 308):
            row['location'] = r['headers'].get('location', '')
        ct = r['headers'].get('content-type', '')
        if r['code'] == 200 and 'html' in ct and r['body']:
            p = Page(u)
            try:
                p.feed(r['body'].decode('utf-8', 'replace'))
            except Exception as e:
                row['parse_error'] = str(e)[:120]
            title = html.unescape(p.title.strip())
            # Описание — первое в <head>, иначе первое вообще: словарь meta помнит последнее.
            d_head = [c for c, hd in p.descs if hd]
            desc = html.unescape(((d_head or [c for c, _ in p.descs]) or [''])[0].strip())
            h1 = [html.unescape(x.strip()) for x in p.h1]
            row.update({
                'title': title[:200], 'desc': desc[:400], 'h1': [x[:120] for x in h1], 'words': p.words,
                'titles': [{'text': html.unescape(t.strip())[:120], 'head': hd} for t, hd in p.titles],
                'descs': [{'head': hd} for _, hd in p.descs],
                'canonicals': [{'href': c, 'head': hd} for c, hd in p.canonicals],
                'robots': [{'content': c, 'head': hd} for c, hd in p.robots_metas],
                'og_image': urllib.parse.urljoin(u, p.og['image']) if p.og.get('image') else '', 'jsonld': p.jsonld[:8],
                'jsonld_problems': jsonld_problems(p.jsonld_blocks),
                # Исходящие ссылки — для счёта входящих у адресов sitemap (сироты); в JSON не пишутся.
                '_links': {norm(x.split('#')[0]) for x in p.links},
                'imgs': p.imgs, 'imgs_no_alt': p.imgs_no_alt,
                'x_robots': r['headers'].get('x-robots-tag', ''),
                'soft404': bool(SOFT404_RE.search(title) or any(SOFT404_RE.search(x) for x in h1)),
            })
        rows.append(row)
        time.sleep(max(PAUSE, interval - (time.monotonic() - t_start)))

    # Входящие ссылки на каждый адрес sitemap из серверного HTML ДРУГИХ адресов
    # sitemap: так страницу видит обходчик, не исполняющий JS. Ноль — сирота:
    # поисковик знает о ней только из sitemap, и вес ей не передаёт никто.
    sm_norm = {norm(r['url']): r for r in rows}
    # Страницы-продолжения списков (?page=N того же пути) в sitemap не входят —
    # канон списка его первая страница, — но обходчик по ним ходит, и ссылки
    # с них настоящие. Прогон 6 (13.10) без них назвал сиротами 95 маршрутов,
    # стоящих на 2–16-й страницах /routes. Они — источники ссылок, а не
    # адреса переписи: проверок у них нет.
    queue = [l for r in rows for l in r.get('_links', set()) if l not in sm_norm and page_of(l, r['url'])]
    paged: dict[str, set] = {}
    paged_errors: list[str] = []
    while queue and len(paged) + len(paged_errors) < PAGED_CAP:
        u = queue.pop(0)
        if u in paged or any(e.startswith(u + ' ') for e in paged_errors):
            continue
        t_start = time.monotonic()
        rr = fetch(u, follow=False)
        if rr['code'] == 200 and 'html' in rr['headers'].get('content-type', '') and rr['body']:
            pp = Page(u)
            try:
                pp.feed(rr['body'].decode('utf-8', 'replace'))
            except Exception:
                pass
            paged[u] = {norm(x.split('#')[0]) for x in pp.links}
            queue.extend(l for l in paged[u] if l not in sm_norm and l not in paged and page_of(l, u))
        else:
            paged_errors.append(f"{u} → {rr['code'] or rr['error']}")
        time.sleep(max(PAUSE, interval - (time.monotonic() - t_start)))
    inbound: Counter = Counter()
    inbound_paged: Counter = Counter()
    inbound_from: dict[str, str] = {}     # первый источник ссылки — у страницы с одной ссылкой он и единственный
    sources: list[tuple[str, set]] = []   # (откуда, куда) — ещё нужны для адресов с параметрами
    for r in rows:
        own = norm(r['url'])
        links = r.pop('_links', set())
        sources.append((own, links))
        for link in links:
            if link != own and link in sm_norm:
                inbound[link] += 1
                inbound_from.setdefault(link, own)
    for u, links in paged.items():
        sources.append((u, links))
        for link in links:
            if link in sm_norm:
                inbound_paged[link] += 1
    for r in rows:
        r['inbound'] = inbound.get(norm(r['url']), 0)
        r['inbound_paged'] = inbound_paged.get(norm(r['url']), 0)
        if r['inbound'] == 1:
            r['inbound_from'] = inbound_from.get(norm(r['url']))

    # Ссылки ведут не на адрес sitemap, а на него же с параметрами (прогон 7,
    # 14.10: все ссылки на /planning — /planning?mode=trail, сирот по счёту
    # одна). Обходчик идёт по такой ссылке, читает canonical варианта и
    # склеивает его с адресом без параметров — страница не сирота. Но только
    # если вариант ДЕЙСТВИТЕЛЬНО указывает сюда: canonical читается из <head>
    # варианта, а не предполагается. Открываются варианты лишь тех адресов, у
    # которых нет ни одной прямой ссылки, — самые частые первыми.
    lonely = {norm(r['url']) for r in rows if r['code'] == 200 and 'title' in r
              and r['inbound'] == 0 and r['inbound_paged'] == 0}
    via: dict[str, Counter] = {}
    for own, links in sources:
        for link in links:
            b = bare(link)
            if urllib.parse.urlsplit(link).query and b in lonely and b != own and not page_of(link, b):
                via.setdefault(b, Counter())[link] += 1
    variants: dict[str, bool] = {}        # вариант → его canonical в <head> ведёт на адрес без параметров
    variant_errors: list[str] = []
    for b, counter in via.items():
        for v, _ in counter.most_common(VARIANTS_PER_URL):
            if len(variants) + len(variant_errors) >= VARIANTS_TOTAL:
                break
            t_start = time.monotonic()
            rv = fetch(v, follow=False)
            if rv['code'] == 200 and 'html' in rv['headers'].get('content-type', '') and rv['body']:
                pv = Page(v)
                try:
                    pv.feed(rv['body'].decode('utf-8', 'replace'))
                except Exception:
                    pass
                variants[v] = any(head and norm(c) == b for c, head in pv.canonicals)
            else:
                variant_errors.append(f"{v} → {rv['code'] or rv['error']}")
            time.sleep(max(PAUSE, interval - (time.monotonic() - t_start)))
    for r in rows:
        r['inbound_variant'] = sum(n for v, n in via.get(norm(r['url']), Counter()).items() if variants.get(v))
    linked_pages = sum(1 for r in rows if r['code'] == 200 and 'title' in r)

    ok = [r for r in rows if r['code'] == 200 and 'title' in r]
    titles = Counter(r['title'] for r in ok if r['title'])
    descs = Counter(r['desc'] for r in ok if r['desc'])

    def canon_self(r: dict) -> bool:
        return any(norm(c['href']) == norm(r['url']) for c in r['canonicals'])

    # (что, короткий код для списка адресов, проверка)
    checks = [
        ('не 200 в sitemap', 'n200', lambda r: r['code'] != 200),
        ('soft-404 (200 с «не найден»)', 'soft', lambda r: r.get('soft404')),
        ('нет title', 't0', lambda r: 'title' in r and not r['title']),
        ('title повторяется', 'tdup', lambda r: 'title' in r and r['title'] and titles[r['title']] > 1),
        ('title вне <head>', 'thead', lambda r: r.get('titles') and not any(t['head'] for t in r['titles'])),
        ('title больше одного', 't2', lambda r: len(r.get('titles') or []) > 1),
        (f'title длиннее {TITLE_LIMIT} знаков', 'tlen', lambda r: bool(r.get('title')) and len(r['title']) > TITLE_LIMIT),
        ('нет description', 'd0', lambda r: 'title' in r and not r['desc']),
        ('description <70 или >160', 'dlen', lambda r: r.get('desc') and not (70 <= len(r['desc']) <= 160)),
        ('description оборван посреди слова', 'dcut', lambda r: r.get('desc') and cut_mid_word(r['desc'])),
        ('description повторяется', 'ddup', lambda r: r.get('desc') and descs[r['desc']] > 1),
        ('description вне <head>', 'dhead', lambda r: r.get('descs') and not any(d['head'] for d in r['descs'])),
        ('нет H1', 'h0', lambda r: 'title' in r and not r['h1']),
        ('больше одного H1', 'h2', lambda r: 'title' in r and len(r['h1']) > 1),
        ('нет canonical', 'c0', lambda r: 'title' in r and not r['canonicals']),
        ('canonical только вне <head>', 'chead', lambda r: r.get('canonicals') and not any(c['head'] for c in r['canonicals'])),
        ('canonical на другой адрес', 'cother', lambda r: r.get('canonicals') and not canon_self(r)),
        ('canonical больше одного', 'c2', lambda r: len(r.get('canonicals') or []) > 1),
        ('meta robots больше одного', 'r2', lambda r: len(r.get('robots') or []) > 1),
        ('meta robots вне <head>', 'rhead', lambda r: any(not x['head'] for x in r.get('robots') or [])),
        ('noindex на адресе из sitemap', 'noidx', lambda r: any('noindex' in x['content'].lower() for x in r.get('robots') or [])
                                                    or 'noindex' in (r.get('x_robots') or '').lower()),
        ('тонкая (<150 слов в серверном HTML)', 'thin', lambda r: 'title' in r and r['words'] < 150),
        ('нет og:image', 'og0', lambda r: 'title' in r and not r['og_image']),
        ('нет JSON-LD', 'ld0', lambda r: 'title' in r and not r['jsonld']),
        ('JSON-LD с ошибкой', 'ldbad', lambda r: bool(r.get('jsonld_problems'))),
        # Главная — вход сайта, ссылок на неё изнутри может и не быть; сирота — все прочие.
        ('сирота (ни одной ссылки ни со страниц sitemap, ни с продолжений списков, ни через адрес с параметрами)', 'orph',
         lambda r: r['code'] == 200 and linked_pages > 1 and r.get('inbound', 0) == 0 and r.get('inbound_paged', 0) == 0
         and r.get('inbound_variant', 0) == 0 and (urllib.parse.urlsplit(r['url']).path or '/') != '/'),
        # Достижима, но только через 2-ю и дальше страницу списка: вес до неё доходит слабый.
        ('ссылки только со страниц-продолжений списков (?page=N)', 'deep',
         lambda r: r['code'] == 200 and r.get('inbound', 0) == 0 and r.get('inbound_paged', 0) > 0),
        # Достижима через адрес с параметрами, чей canonical ведёт сюда: поисковик склеит
        # вариант с адресом, но прямая ссылка на сам адрес надёжнее склейки.
        ('ссылки только через адрес с параметрами (его canonical ведёт сюда)', 'pvar',
         lambda r: r['code'] == 200 and r.get('inbound', 0) == 0 and r.get('inbound_paged', 0) == 0
         and r.get('inbound_variant', 0) > 0),
        ('картинки без alt', 'alt', lambda r: (r.get('imgs_no_alt') or 0) > 0),
        ('медленно (>2 с)', 'slow', lambda r: r['ms'] > 2000),
    ]
    for r in rows:
        r['codes'] = [code for _, code, fn in checks if fn(r)]
    sections = sorted({r['section'] for r in rows})
    by_section: dict[str, dict] = {}
    for s in sections:
        srows = [r for r in rows if r['section'] == s]
        by_section[s] = {'urls': len(srows), 'ok': sum(1 for r in srows if r['code'] == 200)}
        for name, _, fn in checks:
            by_section[s][name] = sum(1 for r in srows if fn(r))
    issues = []
    for name, code, fn in checks:
        hit = [r for r in rows if fn(r)]
        if hit:
            ex = []
            for r in hit[:8]:
                extra = ''
                if name == 'не 200 в sitemap':
                    extra = f" → {r['code'] or r['error']}{(' ' + r['location']) if r.get('location') else ''}"
                elif name == 'canonical на другой адрес':
                    extra = f" → {r['canonicals'][0]['href']}"
                elif name.startswith('description') and r.get('desc'):
                    extra = f" ({len(r['desc'])} зн.: «…{r['desc'][-40:]}»)"
                elif name == 'title повторяется':
                    extra = f" «{r['title'][:60]}» ×{titles[r['title']]}"
                elif name.startswith('meta robots'):
                    extra = ' [' + ' | '.join(x['content'] + ('' if x['head'] else ' (в body)') for x in r['robots']) + ']'
                elif name == 'медленно (>2 с)':
                    extra = f" ({r['ms']} мс)"
                elif code == 'thin':
                    extra = f" ({r['words']} слов)"
                elif name == 'JSON-LD с ошибкой':
                    extra = ' [' + '; '.join(r['jsonld_problems']) + ']'
                ex.append(r['url'] + extra)
            issues.append({'what': name, 'code': code, 'count': len(hit), 'examples': ex})

    # og:image — открывается ли сама картинка (превью в мессенджерах и выдаче).
    og_bad: list[str] = []
    og_head_only: list[str] = []
    og_urls = sorted({r['og_image'] for r in ok if r.get('og_image')})
    for img in og_urls[:og_checks]:
        # HEAD дешевле, но не везде открыт: реестр публичных API Ведара пускает
        # /api/images только на GET, и HEAD получает 401 (прогон 5 назвал 67
        # «не открываются» при рабочих картинках). Отказ на HEAD — переспросить
        # GET'ом: превью забирают им; расхождение назвать отдельно.
        rr = fetch(img, method='HEAD')
        if rr['code'] in (401, 403, 405) or (rr['code'] == 0 and not rr['error']):
            head_code = rr['code']
            rr = fetch(img)
            if rr['code'] == 200:
                og_head_only.append(f"{img} → HEAD {head_code}, GET 200")
        if rr['code'] != 200:
            og_bad.append(f"{img} → {rr['code'] or rr['error']}")
        time.sleep(PAUSE / 2)
    return {
        'checked': len(rows), 'of': len(urls), 'ok': len(ok), 'rate_limited': limited,
        'inbound_hist': {
            '0': sum(1 for r in ok if r.get('inbound', 0) == 0),
            '1': sum(1 for r in ok if r.get('inbound', 0) == 1),
            '2-5': sum(1 for r in ok if 2 <= r.get('inbound', 0) <= 5),
            '6+': sum(1 for r in ok if r.get('inbound', 0) >= 6),
        },
        # Одна входящая ссылка: страница держится на единственном источнике —
        # уберут его из «Рядом» или списка, и она станет сиротой. Источник
        # назван, чтобы было видно, на чём она держится (14.10).
        'single_inbound': [{'url': r['url'], 'from': r.get('inbound_from'), 'section': r['section']}
                           for r in sorted(ok, key=lambda r: (r['section'], r['url'])) if r.get('inbound') == 1],
        'paged': {'fetched': len(paged), 'errors': paged_errors},
        'variants': {'fetched': len(variants), 'canonical_here': sum(variants.values()), 'errors': variant_errors},
        'by_section': by_section, 'issues': issues, 'checks': [n for n, _, _ in checks],
        'codes': {code: name for name, code, _ in checks},
        'og_images': {'unique': len(og_urls), 'checked': min(len(og_urls), og_checks), 'bad': og_bad, 'head_only': og_head_only},
        'median_ms': sorted(r['ms'] for r in rows)[len(rows) // 2] if rows else None,
        'rows': rows,
    }


def report_census(c: dict, ua: str, budget: int = 58000) -> str:
    """Отчёт переписи: находки с примерами, таблица по разделам, затем КАЖДЫЙ адрес с находками
    кодами — сколько влезет в бюджет check-run (обрезка называется вслух)."""
    L: list[str] = [f"## Перепись sitemap: {c['checked']} из {c['of']} адресов, 200 — {c['ok']}; UA: {ua}; "
                    f"медиана ответа {c['median_ms']} мс; ответов 429 — {c.get('rate_limited', 0)}", '']
    if c['checked'] < c['of']:
        L.append(f"Пройдены первые {c['checked']} адресов sitemap из {c['of']} — остальные не проверены.")
        L.append('')
    if not c['issues']:
        L.append('- находок нет')
    for i in c['issues']:
        L.append(f"- **{i['what']}** (`{i['code']}`) — {i['count']}")
        for e in i['examples']:
            L.append(f"  - {e}")
    ih = c.get('inbound_hist')
    if ih:
        L.append(f"- входящих ссылок с других страниц sitemap (серверный HTML): 0 — {ih['0']}, 1 — {ih['1']}, 2–5 — {ih['2-5']}, 6 и больше — {ih['6+']}")
    si = c.get('single_inbound') or []
    if si:
        by = Counter(x['section'] for x in si)
        L.append(f"- одна входящая ссылка — {len(si)} (" + ', '.join(f"{s} {n}" for s, n in by.most_common()) + '); первые:')
        def short(u):
            return (urllib.parse.urlsplit(u).path or '/') if u else '—'
        for x in si[:12]:
            L.append(f"  - {short(x['url'])} ← {short(x['from'])}")
    pg = c.get('paged')
    if pg is not None:
        L.append(f"- страниц-продолжений списков (?page=N) учтено источниками ссылок: {pg['fetched']}; не открылись: {len(pg['errors'])}")
        for e in pg['errors'][:5]:
            L.append(f"  - {e}")
    va = c.get('variants')
    if va is not None and (va['fetched'] or va['errors']):
        L.append(f"- адресов с параметрами открыто ради canonical: {va['fetched']}, из них canonical ведёт на адрес без параметров: "
                 f"{va['canonical_here']}; не открылись: {len(va['errors'])}")
        for e in va['errors'][:5]:
            L.append(f"  - {e}")
    og = c['og_images']
    L.append(f"- og:image: уникальных {og['unique']}, проверено {og['checked']}, не открываются {len(og['bad'])}")
    for b in og['bad'][:10]:
        L.append(f"  - {b}")
    if og.get('head_only'):
        L.append(f"- og:image открывается только на GET, HEAD отказан: {len(og['head_only'])} (не поломка превью, но HEAD обязан отвечать как GET)")
        for b in og['head_only'][:3]:
            L.append(f"  - {b}")
    L.append('')
    L.append('### По разделам')
    cols = ['urls', 'ok'] + [k for k in c['checks'] if any(v[k] for v in c['by_section'].values())]
    code_of = {name: code for code, name in c['codes'].items()}
    L.append('| раздел | ' + ' | '.join(code_of.get(k, k) for k in cols) + ' |')
    L.append('|' + '---|' * (len(cols) + 1))
    for s, v in sorted(c['by_section'].items(), key=lambda kv: -kv[1]['urls']):
        L.append(f"| {s} | " + ' | '.join(str(v[k]) for k in cols) + ' |')
    L.append('')
    L.append('Коды: ' + '; '.join(f"`{code}` — {name}" for code, name in c['codes'].items()))
    L.append('')
    L.append('### Адреса с находками')
    flagged = sorted((r for r in c['rows'] if r.get('codes')), key=lambda r: (r['section'], r['url']))
    used = sum(len(x) + 1 for x in L)
    shown = 0
    for r in flagged:
        path = urllib.parse.urlsplit(r['url']).path or '/'
        line = f"- {path} {' '.join(r['codes'])}" + (f" → {r['code'] or r['error']}" if r['code'] != 200 else '')
        if used + len(line) + 1 > budget:
            break
        L.append(line)
        used += len(line) + 1
        shown += 1
    if shown < len(flagged):
        L.append(f"…показано {shown} из {len(flagged)} адресов с находками (бюджет check-run); полный список — в JSON прогона.")
    return '\n'.join(L)


# ─── отчёт ──────────────────────────────────────────────────────────────────

def report(a: dict) -> str:
    L: list[str] = []
    L.append(f"# Аудит {a['host']} — {a['at'][:16].replace('T', ' ')} UTC (только чтение)")
    L.append('')
    hi = sum(1 for i in a['issues'] if i['severity'] == 'high')
    me = sum(1 for i in a['issues'] if i['severity'] == 'medium')
    lo = sum(1 for i in a['issues'] if i['severity'] == 'low')
    L.append(f"Страниц обойдено: {a['crawl']['visited']} из найденных {a['crawl']['discovered']} (потолок {a['crawl']['max_pages']}); "
             f"в sitemap: {a['sitemap_urls_total']}; битых ссылок: {len(a['broken_links'])}; "
             f"находок: {hi} серьёзных, {me} средних, {lo} мелких.")
    L.append('')
    L.append('## Вход')
    for e in a['entry']:
        L.append(f"- `{e['url']}` → {' → '.join(e['chain']) or (e['error'] or '—')}  ({e['ms']} мс)")
    nf = a['not_found']
    L.append(f"- несуществующая страница: {nf['code'] or nf['error']}")
    c = a['cert']
    if c.get('ok'):
        L.append(f"- TLS: {c['tls']}, {c['issuer']}, истекает {c['expires'][:10]} (через {c['days_left']} дн.), SAN: {', '.join(c['sans'][:6])}")
    else:
        L.append(f"- TLS: ОТКАЗ — {c.get('error')}")
    h = a['headers']
    L.append(f"- сервер: {h['server'] or '—'}; сжатие: {h['content_encoding'] or 'нет'}; HSTS: {'есть' if h['hsts'] else 'нет'}; CSP: {'есть' if h['csp'] else 'нет'}; "
             f"X-Frame-Options: {h['x_frame_options'] or 'нет'}; cache-control: {h['cache_control'] or '—'}")
    L.append('')
    L.append('## robots.txt и sitemap')
    r = a['robots']
    L.append(f"- robots.txt: {r['code']}; Disallow: {', '.join(r['disallow'][:10]) or 'нет'}; Sitemap: {', '.join(r['sitemaps']) or 'не указан'}")
    for s in a['sitemaps']:
        L.append(f"- {s['url']}: {s['code']}, адресов {s['urls']}{' (индекс)' if s['index'] else ''}, lastmod у {s['lastmod']}")
    L.append('')
    L.append('## Находки')
    if not a['issues']:
        L.append('- нет')
    for i in a['issues']:
        mark = {'high': 'СЕРЬЁЗНО', 'medium': 'средне', 'low': 'мелочь'}[i['severity']]
        L.append(f"- **[{mark}] {i['what']}** — {i['count']}")
        for u in i['urls'][:6]:
            L.append(f"  - {u}")
        if i['count'] > 6:
            L.append(f"  - … и ещё {i['count'] - 6}")
    L.append('')
    L.append('## Страницы (первые 40)')
    L.append('| страница | код | мс | слов | H1 | title | descr | canonical | img без alt |')
    L.append('|---|---|---|---|---|---|---|---|---|')
    for p in a['pages'][:40]:
        if 'title' in p:
            L.append(f"| {p['url'].replace('https://' + a['host'], '') or '/'} | {p['code']} | {p['ms']} | {p['words']} | {len(p['h1'])} | "
                     f"{len(p['title'])} зн. | {len(p['description'])} зн. | {'да' if p['canonical'] else 'нет'} | {p['imgs_no_alt']}/{p['imgs']} |")
        else:
            L.append(f"| {p['url'].replace('https://' + a['host'], '') or '/'} | {p['code'] or p['error']} | {p['ms']} | — | — | — | — | — | — |")
    gen = next((p.get('generator') for p in a['pages'] if p.get('generator')), '')
    if gen:
        L.append('')
        L.append(f"Движок (meta generator): {gen}")
    return '\n'.join(L)


# ─── Lighthouse: строка таблицы и «что тормозит» ───────────────────────────

LH_EXTRA_MAX = 3


def lighthouse_pages_with_extra(pages: list, host: str, scheme: str, extra: str) -> list:
    """Страницы Lighthouse плюс названные маркером (lhPages): только пути того
    же хоста, без схемы и чужого домена, не больше LH_EXTRA_MAX, без повторов.
    Чужой адрес или путь не с «/» — отказ, а не тихий пропуск (§4.0)."""
    out = list(pages)
    added = 0
    for raw in [x.strip() for x in extra.split(',') if x.strip()]:
        if not re.fullmatch(r'/[A-Za-z0-9._~%/-]*(\?[A-Za-z0-9._~%=&-]*)?', raw) or raw.startswith('//'):
            raise SystemExit(f'::error::lhPages: «{raw}» — не путь этого сайта (нужен вид /catalog)')
        url = f'{scheme}://{host}{raw}'
        if url in out:
            continue
        if added >= LH_EXTRA_MAX:
            raise SystemExit(f'::error::lhPages: больше {LH_EXTRA_MAX} страниц — прогон затянется за предел задачи')
        out.append(url)
        added += 1
    return out


def _lh_ms(v) -> str:
    try:
        return f"{round(float(v)):,}".replace(',', ' ') + ' мс'
    except (TypeError, ValueError):
        return '—'


def _lh_kb(v) -> str:
    try:
        return f"{round(float(v) / 1024):,}".replace(',', ' ') + ' КБ'
    except (TypeError, ValueError):
        return '—'


def _lh_short(url: str, page: str) -> str:
    """Свой адрес — путём, чужой — с хостом: «/_next/…/page.js» и «mc.yandex.ru/…»."""
    try:
        u, p = urllib.parse.urlsplit(url), urllib.parse.urlsplit(page)
    except ValueError:
        return url[:90]
    if not u.netloc:
        return url[:90]
    tail = (u.path or '/')[-70:]
    return tail if u.netloc == p.netloc else f"{u.netloc}{tail}"


def _lh_first_node(details) -> dict | None:
    """Узел LCP: в Lighthouse 12 он внутри списка таблиц, в 10–11 — в таблице сразу."""
    if not isinstance(details, dict):
        return None
    for item in details.get('items') or []:
        if isinstance(item, dict) and isinstance(item.get('node'), dict):
            return item['node']
        if isinstance(item, dict) and item.get('type') == 'table':
            for sub in item.get('items') or []:
                if isinstance(sub, dict) and isinstance(sub.get('node'), dict):
                    return sub['node']
    return None


def _lh_lcp_phases(details) -> list[tuple[str, float]]:
    out: list[tuple[str, float]] = []
    if not isinstance(details, dict):
        return out
    for item in details.get('items') or []:
        if isinstance(item, dict) and item.get('type') == 'table':
            for sub in item.get('items') or []:
                if isinstance(sub, dict) and 'phase' in sub and isinstance(sub.get('timing'), (int, float)):
                    out.append((str(sub['phase']), float(sub['timing'])))
    return out


LH_PHASES = {'TTFB': 'ответ сервера', 'Load Delay': 'задержка загрузки', 'Load Time': 'загрузка',
             'Render Delay': 'задержка отрисовки'}

# Адреса картинки в разметке узла LCP: src и кандидаты srcset. Не `data-src`:
# граница слова стоит и между «-» и «s», поэтому перед именем — ни буквы, ни дефиса.
_LH_SRC = re.compile(r'(?<![\w-])src="([^"]+)"')
_LH_SRCSET = re.compile(r'(?<![\w-])srcset="([^"]+)"')


def _lh_lcp_item(node: dict | None, audits: dict, page: str) -> dict | None:
    """Запрос картинки LCP в `network-requests`. Не нашёлся — None.

    Адрес берётся по порядку:
    1. `prioritize-lcp-image` → `debugData.initiatorPath[0].url`: Lighthouse
       сам называет запрос картинки LCP полным адресом.
    2. Разметка узла: src, затем кандидаты srcset (браузер мог взять не src).
       Lighthouse режет значения атрибутов длиннее 75 знаков до 74 и «…»
       (прогон 21, 01.12: адрес фото тура в каталоге — 87 знаков, и строка о
       запросе не нашлась). Обрезанное значение сверяется по началу адреса, и
       только если такое начало у одного запроса: у двух — не угадываем.
    """
    raw = (((audits.get('network-requests') or {}).get('details') or {}).get('items')) or []
    reqs = [r for r in raw if isinstance(r, dict) and isinstance(r.get('url'), str)]

    def by_url(u: str) -> dict | None:
        return next((r for r in reqs if r['url'].split('#')[0] == u), None)

    dbg = ((audits.get('prioritize-lcp-image') or {}).get('details') or {}).get('debugData')
    path = dbg.get('initiatorPath') if isinstance(dbg, dict) else None
    if isinstance(path, list) and path and isinstance(path[0], dict) and isinstance(path[0].get('url'), str):
        hit = by_url(path[0]['url'].split('#')[0])
        if hit is not None:
            return hit
    if not isinstance(node, dict):
        return None
    snippet = html.unescape(str(node.get('snippet') or ''))
    wanted: list[str] = []
    m = _LH_SRC.search(snippet)
    if m:
        wanted.append(m.group(1))
    m = _LH_SRCSET.search(snippet)
    if m:
        wanted.extend(part.strip().split(' ')[0] for part in m.group(1).split(',') if part.strip())
    for w in wanted:
        if w.endswith('\u2026'):
            prefix = urllib.parse.urljoin(page, w[:-1])
            hits = [r for r in reqs if r['url'].startswith(prefix)]
            if len(hits) == 1:
                return hits[0]
            continue
        hit = by_url(urllib.parse.urljoin(page, w).split('#')[0])
        if hit is not None:
            return hit
    return None


def _num(v) -> float | None:
    """Число из JSON или None. Да/нет — не число; целое, которое во float не
    влезает (10**400), — тоже None, а не OverflowError (ревью #4158)."""
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        return None
    try:
        return float(v)
    except OverflowError:
        return None


def trace_request_timings(trace) -> dict[str, dict]:
    """Времена запросов по трассе: адрес → когда начат (с от начала), соединение,
    ожидание ответа сервера и передача, мс.

    Отчёт Lighthouse 12.8 конца заголовков не даёт (проверено 01.12 на
    настоящем прогоне: в `network-requests` нет `responseHeadersEndTime`),
    а трасса даёт: `ResourceReceiveResponse.timing` — отметки от `requestTime`
    (−1 — отметки нет), `ResourceFinish.finishTime` — конец, в секундах.
    Запрос без ответа в трассе пропускается; чего нет — того нет и в записи.

    Перенаправление: у одного `requestId` несколько `ResourceSendRequest`, а
    ответ с отметками — один, у последнего шага. Поэтому адрес — последний
    (с ним запрос и стоит в `network-requests`), а число шагов до него — в
    записи (`redirects`). Конец 0 (ответ из кэша) — не «передача 0 мс», а нет
    передачи. «Передача» — от конца заголовков до конца запроса: в неё входит
    и ожидание в очереди соединения, не только байты."""
    urls: dict[str, str] = {}
    sends: dict[str, int] = {}
    resp: dict[str, dict] = {}
    fin: dict[str, float] = {}
    for e in _trace_events(trace):
        if not isinstance(e, dict) or not isinstance(e.get('args'), dict):
            continue
        d = e['args'].get('data')
        if not isinstance(d, dict) or not isinstance(d.get('requestId'), str):
            continue
        rid, name = d['requestId'], e.get('name')
        if name == 'ResourceSendRequest' and isinstance(d.get('url'), str):
            urls[rid] = d['url'].split('#')[0]
            sends[rid] = sends.get(rid, 0) + 1
        elif name == 'ResourceReceiveResponse' and isinstance(d.get('timing'), dict):
            resp.setdefault(rid, d['timing'])
        elif name == 'ResourceFinish' and _num(d.get('finishTime')) is not None:
            fin.setdefault(rid, float(d['finishTime']))
    out: dict[str, dict] = {}
    for rid, t in resp.items():
        url, req = urls.get(rid), _num(t.get('requestTime'))
        if not url or req is None or url in out:
            continue

        def mark(k: str) -> float | None:
            v = _num(t.get(k))
            return v if v is not None and v >= 0 else None

        rec: dict = {'start': req}
        if sends.get(rid, 0) > 1:
            rec['redirects'] = sends[rid] - 1
        cs, ce, ds = mark('connectStart'), mark('connectEnd'), mark('dnsStart')
        if cs is not None and ce is not None and ce >= cs:
            rec['connect'] = ce - (ds if ds is not None and ds <= cs else cs)
        send = mark('sendEnd')
        head = mark('receiveHeadersStart')
        head = head if head is not None else mark('receiveHeadersEnd')
        if send is not None and head is not None and head >= send:
            rec['wait'] = head - send
        hend = mark('receiveHeadersEnd')
        if rid in fin and fin[rid] > 0 and hend is not None:
            rec['transfer'] = max(0.0, fin[rid] * 1000 - (req * 1000 + hend))
        out[url] = rec
    return out


def _lh_lcp_request(node: dict | None, audits: dict, page: str, trace=None) -> list[str]:
    """Сам запрос картинки LCP: адрес, вес, когда начат, ответ сервера, передача.

    Прогон 20 (01.12): фаза «загрузка» у фото первой карточки /catalog —
    1,8 с при весе 46 КБ, а у героя главной (51 КБ) — 0,95 с. Вес ни при чём,
    а чьи это секунды — ожидание ответа сервера или сама передача, — фазы не
    говорят. Здесь — запрос, найденный по адресу из разметки узла, и его
    времена по трассе. Рядом — медиана ожидания у статических файлов той же
    страницы (`/_next/static/`): их сервер отдаёт с диска, и разница с ними —
    цена пути, которым отдаётся картинка. Времена — как их увидел раннер, без
    замедления Lighthouse: сравнивать их между собой, а не с фазами выше.
    Трассы нет — только то, что есть в отчёте; запроса не нашлось — строк нет.
    """
    req = _lh_lcp_item(node, audits, page)
    if req is None:
        return []
    head = [_lh_kb(req.get('transferSize')) if _num(req.get('transferSize')) is not None else None]
    if req.get('statusCode') is not None:
        head.append(f"код {req.get('statusCode')}")
    if req.get('priority'):
        head.append(f"приоритет {req.get('priority')}")
    if req.get('isLinkPreload') is True:
        head.append('предзагрузка ссылкой')
    line = f"- запрос LCP: {_lh_short(str(req.get('url', '')), page)}"
    parts = [p for p in head if p]
    if parts:
        line += ' — ' + ', '.join(parts)
    lines = [line]

    timings = trace_request_timings(trace) if trace is not None else {}
    rec = timings.get(str(req.get('url', '')).split('#')[0])
    if rec:
        first = min(r['start'] for r in timings.values())
        times = [f"начат через {_lh_ms((rec['start'] - first) * 1000)} от первого запроса"]
        if rec.get('redirects'):
            times.append(f"перенаправлений перед ним {rec['redirects']}, времена — последнего шага")
        if rec.get('connect', 0) >= 0.5:
            times.append(f"соединение {_lh_ms(rec['connect'])}")
        if 'wait' in rec:
            times.append(f"ожидание ответа сервера {_lh_ms(rec['wait'])}")
        if 'transfer' in rec:
            times.append(f"передача {_lh_ms(rec['transfer'])}")
        origin = urllib.parse.urlsplit(page).netloc
        static = sorted(r['wait'] for u, r in timings.items() if 'wait' in r
                        and urllib.parse.urlsplit(u).netloc == origin
                        and urllib.parse.urlsplit(u).path.startswith('/_next/static/'))
        if static:
            times.append(f"у статических файлов страницы ожидание {_lh_ms(static[(len(static) - 1) // 2])} "
                         f"(медиана {len(static)})")
        lines.append('  - по трассе: ' + ', '.join(times) + ' (без замедления, как увидел раннер)')
    else:
        start, end = _num(req.get('networkRequestTime')), _num(req.get('networkEndTime'))
        if start is not None and end is not None:
            lines.append(f"  - по отчёту: начат через {_lh_ms(start)} от первого запроса, запрос целиком "
                         f"{_lh_ms(end - start)} (без замедления, как увидел раннер; ожидание и передачу "
                         f"разделяет только трасса)")

    disc = (((audits.get('lcp-discovery-insight') or {}).get('details') or {}).get('items')) or []
    checks = next((i.get('items') for i in disc if isinstance(i, dict) and i.get('type') == 'checklist'), None)
    if isinstance(checks, dict):
        words = (('priorityHinted', 'fetchpriority=high применён'), ('requestDiscoverable', 'адрес есть в исходной разметке'),
                 ('eagerlyLoaded', 'без ленивой загрузки'))
        said = [f"{w} — {'да' if checks[k].get('value') else 'нет'}" for k, w in words
                if isinstance(checks.get(k), dict) and isinstance(checks[k].get('value'), bool)]
        if said:
            lines.append('  - как браузер нашёл картинку: ' + '; '.join(said))
    return lines

# Баллы без названия пункта. Прогон 12 (14.10): SEO 92 у /catalog и /map,
# доступность 92–95, а какой пункт не прошёл — отчёт молчал, и чинить было не
# по чему. Здесь — пункты с весом в категории, которые Lighthouse не засчитал,
# с узлами из отчёта.
LH_CATEGORIES = (('seo', 'SEO'), ('accessibility', 'доступность'), ('best-practices', 'практики'))
LH_FAIL_WHERE = 2
# Пункт без балла — не провал: проверить руками (manual), не про эту страницу
# (notApplicable), справка (informative).
LH_NOT_SCORED = {'manual', 'notApplicable', 'informative'}


def _lh_where(item: dict) -> str | None:
    node = item.get('node')
    if isinstance(node, dict):
        what = str(node.get('selector') or node.get('nodeLabel') or '')[:80]
        snippet = html.unescape(str(node.get('snippet') or ''))[:80]
        if what or snippet:
            return (f"`{what}`" if what else '') + (f" `{snippet}`" if snippet else '')
    if item.get('href') or item.get('text'):
        return f"«{str(item.get('text') or '')[:40]}» → {str(item.get('href') or '—')[:80]}"
    if item.get('url'):
        return str(item['url'])[:100]
    return None


def _lh_failed(c: dict, a: dict) -> list[str]:
    """Не засчитанные пункты SEO, доступности и практик — по названию и узлам.

    Пункт, который Lighthouse не смог выполнить (error), — отдельной строкой:
    «не смог проверить» не равно «не прошёл» (§4.0).
    """
    out: list[str] = []
    for key, label in LH_CATEGORIES:
        cat = c.get(key) or {}
        failed: list[str] = []
        errored: list[str] = []
        for ref in cat.get('auditRefs') or []:
            if not isinstance(ref, dict) or not (ref.get('weight') or 0) > 0:
                continue
            aid = str(ref.get('id') or '')
            audit = a.get(aid) or {}
            mode = audit.get('scoreDisplayMode')
            if mode == 'error':
                errored.append(aid)
                continue
            score = audit.get('score')
            if mode in LH_NOT_SCORED or not isinstance(score, (int, float)) or score >= 1:
                continue
            items = [i for i in ((audit.get('details') or {}).get('items') or []) if isinstance(i, dict)]
            where = [w for w in (_lh_where(i) for i in items[:LH_FAIL_WHERE]) if w]
            more = f" и ещё {len(items) - LH_FAIL_WHERE}" if len(items) > LH_FAIL_WHERE else ''
            value = f", {audit['displayValue']}" if audit.get('displayValue') else ''
            failed.append(f"«{audit.get('title') or aid}» ({aid}{value})"
                          + (f" — {', '.join(where)}{more}" if where else ''))
        score = cat.get('score')
        head = f"{label} {round(score * 100)}" if isinstance(score, (int, float)) else label
        if failed:
            out.append(f"- не пройдено ({head}): " + '; '.join(failed))
        if errored:
            out.append(f"- Lighthouse не смог проверить ({label}): " + ', '.join(errored))
    return out


# ─── Замер раннера и пересчёт Lighthouse ───────────────────────────────────
#
# Прогон 23 (05.12): LCP /catalog в таблице вырос с 5,1 до 7,6 с, хотя правок,
# способных это дать, между прогонами не было. Разбор показал: наяву картинка
# первого экрана появилась через 1,70 и 1,71 с — одинаково. Без флага метода
# замедления Lighthouse идёт в режиме simulate: LCP, FCP и TBT он не мерит на
# медленном телефоне, а пересчитывает моделью из того, что раннер увидел в
# этом же прогоне (время задач главного потока, ответ сервера), и множитель
# пересчёта в двух прогонах был 2,97 и 4,43. Замера расшифровка не печатала —
# сравнивать дни было не по чему.
#
# Здесь — то, что отчёт Lighthouse хранит об этом сам (форма сверена с
# настоящим отчётом Lighthouse 12.8.2, 05.12):
#   audits.metrics.details.items[0] — observedLargestContentfulPaint и
#     observedFirstContentfulPaint (мс от начала навигации, как увидел раннер)
#     и largestContentfulPaint (то же после пересчёта — цифра таблицы);
#   environment.benchmarkIndex — скорость раннера по отдельной пробе самого
#     Lighthouse до загрузки страницы: меньше — медленнее. В пересчёт она не
#     входит; это улика о машине, а не поправка к цифрам;
#   configSettings.throttlingMethod — simulate (пересчёт), devtools (замедление
#     включено в браузере) или provided (Lighthouse сам не замедляет; было ли
#     замедление снаружи, по отчёту не видно);
#   runtimeError — Lighthouse счёл прогон негодным: при ошибке загрузки
#     страницы балла нет совсем, при ошибке другого сбора цифры могут быть, но
#     полагаться на них нельзя;
#   runWarnings — в чём Lighthouse сомневается сам (медленный раннер, страница
#     не успела загрузиться): «не смог измерить как следует» не равно
#     «измерил» (§4.0).
LH_WARNINGS_MAX = 3
LH_WARNING_LEN = 200

# Столбцы таблицы итогов. Заголовок печатает `lighthouse-header`, строки —
# `lighthouse` и `lighthouse-runs`: число столбцов у них одно, потому что оно
# записано один раз.
LH_COLUMNS = ('страница', 'производительность', 'SEO', 'доступность', 'практики',
              'LCP', 'LCP на раннере', 'CLS', 'TBT')
LH_LEGEND = ('«LCP» — цифра Lighthouse: в режиме simulate это пересчёт на медленный телефон, а не замер. '
             '«LCP на раннере» — сколько прошло наяву на машине замера; дни сравнивают по нему. '
             'Режим и скорость раннера названы в расшифровке каждой страницы.')


def lighthouse_header() -> str:
    """Пояснение к столбцам и шапка таблицы итогов — для workflow."""
    return '\n'.join([LH_LEGEND, '', '| ' + ' | '.join(LH_COLUMNS) + ' |', '|' + '---|' * len(LH_COLUMNS)])


def _lh_unmeasured_row(url: str, why: str) -> str:
    """Строка таблицы у страницы без замера: причина словами, остальные ячейки пусты."""
    return f"| {url} | не измерено: {why} |" + ' |' * (len(LH_COLUMNS) - 2)


def _lh_read(path: str):
    """Отчёт прогона как он записан; None — файла нет или это не JSON. Вид
    прочитанного (отчёт это или нет) судит тот, кто его разбирает."""
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError, RecursionError):
        return None


def _lh_dict(v) -> dict:
    return v if isinstance(v, dict) else {}


def _lh_runner(lh) -> dict:
    """Что отчёт говорит о самом замере. Чего в отчёте нет или что записано не
    числом — того нет и в ответе: «—» честнее нуля. Не падает ни на каком JSON."""
    out: dict = {}
    if not isinstance(lh, dict):
        return out
    items = _lh_dict(_lh_dict(_lh_dict(lh.get('audits')).get('metrics')).get('details')).get('items')
    first = _lh_dict(items[0]) if isinstance(items, list) and items else {}
    for key, name in (('observedLargestContentfulPaint', 'lcp'), ('observedFirstContentfulPaint', 'fcp'),
                      ('largestContentfulPaint', 'lcp_model')):
        v = _num(first.get(key))
        if v is not None and math.isfinite(v) and v >= 0:
            out[name] = v
    bench = _num(_lh_dict(lh.get('environment')).get('benchmarkIndex'))
    if bench is not None and math.isfinite(bench) and bench > 0:
        out['bench'] = bench
    method = _lh_dict(lh.get('configSettings')).get('throttlingMethod')
    if isinstance(method, str) and method.strip():
        # Запас на длину — только от раздутого отчёта; обрезку с «…» для печати делает _lh_code.
        out['method'] = method.strip()[:200]
    version = lh.get('lighthouseVersion')
    if isinstance(version, str) and re.fullmatch(r'[0-9][0-9A-Za-z.+-]{0,30}', version):
        out['lighthouse'] = version
    agent = _lh_dict(lh.get('environment')).get('hostUserAgent')
    # Только старший номер: младшие разряды в агенте урезаны до .0.0.0, полной
    # сборки в отчёте нет — «153.0.0.0» читался бы как точная версия.
    chrome = re.search(r'Chrome/([0-9]+)', agent) if isinstance(agent, str) else None
    if chrome:
        out['chrome'] = chrome.group(1)
    return out


def _lh_runner_lcp_cell(lh) -> str:
    """Ячейка таблицы «LCP на раннере»: в том же виде, что соседний LCP Lighthouse —
    секунды с одним знаком и неразрывный пробел перед единицей."""
    v = _lh_runner(lh).get('lcp')
    return '—' if v is None else f"{v / 1000:.1f}\u00a0s"


def _lh_code(text: str, limit: int) -> str:
    """Чужой текст — одной строкой и в обратных кавычках: в разметку отчёта
    он попадает как текст, а не как ссылка или заголовок."""
    flat = ' '.join(text.split()).replace('`', "'")
    return '`' + (flat[:limit - 1] + '…' if len(flat) > limit else flat) + '`'


def runner_lines(reports: list) -> list[str]:
    """Замер раннера в каждом прогоне и чем он отличается от цифр таблицы.

    `reports` — отчёты в порядке прогонов; None — прогон не прочитан. В таблицу
    идёт LCP после пересчёта Lighthouse, и между днями он плавает вместе со
    скоростью раннера (прогон 23). Здесь рядом — что было наяву и с какой
    скоростью шёл раннер: по этим строкам видно, изменилась страница или замер.
    Об отчёте нечего сказать ни в одном прогоне — строк нет: молчание не
    печатается как «хорошо», а в таблице у такой страницы стоит «—».
    """
    facts = [_lh_runner(r) for r in reports]
    many = len(reports) > 1

    def num(v: float) -> str:
        return f"{round(v):,}".replace(',', ' ')

    def series(key: str, fmt=num) -> str | None:
        vals = [f.get(key) for f in facts]
        return None if all(v is None for v in vals) else ', '.join('—' if v is None else fmt(v) for v in vals)

    lines: list[str] = []
    parts: list[str] = []
    lcp, fcp, bench = series('lcp'), series('fcp'), series('bench')
    if lcp:
        parts.append(f"LCP {lcp} мс")
    if fcp:
        parts.append(f"FCP {fcp} мс")
    if bench:
        parts.append(f"скорость раннера {bench}")
    if parts:
        notes = ['benchmarkIndex: меньше — медленнее'] if bench else []
        if many:
            notes.append('«—» — в отчёте нет или прогон не прочитан')
        head = f"- замер раннера по прогонам ({len(reports)})" if many else '- замер раннера'
        lines.append(f"{head}: " + '; '.join(parts) + (f" ({'; '.join(notes)})" if notes else ''))

        # Режим замедления — по прочитанным отчётам. Один и тот же у всех —
        # сказано, что он значит; разный или не назван — как есть, без вывода.
        read = [f for r, f in zip(reports, facts) if isinstance(r, dict)]
        # Не названный режим — «не знаю», а не ещё один режим (ревью #4158):
        # «разный» говорится, только когда названы два разных.
        methods = {f['method'] for f in read if f.get('method')}
        unnamed = [i for i, (r, f) in enumerate(zip(reports, facts), 1) if isinstance(r, dict) and not f.get('method')]
        tools = sorted({f"Lighthouse {f['lighthouse']}" for f in read if f.get('lighthouse')}) \
            + sorted({f"Chrome {f['chrome']}" for f in read if f.get('chrome')})
        tool = f" ({', '.join(tools)})" if tools else ''
        method = next(iter(methods)) if len(methods) == 1 else None
        also = (f"; в прогоне {', '.join(str(i) for i in unnamed)} режим не назван"
                if method is not None and unnamed and many else '')
        if method == 'simulate':
            line = (f"- режим simulate{tool}{also}: замер шёл без замедления, а LCP, TBT и большую часть балла "
                    f"производительности в таблице Lighthouse пересчитал на медленный телефон; CLS — замер")
            model = series('lcp_model')
            if model:
                # Во сколько раз пересчёт больше замера. Замера нет или он ноль — «—», а не деление.
                ratios = ['—' if not f.get('lcp') or f.get('lcp_model') is None else f"×{f['lcp_model'] / f['lcp']:.1f}"
                          for f in facts]
                line += f". LCP после пересчёта{' по прогонам' if many else ''}: {model} мс"
                if any(r != '—' for r in ratios):
                    line += f" — {', '.join(ratios)} к замеру"
            lines.append(line + '. Пересчёт строится из того, что раннер увидел в этом прогоне (задачи главного '
                                'потока, ответ сервера), и плавает вместе с загрузкой раннера; скорость раннера — '
                                'отдельная проба до загрузки страницы, в пересчёт не входит. Дни сравнивают по замеру')
        elif method == 'devtools':
            lines.append(f"- режим devtools{tool}{also}: замедление включено в самом браузере, цифры таблицы — "
                         f"замер, без пересчёта")
        elif method == 'provided':
            lines.append(f"- режим provided{tool}{also}: Lighthouse сам не замедлял (было ли замедление снаружи, "
                         f"по отчёту не видно), цифры таблицы — замер, без пересчёта")
        elif method is not None:
            lines.append(f"- режим замедления{tool}{also}: {_lh_code(method, 20)} — что он значит для цифр таблицы, "
                         f"скрипт не знает")
        elif not methods:
            lines.append(f"- режим замедления{tool} в отчёте не назван: пересчитаны ли цифры таблицы, "
                         f"по отчёту не видно")
        else:
            modes = ', '.join('—' if not isinstance(r, dict) or not f.get('method') else _lh_code(f['method'], 20)
                              for r, f in zip(reports, facts))
            lines.append(f"- режим замедления{tool} по прогонам разный: {modes} — цифры таблицы между "
                         f"прогонами не сравнимы")

    # Что Lighthouse сам сказал о прогоне: ошибка (счёл прогон негодным; цифр
    # может не быть совсем) и предупреждения (прогон годен, но с оговоркой). Одинаковый текст — одной
    # строкой с номерами прогонов. Ошибки — первыми и все: их не больше, чем
    # прогонов, и предел на предупреждения вытеснять их не должен.
    errors: dict[str, list[int]] = {}
    warnings: dict[str, list[int]] = {}
    for i, r in enumerate(reports, 1):
        if not isinstance(r, dict):
            continue
        err = _lh_dict(r.get('runtimeError'))
        what = ': '.join(str(err[k]) for k in ('code', 'message') if isinstance(err.get(k), str) and err[k].strip())
        if what:
            errors.setdefault(_lh_code(what, LH_WARNING_LEN), []).append(i)
        notes_raw = r.get('runWarnings')
        for w in notes_raw if isinstance(notes_raw, list) else []:
            if isinstance(w, str) and w.strip():
                at = warnings.setdefault(_lh_code(w, LH_WARNING_LEN), [])
                if i not in at:
                    at.append(i)

    def where(at: list[int]) -> str:
        return f" (прогон {', '.join(str(i) for i in at)})" if many else ''

    lines.extend(f"- ошибка Lighthouse{where(at)}: {text}" for text, at in errors.items())
    lines.extend(f"- предупреждение Lighthouse{where(at)}: {text}"
                 for text, at in list(warnings.items())[:LH_WARNINGS_MAX])
    if len(warnings) > LH_WARNINGS_MAX:
        lines.append(f"- предупреждений Lighthouse ещё {len(warnings) - LH_WARNINGS_MAX}: "
                     f"названы первые {LH_WARNINGS_MAX}")
    return lines


def runner_lines_safe(reports: list) -> list[str]:
    """Строки о замере — справка: их сбой не роняет шаг Lighthouse (bash -e в
    workflow), а называется строкой (§4.0)."""
    try:
        return runner_lines(reports)
    except (ValueError, TypeError, AttributeError, KeyError, IndexError, ZeroDivisionError, OverflowError) as e:
        return [f"- замер раннера: не разобран ({type(e).__name__}: {str(e)[:60]})"]


def lighthouse_summary(url: str, lh: dict, trace=None) -> tuple[str, list[str]]:
    """Строка таблицы итогов и расшифровка «что тормозит» по отчёту Lighthouse.

    Баллы без расшифровки звать на правку не могут: прогон 8 (14.10) показал
    TBT 11,7 с на /map и 1,3 с на главной, а чьи это секунды — отчёт молчал.
    Здесь — что Lighthouse сам называет: элемент LCP и его фазы, работа
    главного потока, скрипты по времени выполнения, сторонние скрипты,
    неиспользуемый JS и длинные задачи. Нет аудита в отчёте — нет и строки:
    молчание не выдаётся за «всё хорошо», оно просто не печатается.
    """
    c = lh.get('categories') or {}
    a = lh.get('audits') or {}

    def sc(k: str) -> str:
        v = (c.get(k) or {}).get('score')
        return '—' if v is None else str(round(v * 100))

    def dv(k: str) -> str:
        return (a.get(k) or {}).get('displayValue', '—')

    def items(k: str) -> list[dict]:
        d = (a.get(k) or {}).get('details') or {}
        return [i for i in (d.get('items') or []) if isinstance(i, dict)]

    # Столбцы — LH_COLUMNS: рядом с LCP Lighthouse стоит замер раннера (прогон 23).
    row = (f"| {url} | {sc('performance')} | {sc('seo')} | {sc('accessibility')} | {sc('best-practices')} | "
           f"{dv('largest-contentful-paint')} | {_lh_runner_lcp_cell(lh)} | {dv('cumulative-layout-shift')} | "
           f"{dv('total-blocking-time')} |")

    det: list[str] = []
    node = _lh_first_node((a.get('largest-contentful-paint-element') or {}).get('details'))
    if node:
        what = node.get('selector') or node.get('nodeLabel') or '—'
        snippet = html.unescape(str(node.get('snippet') or ''))[:120]
        det.append(f"- элемент LCP: `{what}`" + (f" — `{snippet}`" if snippet else ''))
    phases = _lh_lcp_phases((a.get('largest-contentful-paint-element') or {}).get('details'))
    if phases:
        det.append('- фазы LCP: ' + ', '.join(f"{LH_PHASES.get(n, n)} {_lh_ms(t)}" for n, t in phases))
    # Разбор запроса — справка, а не мерило: его сбой не роняет шаг Lighthouse
    # (bash -e в workflow), а называется строкой (§4.0).
    try:
        det.extend(_lh_lcp_request(node, a, url, trace))
    except (ValueError, TypeError, AttributeError, KeyError) as e:
        det.append(f"- запрос LCP: не разобран ({type(e).__name__}: {str(e)[:60]})")
    # Сдвиги вёрстки: в Lighthouse 12 — `layout-shifts` (с причиной), в 10–11 —
    # `layout-shift-elements`. Прогон 9 (14.10): CLS /map 0,171 при пороге 0,1,
    # а что сдвигается — не сказано, и чинить было не по чему.
    shifts: list[dict] = []
    for key in ('layout-shifts', 'layout-shift-elements'):
        shifts = [i for i in items(key) if isinstance(i.get('node'), dict)]
        if shifts:
            break
    shifts = sorted(shifts, key=lambda i: -(i.get('score') or 0))[:3]
    if shifts:
        def shift(i: dict) -> str:
            n = i['node']
            what = str(n.get('selector') or n.get('nodeLabel') or '—')[:80]
            causes = [str(x.get('cause')) for x in ((i.get('subItems') or {}).get('items') or [])
                      if isinstance(x, dict) and x.get('cause')]
            score = i.get('score')
            share = f" {float(score):.3f}" if isinstance(score, (int, float)) else ''
            # Где узел стоит в итоге — чтобы узнать его в сдвигах трассы ниже.
            r = n.get('boundingRect') if isinstance(n.get('boundingRect'), dict) else {}
            box = (f" [y {round(r['top'])}, h {round(r['height'])}]"
                   if isinstance(r.get('top'), (int, float)) and isinstance(r.get('height'), (int, float)) else '')
            return f"`{what}`{share}{box}" + (f" ({causes[0]})" if causes else '')
        det.append(f"- сдвиги вёрстки (CLS {dv('cumulative-layout-shift')}): " + '; '.join(shift(i) for i in shifts))
    groups = sorted(items('mainthread-work-breakdown'), key=lambda i: -(i.get('duration') or 0))[:3]
    if groups:
        det.append('- главный поток: ' + ', '.join(
            f"{i.get('groupLabel') or i.get('group')} {_lh_ms(i.get('duration'))}" for i in groups))
    boot = sorted(items('bootup-time'), key=lambda i: -(i.get('total') or 0))[:5]
    if boot:
        det.append('- скрипты по времени выполнения: ' + '; '.join(
            f"{_lh_short(str(i.get('url', '')), url)} {_lh_ms(i.get('total'))}" for i in boot))
    third = sorted(items('third-party-summary'), key=lambda i: -(i.get('blockingTime') or 0))[:4]
    if third:
        def ent(i: dict) -> str:
            e = i.get('entity')
            return str(e.get('text') if isinstance(e, dict) else e or '—')
        det.append('- сторонние: ' + '; '.join(
            f"{ent(i)} — блокировка {_lh_ms(i.get('blockingTime'))}, {_lh_kb(i.get('transferSize'))}" for i in third))
    unused = (a.get('unused-javascript') or {}).get('details') or {}
    waste = sorted(items('unused-javascript'), key=lambda i: -(i.get('wastedBytes') or 0))[:3]
    if waste:
        total = unused.get('overallSavingsBytes') or sum(i.get('wastedBytes') or 0 for i in items('unused-javascript'))
        det.append(f"- неиспользуемый JS: {_lh_kb(total)} (" + '; '.join(
            f"{_lh_short(str(i.get('url', '')), url)} {_lh_kb(i.get('wastedBytes'))}" for i in waste) + ')')
    longs = items('long-tasks')
    if longs:
        det.append(f"- длинных задач: {len(longs)}, самая длинная {_lh_ms(max(i.get('duration') or 0 for i in longs))}")
    weight = (a.get('total-byte-weight') or {}).get('numericValue')
    if weight is not None:
        det.append(f"- вес страницы: {_lh_kb(weight)}")
    det.extend(_lh_failed(c, a))
    if det:
        det.insert(0, f"**{url}** — TBT {dv('total-blocking-time')}, LCP {dv('largest-contentful-paint')}")
        det.append('')
    return row, det


# ─── Трасса Lighthouse: какие функции держат главный поток ─────────────────
#
# «Скрипты по времени выполнения» называют ФАЙЛ, а файл чанка — это сотни
# модулей. Прогон 9 (14.10): на главной 1,4 с в общем чанке 31255, на /map
# 7,7 с в ca4dcb09, и править было не по чему. Профиль ЦП в трассе
# (--save-assets) называет ФУНКЦИЮ и место в файле; по месту видны номер
# модуля webpack и кусок кода — этого хватает, чтобы узнать модуль.
#
# Время — по трассе как она снята, БЕЗ замедления ЦП: Lighthouse в мобильном
# профиле досчитывает своё (×4) поверх. Сравнивать строки между собой можно,
# с цифрами «скриптов по времени выполнения» — нет, и это сказано в строке.

PROFILE_SKIP = {'(idle)', '(root)', '(program)'}
HOT_TOP = 8
HOT_SNIPPET_URLS = 6


def _trace_events(trace) -> list:
    if isinstance(trace, dict):
        ev = trace.get('traceEvents')
        return ev if isinstance(ev, list) else []
    return trace if isinstance(trace, list) else []


def hot_functions(trace, top: int = HOT_TOP) -> tuple[list[dict], float]:
    """Самовремя функций по профилю ЦП трассы: (топ, занятое время профиля в мс).

    Профилей в трассе может быть несколько (потоки, воркеры) — берётся самый
    занятый: это главный поток страницы. Время между соседними выборками
    отдаётся первой из них, как считают DevTools.
    """
    profiles: dict[str, dict] = {}
    for e in _trace_events(trace):
        if not isinstance(e, dict) or e.get('name') != 'ProfileChunk':
            continue
        data = (e.get('args') or {}).get('data') or {}
        prof = profiles.setdefault(f"{e.get('pid')}:{e.get('id')}", {'nodes': {}, 'samples': [], 'deltas': []})
        cp = data.get('cpuProfile') or {}
        for n in cp.get('nodes') or []:
            if isinstance(n, dict) and 'id' in n:
                prof['nodes'][n['id']] = n
        prof['samples'].extend(cp.get('samples') or [])
        prof['deltas'].extend(data.get('timeDeltas') or [])

    best: list[dict] = []
    best_busy = 0.0
    for prof in profiles.values():
        self_us: Counter = Counter()
        samples, deltas = prof['samples'], prof['deltas']
        for i, node_id in enumerate(samples):
            dt = deltas[i + 1] if i + 1 < len(deltas) else 0
            if isinstance(dt, (int, float)) and dt > 0:
                self_us[node_id] += dt
        by_place: Counter = Counter()
        for node_id, us in self_us.items():
            cf = (prof['nodes'].get(node_id) or {}).get('callFrame') or {}
            name = str(cf.get('functionName') or '')
            if name in PROFILE_SKIP:
                continue
            by_place[(str(cf.get('url') or ''), name, int(cf.get('lineNumber') or 0),
                      int(cf.get('columnNumber') or 0))] += us
        busy = sum(by_place.values()) / 1000
        if busy > best_busy:
            best_busy = busy
            best = [{'url': k[0], 'fn': k[1], 'line': k[2], 'col': k[3], 'ms': v / 1000}
                    for k, v in by_place.most_common(top)]
    return best, best_busy


SHIFT_TOP = 3
SHIFT_NODES = 4


def trace_shifts(trace, top: int = SHIFT_TOP) -> tuple[list[dict], float | None]:
    """Сдвиги главного кадра из трассы (события LayoutShift): крупные первыми.

    Прогон 14: Lighthouse мерил на /map CLS 0,171 у `div.px-4`, а настоящий
    браузер в тех же условиях (map-page-check --lighthouse, прогон 22) — 0,0103.
    Отчёт называет узел, но не говорит, откуда и куда он сдвинулся; в трассе
    это есть: прямоугольники узла до и после и время. Сдвиг сразу после ввода
    браузер не считает — и здесь он не считается. Второе — начало навигации
    страницы (мкс трассы), от него отсчитывается время; не найдено — None.
    """
    nav: float | None = None
    shifts: list[dict] = []
    for e in _trace_events(trace):
        if not isinstance(e, dict):
            continue
        data = (e.get('args') or {}).get('data') or {}
        if not isinstance(data, dict):
            continue
        if e.get('name') == 'navigationStart':
            ts = e.get('ts')
            if (data.get('isLoadingMainFrame') and str(data.get('documentLoaderURL') or '').startswith('http')
                    and isinstance(ts, (int, float)) and (nav is None or ts < nav)):
                nav = float(ts)
        elif e.get('name') == 'LayoutShift':
            if data.get('had_recent_input') or data.get('is_main_frame') is False:
                continue
            score = data.get('weighted_score_delta', data.get('score'))
            if not isinstance(score, (int, float)) or score <= 0:
                continue
            nodes = [n for n in data.get('impacted_nodes') or [] if isinstance(n, dict)]
            shifts.append({'ts': e.get('ts'), 'score': float(score), 'nodes': nodes})
    shifts.sort(key=lambda s: -s['score'])
    return shifts[:top], nav


def _rect(r) -> str:
    """[x, y, ширина, высота] трассы → «y 141, h 643»."""
    if isinstance(r, list) and len(r) == 4 and all(isinstance(v, (int, float)) for v in r):
        return f"y {round(r[1])}, h {round(r[3])}"
    return '?'


def trace_shift_lines(trace) -> list[str]:
    shifts, nav = trace_shifts(trace)
    if not shifts:
        return ['- сдвиги в трассе: записей LayoutShift без ввода нет']
    out = ['- сдвиги в трассе (без ввода, крупные первыми; узел — номер DOM трассы, пиксели — как в трассе):']
    for s in shifts:
        when = (f" на {(s['ts'] - nav) / 1_000_000:.1f} с"
                if nav is not None and isinstance(s['ts'], (int, float)) else '')
        nodes = '; '.join(f"узел {n.get('node_id', '?')} {_rect(n.get('old_rect'))} → {_rect(n.get('new_rect'))}"
                          for n in s['nodes'][:SHIFT_NODES]) or 'узлы не названы'
        more = f" и ещё {len(s['nodes']) - SHIFT_NODES}" if len(s['nodes']) > SHIFT_NODES else ''
        out.append(f"  - {s['score']:.4f}{when}: {nodes}{more}")
    return out


# Начало модуля в чанке webpack 5: `{123:(e,t,r)=>{`, `,456:function(e,t){`, `,789:e=>{`.
WEBPACK_MODULE = re.compile(r'[{,](\d+):(?:\(|function\b|[A-Za-z_$][\w$]*=>)')


def js_context(text: str, line: int, col: int) -> tuple[str | None, str]:
    """Номер модуля webpack, в котором стоит место, и кусок кода вокруг него."""
    lines = text.split('\n')
    if not 0 <= line < len(lines):
        return None, ''
    src = lines[line]
    module = None
    for m in WEBPACK_MODULE.finditer(src, 0, max(0, min(col, len(src)))):
        module = m.group(1)
    snippet = src[max(0, col - 40):col + 90].replace('`', "'").strip()
    return module, snippet


def hot_functions_lines(page_url: str, trace, fetch_text=None) -> list[str]:
    """Строки расшифровки. fetch_text(url) -> str | None — чтение своего скрипта;
    чужие хосты и документ страницы не читаются (документ динамический, место
    в нём между запросами не то же)."""
    top, busy = hot_functions(trace)
    if not top or busy <= 0:
        return ['- горячие функции: в трассе нет профиля ЦП']
    page = urllib.parse.urlsplit(page_url)
    texts: dict[str, str | None] = {}
    out = [f"- горячие функции (самовремя по профилю ЦП, без замедления; занято всего {_lh_ms(busy)}):"]
    for h in top:
        where = _lh_short(h['url'], page_url) if h['url'] else '(без адреса)'
        place = f"{where}:{h['line'] + 1}:{h['col'] + 1}" if h['url'] else where
        line = f"  - {_lh_ms(h['ms'])} ({round(100 * h['ms'] / busy)}%) `{h['fn'] or '(аноним)'}` — {place}"
        u = urllib.parse.urlsplit(h['url']) if h['url'] else None
        own_js = bool(u and u.netloc == page.netloc and u.path.endswith('.js'))
        if own_js and fetch_text is not None:
            if h['url'] not in texts and len(texts) < HOT_SNIPPET_URLS:
                texts[h['url']] = fetch_text(h['url'])
            text = texts.get(h['url'])
            if text is None and h['url'] in texts:
                line += ', скрипт не прочитан'
            elif text:
                module, snippet = js_context(text, h['line'], h['col'])
                if module:
                    line += f", модуль {module}"
                if snippet:
                    line += f": `{snippet}`"
        out.append(line)
    return out


def _fetch_own_script(url: str) -> str | None:
    r = fetch(url)
    if r['code'] != 200 or not r['body']:
        return None
    return r['body'].decode('utf-8', 'replace')


def lh_trace_for(report_path: str) -> str:
    """Трасса, которую `lighthouse --save-assets` кладёт рядом с отчётом X.json: X-0.trace.json."""
    base = report_path[:-5] if report_path.endswith('.json') else report_path
    return f"{base}-0.trace.json"


def _lh_num(lh: dict, audit: str) -> float | None:
    v = _num(((lh.get('audits') or {}).get(audit) or {}).get('numericValue'))
    return v if v is not None and math.isfinite(v) else None


def _runs_word(n: int) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return 'прогон'
    return 'прогона' if n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14) else 'прогонов'


def lighthouse_median(paths: list[str]) -> tuple[str | None, dict | None, str]:
    """Из нескольких отчётов одной страницы — прогон с медианой производительности
    и строка разброса.

    Прогоны 13–15 (14.10): главная без единой правки между ними показала
    производительность 67, 80 и 62 и TBT 780, 240 и 1 060 мс. Разброс раннера
    оказался больше эффекта правок, и сравнение одиночных прогонов было шумом.
    Таблица берёт прогон с медианой производительности (из чётного числа —
    нижний из двух средних: осторожнее), а разброс печатается рядом: «стало
    лучше» видно, только если оно выходит за разброс. Не прочитанный отчёт
    счёт не портит, но называется (§4.0); не прочитан ни один — пути нет.
    """
    runs: list[tuple[float, str, dict]] = []
    unread = no_score = 0
    for p in paths:
        lh = _lh_read(p)
        # Файл не разобрался в отчёт (нет файла, не JSON, список, строка) —
        # «не прочитан». Отчёт есть, а балла нет (ошибка Lighthouse) — «без
        # балла»: это разные вещи, и причину второго называет расшифровка.
        # До 05.12 не-отчёт ронял скрипт (AttributeError).
        if not isinstance(lh, dict):
            unread += 1
            continue
        perf = _num(_lh_dict(_lh_dict(lh.get('categories')).get('performance')).get('score'))
        if perf is None or not math.isfinite(perf):
            no_score += 1
            continue
        runs.append((perf, p, lh))
    if not runs:
        if no_score:
            return None, None, (f"Lighthouse не дал балла ни в одном из {len(paths)} прогонов"
                                + (f" (не прочитано {unread})" if unread else '') + " — причина в расшифровке")
        return None, None, f"ни один из {len(paths)} прогонов Lighthouse не прочитан"
    runs.sort(key=lambda r: r[0])
    perf, path, lh = runs[(len(runs) - 1) // 2]

    def span(values: list[float], fmt) -> str:
        return fmt(min(values)) if min(values) == max(values) else f"{fmt(min(values))}–{fmt(max(values))}"

    parts = [f"производительность {span([round(r[0] * 100) for r in runs], str)} (в таблице {round(perf * 100)})"]
    lcp = [v for v in (_lh_num(r[2], 'largest-contentful-paint') for r in runs) if v is not None]
    if lcp:
        parts.append(f"LCP {span(lcp, lambda v: f'{v / 1000:.1f}')} с")
    tbt = [v for v in (_lh_num(r[2], 'total-blocking-time') for r in runs) if v is not None]
    if tbt:
        parts.append(f"TBT {span(tbt, lambda v: f'{round(v):,}'.replace(',', ' '))} мс")
    cls = [v for v in (_lh_num(r[2], 'cumulative-layout-shift') for r in runs) if v is not None]
    if cls:
        parts.append(f"CLS {span(cls, lambda v: f'{v:.3f}')}")
    line = f"- {len(runs)} {_runs_word(len(runs))}: " + ', '.join(parts)
    if unread:
        line += f"; не прочитано {unread} из {len(paths)}"
    if no_score:
        line += f"; без балла {no_score} из {len(paths)}"
    return path, lh, line


def lcp_request_across_runs(url: str, paths: list[str]) -> str | None:
    """Ожидание ответа сервера и передача у картинки LCP в КАЖДОМ прогоне.

    Расшифровка выше — по одному прогону (с медианой производительности), а
    ожидание сервера плавает от прогона к прогону (ревью #4040): по одной
    цифре «сервер медленный» не решить. Порядок — как прогоны шли; «—» —
    у прогона не разобрано (нет отчёта, трассы, узла-картинки или запроса).
    Не разобрано ни у одного — строки нет."""
    waits: list[float | None] = []
    transfers: list[float | None] = []
    for p in paths:
        rec = None
        try:
            lh = json.load(open(p, encoding='utf-8'))
            trace = json.load(open(lh_trace_for(p), encoding='utf-8'))
            a = lh.get('audits') or {}
            item = _lh_lcp_item(_lh_first_node((a.get('largest-contentful-paint-element') or {}).get('details')), a, url)
            if item is not None:
                rec = trace_request_timings(trace).get(str(item.get('url', '')).split('#')[0])
        except (OSError, ValueError, TypeError, AttributeError, KeyError, RecursionError):
            rec = None
        waits.append(rec.get('wait') if rec else None)
        transfers.append(rec.get('transfer') if rec else None)
    if all(v is None for v in waits + transfers):
        return None

    def fmt(vals: list[float | None]) -> str:
        return ', '.join('—' if v is None else f"{round(v):,}".replace(',', ' ') for v in vals) + ' мс'

    return (f"- запрос LCP по прогонам ({len(paths)}): ожидание ответа сервера {fmt(waits)}; "
            f"передача {fmt(transfers)} (по трассе каждого прогона, «—» — не разобрано)")


def lighthouse_runs_cli(argv: list[str]) -> int:
    """`site-audit.py lighthouse-runs URL РАСШИФРОВКА.md ОТЧЁТ1.json [ОТЧЁТ2.json …]` —
    как `lighthouse`, но по прогону с медианой производительности; трасса — того же
    прогона, разброс — строкой под заголовком страницы."""
    url, details_path, *paths = argv
    path, _, spread = lighthouse_median(paths)
    if path is None:
        print(_lh_unmeasured_row(url, spread))
        # Балла нет нигде, но отчёты прочитаны: ошибку Lighthouse, его
        # предупреждения и замер всё равно назвать (ревью #4158) — именно здесь
        # они нужнее всего. Файлов нет вовсе — строк нет, и блок не пишется.
        runner = runner_lines_safe([_lh_read(p) for p in paths])
        if runner:
            with open(details_path, 'a', encoding='utf-8') as f:
                f.write('\n'.join([f"**{url}**", *runner, '']) + '\n')
        return 0
    trace = lh_trace_for(path)
    across = lcp_request_across_runs(url, paths)
    # Замер раннера — по всем прогонам, а не только по прогону таблицы: по
    # одной цифре не видно, плавал ли раннер между прогонами.
    runner = runner_lines_safe([_lh_read(p) for p in paths])
    return lighthouse_cli([url, path, details_path, trace],
                          spread='\n'.join([spread, *([across] if across else []), *runner]))


def lighthouse_cli(argv: list[str], spread: str = '') -> int:
    """`site-audit.py lighthouse URL ОТЧЁТ.json РАСШИФРОВКА.md [ТРАССА.json]` — строка
    таблицы в stdout, расшифровка дописывается в файл. Отчёт не читается — строка
    «не измерено», не тишина; трасса передана, но не читается — так и сказано."""
    url, path, details_path = argv[:3]
    trace_path = argv[3] if len(argv) > 3 else ''
    try:
        lh = json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError, RecursionError) as e:
        print(_lh_unmeasured_row(url, f"отчёт Lighthouse не прочитан ({str(e)[:80]})"))
        return 0
    if not isinstance(lh, dict):
        print(_lh_unmeasured_row(url, "отчёт Lighthouse не того вида"))
        return 0
    # Трасса читается до расшифровки: по ней разбирается и запрос картинки LCP.
    trace = None
    trace_error = ''
    if trace_path:
        try:
            trace = json.load(open(trace_path, encoding='utf-8'))
        except (OSError, ValueError, RecursionError) as e:
            trace_error = str(e)[:80]
        if trace is not None and not isinstance(trace, (dict, list)):
            trace, trace_error = None, 'трасса не того вида'
        elif trace is None and not trace_error:
            trace_error = 'трасса пуста'
    row, det = lighthouse_summary(url, lh, trace)
    if not spread:
        # Один прогон: замер раннера — по этому же отчёту.
        spread = '\n'.join(runner_lines_safe([lh]))
    if spread:
        # Разброс — сразу под заголовком страницы: читается раньше цифр прогона.
        if det:
            det[1:1] = [spread]
        else:
            det = [f"**{url}**", spread, '']
    if trace_path:
        try:
            if trace is None:
                raise ValueError(trace_error)
            hot = hot_functions_lines(url, trace, _fetch_own_script) + trace_shift_lines(trace)
        except (OSError, ValueError) as e:
            hot = [f"- горячие функции: трасса не прочитана ({str(e)[:80]})"]
        if det:
            det[-1:-1] = hot  # перед пустой строкой-разделителем
        else:
            det = [f"**{url}**", *hot, '']
    print(row)
    if det:
        with open(details_path, 'a', encoding='utf-8') as f:
            f.write('\n'.join(det) + '\n')
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', required=True)
    ap.add_argument('--max-pages', type=int, default=60)
    ap.add_argument('--link-checks', type=int, default=120)
    ap.add_argument('--json', default='')
    ap.add_argument('--lh-pages', default='')
    ap.add_argument('--lh-extra', default='',
                    help='пути того же хоста через запятую — ещё страницы для Lighthouse (маркер lhPages)')
    ap.add_argument('--scheme', default='https', choices=['https', 'http'])
    ap.add_argument('--sitemap-census', type=int, default=0, help='пройти до N адресов sitemap (0 — не проходить)')
    ap.add_argument('--ua', default='default', choices=['default', *BOT_UA.keys()])
    ap.add_argument('--census-md', default='', help='отчёт переписи — в этот файл (свой check-run), в stdout — только счёт')
    args = ap.parse_args()
    host = args.host.strip().lower().removeprefix('https://').removeprefix('http://').removeprefix('www.').strip('/')
    if args.scheme == 'https' and not re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,}', host):
        print(f'::error::хост «{args.host}» не похож на домен')
        return 2
    if args.ua != 'default':
        # Чужим краулером представляемся только у себя (и на локальной проверке скрипта).
        # Схема не в счёт: http к чужому домену — тот же чужой сайт.
        bare = host.rsplit(':', 1)[0] if host.count(':') == 1 else host
        if bare not in OWN_HOSTS and bare not in LOOPBACK:
            print(f'::error::заголовок бота ({args.ua}) — только для {", ".join(sorted(OWN_HOSTS))}, не для «{host}»')
            return 2
        global CURRENT_UA
        CURRENT_UA = BOT_UA[args.ua]
    a = audit(host, args.max_pages, args.link_checks, args.scheme)
    if args.sitemap_census > 0:
        a['census'] = census(a['sitemap_urls'], args.sitemap_census)
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as f:
            json.dump(a, f, ensure_ascii=False, indent=1, default=str)
    if args.lh_extra:
        a['lighthouse_pages'] = lighthouse_pages_with_extra(a['lighthouse_pages'], host, args.scheme, args.lh_extra)
    if args.lh_pages:
        with open(args.lh_pages, 'w', encoding='utf-8') as f:
            f.write('\n'.join(a['lighthouse_pages']) + '\n')
    print(report(a))
    if 'census' in a:
        rc = report_census(a['census'], args.ua)
        if args.census_md:
            with open(args.census_md, 'w', encoding='utf-8') as f:
                f.write(rc + '\n')
            c = a['census']
            print(f"\n## Перепись sitemap: {c['checked']} из {c['of']}, 200 — {c['ok']} (подробно — check-run site-audit-census)")
            for i in c['issues']:
                print(f"- {i['what']} — {i['count']}")
        else:
            print(rc)
        # Перепись, не прошедшая ни одного адреса при непустом sitemap, — отказ, а не «чисто» (§4.0).
        if a['sitemap_urls'] and a['census']['checked'] == 0:
            print('\nПЕРЕПИСЬ НЕ УДАЛАСЬ: sitemap не пуст, а не пройдено ни одного адреса.')
            return 1
    # Отказ входа — красный прогон: «сайт не ответил» не равно «нарушений нет» (§4.0).
    if all(e['code'] == 0 for e in a['entry']):
        print('\nАУДИТ НЕ УДАЛСЯ: ни одно написание адреса не ответило.')
        return 1
    return 0


if __name__ == '__main__':
    if sys.argv[1:] == ['lighthouse-header']:
        print(lighthouse_header())
        sys.exit(0)
    if len(sys.argv) in (5, 6) and sys.argv[1] == 'lighthouse':
        sys.exit(lighthouse_cli(sys.argv[2:]))
    if len(sys.argv) >= 5 and sys.argv[1] == 'lighthouse-runs':
        sys.exit(lighthouse_runs_cli(sys.argv[2:]))
    sys.exit(main())
