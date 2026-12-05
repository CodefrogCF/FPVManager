"""Opt-in, metadata-only geospatial contract checks; never called by the app."""
import argparse
from datetime import datetime, timezone
import json
import math
import re
from pathlib import Path
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit, parse_qsl
from urllib.request import Request, build_opener, HTTPRedirectHandler
from xml.etree import ElementTree

from generate_swiss_geospatial_sources import load

MAX_BYTES = 2 * 1024 * 1024
MAX_WMS_BYTES = 32 * 1024 * 1024
MAX_PAGES = 3
MAX_ITEMS = 100
RETRY_STATUS = {429, 502, 503, 504}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url):
    """Bound individual requests; one retry on transient status only."""
    query = dict(parse_qsl(urlsplit(url).query))
    max_bytes = (MAX_WMS_BYTES if query.get("SERVICE") == "WMS" and
                 query.get("REQUEST") == "GetCapabilities" else MAX_BYTES)
    opener = build_opener(NoRedirect())
    for attempt in range(2):
        try:
            with opener.open(Request(url, headers={
                'User-Agent': 'FPVManager provider compatibility check',
                'Accept': 'application/json, application/geo+json, application/xml, text/xml',
                'Accept-Encoding': 'identity',
            }), timeout=12) as response:
                if response.status != 200:
                    raise ValueError('Unexpected status')
                length = response.headers.get('Content-Length')
                if length is not None and int(length) > max_bytes:
                    raise ValueError('Metadata exceeds response limit')
                data = response.read(max_bytes + 1)
                if len(data) > max_bytes:
                    raise ValueError('Metadata exceeds response limit')
                return data
        except HTTPError as error:
            # Honor a short Retry-After; never retry a longer or unknown delay.
            delay = error.headers.get('Retry-After', '1')
            if attempt or error.code not in RETRY_STATUS or not delay.isdecimal() or int(delay) > 3:
                raise
            error.close()
            time.sleep(max(1, int(delay)))


def next_page(links, first):
    if not isinstance(links, list):
        raise ValueError('Missing pagination links')
    more = [link for link in links if isinstance(link, dict) and link.get('rel') == 'next']
    if not more:
        return None
    if len(more) != 1:
        raise ValueError('Ambiguous pagination')
    link = more[0]
    if link.get('method', 'GET') != 'GET' or 'body' in link or 'headers' in link:
        raise ValueError('Unsupported continuation method')
    href = link.get('href')
    if not isinstance(href, str):
        raise ValueError('Missing continuation URL')
    initial, current = urlsplit(first), urlsplit(href)
    if (current.scheme, current.netloc, current.path) != (initial.scheme, initial.netloc, initial.path) or current.fragment:
        raise ValueError('Untrusted continuation URL')
    pairs = parse_qsl(current.query, keep_blank_values=True)
    query = dict(parse_qsl(initial.query, keep_blank_values=True))
    if len(dict(pairs)) != len(pairs):
        raise ValueError('Ambiguous continuation query')
    for key, value in pairs:
        if key in query and query[key] != value or key not in query and key != 'cursor':
            raise ValueError('Continuation changed query scope')
        query[key] = value
    return initial._replace(query=urlencode(query)).geturl()


def stac_items(descriptor, *, bbox=None, datetime_filter=None, media_type=None, get=fetch):
    """Bounded discovery, no asset URLs fetched. Only return count summaries."""
    collection_id = descriptor.get('stacCollectionId', descriptor['datasetId'])
    asset_pattern = descriptor.get('stacAssetPattern')
    params = {'limit': '32'}
    if bbox is not None:
        if len(bbox) != 4 or not all(math.isfinite(x) for x in bbox) or not (-180 <= bbox[0] < bbox[2] <= 180 and -90 <= bbox[1] < bbox[3] <= 90):
            raise ValueError('Invalid bounding box')
        params['bbox'] = ','.join(str(x) for x in bbox)
    if datetime_filter is not None:
        if len(datetime_filter) > 100:
            raise ValueError('Invalid temporal filter')
        parts = datetime_filter.split('/')
        if len(parts) not in (1, 2):
            raise ValueError('Invalid temporal filter')
        for part in parts:
            if part != '..':
                datetime.fromisoformat(part.replace('Z', '+00:00'))
        params['datetime'] = datetime_filter
    first = descriptor['services']['stac'] + '/items?' + urlencode(params)
    url, pages, items, matches, seen = first, 0, 0, 0, set()
    while url is not None:
        if url in seen:
            raise ValueError('Pagination cycle')
        if pages == MAX_PAGES:
            break
        seen.add(url)
        data = json.loads(get(url))
        if not isinstance(data, dict) or data.get('type') != 'FeatureCollection' or not isinstance(data.get('features'), list):
            raise ValueError('Invalid STAC feature collection')
        pages += 1
        for item in data['features']:
            if items == MAX_ITEMS:
                return {'state': 'incomplete', 'pages': pages, 'items': items, 'matchingAssets': matches}
            if not isinstance(item, dict) or item.get('collection') != collection_id or not isinstance(item.get('assets'), dict) or not isinstance(item.get('id'), str):
                raise ValueError('Unexpected STAC item identity or assets')
            items += 1
            for name, asset in item['assets'].items():
                if not isinstance(asset, dict):
                    raise ValueError('Invalid STAC asset')
                typ = asset.get('type')
                if not isinstance(typ, str):
                    continue
                mime = typ.split(';', 1)[0].strip().lower()
                if asset_pattern and (not re.fullmatch(asset_pattern, name) or mime != 'image/tiff'):
                    continue
                if media_type is None or mime == media_type.lower():
                    matches += 1
        url = next_page(data.get('links'), first)
    result = {'state': 'incomplete' if url or (asset_pattern and not matches) else 'compatible', 'pages': pages, 'items': items, 'matchingAssets': matches}
    if asset_pattern and not matches:
        result['detail'] = 'No matching product raster in inspected items'
    return result


def check(descriptor, service, *, items=False, bbox=None, datetime_filter=None, media_type=None, get=fetch):
    result = {'datasetId': descriptor['datasetId'], 'service': service, 'checkedUtc': datetime.now(timezone.utc).isoformat()}
    if service not in descriptor['services'] or service not in {'stac', 'wms', 'terrain', 'tiles3d'}:
        return {**result, 'state': 'unsupported', 'detail': 'No metadata-only check for this service'}
    url = descriptor['services'][service]
    collection_id = descriptor.get('stacCollectionId', descriptor['datasetId'])
    if service == 'stac' and 'stacCollectionId' in descriptor:
        result['stacCollectionId'] = collection_id
    try:
        if service == 'stac':
            document = json.loads(get(url))
            if not isinstance(document, dict) or document.get('id') != collection_id or not isinstance(document.get('stac_version'), str) or not document['stac_version'].startswith('1.'):
                raise ValueError('Unexpected STAC collection identity or version')
            if 'stacAssetPattern' in descriptor and not items:
                result['assetValidation'] = 'not-requested'
            if items:
                return {**result, **stac_items(descriptor, bbox=bbox, datetime_filter=datetime_filter, media_type=media_type, get=get)}
        elif service == 'wms':
            data = get(url + '?' + urlencode({'SERVICE': 'WMS', 'REQUEST': 'GetCapabilities', 'VERSION': '1.3.0'}))
            # Decode before scanning to prevent UTF-16 declarations bypassing the check.
            text = data.decode('utf-8-sig')
            if '\x00' in text or '<!DOCTYPE' in text.upper() or '<!ENTITY' in text.upper():
                raise ValueError('Unsupported XML declaration')
            xml = ElementTree.fromstring(text)
            if xml.tag.split('}')[-1] != 'WMS_Capabilities' or xml.attrib.get('version') != '1.3.0':
                raise ValueError('Unexpected WMS capabilities')
            names = {child.text for layer in xml.iter() if layer.tag.split('}')[-1] == 'Layer'
                     for child in layer if child.tag.split('}')[-1] == 'Name'}
            if descriptor['datasetId'] not in names:
                raise ValueError('Dataset not listed in capabilities')
        elif service == 'terrain':
            document = json.loads(get(url + 'layer.json'))
            if not isinstance(document, dict) or document.get('format') != 'quantized-mesh-1.0' or not document.get('tiles'):
                raise ValueError('Unexpected terrain manifest')
        else:
            document = json.loads(get(url))
            if not isinstance(document, dict) or not isinstance(document.get('asset'), dict) or not isinstance(document.get('root'), dict):
                raise ValueError('Unexpected 3D Tiles manifest')
        return {**result, 'state': 'compatible'}
    except (HTTPError, URLError, OSError, TimeoutError) as error:
        return {**result, 'state': 'unavailable', 'detail': type(error).__name__, **({'httpStatus': error.code} if isinstance(error, HTTPError) else {})}
    except (ValueError, TypeError, KeyError, ElementTree.ParseError) as error:
        return {**result, 'state': 'incomplete', 'detail': str(error)[:160]}


def main():
    config = load()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true', help='Explicitly allow metadata requests')
    parser.add_argument('--dataset', choices=config['datasets'], action='append', default=[])
    parser.add_argument('--service', choices=['stac', 'wms', 'terrain', 'tiles3d'], default='stac')
    parser.add_argument('--items', action='store_true')
    parser.add_argument('--bbox', nargs=4, type=float)
    parser.add_argument('--datetime', dest='datetime_filter')
    parser.add_argument('--media-type')
    parser.add_argument('--report', type=Path, help='Optional local JSON result path')
    parser.add_argument('--read-report', type=Path, help='Read a prior report without networking')
    args = parser.parse_args()
    if args.read_report:
        if args.live or args.read_report.stat().st_size > MAX_BYTES:
            parser.error('Offline report read cannot be combined with live checks or oversized files')
        report = json.loads(args.read_report.read_text(encoding='utf-8'))
        for entry in report['results']:
            entry['cached'] = True
            checked = datetime.fromisoformat(entry['checkedUtc'])
            entry['stale'] = (datetime.now(timezone.utc) - checked).total_seconds() > 86400
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return
    if not args.live:
        print(json.dumps({'schemaVersion': 1, 'network': False, 'datasets': config['datasets']}, indent=2, ensure_ascii=False))
        return
    if not 1 <= len(args.dataset) <= 3 or len(set(args.dataset)) != len(args.dataset):
        parser.error('Select one to three distinct datasets for live checks')
    if (args.items or args.bbox or args.datetime_filter or args.media_type) and args.service != 'stac':
        parser.error('Item filtering requires STAC')
    if (args.bbox or args.datetime_filter or args.media_type) and not args.items:
        parser.error('Item filters require --items')
    # The full WMS capabilities document is shared by many layers. Reuse
    # only the last successful response for this explicit invocation.
    last_wms = (None, None)
    def get(url):
        nonlocal last_wms
        if args.service != 'wms':
            return fetch(url)
        if last_wms[0] != url:
            last_wms = (url, fetch(url))
        return last_wms[1]
    results = [check(config['datasets'][key], args.service, items=args.items, bbox=args.bbox, datetime_filter=args.datetime_filter, media_type=args.media_type, get=get) for key in args.dataset]
    report = {'schemaVersion': 1, 'network': True, 'results': results}
    text = json.dumps(report, indent=2, ensure_ascii=False)
    if args.report:
        args.report.write_text(text + '\n', encoding='utf-8')
    print(text)
    return 0 if all(r['state'] == 'compatible' for r in results) else 1


if __name__ == '__main__':
    raise SystemExit(main())
