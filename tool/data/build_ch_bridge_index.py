#!/usr/bin/env python3
"""Generate a local Swiss OSM bridge-axis/pier catalogue from the tunnel PBF cache.
No surveyed deck elevations are inferred from OSM. ODbL, see bundled notice.
"""
from __future__ import annotations
import argparse
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
import json
import math
import re
from pathlib import Path
import subprocess
import sys
import tempfile
from xml.etree import ElementTree
from build_ch_tunnel_index import (download, choose_location_index, valid, WEST, SOUTH, STEP)

OUTPUT = Path(__file__).resolve().parents[2] / 'web/data/bridges/ch_bridges_v1.json'
CACHE = Path.home() / '.cache/fpvmanager/switzerland-latest.osm.pbf'
SOURCE = 'OpenStreetMap (Geofabrik Switzerland extract)'
MAX_BYTES = 20 * 1024 * 1024
KEYS = ('highway','railway','bridge','bridge:structure','bridge:support','man_made','name','height','diameter','width','layer')

def support(tags):
    return tags.get('bridge:support') in ('pier','lift_pier','pivot_pier','pylon') or tags.get('man_made') == 'bridge_pier'

def axis(tags):
    return bool(tags.get('highway') or tags.get('railway')) and str(tags.get('bridge','')).lower() not in ('','no','false','0')

def xml_rows(path):
    root = ElementTree.parse(path).getroot()
    nodes = {int(n.attrib['id']): [float(n.attrib['lon']),float(n.attrib['lat'])] for n in root.findall('node')}
    for n in root.findall('node'):
        tags = {t.attrib['k']:t.attrib['v'] for t in n.findall('tag')}
        if support(tags): yield 'node',int(n.attrib['id']),tags,[nodes[int(n.attrib['id'])]]
    for w in root.findall('way'):
        tags = {t.attrib['k']:t.attrib['v'] for t in w.findall('tag')}
        if not (axis(tags) or support(tags)): continue
        try: coords = [nodes[int(n.attrib['ref'])] for n in w.findall('nd')]
        except KeyError: continue
        yield 'way',int(w.attrib['id']),tags,coords

def pbf_worker(path,index,out):
    import osmium
    rows=[]
    class Reader(osmium.SimpleHandler):
        def node(self,n):
            tags=dict(n.tags)
            if support(tags) and n.location.valid(): rows.append(('node',int(n.id),tags,[[n.location.lon,n.location.lat]]))
        def way(self,w):
            tags=dict(w.tags)
            if not (support(tags) or axis(tags)): return
            try:
                if not all(n.location.valid() for n in w.nodes): return
                coords=[[n.location.lon,n.location.lat] for n in w.nodes]
            except (ValueError,RuntimeError): return
            rows.append(('way',int(w.id),tags,coords))
    Reader().apply_file(str(path),locations=True,idx=index)
    Path(out).write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')),encoding='utf-8')

def pbf_rows(path,location_index):
    import osmium
    with tempfile.TemporaryDirectory(prefix='fpv-bridges-',dir=path.parent) as scratch:
        index=choose_location_index(osmium.index.map_types(),scratch,location_index)
        out=Path(scratch)/'rows.json'
        subprocess.run([sys.executable,str(Path(__file__).resolve()),'--_worker',str(path),index,str(out)],check=True)
        return json.loads(out.read_text(encoding='utf-8'))

def make_index(rows,stamp,source_hash,fixture=False):
    entries=[]; tiles=defaultdict(list); seen=set(); skipped=0
    for kind,oid,tags,coords in rows:
        if kind not in ('node','way') or not isinstance(oid,int) or oid<=0 or (kind,oid) in seen: continue
        is_support=support(tags)
        if not is_support and (kind!='way' or not axis(tags)): continue
        if not coords or not all(valid(*p) for p in coords) or (not is_support and len(coords)<2) or (is_support and len(coords)>256):
            skipped+=1;continue
        seen.add((kind,oid))
        clean={k:str(tags[k])[:120] for k in KEYS if k in tags}
        chunks=[coords] if is_support else [coords[i:i+256] for i in range(0,len(coords)-1,255)]
        for part,chunk in enumerate(chunks):
            points=[[round(p[0],7),round(p[1],7)] for p in chunk]
            entry=[kind,oid,part,clean,points]; idx=len(entries);entries.append(entry)
            # Index each segment envelope rather than the whole route bbox.
            for a,b in zip(points,points[1:] or points):
                for x in range(math.floor((min(a[0],b[0])-WEST)/STEP),math.floor((max(a[0],b[0])-WEST)/STEP)+1):
                    for y in range(math.floor((min(a[1],b[1])-SOUTH)/STEP),math.floor((max(a[1],b[1])-SOUTH)/STEP)+1):
                        cell=tiles[f'{x}:{y}']
                        if not cell or cell[-1]!=idx: cell.append(idx)
    if not entries or len(entries)>250000 or len(tiles)>2000: raise RuntimeError('Empty or oversized bridge catalogue')
    return dict(schemaVersion=1,generated=True,fixture=fixture,source=SOURCE,license='ODbL-1.0',snapshotDateUtc=stamp,sourceSha256=source_hash,tileDegrees=STEP,entries=entries,tiles=dict(sorted(tiles.items())),skipped=skipped)

def verify(doc,allow_fixture=False):
    if doc.get('schemaVersion')!=1 or doc.get('generated') is not True or doc.get('fixture') is not False and not allow_fixture or doc.get('source')!=SOURCE or doc.get('license')!='ODbL-1.0' or doc.get('tileDegrees')!=STEP or not doc.get('entries') or not doc.get('tiles'):
        raise RuntimeError('No generated production bridge catalogue. Run --download before release.')
    if len(doc['entries'])>250000 or len(doc['tiles'])>2000: raise RuntimeError('Bridge catalogue exceeds limits')
    if not re.fullmatch(r'[0-9a-f]{64}',str(doc.get('sourceSha256',''))): raise RuntimeError('Missing PBF source hash')
    try: datetime.fromisoformat(doc['snapshotDateUtc'].replace('Z','+00:00'))
    except (KeyError,ValueError,AttributeError): raise RuntimeError('Invalid snapshot timestamp')
    for e in doc['entries']:
        if not isinstance(e,list) or len(e)!=5 or e[0] not in ('node','way') or type(e[1]) is not int or e[1]<1 or type(e[2]) is not int or e[2]<0 or not isinstance(e[3],dict) or any(k not in KEYS or not isinstance(v,str) or len(v)>120 for k,v in e[3].items()) or not isinstance(e[4],list) or not 1<=len(e[4])<=256 or not all(isinstance(p,list) and len(p)==2 and all(type(n) in (float,int) for n in p) and valid(*p) for p in e[4]): raise RuntimeError('Invalid bridge entry')
        if not support(e[3]) and (e[0]!='way' or not axis(e[3]) or len(e[4])<2): raise RuntimeError('Invalid bridge classification')
    if not all(isinstance(i,int) and 0<=i<len(doc['entries']) for ids in doc['tiles'].values() for i in ids): raise RuntimeError('Invalid tile reference')
    if not any(axis(e[3]) and not support(e[3]) for e in doc['entries']): raise RuntimeError('No bridge axes')
    return doc

def main():
    p=argparse.ArgumentParser(description=__doc__);g=p.add_mutually_exclusive_group(required=True)
    g.add_argument('--download',action='store_true');g.add_argument('--pbf',type=Path);g.add_argument('--osm-xml',type=Path);g.add_argument('--verify',action='store_true')
    p.add_argument('--output',type=Path,default=OUTPUT);p.add_argument('--location-index',choices=('auto','flex_mem','sparse_file_array'),default='auto');a=p.parse_args()
    try:
        if a.verify:
            if a.output.stat().st_size>MAX_BYTES: raise RuntimeError('Bridge catalogue exceeds byte limit')
            doc=verify(json.loads(a.output.read_text(encoding='utf-8')));print(f'Bridge index verified: {len(doc["entries"]):,} entries');return
        if a.osm_xml and a.output.resolve()==OUTPUT.resolve(): raise RuntimeError('XML fixtures may not overwrite the production catalogue')
        if a.download: download(CACHE)
        path=(CACHE if a.download else a.pbf or a.osm_xml).resolve()
        with path.open('rb') as f: digest=hashlib.file_digest(f,'sha256').hexdigest()
        stamp=datetime.fromtimestamp(path.stat().st_mtime,timezone.utc).isoformat()
        doc=make_index(xml_rows(path) if a.osm_xml else pbf_rows(path,a.location_index),stamp,digest,bool(a.osm_xml))
        verify(doc,allow_fixture=bool(a.osm_xml));a.output.parent.mkdir(parents=True,exist_ok=True)
        temp=a.output.with_suffix('.json.tmp')
        try:
            temp.write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
            if temp.stat().st_size>MAX_BYTES: raise RuntimeError('Bridge catalogue exceeds 20 MiB offline web asset limit; sharding required')
            temp.replace(a.output)
        finally: temp.unlink(missing_ok=True)
        print(f'Wrote {a.output}: {len(doc["entries"]):,} entries, {len(doc["tiles"])} tiles, {a.output.stat().st_size:,} bytes; skipped {doc["skipped"]}')
    except (OSError,ValueError,RuntimeError,ImportError,subprocess.CalledProcessError) as exc: p.exit(1,f'Bridge index build failed: {exc}\n')

if __name__=='__main__':
    if sys.argv[1:2]==['--_worker']: pbf_worker(*sys.argv[2:])
    else: main()
